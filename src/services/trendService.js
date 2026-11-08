import fs from "fs/promises";
import path from "path";
import { fileURLToPath } from "url";
import { poolPromise, TABLES } from "../config/db.js";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

/**
 * 트렌드 JSON과 DB 마스터 테이블을 비교하여 TOP 10 데이터를 추출하는 비즈니스 로직
 */
export async function fetchTrendTop10() {
    try {
        // 1. recommendations.json 읽기 (최상단 루트 디렉토리 기준)
        const jsonPath = path.resolve(__dirname, "../../naver-hair-trends/recommendations.json");
        const rawData = await fs.readFile(jsonPath, "utf-8");
        const trendData = JSON.parse(rawData);

        const popularStyles = trendData.popular_styles || [];
        const targetTrends = popularStyles.slice(0, 20).map(trend => ({
            originalName: trend.name,
            cleanName: trend.name.replace(/\s+/g, ""),
            relative_interest: trend.relative_interest,
            growth_pct: trend.growth_pct,
            category: trend.category,
            group: trend.group
        }));

        if (targetTrends.length === 0) return [];

        // 2. Azure SQL에서 HairStyle 테이블 검색
        const pool = await poolPromise;
        const request = pool.request();

        const cleanNames = targetTrends.map(t => t.cleanName);
        const placeholders = cleanNames.map((_, index) => `@name${index}`);

        cleanNames.forEach((name, index) => {
            request.input(`name${index}`, name);
        });

        const query = `
            SELECT id, styleCategory, name, previewImage, isAvailable 
            FROM ${TABLES.HAIR_STYLE} 
            WHERE REPLACE(name, ' ', '') IN (${placeholders.join(", ")})
            AND isAvailable = 1
        `;

        const result = await request.query(query);
        const dbStyles = result.recordset;

        // 3. DB 결과 매핑 및 상위 10개 정렬
        const dbStyleMap = new Map();
        dbStyles.forEach(row => {
            const cleanDbName = row.name.replace(/\s+/g, "");
            dbStyleMap.set(cleanDbName, row);
        });

        const trendTop10 = [];
        for (const trend of targetTrends) {
            if (dbStyleMap.has(trend.cleanName)) {
                const dbInfo = dbStyleMap.get(trend.cleanName);

                trendTop10.push({
                    id: dbInfo.id,
                    name: dbInfo.name,
                    styleCategory: dbInfo.styleCategory,
                    previewImage: dbInfo.previewImage,
                    // relative_interest: trend.relative_interest,
                    // growth_pct: trend.growth_pct,
                    // category: trend.category,
                    // group: trend.group
                });
            }

            if (trendTop10.length >= 10) {
                break;
            }
        }

        return trendTop10;
    } catch (error) {
        // 이 부분을 이렇게 구체적으로 찍어보세요!
        console.error("🔥 trendService 에러 상세:", error.message);
        console.error("🔥 에러 스택:", error.stack);
        throw error;
    }
}