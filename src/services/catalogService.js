import { sql, poolPromise, TABLES } from '../config/db.js';
import { fetchTrendTop10}  from './trendService.js';

// 1. 사용 가능한 모든 헤어스타일 목록 조회
// LIKE 와일드카드(%, _, [)를 일반 문자로 취급하도록 이스케이프
const escapeLike = (s) => s.replace(/[\\%_\[]/g, '\\$&');

export async function getAllHairStyles(category, search) {
    try {
        const cleanCategory = String(category ?? '').trim().toLowerCase();
        // 공백 제거 + 길이 제한 (띄어쓰기가 달라도 검색되도록)
        const cleanSearch = String(search ?? '').replace(/\s+/g, '').slice(0, 50);
        const hasSearch = cleanSearch.length > 0;

        // 1. 검색어가 없고 category가 'trend'면 트렌드 TOP 10 바로 반환
        if (!hasSearch && cleanCategory === 'trend') {
            return await fetchTrendTop10();
        }

        const pool = await poolPromise;
        const request = pool.request();

        let query = `
            SELECT id, code, styleCategory, name, previewImage, isAvailable
            FROM ${TABLES.HAIR_STYLE}
            WHERE isAvailable = 1
        `;

        if (hasSearch) {
            // 2. 검색어가 있으면 이름 검색 (기장 카테고리가 같이 오면 아래 3번 조건도 함께 적용)
            request.input('search', `%${escapeLike(cleanSearch)}%`);
            query += ` AND REPLACE(name, ' ', '') LIKE @search ESCAPE '\\'`;
        }

        if (cleanCategory && cleanCategory !== 'all' && cleanCategory !== 'trend') {
            // 3. 기장 카테고리가 있으면 그 기장(HairLength.id)을 고를 수 있는 스타일만 (없거나 'all'이면 전체)
            //    styleCategory(cut/perm)가 아니라 HairStyleLength 기준으로 거른다
            //    'trend' + 검색어는 기장 필터 없이 전체에서 검색한다
            request.input('lengthId', sql.VarChar(50), cleanCategory.toUpperCase());
            query += `
              AND EXISTS (
                SELECT 1
                FROM ${TABLES.HAIR_STYLE_LENGTH} sl
                JOIN ${TABLES.HAIR_LENGTH} hl ON hl.id = sl.lengthId AND hl.isAvailable = 1
                WHERE sl.styleId = ${TABLES.HAIR_STYLE}.id
                  AND sl.lengthId = @lengthId
                  AND sl.isAvailable = 1
              )`;
        }

        query += ' ORDER BY sortOrder';

        const result = await request.query(query);
        const hairStyles = result.recordset;

        // 4. 트렌드 TOP 10과 대조해서 isTrend 마킹
        let trendTop10Ids = new Set();
        try {
            const trendList = await fetchTrendTop10();
            trendList.forEach(trend => trendTop10Ids.add(trend.id));
        } catch (trendError) {
            console.warn("⚠️ 트렌드 데이터 로드 실패 (isTrend 마킹 제외):", trendError.message);
        }

        return hairStyles.map(style => ({
            ...style,
            isTrend: trendTop10Ids.has(style.id)
        }));
    } catch (error) {
        throw new Error(`헤어스타일 목록 조회 실패: ${error.message}`);
    }
}

// 2. 사용 가능한 모든 헤어컬러 목록 조회
export async function getAllHairColors() {
  try {
    const pool = await poolPromise;
    const result = await pool.request()
      .query(`SELECT * FROM ${TABLES.HAIR_COLOR} WHERE isAvailable = 1 ORDER BY sortOrder`);
    
    return result.recordset;
  } catch (error) {
    throw new Error(`헤어컬러 목록 조회 실패: ${error.message}`);
  }
}

// 2-1. 사용 가능한 모든 기장 목록 조회 (GET /api/styles?category= 와 options 의 lengthId 로 쓰는 값)
export async function getAllHairLengths() {
  try {
    const pool = await poolPromise;
    const result = await pool.request()
      .query(`
        SELECT id, name, description
        FROM ${TABLES.HAIR_LENGTH}
        WHERE isAvailable = 1
        ORDER BY sortOrder
      `);
    return result.recordset;
  } catch (error) {
    throw new Error(`기장 목록 조회 실패: ${error.message}`);
  }
}

// 3. 이미 고른 스타일 + 기장 조합에서 고를 수 있는 컬 목록
//    스타일이 없거나 비활성이면 null
//    기장이 이 스타일에 없거나 비활성이면 curls 가 빈 배열
export async function getStyleOptions(styleId, lengthId) {
  const pool = await poolPromise;
  const result = await pool.request()
    .input('styleId', sql.VarChar(50), styleId)
    .input('lengthId', sql.VarChar(50), lengthId)
    .query(`
      SELECT hs.id AS styleId, hc.id AS curlId, hc.name AS curlName
      FROM ${TABLES.HAIR_STYLE} hs
      LEFT JOIN ${TABLES.HAIR_STYLE_LENGTH} sl
        ON sl.styleId = hs.id AND sl.lengthId = @lengthId AND sl.isAvailable = 1
      LEFT JOIN ${TABLES.HAIR_LENGTH} hl
        ON hl.id = sl.lengthId AND hl.isAvailable = 1
      LEFT JOIN ${TABLES.HAIR_STYLE_LENGTH_CURL} slc
        ON slc.styleId = sl.styleId AND slc.lengthId = hl.id AND slc.isAvailable = 1
      LEFT JOIN ${TABLES.HAIR_CURL} hc
        ON hc.id = slc.curlId AND hc.isAvailable = 1
      WHERE hs.id = @styleId AND hs.isAvailable = 1
      ORDER BY hc.sortOrder
    `);
  if (!result.recordset.length) return null;

  const curls = result.recordset
    .filter(row => row.curlId)
    .map(row => ({ id: row.curlId, name: row.curlName }));
  return { styleId, lengthId, curls };
}

// 4. 합성 요청의 스타일/기장/컬/컬러 조합을 검증하고, ML 에 넘길 modelTag 를 찾는다.
//    조합이 HairStyleLengthCurl 에 없거나 하나라도 비활성이면 null
//    돌려주는 값: { style, length, curl, color } (InferenceJob.options 에 그대로 저장)
export async function resolveSelection({ styleId, lengthId, curlId, colorId }) {
  const pool = await poolPromise;
  const result = await pool.request()
    .input('styleId', sql.VarChar(50), styleId)
    .input('lengthId', sql.VarChar(50), lengthId)
    .input('curlId', sql.VarChar(50), curlId)
    .input('colorId', sql.VarChar(50), colorId)
    .query(`
      SELECT hs.modelTag AS style, hl.modelTag AS length, hc.modelTag AS curl, col.modelTag AS color
      FROM ${TABLES.HAIR_STYLE_LENGTH_CURL} slc
      JOIN ${TABLES.HAIR_STYLE_LENGTH} sl ON sl.styleId = slc.styleId AND sl.lengthId = slc.lengthId
      JOIN ${TABLES.HAIR_STYLE} hs ON hs.id = slc.styleId
      JOIN ${TABLES.HAIR_LENGTH} hl ON hl.id = slc.lengthId
      JOIN ${TABLES.HAIR_CURL} hc ON hc.id = slc.curlId
      JOIN ${TABLES.HAIR_COLOR} col ON col.id = @colorId
      WHERE slc.styleId = @styleId AND slc.lengthId = @lengthId AND slc.curlId = @curlId
        AND slc.isAvailable = 1 AND sl.isAvailable = 1
        AND hs.isAvailable = 1 AND hl.isAvailable = 1 AND hc.isAvailable = 1 AND col.isAvailable = 1
    `);
  return result.recordset[0] ?? null;
}
