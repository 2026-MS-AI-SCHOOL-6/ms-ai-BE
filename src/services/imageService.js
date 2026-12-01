import axios from 'axios';
import FormData from 'form-data';
import sizeOf from 'image-size'; 
import { uploadUserImageToBlob, uploadResultImageToBlob } from './azureBlobService.js';
import { saveUserImageToDB, saveStyleHistoryToDB } from './dbService.js';

import { KEEP_STYLE } from '../config/selection.js';

// "현재 스타일 유지"(염색만) 조합의 styleId. DB HairStyle 의 id 와 같아야 한다
const DYE_STYLE_ID = KEEP_STYLE.styleId;

// options: 서버 코드만 넘긴다 (req.body 에서 받으면 안 됨)
//   inputImageUrl: 큐잉에서 이미 올려 둔 원본 주소 (있으면 다시 올리지 않음)
//   saveResult: 비회원도 결과를 Blob 에 저장 (큐잉은 결과를 주소로 내려주기 때문)
//   referenceFile: 레퍼런스 합성일 때 원하는 머리 사진 ({ buffer, mimetype, originalname }). 없으면 null
export async function processHairTransform(file, body, { inputImageUrl = null, saveResult = false, referenceFile = null } = {}) {
  try {
    // length / style / curl / color: ML 에 넘길 modelTag, *Id: 히스토리 저장용 ID
    // isRegen / regenIndex / userImageId: 재생성 정보 (jobController 가 options 에 넣어 둔 값)
    // referenceImageUrl: 레퍼런스 합성일 때 레퍼런스 사진 주소 (회원 히스토리에 저장)
    const {
      userId, length, style, curl, color, styleId, lengthId, curlId, colorId,
      isRegen = false, regenIndex = 0, userImageId: sourceUserImageId = null,
      referenceImageUrl = null,
    } = body;

    console.log('서비스 레이어: 요청 데이터 수신 완료:', { userId, length, style, curl, color, isRegen, regenIndex });

    let userImageId = null;

    if (userId && sourceUserImageId) {
      // 회원 재생성: 이전 히스토리의 원본 사진 행을 그대로 쓴다 (UserImage 를 새로 만들지 않음)
      userImageId = sourceUserImageId;
      console.log('재생성: 기존 UserImage 재사용:', userImageId);
    } else if (userId) {
      // 전: const userImageUrl = await uploadUserImageToBlob(file);
      const userImageUrl = inputImageUrl || await uploadUserImageToBlob(file);
      console.log('원본 이미지 비공개 스토리지 업로드 완료:', userImageUrl);

      userImageId = `img_${Date.now()}`;
      const userImageData = {
        id: userImageId,
        userId: userId,
        imageUrl: userImageUrl,
        createdAt: new Date().toISOString(),
      };

      await saveUserImageToDB(userImageData);
      console.log('UserImage 테이블 저장 데이터 구성 완료:', userImageData);
    } else {
      console.log('⚠️ 비회원 요청: Blob Storage 업로드 및 DB 저장을 건너뜁니다.');
    }

    const mlBaseUrl = process.env.ML_URL || 'http://localhost:8000';

    // 어떤 합성인지에 따라 ML 주소와 보내는 값이 달라진다
    //   reference: 레퍼런스 사진의 머리 모양으로 바꾼다 → /v1/reference  (image + reference + color)
    //   dye      : 머리 모양은 그대로 두고 색만 바꾼다 → /v1/dye        (image + color)
    //   transform: 고른 스타일·기장·컬로 바꾼다       → /v1/transform  (image + color + style/length/curl)
    // 레퍼런스도 styleId 는 style_00 으로 오므로, 레퍼런스 사진 유무를 먼저 본다
    const mode = referenceFile ? 'reference' : (styleId === DYE_STYLE_ID ? 'dye' : 'transform');
    // 재생성은 ML 쪽 주소가 따로 있다 (/retry, 씨앗 = 42 + retry)
    const mlPath = `/v1/${mode}${isRegen ? '/retry' : ''}`;
    const mlServerUrl = `${mlBaseUrl}${mlPath}`;

    const formData = new FormData();
    formData.append('image', file.buffer, {
      filename: file.originalname || 'upload.jpg',
      contentType: file.mimetype,
    });
    if (mode === 'reference') {
      formData.append('reference', referenceFile.buffer, {
        filename: referenceFile.originalname || 'reference.jpg',
        contentType: referenceFile.mimetype,
      });
    }
    formData.append('color', color);
    // 스타일·기장·컬은 일반 합성일 때만 보낸다 (염색·레퍼런스는 선택이 필요 없음)
    if (mode === 'transform') {
      formData.append('length', length);
      formData.append('style', style);
      formData.append('curl', curl);
    }
    // 몇 번째 생성인지 (첫 생성 0, 재생성마다 1씩 증가). ML 이 시드를 정하는 데 쓴다
    formData.append('retry', String(regenIndex));

    console.log(`ML 서버로 이미지 및 옵션 직접 전송: ${mlPath} (retry=${regenIndex}, mode=${mode})`);
    
    const mlResponse = await axios.post(mlServerUrl, formData, {
      headers: {
        ...formData.getHeaders(),
      },
      timeout: 60000,
      responseType: 'arraybuffer',
    });

    console.log('ML 서버 결과 이미지 버퍼 수신 완료');

    const resultImageBuffer = Buffer.from(mlResponse.data);

    // 💡 2. 결과 이미지 해상도 추출
    const dimensions = sizeOf(resultImageBuffer);
    console.log(`📊 변환된 결과 이미지 해상도: ${dimensions.width}x${dimensions.height}`);

    let resultImageUrl = null;
    let historyId = null;   // 추가: 회원이면 StyleHistory.id, 비회원이면 null

    // [추가] 로그인하지 않은 사용자도, 큐잉(saveResult=true)일 때만 결과를 Blob에 저장한다
    if (!userId && saveResult) {
      resultImageUrl = await uploadResultImageToBlob(resultImageBuffer, 'image/png', { guest: true });
    }

    if (userId) {
      resultImageUrl = await uploadResultImageToBlob(resultImageBuffer, 'image/png');
      console.log('🔗 [5단계] 변환된 결과 이미지 업로드 완료:', resultImageUrl);

      historyId = `hist_${Date.now()}_${Math.random().toString(36).substring(2, 9)}`;

      const historyData = {
        id: historyId,
        userId: userId,
        userImageId: userImageId, 
        styleId,
        lengthId,
        curlId,
        colorId,
        resultImageUrl: resultImageUrl,
        referenceImageUrl,
        status: 'completed',
        createdAt: new Date().toISOString(),
      };

      console.log('StyleHistory 데이터 구성 완료:', historyData);
      await saveStyleHistoryToDB(historyData);
    } else {
      console.log('⚠️ 비회원 요청: 결과 이미지 스토리지 업로드 및 히스토리 저장을 건너뜁니다.');
    }

    // 💡 3. 이미지 버퍼와 해상도 정보를 함께 객체로 리턴!
    const mimeType = `image/${dimensions.type === 'jpg' ? 'jpeg' : dimensions.type}`;

    return {
      historyId,   
      imageBase64: resultImageBuffer.toString('base64'),
      mimeType,
      width: dimensions.width,
      height: dimensions.height,
      type: dimensions.type,
      resultImageUrl, // 결과 사진 Blob 주소 (회원: result-images/, 비회원: result-images/guest/)
    };

  } catch (error) {
    console.error('❌ 헤어스타일 변환 파이프라인 중 오류 발생:', error.message);
    throw error;
  }
}