import { poolPromise, sql, withTransaction } from '../config/db.js';
import { toResultReadUrl, toUserReadUrl, deleteBlobsByUrl } from './azureBlobService.js';

// 목록/상세에서 공통으로 쓰는 SELECT 부분
const SELECT_HISTORY = `
  SELECT sh.id, sh.status, sh.createdAt, sh.resultImageUrl, sh.referenceImageUrl,
         ui.imageUrl AS originalImageUrl,
         hs.id AS styleId, hs.name AS styleName,
         hl.id AS lengthId, hl.name AS lengthName,
         hcu.id AS curlId, hcu.name AS curlName,
         hc.id AS colorId, hc.name AS colorName, hc.hexCode
  FROM StyleHistory sh
  JOIN HairStyle hs ON hs.id = sh.styleId
  JOIN HairLength hl ON hl.id = sh.lengthId
  JOIN HairCurl hcu ON hcu.id = sh.curlId
  JOIN HairColor hc ON hc.id = sh.colorId
  LEFT JOIN UserImage ui ON ui.userId = sh.userId AND ui.id = sh.userImageId
`;

const SAS_MINUTES = 30; // 히스토리 화면을 오래 열어 둘 수 있어서 넉넉하게

function toItem(row) {
  return {
    id: row.id,
    status: row.status,
    createdAt: row.createdAt,
    resultImageUrl: row.resultImageUrl,
    originalImageUrl: row.originalImageUrl,
    referenceImageUrl: row.referenceImageUrl ?? null, // 레퍼런스 합성일 때만 값이 있다
    style: { id: row.styleId, name: row.styleName },
    length: { id: row.lengthId, name: row.lengthName },
    curl: { id: row.curlId, name: row.curlName },
    color: { id: row.colorId, name: row.colorName, hexCode: row.hexCode },
  };
}

// 결과/원본/레퍼런스 이미지 URL을 모두 SAS URL로 교체 (실패해도 목록 전체가 깨지지 않게 방어)
async function withSasUrls(item) {
  try {
    const [resultImageUrl, originalImageUrl, referenceImageUrl] = await Promise.all([
      toResultReadUrl(item.resultImageUrl, SAS_MINUTES),
      toUserReadUrl(item.originalImageUrl, SAS_MINUTES),
      toUserReadUrl(item.referenceImageUrl, SAS_MINUTES), // 원본과 같은 컨테이너, 없으면 null
    ]);
    return { ...item, resultImageUrl, originalImageUrl, referenceImageUrl };
  } catch (error) {
    console.error('SAS URL 생성 실패:', { id: item.id, message: error.message });
    return { ...item, resultImageUrl: null, originalImageUrl: null, referenceImageUrl: null };
  }
}

// 내 히스토리 목록 (최신순). includeFailed=false면 completed만 반환
export async function listHistory(userId, { page, limit, includeFailed }) {
  const pool = await poolPromise;
  const statusFilter = includeFailed ? '' : "AND sh.status = 'completed'";

  const countResult = await pool
    .request()
    .input('userId', sql.VarChar(50), userId)
    .query(`SELECT COUNT(*) AS total FROM StyleHistory sh WHERE sh.userId = @userId ${statusFilter}`);

  const listResult = await pool
    .request()
    .input('userId', sql.VarChar(50), userId)
    .input('offset', sql.Int, (page - 1) * limit)
    .input('limit', sql.Int, limit)
    .query(`
      ${SELECT_HISTORY}
      WHERE sh.userId = @userId ${statusFilter}
      ORDER BY sh.createdAt DESC, sh.id DESC
      OFFSET @offset ROWS FETCH NEXT @limit ROWS ONLY
    `);

  const items = await Promise.all(
    listResult.recordset.map(row => withSasUrls(toItem(row)))
  );

  return {
    items,
    page,
    limit,
    total: countResult.recordset[0].total,
  };
}

// 내 히스토리 한 건. 없거나 남의 기록이면 null
export async function getHistoryById(userId, historyId) {
  const pool = await poolPromise;
  const result = await pool
    .request()
    .input('userId', sql.VarChar(50), userId)
    .input('id', sql.VarChar(50), historyId)
    .query(`
      ${SELECT_HISTORY}
      WHERE sh.userId = @userId AND sh.id = @id
    `);

  const row = result.recordset[0];
  return row ? withSasUrls(toItem(row)) : null;
}

// 내 히스토리 한 건 삭제. 지워졌으면 true, 없거나 남의 기록이면 false
// 함께 지우는 것:
//   - Feedback: 이 히스토리에 달린 피드백 (DB 에 연쇄 삭제가 있든 없든 직접 지운다)
//   - UserImage: 이 히스토리의 원본 사진 행 (다른 히스토리가 같은 원본을 쓰고 있으면 남긴다)
//   - InferenceJob: 같은 사진을 가리키는 끝난 작업 행 (지운 사진 주소가 남지 않게)
//   - Blob: 결과 사진, 그리고 UserImage 행을 지웠다면 원본 사진,
//           레퍼런스 사진은 같은 사진을 쓰는 다른 히스토리(재생성)가 없을 때만
// DB 는 한 트랜잭션으로 지우고, 커밋이 끝난 뒤에 Blob 을 지운다.
// (Blob 을 먼저 지웠다가 DB 가 실패하면 사진 없는 히스토리가 남기 때문)
export async function deleteHistory(userId, historyId) {
  const files = await withTransaction(async (tx) => {
    const req = () => tx.request()
      .input('userId', sql.VarChar(50), userId)
      .input('id', sql.VarChar(50), historyId);

    const found = await req().query(`
      SELECT sh.resultImageUrl, sh.referenceImageUrl, sh.userImageId, ui.imageUrl
      FROM StyleHistory sh WITH (UPDLOCK, HOLDLOCK)
      LEFT JOIN UserImage ui ON ui.userId = sh.userId AND ui.id = sh.userImageId
      WHERE sh.userId = @userId AND sh.id = @id
    `);
    const row = found.recordset[0];
    if (!row) return null;

    await req().query('DELETE FROM Feedback WHERE generationId = @id');
    await req().query('DELETE FROM StyleHistory WHERE userId = @userId AND id = @id');

    let originalImageUrl = null;
    if (row.userImageId) {
      const removed = await req()
        .input('userImageId', sql.VarChar(50), row.userImageId)
        .query(`
          DELETE FROM UserImage
          WHERE userId = @userId AND id = @userImageId
            AND NOT EXISTS (
              SELECT 1 FROM StyleHistory WHERE userId = @userId AND userImageId = @userImageId
            )
        `);
      if (removed.rowsAffected[0] > 0) originalImageUrl = row.imageUrl;
    }

    // 레퍼런스 사진: 재생성 히스토리들이 같은 주소를 함께 쓰므로, 남은 히스토리가 없을 때만 지운다
    let referenceImageUrl = null;
    if (row.referenceImageUrl) {
      const shared = await req()
        .input('referenceImageUrl', sql.VarChar(500), row.referenceImageUrl)
        .query(`
          SELECT TOP 1 1 AS n FROM StyleHistory
          WHERE userId = @userId AND referenceImageUrl = @referenceImageUrl
        `);
      if (!shared.recordset.length) referenceImageUrl = row.referenceImageUrl;
    }

    await req()
      .input('resultUrl', sql.VarChar(500), row.resultImageUrl)
      .input('inputUrl', sql.VarChar(500), originalImageUrl)
      .query(`
        DELETE FROM InferenceJob
        WHERE userId = @userId AND status IN ('done', 'failed')
          AND (resultUrl = @resultUrl OR inputImageUrl = @inputUrl)
      `);

    return [row.resultImageUrl, originalImageUrl, referenceImageUrl];
  });

  if (!files) return false;

  const { failed } = await deleteBlobsByUrl(files);
  if (failed.length) {
    console.error('히스토리 삭제: DB 는 지웠지만 Blob 일부를 지우지 못했습니다.', { historyId, failed: failed.length });
  }
  return true;
}
// ---- 비회원 결과 삭제 ----
// 비회원 작업(userId 가 NULL)은 jobId 를 아는 사람만 결과를 볼 수 있으므로, jobId 로 삭제를 허용한다.
// 결과: 'deleted' | 'not_found'(없거나 회원 작업) | 'in_progress'(아직 처리 중)
// 결과 사진(Blob)만 지운다. 원본 사진은 같은 사진으로 재생성한 다른 작업이 함께 쓰므로 남겨 두고
// guest/ 수명 주기 규칙이 지운다. InferenceJob 행은 그대로 두고 jobCleanup 이 기한이 지나면 지운다.
export async function deleteGuestJob(jobId) {
  const pool = await poolPromise;
  const found = await pool.request()
    .input('id', sql.VarChar(50), jobId)
    .query(`
      SELECT status, resultUrl
      FROM InferenceJob
      WHERE id = @id AND userId IS NULL
    `);
  const row = found.recordset[0];
  if (!row) return 'not_found';
  // 처리 중에 지우면 워커가 결과를 나중에 올려 사진이 남을 수 있다
  if (row.status !== 'done' && row.status !== 'failed') return 'in_progress';

  // 혹시 모를 잘못된 주소로 회원 사진을 지우지 않게 guest/ 아래 파일만 지운다
  const guestUrls = [row.resultUrl].filter(isGuestBlobUrl);
  const { failed } = await deleteBlobsByUrl(guestUrls);
  if (failed.length) {
    console.error('비회원 결과 삭제: Blob 일부를 지우지 못했습니다.', { jobId, failed: failed.length });
    throw new Error('Blob 삭제 실패');
  }
  return 'deleted';
}

// https://<account>.blob.core.windows.net/<container>/guest/... 형태인지
function isGuestBlobUrl(url) {
  try {
    return new URL(url).pathname.split('/').filter(Boolean)[1] === 'guest';
  } catch {
    return false;
  }
}
