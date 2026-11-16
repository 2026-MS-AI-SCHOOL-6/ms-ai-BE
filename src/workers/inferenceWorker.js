// 줄(Service Bus)에서 작업을 하나씩 꺼내 processHairTransform 으로 변환한다.
// API 서버와 같은 프로세스에서 돌며, server.js 가 RUN_WORKER=true 일 때만 startWorker() 를 부른다.
import { createJobReceiver, closeQueue } from '../services/queueService.js';
import { getJob, markProcessing, markDone, markFailed } from '../services/jobService.js';
import { downloadImageFromBlob, deleteImageFromBlob } from '../services/azureBlobService.js';
import { processHairTransform } from '../services/imageService.js';

const CONCURRENCY = Number(process.env.WORKER_CONCURRENCY) || 1; // ML 이 동시에 처리 가능한 건수와 맞출 것

const MIME_BY_EXT = { jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp' };

let receiver = null;
let subscription = null;

function parseOptions(raw) {
  try {
    return raw ? JSON.parse(raw) : {};
  } catch {
    return {};
  }
}

// 사진을 내려받아 기존 변환 함수(processHairTransform)에 넘긴다.
// userId 가 없으면(비회원) 함수가 결과만 guest/ 에 저장하고 히스토리는 저장하지 않는다.
// Blob 에서 사진을 내려받아 processHairTransform 이 받는 파일 모양으로 만든다
async function downloadAsFile(url, name) {
  const ext = url.split('?')[0].split('.').pop().toLowerCase();
  const buffer = await downloadImageFromBlob(url);
  return { buffer, mimetype: MIME_BY_EXT[ext] || 'image/jpeg', originalname: `${name}.${ext}` };
}

async function runJob(job) {
  // style / length / curl / color 의 modelTag, regenIndex, isRegen, (레퍼런스 합성이면) referenceImageUrl
  const options = parseOptions(job.options);

  try {
    const file = await downloadAsFile(job.inputImageUrl, 'input');
    const referenceFile = options.referenceImageUrl
      ? await downloadAsFile(options.referenceImageUrl, 'reference')
      : null;

    const result = await processHairTransform(
      file,
      {
        ...options,
        userId: job.userId,
        styleId: job.styleId,
        lengthId: job.lengthId,
        curlId: job.curlId,
        colorId: job.colorId,
      },
      // 원본은 이미 올려 뒀으니 다시 올리지 않고, 비회원도 결과 사진은 guest/ 에 저장한다
      { inputImageUrl: job.inputImageUrl, saveResult: true, referenceFile },
    );
    if (!result?.resultImageUrl) throw new Error('결과 사진 주소를 받지 못했습니다.');
    return result;
  } catch (err) {
    // 실패하면 히스토리가 생기지 않아 레퍼런스 사진을 가리키는 곳이 없어진다.
    // 이 작업에서 새로 올린 사진만 지운다 (재생성은 이전 작업·히스토리의 사진을 함께 쓰므로 지우면 안 됨)
    if (options.referenceImageUrl && options.referenceUploaded) {
      await deleteImageFromBlob(options.referenceImageUrl);
    }
    throw err;
  }
}

async function handleMessage(message) {
  const jobId = message.body?.jobId;
  const existing = jobId ? await getJob(jobId) : null;

  // 없는 작업(정리됐거나 옛 메시지)이거나 이미 끝난 작업이면 메시지만 지우고 끝
  if (!existing || existing.status === 'done' || existing.status === 'failed') {
    await receiver.completeMessage(message);
    return;
  }

  // 이미 processing 인데 같은 메시지가 다시 왔다 = 처리 도중 서버가 끊겼다가 다시 배달된 경우.
  // 재시도를 하지 않는 정책이라 실행하지 않고 실패로 기록한다.
  if (existing.status === 'processing') {
    await markFailed(jobId, '서버가 다시 시작되어 처리가 중단되었습니다. 다시 시도해 주세요.');
    await receiver.completeMessage(message);
    return;
  }

  const job = await markProcessing(jobId);
  if (!job) {
    await receiver.completeMessage(message);
    return;
  }

  try {
    const result = await runJob(job);
    await markDone(job.id, result.resultImageUrl, result.historyId);
    console.log(`작업 완료: ${job.id}`);
  } catch (err) {
    console.error(`작업 실패: ${job.id}`, err.message);
    await markFailed(job.id, '합성 중 오류가 발생했습니다.').catch((e) =>
      console.error('실패 기록 오류:', e.message),
    );
  }
  // 성공이든 실패든 한 번만 처리하고 줄에서 지운다 (재시도 없음)
  await receiver.completeMessage(message);
}

export function startWorker() {
  if (receiver) return;
  receiver = createJobReceiver();
  subscription = receiver.subscribe(
    {
      processMessage: handleMessage,
      processError: async (args) => console.error('큐 수신 오류:', args.error?.message ?? args.error),
    },
    { autoCompleteMessages: false, maxConcurrentCalls: CONCURRENCY },
  );
  console.log(`워커 시작 (동시 처리 ${CONCURRENCY}건)`);
}

export async function stopWorker() {
  if (!receiver) return;
  console.log('워커 종료 중...');
  await subscription?.close();
  await receiver.close();
  await closeQueue();
  subscription = null;
  receiver = null;
}