import axios from 'axios';
import FormData from 'form-data';
import sizeOf from 'image-size'; 
import { uploadUserImageToBlob, uploadResultImageToBlob } from './azureBlobService.js';
import { saveUserImageToDB, saveStyleHistoryToDB } from './dbService.js';

export async function processHairTransform(file, body) {
  try {
    const { userId, length, style, color, styleId, colorId } = body;

    console.log('서비스 레이어: 요청 데이터 수신 완료:', { userId, length, style, color });

    let userImageId = null;

    if (userId) {
      const userImageUrl = await uploadUserImageToBlob(file);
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
    const mlServerUrl = `${mlBaseUrl}/v1/infer`;
      
    const formData = new FormData();
    formData.append('image', file.buffer, {
      filename: file.originalname || 'upload.jpg',
      contentType: file.mimetype,
    });
    formData.append('length', length);
    formData.append('style', style);
    formData.append('color', color);

    console.log('ML 서버로 이미지 및 옵션 직접 전송');
    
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

    if (userId) {
      resultImageUrl = await uploadResultImageToBlob(resultImageBuffer, 'image/png');
      console.log('🔗 [5단계] 변환된 결과 이미지 업로드 완료:', resultImageUrl);

      historyId = `hist_${Date.now()}_${Math.random().toString(36).substring(2, 9)}`;

      const historyData = {
        id: historyId,
        userId: userId,
        userImageId: userImageId, 
        styleId: styleId || 'style_custom',
        colorId: colorId || 'color_custom',
        resultImageUrl: resultImageUrl,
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
      resultImageUrl, // 회원이면 Blob URL, 비회원이면 null
    };

  } catch (error) {
    console.error('❌ 헤어스타일 변환 파이프라인 중 오류 발생:', error.message);
    throw error;
  }
}