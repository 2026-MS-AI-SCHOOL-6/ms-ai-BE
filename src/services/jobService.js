import { poolPromise, sql } from '../config/db.js';

// 워커가 동시에 처리하는 건수 (ML 이 동시에 받을 수 있는 건수와 맞출 것)
const WORKER_CONCURRENCY = Number(process.env.WORKER_CONCURRENCY) || 1;
// 아직 처리 기록이 없을 때 쓰는 기본 처리 시간(초)
const DEFAULT_PROCESS_SECONDS = Number(process.env.DEFAULT_PROCESS_SECONDS) || 30;

// ---------- 등록 / 조회 ----------

// 스타일/컬러 id 가 실제로 있는지 확인 (없는 id 로 업로드부터 하는 낭비를 막는다)
export async function styleAndColorExist(styleId, colorId) {
  const pool = await poolPromise;
  const result = await pool
    .request()
    .input('styleId', sql.VarChar(50), styleId)
    .input('colorId', sql.VarChar(50), colorId)
    .query(`
      SELECT
        (SELECT COUNT(*) FROM HairStyle WHERE id = @styleId) AS styleCount,
        (SELECT COUNT(*) FROM HairColor WHERE id = @colorId) AS colorCount
    `);
  const row = result.recordset[0];
  return row.styleCount > 0 && row.colorCount > 0;
}

// options: ML 에 넘길 값(length / style / color 등)을 담은 객체. DB 에는 JSON 문자열로 저장한다.
export async function createJob({ id, userId, inputImageUrl, styleId, colorId, options }) {
  const pool = await poolPromise;
  await pool
    .request()
    .input('id', sql.VarChar(50), id)
    .input('userId', sql.VarChar(50), userId ?? null)
    .input('inputImageUrl', sql.VarChar(500), inputImageUrl)
    .input('styleId', sql.VarChar(50), styleId)
    .input('colorId', sql.VarChar(50), colorId)
    .input('options', sql.NVarChar(sql.MAX), options ? JSON.stringify(options) : null)
    .query(`
      INSERT INTO InferenceJob (id, userId, inputImageUrl, styleId, colorId, options)
      VALUES (@id, @userId, @inputImageUrl, @styleId, @colorId, @options)
    `);
}

export async function getJob(id) {
  const pool = await poolPromise;
  const result = await pool
    .request()
    .input('id', sql.VarChar(50), id)
    .query('SELECT * FROM InferenceJob WHERE id = @id');
  return result.recordset[0] ?? null;
}

// ---------- 상태 전이 (워커에서 사용) ----------

// 처리 시작. 'queued' 일 때만 전이한다.
// 이미 processing(= 한 번 시작됐다가 끊긴 작업)이거나 done/failed 면 null 을 돌려준다.
// 재시도를 하지 않는 정책이라, 한 번 시작된 작업은 다시 시작하지 않는다.
export async function markProcessing(id) {
  const pool = await poolPromise;
  const result = await pool
    .request()
    .input('id', sql.VarChar(50), id)
    .query(`
      UPDATE InferenceJob
      SET status = 'processing', startedAt = SYSUTCDATETIME(), attempts = attempts + 1
      OUTPUT inserted.*
      WHERE id = @id AND status = 'queued'
    `);
  return result.recordset[0] ?? null;
}

// resultUrl: processHairTransform 이 돌려준 결과 사진의 기본 주소 (SAS 없음)
// historyId: 회원이면 만들어진 StyleHistory.id, 비회원이면 null
export async function markDone(id, resultUrl, historyId = null) {
  const pool = await poolPromise;
  await pool
    .request()
    .input('id', sql.VarChar(50), id)
    .input('resultUrl', sql.VarChar(500), resultUrl)
    .input('historyId', sql.VarChar(50), historyId)
    .query(`
      UPDATE InferenceJob
      SET status = 'done', resultUrl = @resultUrl, historyId = @historyId,
          finishedAt = SYSUTCDATETIME(), errorMessage = NULL
      WHERE id = @id
    `);
}

export async function markFailed(id, message) {
  const pool = await poolPromise;
  await pool
    .request()
    .input('id', sql.VarChar(50), id)
    .input('message', sql.NVarChar(500), String(message ?? '').slice(0, 500))
    .query(`
      UPDATE InferenceJob
      SET status = 'failed', errorMessage = @message, finishedAt = SYSUTCDATETIME()
      WHERE id = @id AND status <> 'done'
    `);
}

// ---------- 순번 / 예상 시간 ----------

// 순번 = 나보다 먼저 들어온 queued 작업 수 + 1
export async function getQueuePosition(job) {
  const pool = await poolPromise;
  const result = await pool
    .request()
    .input('createdAt', sql.DateTime2, job.createdAt)
    .input('id', sql.VarChar(50), job.id)
    .query(`
      SELECT COUNT(*) AS ahead FROM InferenceJob
      WHERE status = 'queued'
        AND (createdAt < @createdAt OR (createdAt = @createdAt AND id < @id))
    `);
  return result.recordset[0].ahead + 1;
}

// 최근 완료 작업의 평균 처리 시간(초). 기록이 없으면 null
export async function getAvgProcessSeconds(sampleSize = 20) {
  const pool = await poolPromise;
  const result = await pool
    .request()
    .input('n', sql.Int, sampleSize)
    .query(`
      SELECT AVG(CAST(DATEDIFF(SECOND, startedAt, finishedAt) AS FLOAT)) AS avgSec
      FROM (
        SELECT TOP (@n) startedAt, finishedAt FROM InferenceJob
        WHERE status = 'done' AND startedAt IS NOT NULL AND finishedAt IS NOT NULL
        ORDER BY finishedAt DESC
      ) t
    `);
  return result.recordset[0].avgSec ?? null;
}

// 예상 시간(초) ≈ (내 앞 작업 수 ÷ 동시 처리 수 + 1) × 평균 처리 시간
export function estimateEtaSeconds(position, avgSeconds) {
  const avg = avgSeconds ?? DEFAULT_PROCESS_SECONDS;
  const ahead = Math.max(position - 1, 0);
  return Math.ceil((ahead / WORKER_CONCURRENCY + 1) * avg);
}

// 상태 응답에 넣을 순번/예상 시간 계산 (queued 일 때만 의미 있음)
export async function getQueueInfo(job) {
  const [position, avg] = await Promise.all([getQueuePosition(job), getAvgProcessSeconds()]);
  return { position, etaSeconds: estimateEtaSeconds(position, avg) };
}

// ---------- 대기열 상한 ----------

export async function countQueued() {
  const pool = await poolPromise;
  const result = await pool.request().query(`SELECT COUNT(*) AS n FROM InferenceJob WHERE status = 'queued'`);
  return result.recordset[0].n;
}

// ---------- 정리 작업 (jobCleanup.js 에서 사용) ----------

// 오래 끝나지 않은 작업을 실패로 바꾼다.
//  - processing 인데 processingMinutes 넘게 지난 작업: 처리 도중 서버가 죽었거나 멈춘 경우
//  - queued 인데 queuedMinutes 넘게 지난 작업: 큐에 못 들어갔거나 메시지가 사라진 경우
//    (줄이 길어도 정상 대기가 이 시간 안에 끝나도록 충분히 크게 잡을 것)
// 바뀐 행 수를 돌려준다.
export async function failStaleJobs({ processingMinutes, queuedMinutes }) {
  const pool = await poolPromise;
  const result = await pool
    .request()
    .input('p', sql.Int, processingMinutes)
    .input('q', sql.Int, queuedMinutes)
    .input('message', sql.NVarChar(500), '처리 시간이 너무 오래 걸려 중단되었습니다. 다시 시도해 주세요.')
    .query(`
      UPDATE InferenceJob
      SET status = 'failed', errorMessage = @message, finishedAt = SYSUTCDATETIME()
      WHERE (status = 'processing' AND startedAt < DATEADD(MINUTE, -@p, SYSUTCDATETIME()))
         OR (status = 'queued' AND createdAt < DATEADD(MINUTE, -@q, SYSUTCDATETIME()))
    `);
  return result.rowsAffected[0];
}

// 끝난 지 hours 시간이 지난 작업 행을 지운다 (회원/비회원 공통).
// 회원의 히스토리(UserImage / StyleHistory)와 Blob 파일은 건드리지 않는다.
// 바뀐 행 수를 돌려준다.
export async function deleteExpiredJobs(hours) {
  const pool = await poolPromise;
  const result = await pool
    .request()
    .input('h', sql.Int, hours)
    .query(`
      DELETE FROM InferenceJob
      WHERE status IN ('done', 'failed')
        AND COALESCE(finishedAt, createdAt) < DATEADD(HOUR, -@h, SYSUTCDATETIME())
    `);
  return result.rowsAffected[0];
}