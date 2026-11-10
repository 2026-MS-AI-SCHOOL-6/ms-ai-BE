import { BlobServiceClient } from '@azure/storage-blob';
import dotenv from 'dotenv';
dotenv.config();

const connectionString = process.env.AZURE_STORAGE_CONNECTION_STRING;
if (!connectionString) {
  throw new Error('[Blob] AZURE_STORAGE_CONNECTION_STRING 환경변수가 없습니다.');
}
const blobServiceClient = BlobServiceClient.fromConnectionString(connectionString);

// Azure 컨테이너 이름 규칙: 3~63자, 소문자/숫자/하이픈만, 하이픈 시작·끝·연속 불가
const CONTAINER_RE = /^(?!-)(?!.*--)[a-z0-9-]{3,63}(?<!-)$/;

function resolveContainerName(envKey, fallback) {
  const raw = process.env[envKey];
  const name = String(raw ?? '')
    .split('#')[0]              // 한 줄 주석(# ...)이 값에 딸려온 경우 제거
    .replace(/["'\r\n]/g, '')   // 따옴표, 줄바꿈 제거
    .trim()
    .toLowerCase() || fallback;

  // 잘못된 이름이면 서버 시작 시점에 원인 값을 보여주고 바로 실패
  if (!CONTAINER_RE.test(name)) {
    throw new Error(
      `[Blob] ${envKey} 값이 컨테이너 이름 규칙에 맞지 않습니다. ` +
      `원본=${JSON.stringify(raw)}, 정리 후=${JSON.stringify(name)}`
    );
  }
  return name;
}

const userContainerName = resolveContainerName('AZURE_CONTAINER_USER', 'user-images');
const resultContainerName = resolveContainerName('AZURE_CONTAINER_RESULT', 'result-images');

// 이 코드가 서버에 실제 반영됐는지, 어떤 이름이 쓰이는지 확인용
console.log('[Blob] containers:', JSON.stringify({ userContainerName, resultContainerName }));

const userContainerClient = blobServiceClient.getContainerClient(userContainerName);
const resultContainerClient = blobServiceClient.getContainerClient(resultContainerName);

// 컨테이너 생성은 프로세스당 1회만 (실패하면 다음 요청에서 재시도)
const ensured = new Map();
function ensureContainer(client) {
  if (!ensured.has(client.containerName)) {
    const p = client.createIfNotExists().catch((err) => {
      ensured.delete(client.containerName);
      throw err;
    });
    ensured.set(client.containerName, p);
  }
  return ensured.get(client.containerName);
}

// mimetype 기준으로 안전한 확장자 결정 (파일명은 사용하지 않음)
const MIME_TO_EXT = {
  'image/jpeg': 'jpg',
  'image/jpg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'image/gif': 'gif',
};
const getSafeExt = (mimeType, fallback = 'jpg') => MIME_TO_EXT[mimeType] || fallback;

// 에러에 컨테이너/Blob 이름과 Azure 에러 코드를 붙여서 던짐
function wrapError(label, error, context) {
  console.error(`[Blob] ${label}`, {
    ...context,
    code: error.code,
    statusCode: error.statusCode,
    requestId: error.details?.requestId || error.request?.requestId,
    message: error.message,
  });
  return new Error(`${label}: ${error.message}`);
}

export async function uploadUserImageToBlob(file) {
  const uniqueSuffix = Date.now() + '-' + Math.round(Math.random() * 1e9);
  const blobName = `user-${uniqueSuffix}.${getSafeExt(file?.mimetype, 'jpg')}`;
  const context = { container: userContainerName, blobName };

  try {
    if (!file?.buffer?.length) throw new Error('업로드할 파일 데이터가 비어 있습니다.');

    await ensureContainer(userContainerClient);

    const blockBlobClient = userContainerClient.getBlockBlobClient(blobName);
    await blockBlobClient.uploadData(file.buffer, {
      blobHTTPHeaders: { blobContentType: file.mimetype },
    });

    return blockBlobClient.url;
  } catch (error) {
    throw wrapError('원본 Blob 업로드 실패', error, context);
  }
}

export async function uploadResultImageToBlob(imageBuffer, mimeType = 'image/png') {
  const uniqueSuffix = Date.now() + '-' + Math.round(Math.random() * 1e9);
  const blobName = `result-${uniqueSuffix}.${getSafeExt(mimeType, 'png')}`;
  const context = { container: resultContainerName, blobName };

  try {
    if (!imageBuffer?.length) throw new Error('업로드할 결과 이미지 데이터가 비어 있습니다.');

    await ensureContainer(resultContainerClient);

    const blockBlobClient = resultContainerClient.getBlockBlobClient(blobName);
    await blockBlobClient.uploadData(imageBuffer, {
      blobHTTPHeaders: { blobContentType: mimeType },
    });

    return blockBlobClient.url;
  } catch (error) {
    throw wrapError('결과 Blob 업로드 실패', error, context);
  }
}