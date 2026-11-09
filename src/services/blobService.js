import { BlobServiceClient, BlobSASPermissions } from '@azure/storage-blob';

// 환경변수 (값은 local.env / BE_ENV 에만, Git에는 이름만)
//   AZURE_STORAGE_CONNECTION_STRING  스토리지 계정 연결 문자열
//   AZURE_CONTAINER_USER             원본 컨테이너 (기본 user-images)
//   AZURE_CONTAINER_RESULT           결과 컨테이너 (기본 result-images)
//   BLOB_USE_SAS                     'true' 면 읽기용 URL을 임시 SAS URL로 만든다 (private 컨테이너일 때)
export const containers = {
  userImages: process.env.AZURE_CONTAINER_USER || 'user-images',
  resultImages: process.env.AZURE_CONTAINER_RESULT || 'result-images',
};

let service = null;

function getService() {
  if (!service) {
    const conn = process.env.AZURE_STORAGE_CONNECTION_STRING;
    if (!conn) throw new Error('AZURE_STORAGE_CONNECTION_STRING 이 설정되지 않았습니다.');
    service = BlobServiceClient.fromConnectionString(conn);
  }
  return service;
}

function blobClient(containerName, blobPath) {
  return getService().getContainerClient(containerName).getBlockBlobClient(blobPath);
}

// 업로드하고 (SAS 없는) 기본 URL을 돌려준다
export async function uploadBuffer(containerName, blobPath, buffer, contentType) {
  const blob = blobClient(containerName, blobPath);
  await blob.uploadData(buffer, { blobHTTPHeaders: { blobContentType: contentType } });
  return blob.url;
}

export async function downloadBuffer(containerName, blobPath) {
  return blobClient(containerName, blobPath).downloadToBuffer();
}

// DB에 저장하는 기본 URL
export function getBlobUrl(containerName, blobPath) {
  return blobClient(containerName, blobPath).url;
}

// 사용자에게 내려줄 읽기용 URL (private 컨테이너면 10분짜리 SAS)
export async function getReadUrl(containerName, blobPath) {
  const blob = blobClient(containerName, blobPath);
  if (process.env.BLOB_USE_SAS !== 'true') return blob.url;
  return blob.generateSasUrl({
    permissions: BlobSASPermissions.parse('r'),
    expiresOn: new Date(Date.now() + 10 * 60 * 1000),
  });
}