import { BlobServiceClient } from '@azure/storage-blob';
import { BlobSASPermissions } from '@azure/storage-blob';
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

export async function uploadUserImageToBlob(file, { guest = false } = {}) {
  const uniqueSuffix = Date.now() + '-' + Math.round(Math.random() * 1e9);
  const blobName = `${guest ? 'guest/' : ''}user-${uniqueSuffix}.${getSafeExt(file?.mimetype, 'jpg')}`;

  try {
    if (!file?.buffer?.length) throw new Error('업로드할 파일 데이터가 비어 있습니다.');

    await ensureContainer(userContainerClient);

    const blockBlobClient = userContainerClient.getBlockBlobClient(blobName);
    await blockBlobClient.uploadData(file.buffer, {
      blobHTTPHeaders: { blobContentType: file.mimetype },
    });

    return blockBlobClient.url;
  } catch (error) {
    throw wrapError('원본 Blob 업로드 실패', error, { container: userContainerClient.containerName, blobName });
  }
}

// 레퍼런스 합성의 "원하는 머리 사진". user-images 컨테이너의 reference/ 폴더에 둔다.
//   회원:   reference/...        (히스토리에 남고, 히스토리 삭제·탈퇴 때 지운다)
//   비회원: guest/reference/...  (guest/ 수명 주기 규칙으로 자동 삭제)
export async function uploadReferenceImageToBlob(file, { guest = false } = {}) {
  const uniqueSuffix = Date.now() + '-' + Math.round(Math.random() * 1e9);
  const blobName = `${guest ? 'guest/' : ''}reference/ref-${uniqueSuffix}.${getSafeExt(file?.mimetype, 'jpg')}`;

  try {
    if (!file?.buffer?.length) throw new Error('업로드할 레퍼런스 사진 데이터가 비어 있습니다.');

    await ensureContainer(userContainerClient);

    const blockBlobClient = userContainerClient.getBlockBlobClient(blobName);
    await blockBlobClient.uploadData(file.buffer, {
      blobHTTPHeaders: { blobContentType: file.mimetype },
    });

    return blockBlobClient.url;
  } catch (error) {
    throw wrapError('레퍼런스 Blob 업로드 실패', error, { container: userContainerClient.containerName, blobName });
  }
}

export async function uploadResultImageToBlob(imageBuffer, mimeType = 'image/png', { guest = false } = {}) {
  const uniqueSuffix = Date.now() + '-' + Math.round(Math.random() * 1e9);
  const blobName = `${guest ? 'guest/' : ''}result-${uniqueSuffix}.${getSafeExt(mimeType, 'png')}`;

  try {
    if (!imageBuffer?.length) throw new Error('업로드할 결과 이미지 데이터가 비어 있습니다.');

    await ensureContainer(resultContainerClient);

    const blockBlobClient = resultContainerClient.getBlockBlobClient(blobName);
    await blockBlobClient.uploadData(imageBuffer, {
      blobHTTPHeaders: { blobContentType: mimeType },
    });

    return blockBlobClient.url;
  } catch (error) {
    throw wrapError('결과 Blob 업로드 실패', error, { container: resultContainerClient.containerName, blobName });
  }
}

function extractResultBlobName(url) {
  try {
    const parts = new URL(url).pathname.split('/').filter(Boolean); // [container, ...blobName]
    if (parts[0] !== resultContainerClient.containerName) return null;
    return decodeURIComponent(parts.slice(1).join('/'));
  } catch {
    return null;
  }
}

// 저장된 URL 또는 blobName을 받아 읽기 전용 SAS URL을 반환
export async function toResultReadUrl(urlOrBlobName, minutes = 15) {
  if (!urlOrBlobName) return null;

  const blobName = urlOrBlobName.startsWith('http')
    ? extractResultBlobName(urlOrBlobName)
    : urlOrBlobName;
  if (!blobName) return urlOrBlobName; // 다른 컨테이너/외부 URL이면 그대로 반환

  return resultContainerClient.getBlockBlobClient(blobName).generateSasUrl({
    permissions: BlobSASPermissions.parse('r'),
    expiresOn: new Date(Date.now() + minutes * 60 * 1000),
  });
}

// 저장된 원본 이미지 URL → blobName (user-images 컨테이너만 인식)
function extractUserBlobName(url) {
  try {
    const parts = new URL(url).pathname.split('/').filter(Boolean);
    if (parts[0] !== userContainerClient.containerName) return null;
    return decodeURIComponent(parts.slice(1).join('/'));
  } catch {
    return null;
  }
}

// 원본 이미지용 읽기 전용 SAS URL
export async function toUserReadUrl(urlOrBlobName, minutes = 15) {
  if (!urlOrBlobName) return null;

  const blobName = urlOrBlobName.startsWith('http')
    ? extractUserBlobName(urlOrBlobName)
    : urlOrBlobName;
  if (!blobName) return urlOrBlobName; // 다른 컨테이너/외부 URL이면 그대로 반환

  return userContainerClient.getBlockBlobClient(blobName).generateSasUrl({
    permissions: BlobSASPermissions.parse('r'),
    expiresOn: new Date(Date.now() + minutes * 60 * 1000),
  });
}

// ---- 큐잉용 도우미 (읽기/삭제) ----
export async function downloadImageFromBlob(url) {
  const blobName = extractUserBlobName(url);
  if (!blobName) throw new Error('허용되지 않은 Blob 주소입니다.');
  return userContainerClient.getBlockBlobClient(blobName).downloadToBuffer();
}

// ---- 히스토리 삭제 / 회원 탈퇴용 ----
// 저장된 주소(원본 또는 결과 컨테이너)들을 받아 Blob 을 지운다. 없는 파일은 지운 것으로 본다.
// 우리 컨테이너가 아닌 주소는 건드리지 않는다. 하나가 실패해도 나머지는 계속 지우고,
// 실패한 주소 목록을 돌려준다 (호출한 쪽에서 로그를 남기도록).
const DELETE_BATCH = 10; // 한 번에 동시에 보내는 삭제 요청 수

export async function deleteBlobsByUrl(urls) {
  const targets = [...new Set((urls ?? []).filter(Boolean))].flatMap((url) => {
    const userName = extractUserBlobName(url);
    if (userName) return [{ url, client: userContainerClient.getBlockBlobClient(userName) }];
    const resultName = extractResultBlobName(url);
    if (resultName) return [{ url, client: resultContainerClient.getBlockBlobClient(resultName) }];
    return [];
  });

  const failed = [];
  for (let i = 0; i < targets.length; i += DELETE_BATCH) {
    const batch = targets.slice(i, i + DELETE_BATCH);
    const results = await Promise.allSettled(batch.map((t) => t.client.deleteIfExists()));
    results.forEach((r, j) => {
      if (r.status === 'rejected') {
        console.error('[Blob] 삭제 실패', { url: batch[j].url.split('?')[0], message: r.reason?.message });
        failed.push(batch[j].url);
      }
    });
  }
  return { requested: targets.length, failed };
}

export async function deleteImageFromBlob(url) {
  try {
    const userName = extractUserBlobName(url);
    if (userName) {
      await userContainerClient.getBlockBlobClient(userName).deleteIfExists();
      return;
    }
    const resultName = extractResultBlobName(url);
    if (resultName) await resultContainerClient.getBlockBlobClient(resultName).deleteIfExists();
  } catch (err) {
    console.error('Blob 삭제 실패(무시):', err.message);
  }
}