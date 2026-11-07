import sql from "mssql";
import dotenv from "dotenv";
dotenv.config();

// Azure SQL 연결 설정 (tedious 드라이버 기반)
const sqlConfig = {
    server: process.env.AZURE_SQL_SERVER,
    database: process.env.AZURE_SQL_DATABASE,
    user: process.env.AZURE_SQL_USER,
    password: process.env.AZURE_SQL_PASSWORD,
    options: {
        encrypt: true, // Azure SQL은 암호화 연결(SSL)이 필수입니다.
        trustServerCertificate: true, // 개발 환경에 따라 true로 설정할 수도 있습니다.
    },
    pool: {
        max: 10,
        min: 0,
        idleTimeoutMillis: 30000
    }
};

// 연결 풀 생성 및 내보내기
let poolPromise;

try {
    poolPromise = new sql.ConnectionPool(sqlConfig)
        .connect()
        .then(pool => {
            console.log("Connected to Azure SQL Database successfully.");
            return pool;
        })
        .catch(err => {
            console.error("Database Connection Failed! Bad Config: ", err);
            throw err;
        });
} catch (err) {
    throw new Error(`Azure SQL 설정 중 오류가 발생했습니다: ${err.message}`);
}

// 기존 컨테이너 이름을 SQL 테이블 이름 상수나 매핑 객체로 관리
export const TABLES = {
    USERS: "Users",
    USER_IMAGE: "UserImage",
    HAIR_STYLE: "HairStyle",
    HAIR_COLOR: "HairColor",
    STYLE_HISTORY: "StyleHistory",
    FEEDBACK: "Feedback"
};

export { sql, poolPromise };