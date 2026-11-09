import { open } from 'node:fs/promises';
import { FacePhotoError, MAX_PHOTO_BYTES, requireSingleFace } from './azureFaceService.mjs';

async function readPhoto(path) {
  const file = await open(path);
  try {
    const stat = await file.stat();
    if (!stat.isFile()) throw new Error('Expected a regular file');
    if (stat.size > MAX_PHOTO_BYTES) {
      throw new FacePhotoError('IMAGE_TOO_LARGE', 413, '사진 크기는 최대 6MB입니다.');
    }
    return await file.readFile();
  } finally {
    await file.close();
  }
}

const [photoPath, ...extra] = process.argv.slice(2);
if (!photoPath || extra.length > 0) {
  console.error('사용법: node --env-file-if-exists=.env check-photo.mjs "<사진 경로>"');
  process.exitCode = 1;
} else {
  try {
    const image = await readPhoto(photoPath);
    const result = await requireSingleFace(image);
    console.log(JSON.stringify(result, null, 2));
  } catch (error) {
    if (error instanceof FacePhotoError && error.headwearDetected === 1) {
      console.error(JSON.stringify({
        code: error.code,
        status: error.status,
        error: error.message,
        headwearDetected: error.headwearDetected,
      }, null, 2));
    } else if (error instanceof FacePhotoError) {
      const azure = error.azureStatus ? ` (Azure HTTP ${error.azureStatus})` : '';
      console.error(`${error.code}${azure}: ${error.message}`);
    } else {
      console.error('사진 파일을 열 수 없습니다. 파일 경로와 읽기 권한을 확인해 주세요.');
    }
    process.exitCode = 1;
  }
}
