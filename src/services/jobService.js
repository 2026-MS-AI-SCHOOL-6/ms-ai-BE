import { poolPromise, sql } from '../config/db.js';

// 워커가 동시에 처리하는 건수 (ML이 동시에 받을 수 있는 건수와 맞출 것)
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

export async function createJob({ id, userId, inputBlobPath, styleId, colorId }) {
  const pool = await poolPromise;
  await pool
    .request()
    .input('id', sql.VarChar(50), id)
    .input('userId', sql.VarChar(50), userId ?? null)
    .input('inputBlobPath', sql.VarChar(500), inputBlobPath)
    .input('styleId', sql.VarChar(50), styleId)
    .input('colorId', sql.VarChar(50), colorId)
    .query(`
      INSERT INTO InferenceJob (id, userId, inputBlobPath, styleId, colorId)
      VALUES (@id, @userId, @inputBlobPath, @styleId, @colorId)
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

// 처리 시작. queued/processing 일 때만 전이하고 시도 횟수를 올린다.
// 이미 done/failed 면 null (중복 처리 방지: 호출한 쪽은 메시지만 complete 하고 끝낸다)
export async function markProcessing(id) {
  const pool = await poolPromise;
  const result = await pool
    .request()
    .input('id', sql.VarChar(50), id)
    .query(`
      UPDATE InferenceJob
      SET status = 'processing', startedAt = SYSUTCDATETIME(), attempts = attempts + 1
      OUTPUT inserted.*
      WHERE id = @id AND status IN ('queued', 'processing')
    `);
  return result.recordset[0] ?? null;
}

export async function markDone(id, outputBlobPath) {
  const pool = await poolPromise;
  await pool
    .request()
    .input('id', sql.VarChar(50), id)
    .input('outputBlobPath', sql.VarChar(500), outputBlobPath)
    .query(`
      UPDATE InferenceJob
      SET status = 'done', outputBlobPath = @outputBlobPath, finishedAt = SYSUTCDATETIME(), errorMessage = NULL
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

// ---------- 대기열 상한 / 정리 작업 ----------

export async function countQueued() {
  const pool = await poolPromise;
  const result = await pool.request().query(`SELECT COUNT(*) AS n FROM InferenceJob WHERE status = 'queued'`);
  return result.recordset[0].n;
}

// 큐에 안 들어간 채 오래 남은 queued 작업 (등록 도중 서버가 죽은 경우 등)
export async function listStaleQueued(olderThanMinutes) {
  const pool = await poolPromise;
  const result = await pool
    .request()
    .input('m', sql.Int, olderThanMinutes)
    .query(`
      SELECT id FROM InferenceJob
      WHERE status = 'queued' AND createdAt < DATEADD(MINUTE, -@m, SYSUTCDATETIME())
    `);
  return result.recordset.map((r) => r.id);
}

// ---------- 회원 이력 연동 ----------

// 회원 작업이 끝나면 UserImage / StyleHistory 에 기록한다. 비회원이면 아무것도 안 한다.
// StyleHistory.id = jobId 라서 같은 작업이 두 번 처리돼도 중복 기록되지 않는다.
export async function saveHistoryForJob(job, inputUrl, resultUrl) {
  if (!job.userId) return;
  const pool = await poolPromise;
  const userImageId = `img_${job.id}`;
  // 기존 이력 ID 모양(hist_<시간>_<난수 7자리>)과 같게 만든다
  const historyId = `hist_${Date.now()}_${Math.random().toString(36).substring(2, 9)}`;
  await pool
    .request()
    .input('id', sql.VarChar(50), historyId)
    .input('userImageId', sql.VarChar(50), userImageId)
    .input('userId', sql.VarChar(50), job.userId)
    .input('styleId', sql.VarChar(50), job.styleId)
    .input('colorId', sql.VarChar(50), job.colorId)
    .input('inputUrl', sql.VarChar(500), inputUrl)
    .input('resultUrl', sql.VarChar(500), resultUrl)
    .query(`
      IF NOT EXISTS (SELECT 1 FROM UserImage WHERE id = @userImageId)
        INSERT INTO UserImage (id, userId, imageUrl) VALUES (@userImageId, @userId, @inputUrl);
      IF NOT EXISTS (SELECT 1 FROM StyleHistory WHERE userImageId = @userImageId)
        INSERT INTO StyleHistory (id, userId, userImageId, styleId, colorId, resultImageUrl, status, createdAt)
        VALUES (@id, @userId, @userImageId, @styleId, @colorId, @resultUrl, 'completed', SYSUTCDATETIME());
    `);
}