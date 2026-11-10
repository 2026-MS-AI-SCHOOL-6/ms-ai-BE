import fs from "fs/promises";
import path from "path";
import { fileURLToPath } from "url";
import { poolPromise, TABLES } from "../config/db.js";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

/**
 * 트렌드 JSON과 DB 마스터 테이블을 비교하여 TOP 10 데이터를 추출하는 비즈니스 로직
 */

// 트렌드명 끝의 "컷"을 떼서 "레이어드컷" → "레이어드"로 검색 (남는 글자가 2자 이상일 때만)
// 예: "숏컷"은 "숏"이 되면 너무 넓어지므로 그대로 둠
// ===== 매칭 헬퍼 =====
const normalize = (s) => String(s ?? "").replace(/\s+/g, "");

// 길이를 나타내는 접두어 ("롱레이어드"처럼 붙여 쓴 이름도 레이어드로 인식)
const LENGTH_PREFIXES = ["숏", "단발", "중단발", "미디엄", "미디움", "롱", "장발"];

// 끝의 "컷"을 떼서 표준형으로 만듦. 떼고 나서 2자 미만이면(예: 숏컷→숏) 원형 유지
const canon = (s) => {
    const n = normalize(s);
    const c = n.replace(/컷$/, "");
    return c.length >= 2 ? c : n;
};

// DB 이름을 단어 단위로 분리: "올백 / 슬릭백" → ["올백", "슬릭백"]
const tokenize = (name) =>
    String(name ?? "")
        .split(/[\s\/,()·]+/)
        .filter(Boolean)
        .map(canon);

function isMatch(dbName, trendName) {
    const key = canon(trendName);
    if (!key) return false;

    // 1) 공백 제거 후 전체 일치 ("슬릭 컷" ↔ "슬릭컷")
    if (canon(dbName) === key) return true;

    // 2) 단어 단위 일치: 단어가 키워드와 같거나, "길이 접두어 + 키워드"인 경우
    return tokenize(dbName).some(token =>
        token === key ||
        (token.endsWith(key) && LENGTH_PREFIXES.includes(token.slice(0, -key.length)))
    );
}

// ===== 메인 함수 =====
export async function fetchTrendTop10() {
    try {
        // 1. recommendations.json 읽기
        const jsonPath = path.resolve(__dirname, "../../naver-hair-trends/recommendations.json");
        const rawData = await fs.readFile(jsonPath, "utf-8");
        const trendData = JSON.parse(rawData);

        const popularStyles = trendData.popular_styles || [];
        const targetTrends = popularStyles.slice(0, 20).map(trend => ({
            originalName: trend.name,
            relative_interest: trend.relative_interest,
            growth_pct: trend.growth_pct,
            category: trend.category,
            group: trend.group
        }));

        if (targetTrends.length === 0) return [];

        // 2. 사용 가능한 HairStyle 전체 조회 (매칭은 JS에서 판단)
        const pool = await poolPromise;
        const result = await pool.request().query(`
            SELECT id, styleCategory, name, previewImage, isAvailable
            FROM ${TABLES.HAIR_STYLE}
            WHERE isAvailable = 1
        `);
        const dbStyles = result.recordset;

        // 3. 트렌드 순위 순서대로, 매칭되는 스타일을 모두 추가 (중복 제거, 최대 10개)
        const trendTop10 = [];
        const usedIds = new Set();

        for (const trend of targetTrends) {
            const matched = dbStyles.filter(row =>
                !usedIds.has(row.id) && isMatch(row.name, trend.originalName)
            );

            for (const row of matched) {
                usedIds.add(row.id);
                trendTop10.push({
                    id: row.id,
                    name: row.name,
                    styleCategory: row.styleCategory,
                    previewImage: row.previewImage,
                    // relative_interest: trend.relative_interest,
                    // growth_pct: trend.growth_pct,
                    // category: trend.category,
                    // group: trend.group
                });

                if (trendTop10.length >= 10) return trendTop10;
            }
        }

        return trendTop10;
    } catch (error) {
        console.error("🔥 trendService 에러 상세:", error.message);
        console.error("🔥 에러 스택:", error.stack);
        throw error;
    }
}