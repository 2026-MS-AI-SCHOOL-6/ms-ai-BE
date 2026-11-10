import { BlobServiceClient } from '@azure/storage-blob';
import dotenv from 'dotenv';
dotenv.config();

const connectionString = process.env.AZURE_STORAGE_CONNECTION_STRING;
const blobServiceClient = BlobServiceClient.fromConnectionString(connectionString);

// 환경변수의 숨은 공백/줄바꿈/따옴표 제거 + 소문자화
const cleanContainerName = (value, fallback) =>
  (value || fallback).replace(/["'\r\n]/g, '').trim().toLowerCase();

const userContainerClient = blobServiceClient.getContainerClient(
  cleanContainerName(process.env.AZURE_CONTAINER_USER, 'user-images')
);

const resultContainerClient = blobServiceClient.getContainerClient(
  cleanContainerName(process.env.AZURE_CONTAINER_RESULT, 'result-images')
);

// mimetype 기준으로 안전한 확장자 결정 (파일명은 사용하지 않음)
const MIME_TO_EXT = {
  'image/jpeg': 'jpg',
  'image/jpg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'image/gif': 'gif',
};
const getSafeExt = (mimeType, fallback = 'jpg') => MIME_TO_EXT[mimeType] || fallback;

export async function uploadUserImageToBlob(file) {
  try {
    await userContainerClient.createIfNotExists();

    const uniqueSuffix = Date.now() + '-' + Math.round(Math.random() * 1e9);
    const ext = getSafeExt(file.mimetype, 'jpg');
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

export async function uploadResultImageToBlob(imageBuffer, mimeType = 'image/png') {
  try {
    await resultContainerClient.createIfNotExists();

    const uniqueSuffix = Date.now() + '-' + Math.round(Math.random() * 1e9);
    const ext = getSafeExt(mimeType, 'png');
    const blobName = `result-${uniqueSuffix}.${ext}`;

    const blockBlobClient = resultContainerClient.getBlockBlobClient(blobName);
    await blockBlobClient.uploadData(imageBuffer, {
      blobHTTPHeaders: { blobContentType: mimeType },
    });

    return blockBlobClient.url;
  } catch (error) {
    throw new Error(`결과 Blob 업로드 실패: ${error.message}`);
  }
}