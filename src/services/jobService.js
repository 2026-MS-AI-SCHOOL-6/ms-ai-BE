import { poolPromise, sql } from '../config/db.js';

// 워커가 동시에 처리하는 건수 (ML 이 동시에 받을 수 있는 건수와 맞출 것)
const WORKER_CONCURRENCY = Number(process.env.WORKER_CONCURRENCY) || 1;
// 아직 처리 기록이 없을 때 쓰는 기본 처리 시간(초)
const DEFAULT_PROCESS_SECONDS = Number(process.env.DEFAULT_PROCESS_SECONDS) || 30;

// ---------- 등록 / 조회 ----------

// options: ML 에 넘길 modelTag({ style, length, curl, color })를 담은 객체. DB 에는 JSON 문자열로 저장한다.
// (조합 검증과 modelTag 조회는 catalogService.resolveSelection 에서 한다)
export async function createJob({ id, userId, inputImageUrl, styleId, lengthId, curlId, colorId, options }) {
  const pool = await poolPromise;
  await pool
    .request()
    .input('id', sql.VarChar(50), id)
    .input('userId', sql.VarChar(50), userId ?? null)
    .input('inputImageUrl', sql.VarChar(500), inputImageUrl)
    .input('styleId', sql.VarChar(50), styleId)
    .input('lengthId', sql.VarChar(50), lengthId)
    .input('curlId', sql.VarChar(50), curlId)
    .input('colorId', sql.VarChar(50), colorId)
    .input('options', sql.NVarChar(sql.MAX), options ? JSON.stringify(options) : null)
    .query(`
      INSERT INTO InferenceJob (id, userId, inputImageUrl, styleId, lengthId, curlId, colorId, options)
      VALUES (@id, @userId, @inputImageUrl, @styleId, @lengthId, @curlId, @colorId, @options)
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

// 다음 재생성 번호 = 같은 원본 사진 + 같은 스타일/기장/컬/컬러 작업 중 가장 큰 regenIndex + 1 (없으면 0)
// COUNT 를 쓰지 않는 이유: 오래된 작업 행이 정리(jobCleanup)되면 개수가 줄어 예전 번호(= 같은 시드)가 다시 나온다.
// 재생성할 때 가리킨 이전 작업 행은 남아 있으므로 MAX 는 줄지 않는다. 상태와 상관없이 모두 본다.
// 레퍼런스 합성은 레퍼런스 사진까지 같아야 같은 묶음이다 (재생성은 이전 레퍼런스 사진 주소를 그대로 쓴다).
// 염색과 레퍼런스는 둘 다 style_00 이라 이걸로 나뉜다.
export async function nextRegenIndex({ inputImageUrl, referenceImageUrl = null, styleId, lengthId, curlId, colorId }) {
  const pool = await poolPromise;
  const result = await pool
    .request()
    .input('inputImageUrl', sql.VarChar(500), inputImageUrl)
    .input('referenceImageUrl', sql.NVarChar(500), referenceImageUrl ?? '')
    .input('styleId', sql.VarChar(50), styleId)
    .input('lengthId', sql.VarChar(50), lengthId)
    .input('curlId', sql.VarChar(50), curlId)
    .input('colorId', sql.VarChar(50), colorId)
    .query(`
      -- regenIndex 가 없는 예전 작업 행은 0번(첫 생성)으로 본다
      SELECT MAX(COALESCE(TRY_CAST(JSON_VALUE(options, '$.regenIndex') AS INT), 0)) AS maxIdx
      FROM InferenceJob
      WHERE inputImageUrl = @inputImageUrl
        AND styleId = @styleId AND lengthId = @lengthId
        AND curlId = @curlId AND colorId = @colorId
        AND ISNULL(JSON_VALUE(options, '$.referenceImageUrl'), '') = @referenceImageUrl
    `);
  const maxIdx = result.recordset[0].maxIdx;
  return maxIdx === null || maxIdx === undefined ? 0 : maxIdx + 1;
}

// 회원 히스토리가 쓰는 원본 사진 행(UserImage.id). 없으면 null
// 재생성 작업이 같은 UserImage 를 쓰게 해서, 히스토리 하나를 지울 때 공유 중인 원본이 지워지지 않게 한다.
export async function getUserImageIdByHistory(userId, historyId) {
  const pool = await poolPromise;
  const result = await pool
    .request()
    .input('userId', sql.VarChar(50), userId)
    .input('historyId', sql.VarChar(50), historyId)
    .query(`
      SELECT sh.userImageId
      FROM StyleHistory sh
      JOIN UserImage ui ON ui.userId = sh.userId AND ui.id = sh.userImageId
      WHERE sh.userId = @userId AND sh.id = @historyId
    `);
  return result.recordset[0]?.userImageId ?? null;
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