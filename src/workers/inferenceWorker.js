// 실행: node --env-file-if-exists=local.env src/workers/inferenceWorker.js
// API 서버와 별도 프로세스로 돌린다.
import { createJobReceiver, closeQueue } from '../services/queueService.js';
import {
  getJob, markProcessing, markDone, markFailed, saveHistoryForJob,
} from '../services/jobService.js';
import { containers, downloadBuffer, uploadBuffer, getBlobUrl } from '../services/blobService.js';
import { synthesize } from '../services/mlClient.js';

const MAX_ATTEMPTS = Number(process.env.JOB_MAX_ATTEMPTS) || 3; // 이 횟수까지 시도하고 실패 처리
const CONCURRENCY = Number(process.env.WORKER_CONCURRENCY) || 1; // ML이 동시에 처리 가능한 건수와 맞출 것

const MIME_BY_EXT = { jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp' };
const EXT_BY_MIME = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' };

async function handleMessage(receiver, message) {
  const jobId = message.body?.jobId;
  const existing = jobId ? await getJob(jobId) : null;

  // 없는 작업이거나 이미 끝난 작업이면 메시지만 지우고 끝 (중복 처리 방지)
  if (!existing || existing.status === 'done' || existing.status === 'failed') {
    await receiver.completeMessage(message);
    return;
  }

  const job = await markProcessing(jobId);
  if (!job) {
    await receiver.completeMessage(message);
    return;
  }

  try {
    const inputExt = job.inputBlobPath.split('.').pop().toLowerCase();
    const inputBuffer = await downloadBuffer(containers.userImages, job.inputBlobPath);

    const { buffer, contentType } = await synthesize({
      inputBuffer,
      contentType: MIME_BY_EXT[inputExt] || 'image/jpeg',
      styleId: job.styleId,
      colorId: job.colorId,
    });

    const outputBlobPath = `${job.id}.${EXT_BY_MIME[contentType] || 'png'}`;
    await uploadBuffer(containers.resultImages, outputBlobPath, buffer, contentType);

    // 이력 기록을 done 보다 먼저: 여기서 실패하면 재시도로 다시 시도된다 (INSERT 는 중복 안전)
    await saveHistoryForJob(
      job,
      getBlobUrl(containers.userImages, job.inputBlobPath),
      getBlobUrl(containers.resultImages, outputBlobPath),
    );
    await markDone(job.id, outputBlobPath);
    await receiver.completeMessage(message);
    console.log(`작업 완료: ${job.id}`);
  } catch (err) {
    console.error(`작업 실패 (${job.attempts}/${MAX_ATTEMPTS}): ${job.id}`, err.message);
    if (job.attempts >= MAX_ATTEMPTS) {
      await markFailed(job.id, '합성 중 오류가 발생했습니다.');
      await receiver.deadLetterMessage(message, {
        deadLetterReason: 'MaxAttempts',
        deadLetterErrorDescription: String(err.message).slice(0, 200),
      });
    } else {
      await receiver.abandonMessage(message); // 큐로 돌려보내 재시도
    }
  }
}

const receiver = createJobReceiver();

receiver.subscribe(
  {
    processMessage: (message) => handleMessage(receiver, message),
    processError: async (args) => console.error('큐 수신 오류:', args.error),
  },
  { autoCompleteMessages: false, maxConcurrentCalls: CONCURRENCY },
);
console.log(`워커 시작 (동시 처리 ${CONCURRENCY}건, ML_MODE=${process.env.ML_MODE || 'real'})`);

async function shutdown() {
  console.log('워커 종료 중...');
  await receiver.close();
  await closeQueue();
  process.exit(0);
}
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);