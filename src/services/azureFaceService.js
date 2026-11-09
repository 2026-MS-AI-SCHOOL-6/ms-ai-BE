export const MAX_PHOTO_BYTES = 6_000_000;

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const JPEG_SIGNATURE = Buffer.from([0xff, 0xd8, 0xff]);
const HEADWEAR_MIN_CONFIDENCE = 0.8;
const MIN_FACE_MARGIN_RATIO = 0.02;
const RECTANGLE_FIELDS = ['left', 'top', 'width', 'height'];

export class FacePhotoError extends Error {
  constructor(code, status, message, azureStatus) {
    super(message);
    this.name = 'FacePhotoError';
    this.code = code;
    this.status = status;
    this.azureStatus = azureStatus;
  }
}

function faceConfig() {
  const endpoint = process.env.AZURE_FACE_ENDPOINT?.trim();
  const key = process.env.AZURE_FACE_KEY?.trim();
  const base = URL.parse(endpoint ?? '');
  if (!key || !base || base.protocol !== 'https:' || base.pathname !== '/' ||
      base.username || base.password || base.search || base.hash) {
    throw new FacePhotoError('FACE_NOT_CONFIGURED', 503, '얼굴 검사 서버 설정을 확인해 주세요.');
  }

  const url = new URL('/face/v1.2/detect', base);
  url.searchParams.set('detectionModel', 'detection_01');
  url.searchParams.set('returnFaceAttributes', 'accessories');
  url.searchParams.set('returnFaceId', 'false');
  return { url, key };
}

function checkImage(image) {
  if (!Buffer.isBuffer(image) || image.length === 0) {
    throw new FacePhotoError('IMAGE_REQUIRED', 400, '사진 파일이 필요합니다.');
  }
  if (image.length > MAX_PHOTO_BYTES) {
    throw new FacePhotoError('IMAGE_TOO_LARGE', 413, '사진 크기는 최대 6MB입니다.');
  }
  const supported = [JPEG_SIGNATURE, PNG_SIGNATURE].some(signature =>
    image.subarray(0, signature.length).equals(signature)
  );
  if (!supported) {
    throw new FacePhotoError('UNSUPPORTED_IMAGE_FORMAT', 415, 'JPG 또는 PNG 사진을 올려 주세요.');
  }
}

function exifOrientation(tiff) {
  if (tiff.length < 8) return undefined;
  const order = tiff.toString('ascii', 0, 2);
  if (order !== 'II' && order !== 'MM') return undefined;

  const u16 = offset => order === 'II' ? tiff.readUInt16LE(offset) : tiff.readUInt16BE(offset);
  const u32 = offset => order === 'II' ? tiff.readUInt32LE(offset) : tiff.readUInt32BE(offset);
  const directory = u32(4);
  if (u16(2) !== 42 || directory < 8 || directory + 2 > tiff.length) return undefined;

  const count = u16(directory);
  if (directory + 2 + 12 * count > tiff.length) return undefined;
  for (let index = 0; index < count; index++) {
    const entry = directory + 2 + 12 * index;
    if (u16(entry) === 0x0112 && u16(entry + 2) === 3 && u32(entry + 4) === 1) {
      const orientation = u16(entry + 8);
      if (orientation >= 1 && orientation <= 8) return orientation;
    }
  }
  return undefined;
}

function jpegDimensions(image) {
  let dimensions;
  let orientation;
  let offset = 2;
  while (offset < image.length && image[offset++] === 0xff) {
    while (image[offset] === 0xff) offset++;
    const marker = image[offset++];
    if (marker === 0xda || marker === 0xd9) break;
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) continue;
    if (offset + 2 > image.length) return undefined;

    const length = image.readUInt16BE(offset);
    const start = offset + 2;
    const end = offset + length;
    if (length < 2 || end > image.length) return undefined;

    if (marker === 0xe1 && orientation === undefined && end - start >= 6 &&
        image.toString('ascii', start, start + 6) === 'Exif\0\0') {
      orientation = exifOrientation(image.subarray(start + 6, end));
    }
    const isStartOfFrame = marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker);
    if (isStartOfFrame && end - start >= 6 && !dimensions) {
      dimensions = { width: image.readUInt16BE(start + 3), height: image.readUInt16BE(start + 1) };
    }
    offset = end;
  }

  // Azure returns JPEG coordinates after applying EXIF orientation.
  if (dimensions && orientation >= 5) {
    return { width: dimensions.height, height: dimensions.width };
  }
  return dimensions;
}

function imageDimensions(image) {
  if (image.subarray(0, PNG_SIGNATURE.length).equals(PNG_SIGNATURE)) {
    if (image.length < 33 || image.readUInt32BE(8) !== 13 || image.toString('ascii', 12, 16) !== 'IHDR') {
      return undefined;
    }
    return { width: image.readUInt32BE(16), height: image.readUInt32BE(20) };
  }
  return jpegDimensions(image);
}

function azureFailure(status) {
  if (status === 400 || status === 415) {
    return new FacePhotoError('INVALID_IMAGE', 400, '사진을 읽을 수 없습니다. 다른 사진을 올려 주세요.', status);
  }
  if (status === 413) {
    return new FacePhotoError('IMAGE_TOO_LARGE', 413, '사진 크기는 최대 6MB입니다.', status);
  }
  if (status === 429) {
    return new FacePhotoError('FACE_BUSY', 503, '얼굴 검사 요청이 많습니다. 잠시 후 다시 시도해 주세요.', status);
  }
  return new FacePhotoError('FACE_UNAVAILABLE', 502, '얼굴 검사 서비스에 연결할 수 없습니다.', status);
}

export async function requireSingleFace(image) {
  checkImage(image);
  const dimensions = imageDimensions(image);
  if (!dimensions?.width || !dimensions.height) {
    throw new FacePhotoError('INVALID_IMAGE', 400, '사진 크기를 확인할 수 없습니다. 다른 사진을 올려 주세요.');
  }
  const { url, key } = faceConfig();
  const signal = AbortSignal.timeout(10_000);
  let faces;
  try {
    const response = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/octet-stream',
        'Ocp-Apim-Subscription-Key': key,
      },
      body: image,
      redirect: 'error',
      signal,
    });
    if (!response.ok) {
      await response.body?.cancel().catch(() => {});
      throw azureFailure(response.status);
    }
    faces = await response.json();

    // 🔍 Azure Face API 응답 결과 콘솔 출력
    console.log('--- Azure Face API 원본 응답 ---');
    console.log(JSON.stringify(faces, null, 2));

  } catch (error) {
    if (error instanceof FacePhotoError) throw error;
    if (signal.aborted) {
      throw new FacePhotoError('FACE_TIMEOUT', 504, '얼굴 검사 응답이 늦어지고 있습니다. 다시 시도해 주세요.');
    }
    throw new FacePhotoError('FACE_UNAVAILABLE', 502, '얼굴 검사 서비스 응답을 확인할 수 없습니다.');
  }

  if (!Array.isArray(faces)) {
    throw new FacePhotoError('FACE_INVALID_RESPONSE', 502, '얼굴 검사 결과를 확인할 수 없습니다.');
  }
  if (faces.length === 0) {
    throw new FacePhotoError('NO_FACE', 422, '얼굴이 잘 보이는 사진을 다시 올려 주세요.');
  }
  if (faces.length > 1) {
    throw new FacePhotoError('MULTIPLE_FACES', 422, '한 사람만 나온 사진을 올려 주세요.');
  }

  const rectangle = faces[0]?.faceRectangle;
  if (!rectangle || !RECTANGLE_FIELDS.every(field => Number.isInteger(rectangle[field])) ||
      rectangle.width <= 0 || rectangle.height <= 0) {
    throw new FacePhotoError('FACE_INVALID_RESPONSE', 502, '얼굴 위치를 확인할 수 없습니다.');
  }
  const accessories = faces[0].faceAttributes?.accessories;
  if (!Array.isArray(accessories)) {
    throw new FacePhotoError('FACE_INVALID_RESPONSE', 502, '머리 착용물 검사 결과를 확인할 수 없습니다.');
  }
  if (accessories.some(item => typeof item?.type === 'string' && item.type.toLowerCase() === 'headwear' &&
      Number.isFinite(item.confidence) && item.confidence >= HEADWEAR_MIN_CONFIDENCE)) {
    const error = new FacePhotoError('HEADWEAR_DETECTED', 422, '모자를 벗고 다시 찍어 주세요.');
    error.headwearDetected = 1;
    throw error;
  }

  const { left, top, width, height } = rectangle;
  const right = dimensions.width - (left + width);
  const bottom = dimensions.height - (top + height);
  const horizontalMargin = dimensions.width * MIN_FACE_MARGIN_RATIO;
  const verticalMargin = dimensions.height * MIN_FACE_MARGIN_RATIO;
  if (Math.min(left, right) < horizontalMargin || Math.min(top, bottom) < verticalMargin) {
    throw new FacePhotoError('FACE_NEAR_EDGE', 422, '얼굴과 머리 전체가 나오도록 조금 뒤에서 다시 찍어 주세요.');
  }
  return { faceCount: 1, headwearDetected: 0, faceRectangle: { left, top, width, height } };
}