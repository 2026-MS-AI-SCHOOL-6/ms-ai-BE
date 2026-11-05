import { BlobServiceClient } from '@azure/storage-blob';
import dotenv from 'dotenv';
dotenv.config();

const connectionString = process.env.AZURE_STORAGE_CONNECTION_STRING;
const blobServiceClient = BlobServiceClient.fromConnectionString(connectionString);

// 1. 원본 이미지용 컨테이너 클라이언트
const userContainerClient = blobServiceClient.getContainerClient(
  process.env.AZURE_CONTAINER_USER || 'user-images'
);

// 2. 결과 이미지용 컨테이너 클라이언트
const resultContainerClient = blobServiceClient.getContainerClient(
  process.env.AZURE_CONTAINER_RESULT || 'result-images'
);

/**
 * 👤 사용자가 업로드한 원본 이미지를 저장합니다.
 */
export async function uploadUserImageToBlob(file) {
  try {
    await userContainerClient.createIfNotExists();
    const uniqueSuffix = Date.now() + '-' + Math.round(Math.random() * 1e9);
    const ext = file.originalname.split('.').pop() || 'jpg';
    const blobName = `user-${uniqueSuffix}.${ext}`;

    const blockBlobClient = userContainerClient.getBlockBlobClient(blobName);
    await blockBlobClient.uploadData(file.buffer, {
      blobHTTPHeaders: { blobContentType: file.mimetype },
    });

    return blockBlobClient.url;
  } catch (error) {
    throw new Error(`원본 Blob 업로드 실패: ${error.message}`);
  }
}

/**
 * ✨ 머신러닝 처리를 거친 결과 이미지를 저장합니다.
 * @param {Buffer} imageBuffer - ML 서버에서 생성된 결과 이미지의 버퍼 데이터
 * @param {string} mimeType - 파일 타입 (예: 'image/png' 또는 'image/jpeg')
 * @returns {Promise<string>} 결과 이미지의 접근 URL
 */
export async function uploadResultImageToBlob(imageBuffer, mimeType = 'image/png') {
  try {
    // 결과 컨테이너가 없으면 생성
    await resultContainerClient.createIfNotExists();

    const uniqueSuffix = Date.now() + '-' + Math.round(Math.random() * 1e9);
    const ext = mimeType.split('/')[1] || 'png';
    const blobName = `result-${uniqueSuffix}.${ext}`;

    const blockBlobClient = resultContainerClient.getBlockBlobClient(blobName);

    // AI가 생성한 이미지 버퍼를 업로드
    await blockBlobClient.uploadData(imageBuffer, {
      blobHTTPHeaders: { blobContentType: mimeType },
    });

    return blockBlobClient.url;
  } catch (error) {
    throw new Error(`결과 Blob 업로드 실패: ${error.message}`);
  }
}