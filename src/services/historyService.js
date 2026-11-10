import { poolPromise, sql } from '../config/db.js';
import { toResultReadUrl, toUserReadUrl } from './azureBlobService.js';

// 목록/상세에서 공통으로 쓰는 SELECT 부분
const SELECT_HISTORY = `
  SELECT sh.id, sh.status, sh.createdAt, sh.resultImageUrl,
         ui.imageUrl AS originalImageUrl,
         hs.id AS styleId, hs.name AS styleName,
         hc.id AS colorId, hc.name AS colorName, hc.hexCode
  FROM StyleHistory sh
  JOIN HairStyle hs ON hs.id = sh.styleId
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
    style: { id: row.styleId, name: row.styleName },
    color: { id: row.colorId, name: row.colorName, hexCode: row.hexCode },
  };
}

// 결과/원본 이미지 URL을 모두 SAS URL로 교체 (실패해도 목록 전체가 깨지지 않게 방어)
async function withSasUrls(item) {
  try {
    const [resultImageUrl, originalImageUrl] = await Promise.all([
      toResultReadUrl(item.resultImageUrl, SAS_MINUTES),
      toUserReadUrl(item.originalImageUrl, SAS_MINUTES),
    ]);
    return { ...item, resultImageUrl, originalImageUrl };
  } catch (error) {
    console.error('SAS URL 생성 실패:', { id: item.id, message: error.message });
    return { ...item, resultImageUrl: null, originalImageUrl: null };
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
// (Feedback은 DB의 ON DELETE CASCADE 로 함께 삭제됨)
export async function deleteHistory(userId, historyId) {
  const pool = await poolPromise;
  const result = await pool
    .request()
    .input('userId', sql.VarChar(50), userId)
    .input('id', sql.VarChar(50), historyId)
    .query('DELETE FROM StyleHistory WHERE userId = @userId AND id = @id');

  return result.rowsAffected[0] > 0;
}