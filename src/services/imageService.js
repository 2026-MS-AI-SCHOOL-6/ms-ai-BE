// JavaScript
import axios from 'axios';
import FormData from 'form-data';
import { uploadUserImageToBlob, uploadResultImageToBlob } from './azureBlobService.js';
import { saveUserImageToDB } from './dbService.js'; 

export async function processHairTransform(file, body) {
  const { userId, length, style, color, styleId, colorId } = body;

  console.log('서비스 레이어: 요청 데이터 수신 완료:', { userId, length, style, color });

  // 1. Azure Blob Storage [user-images]에 원본 업로드 (비공개 안전 보관)
  const userImageUrl = await uploadUserImageToBlob(file);
  console.log('원본 이미지 비공개 스토리지 업로드 완료:', userImageUrl);

  const userImageId = `img_${Date.now()}`;
  const userImageData = {
    id: userImageId,
    userId: userId,
    imageUrl: userImageUrl,
    createdAt: new Date().toISOString(),
  };

  // UserImage 테이블 insert
  await saveUserImageToDB(userImageData);
  console.log('UserImage 테이블 저장 데이터 구성 완료:', userImageData);

  // 2. 파이썬 ML 추론 서버로 파일 직접 포워딩 (FormData 활용)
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

//   //파이썬 서버가 돌려준 결과 이미지 버퍼를 결과 스토리지에 업로드
//   const resultImageBuffer = Buffer.from(mlResponse.data);
//   const resultImageUrl = await uploadResultImageToBlob(resultImageBuffer, 'image/png');
  
//   console.log('🔗 [5단계] 변환된 결과 이미지 업로드 완료:', resultImageUrl);

//   // 4. StyleHistory 데이터 구성 (아까 만들어둔 userImageId를 여기서 FK처럼 활용 가능!)
//   const historyData = {
//     id: `hist_${Date.now()}_${Math.random().toString(36).substring(2, 9)}`,
//     userId: userId,
//     userImageId: userImageId, // 👈 방금 저장한 원본 이미지 식별자 연동!
//     styleId: styleId || 'style_custom',
//     colorId: colorId || 'color_custom',
//     resultImageUrl: resultImageUrl,
//     status: 'completed',
//     createdAt: new Date().toISOString(),
//   };

//   console.log('StyleHistory 데이터 구성 완료:', historyData);
  
  // TODO: 추후 Azure SQL DB 히스토리 저장 로직 연결
  // await saveStyleHistory(historyData);

  return mlResponse;
}