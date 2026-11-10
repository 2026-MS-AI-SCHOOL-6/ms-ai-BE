// 주기적으로 작업 행을 정리한다. server.js 가 RUN_WORKER=true 일 때 startCleanup() 을 부른다.
//  1) 오래 끝나지 않은 작업을 failed 로 바꾼다 (처리 도중 서버가 죽었거나, 줄에 못 들어간 경우)
//  2) 끝난 지 오래된 작업 행을 지운다 (사진 파일은 Blob 수명 주기 규칙이 지운다)
import { failStaleJobs, deleteExpiredJobs } from '../services/jobService.js';

const INTERVAL_MS = 10 * 60 * 1000; // 10분마다
// processing 으로 이만큼 지나면 멈춘 것으로 본다 (ML 호출 제한 60초 + 여유)
const STALE_PROCESSING_MINUTES = Number(process.env.STALE_PROCESSING_MINUTES) || 15;
// queued 로 이만큼 지나면 줄에서 사라진 것으로 본다.
// 대기열 상한(100)이 모두 차도 정상 대기가 끝나는 시간보다 충분히 커야 한다. (100건 × 30초 ≈ 50분)
const STALE_QUEUED_MINUTES = Number(process.env.STALE_QUEUED_MINUTES) || 120;
// 끝난 작업 행을 보관하는 시간 (결과 페이지를 열어 두는 동안 상태 조회가 되어야 한다)
const JOB_TTL_HOURS = Number(process.env.JOB_TTL_HOURS) || 24;

let timer = null;

async function runOnce() {
  try {
    const failed = await failStaleJobs({
      processingMinutes: STALE_PROCESSING_MINUTES,
      queuedMinutes: STALE_QUEUED_MINUTES,
    });
    const deleted = await deleteExpiredJobs(JOB_TTL_HOURS);
    if (failed || deleted) console.log(`작업 정리: 실패 처리 ${failed}건, 삭제 ${deleted}건`);
  } catch (err) {
    console.error('작업 정리 오류:', err.message);
  }
}

export function startCleanup() {
  if (timer) return;
  runOnce();
  timer = setInterval(runOnce, INTERVAL_MS);
  timer.unref?.(); // 이 타이머 때문에 프로세스 종료가 막히지 않게
}

export function stopCleanup() {
  if (timer) clearInterval(timer);
  timer = null;
}