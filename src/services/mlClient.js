import axios from 'axios';
import FormData from 'form-data';
import { containers, downloadBuffer } from './blobService.js';

// 환경변수
//   ML_MODE            fake | fail | real  (기본 real. 배포 환경에서는 반드시 real)
//   ML_URL             ML 서버 주소 (real 일 때. 기존 .env 에 있는 값을 그대로 사용)
//   ML_SYNTH_PATH      ML 호출 경로 (기본 /synthesize. 현재 ML 서버는 /v1/infer).
//                      ML_URL 에 경로까지 들어 있으면 ML_SYNTH_PATH= (빈 값)으로 둔다
//   ML_TIMEOUT_MS      ML 호출 제한 시간 (기본 120000)
//   FAKE_RESULT_BLOB   fake 일 때 돌려줄 샘플 사진 이름 (result-images 컨테이너 안)
//   FAKE_DELAY_MS      fake 일 때 인위적으로 기다릴 시간 (기본 3000)
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// 원본 사진 -> 합성된 사진. 돌려주는 값: { buffer, contentType }
export async function synthesize({ inputBuffer, contentType, styleId, colorId }) {
  const mode = process.env.ML_MODE || 'real';

  if (mode === 'fake') {
    await sleep(Number(process.env.FAKE_DELAY_MS) || 3000);
    const name = process.env.FAKE_RESULT_BLOB;
    if (!name) throw new Error('FAKE_RESULT_BLOB 이 설정되지 않았습니다.');
    const buffer = await downloadBuffer(containers.resultImages, name);
    return { buffer, contentType: 'image/png' };
  }

  if (mode === 'fail') {
    throw new Error('테스트용 강제 실패 (ML_MODE=fail)');
  }

  const base = (process.env.ML_URL || '').replace(/\/+$/, '');
  if (!base) throw new Error('ML_URL 이 설정되지 않았습니다.');

  const form = new FormData();
  form.append('image', inputBuffer, { filename: 'input', contentType });
  form.append('styleId', String(styleId));
  form.append('colorId', String(colorId));

  const res = await axios.post(`${base}${process.env.ML_SYNTH_PATH ?? '/synthesize'}`, form, {
    headers: form.getHeaders(),
    responseType: 'arraybuffer',
    timeout: Number(process.env.ML_TIMEOUT_MS) || 120000,
  });
  return { buffer: Buffer.from(res.data), contentType: res.headers['content-type'] || 'image/png' };
}