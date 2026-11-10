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
            SELECT id, styleCategory, name, previewImage, isAvailable
            FROM ${TABLES.HAIR_STYLE}
            WHERE isAvailable = 1
        `;

        if (hasSearch) {
            // 2. 검색어가 있으면 카테고리를 무시하고 전체에서 이름 검색
            request.input('search', `%${escapeLike(cleanSearch)}%`);
            query += ` AND REPLACE(name, ' ', '') LIKE @search ESCAPE '\\'`;
        } else if (cleanCategory && cleanCategory !== 'all') {
            // 3. 검색어가 없고 카테고리가 있으면 해당 카테고리만 (없거나 'all'이면 전체)
            request.input('category', cleanCategory);
            query += ` AND LOWER(styleCategory) = @category`;
        }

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
      .query(`SELECT * FROM ${TABLES.HAIR_COLOR} WHERE isAvailable = 1`);
    
    return result.recordset;
  } catch (error) {
    throw new Error(`헤어컬러 목록 조회 실패: ${error.message}`);
  }
}