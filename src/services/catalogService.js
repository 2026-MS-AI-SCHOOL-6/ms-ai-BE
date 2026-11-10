import { sql, poolPromise, TABLES } from '../config/db.js';
import { fetchTrendTop10}  from './trendService.js';

// 1. 사용 가능한 모든 헤어스타일 목록 조회
export async function getAllHairStyles(category) {
    try {
        // 1. category가 'trend'로 넘어온 경우: 트렌드 TOP 10 데이터 바로 반환
        if (category && category.trim().toLowerCase() === 'trend') {
            return await fetchTrendTop10();
        }

        const pool = await poolPromise;
        const request = pool.request();

        let query = `
            SELECT id, styleCategory, name, previewImage, isAvailable 
            FROM ${TABLES.HAIR_STYLE} 
            WHERE isAvailable = 1
        `;
   
        // 2. 카테고리가 존재하고 유효한 경우에만 명확하게 필터링
        if (category) {
            const cleanCategory = category.trim().toLowerCase();
            request.input('category', cleanCategory);
            query += ` AND LOWER(styleCategory) = @category`; // 소문자 기준으로 안전하게 비교
        }
             console.log(query)

        const result = await request.query(query);
        const hairStyles = result.recordset;

        // 3. 트렌드 TOP 10 데이터와 대조하여 isTrend(true/false) 플래그 마킹
        let trendTop10Ids = new Set();
        try {
            const trendList = await fetchTrendTop10();
            trendList.forEach(trend => trendTop10Ids.add(trend.id));
        } catch (trendError) {
            console.warn("⚠️ 트렌드 데이터 로드 실패 (isTrend 마킹 제외):", trendError.message);
        }

        const enrichedStyles = hairStyles.map(style => ({
            ...style,
            isTrend: trendTop10Ids.has(style.id)
        }));

        return enrichedStyles;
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