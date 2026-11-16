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
        trustServerCertificate: false, // 연결할 DB 서버가 진짜 Azure SQL인지 확인한다
    },
    pool: {
        max: 10,
        min: 0,
        idleTimeoutMillis: 30000
    }
};

// 연결 풀 생성 및 내보내기
// (수정 이유) 아래 오류 리스너를 달기 위해 풀을 먼저 변수로 만든다.
const pool = new sql.ConnectionPool(sqlConfig);

// (수정 이유) mssql은 실행 중 연결 오류를 풀의 error 이벤트로 알리고, 받는 곳이 없으면 서버 전체가 꺼진다.
// 끊긴 연결은 풀이 버리고 다음 요청 때 새로 연결하므로, 서버를 끄지 않고 로그만 남긴다.
pool.on("error", (err) => {
    console.error("Azure SQL 연결 오류:", err.message);
});

// (수정 이유) 체이닝은 그대로 두고, .catch에서 다시 던진 실패는 server.js가 받아서 서버를 시작하지 않는다.
// 원래는 다시 던진 오류를 받는 곳이 없어 처리되지 않은 오류로 서버가 꺼졌고,
// 감싸던 try/catch는 promise 오류를 잡지 못해 아무 역할도 하지 않아서 삭제했다.
const poolPromise = pool
    .connect()
    .then(pool => {
        console.log("Connected to Azure SQL Database successfully.");
        return pool;
    })
    .catch(err => {
        console.error("Database Connection Failed! Bad Config: ", err);
        throw err;
    });

// 기존 컨테이너 이름을 SQL 테이블 이름 상수나 매핑 객체로 관리
export const TABLES = {
    USERS: "Users",
    USER_IMAGE: "UserImage",
    HAIR_STYLE: "HairStyle",
    HAIR_COLOR: "HairColor",
    HAIR_LENGTH: "HairLength",
    HAIR_CURL: "HairCurl",
    HAIR_STYLE_LENGTH: "HairStyleLength",
    HAIR_STYLE_LENGTH_CURL: "HairStyleLengthCurl",
    STYLE_HISTORY: "StyleHistory",
    FEEDBACK: "Feedback"
};

// 여러 DELETE 를 한 번에 처리할 때 사용. fn 이 끝나면 커밋하고, 오류가 나면 모두 되돌린다.
// fn 안에서는 tx.request() 로 쿼리를 만든다.
async function withTransaction(fn) {
    const pool = await poolPromise;
    const tx = new sql.Transaction(pool);
    await tx.begin();
    try {
        const result = await fn(tx);
        await tx.commit();
        return result;
    } catch (err) {
        // SQL 오류로 이미 중단된 트랜잭션이면 rollback 자체가 실패하므로 무시한다
        await tx.rollback().catch(() => {});
        throw err;
    }
}

export { sql, poolPromise, withTransaction };