import fs from "fs/promises";
import path from "path";
import { fileURLToPath } from "url";
import { poolPromise, TABLES } from "../config/db.js";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

/**
 * 트렌드 JSON과 DB 마스터 테이블을 비교하여 TOP 10 데이터를 추출하는 비즈니스 로직
 * - 트렌드와 겹치는 스타일이 부족하면 기본 스타일로 채운다.
 */

// ===== 폴백 설정 =====
// 트렌드와 DB가 안 겹칠 때 채워 넣을 기본 스타일 (우선순위 순서)
const DEFAULT_TREND_STYLE_IDS = [
    "style_13", // 미디엄 레이어드
    "style_18", // 롱 레이어드 컷
    "style_28", // 리프 컷
    "style_23", // 댄디 컷
    // "style_??", // 다섯 번째 스타일 ID를 여기에 추가
];

// 트렌드 결과가 이 개수보다 적으면 기본 스타일로 채움
const TREND_MIN_COUNT = DEFAULT_TREND_STYLE_IDS.length;
const TREND_MAX_COUNT = 10;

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

// recommendations.json 읽기 (실패해도 던지지 않고 빈 배열 → 기본 스타일로 대체)
async function readTrendNames() {
    try {
        const jsonPath = path.resolve(__dirname, "../../naver-hair-trends/recommendations.json");
        const rawData = await fs.readFile(jsonPath, "utf-8");
        const trendData = JSON.parse(rawData);
        return (trendData.popular_styles || []).slice(0, 20).map(t => t.name);
    } catch (error) {
        console.warn("⚠️ 트렌드 JSON 읽기 실패, 기본 스타일 사용:", error.message);
        return [];
    }
}

const toResult = (row) => ({
    id: row.id,
    code: row.code,
    name: row.name,
    styleCategory: row.styleCategory,
    previewImage: row.previewImage,
});

// ===== 메인 함수 =====
export async function fetchTrendTop10() {
    try {
        // 1. 트렌드 이름 목록
        const trendNames = await readTrendNames();

        // 2. 사용 가능한 HairStyle 전체 조회 (매칭은 JS에서 판단)
        const pool = await poolPromise;
        const result = await pool.request().query(`
            SELECT id, code, styleCategory, name, previewImage, isAvailable
            FROM ${TABLES.HAIR_STYLE}
            WHERE isAvailable = 1
            ORDER BY sortOrder
        `);
        const dbStyles = result.recordset;

        // 3. 트렌드 순위 순서대로 매칭되는 스타일 추가 (중복 제거, 최대 10개)
        const trendTop10 = [];
        const usedIds = new Set();

        outer:
        for (const trendName of trendNames) {
            const matched = dbStyles.filter(row =>
                !usedIds.has(row.id) && isMatch(row.name, trendName)
            );

            for (const row of matched) {
                usedIds.add(row.id);
                trendTop10.push(toResult(row));
                if (trendTop10.length >= TREND_MAX_COUNT) break outer;
            }
        }

        // 4. 부족하면 기본 스타일로 채움 (DB에 없거나 비공개인 ID는 자동으로 빠짐)
        if (trendTop10.length < TREND_MIN_COUNT) {
            const byId = new Map(dbStyles.map(row => [row.id, row]));
            for (const id of DEFAULT_TREND_STYLE_IDS) {
                if (trendTop10.length >= TREND_MIN_COUNT) break;
                const row = byId.get(id);
                if (row && !usedIds.has(row.id)) {
                    usedIds.add(row.id);
                    trendTop10.push(toResult(row));
                }
            }
        }

        return trendTop10;
    } catch (error) {
        console.error("🔥 trendService 에러 상세:", error.message);
        console.error("🔥 에러 스택:", error.stack);
        throw error;
    }
}