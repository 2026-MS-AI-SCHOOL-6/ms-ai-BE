import { poolPromise, sql, TABLES, withTransaction } from '../config/db.js';
import { deleteBlobsByUrl } from './azureBlobService.js';

const USERS = TABLES.USERS; // 'Users'

export class AccountDeletionError extends Error {
  constructor(status, code, message) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

// 회원 탈퇴: 이 회원의 DB 행과 Blob 사진을 모두 지운다.
// 가입되지 않은 회원이면 null, 지웠으면 { deleted, blobFailed } 를 돌려준다.
//
// 순서
//   1) 한 트랜잭션 안에서 사진 주소를 모으고, 자식 테이블부터 지운다
//      Feedback → StyleHistory → UserImage → InferenceJob → Users
//      (DB 의 연쇄 삭제 설정과 상관없이 동작하도록 직접 지운다)
//   2) 커밋한 뒤 Blob 을 지운다. Blob 삭제가 실패해도 DB 는 되돌리지 않고 로그만 남긴다.
//
// 변환 중(processing)인 작업이 있으면 409 로 막는다. 워커가 처리 도중에 결과 사진을 새로 올릴 수 있기 때문.
// 대기 중(queued)인 작업은 행을 지우면 워커가 메시지를 받아도 건너뛴다.
export async function deleteUserAccount(userId) {
  const result = await withTransaction(async (tx) => {
    const req = () => tx.request().input('userId', sql.VarChar(50), userId);

    const user = await req().query(`SELECT userId FROM ${USERS} WITH (UPDLOCK, HOLDLOCK) WHERE userId = @userId`);
    if (!user.recordset[0]) return null;

    // 작업 행을 잠가서, 확인한 뒤 지우기 전에 워커가 queued → processing 으로 바꾸지 못하게 한다
    const jobs = await req().query(`
      SELECT status FROM InferenceJob WITH (UPDLOCK, HOLDLOCK) WHERE userId = @userId
    `);
    if (jobs.recordset.some((j) => j.status === 'processing')) {
      throw new AccountDeletionError(409, 'JOB_IN_PROGRESS', '변환 중인 작업이 있습니다. 작업이 끝난 뒤 다시 시도해 주세요.');
    }

    const files = await req().query(`
      SELECT imageUrl AS url FROM UserImage WHERE userId = @userId
      UNION SELECT resultImageUrl FROM StyleHistory WHERE userId = @userId
      UNION SELECT referenceImageUrl FROM StyleHistory WHERE userId = @userId AND referenceImageUrl IS NOT NULL
      UNION SELECT inputImageUrl FROM InferenceJob WHERE userId = @userId
      UNION SELECT resultUrl FROM InferenceJob WHERE userId = @userId AND resultUrl IS NOT NULL
      -- 아직 히스토리가 되지 않은 작업의 레퍼런스 사진 (options JSON 에 저장)
      UNION SELECT JSON_VALUE(options, '$.referenceImageUrl') FROM InferenceJob
        WHERE userId = @userId AND JSON_VALUE(options, '$.referenceImageUrl') IS NOT NULL
    `);

    const feedback = await req().query(`
      DELETE FROM Feedback
      WHERE userId = @userId
         OR generationId IN (SELECT id FROM StyleHistory WHERE userId = @userId)
    `);
    const history = await req().query('DELETE FROM StyleHistory WHERE userId = @userId');
    const images = await req().query('DELETE FROM UserImage WHERE userId = @userId');
    const jobRows = await req().query('DELETE FROM InferenceJob WHERE userId = @userId');
    await req().query(`DELETE FROM ${USERS} WHERE userId = @userId`);

    return {
      urls: files.recordset.map((r) => r.url),
      deleted: {
        feedback: feedback.rowsAffected[0],
        history: history.rowsAffected[0],
        userImages: images.rowsAffected[0],
        jobs: jobRows.rowsAffected[0],
      },
    };
  });

  if (!result) return null;

  const { requested, failed } = await deleteBlobsByUrl(result.urls);
  if (failed.length) {
    console.error('회원 탈퇴: DB 는 지웠지만 Blob 일부를 지우지 못했습니다.', { userId, failed: failed.length });
  }
  return { deleted: { ...result.deleted, blobs: requested - failed.length }, blobFailed: failed.length };
}

export async function getUserById(userId) {
  const pool = await poolPromise;
  const result = await pool
    .request()
    .input('userId', sql.VarChar(50), userId)
    .query(`SELECT * FROM ${USERS} WHERE userId = @userId`);
  return result.recordset[0] || null;
}

// 로그인: 있으면 updatedAt 갱신, 없으면 회원가입(생성)
export async function findOrCreateUser(decoded) {
  const userId = decoded.uid;
  const pool = await poolPromise;

  const existing = await getUserById(userId);
  if (existing) {
    const result = await pool
      .request()
      .input('userId', sql.VarChar(50), userId)
      .query(`UPDATE ${USERS} SET updatedAt = GETDATE() OUTPUT INSERTED.* WHERE userId = @userId`);
    return { user: result.recordset[0], isNewUser: false };
  }

  const signInProvider = decoded.firebase?.sign_in_provider || ''; // 예: google.com
  const provider = signInProvider.replace('.com', '') || 'unknown'; // google.com -> google
  const providerId = decoded.firebase?.identities?.[signInProvider]?.[0] || userId;
  const email = decoded.email || '';
  const name = decoded.name || (decoded.email ? decoded.email.split('@')[0] : '사용자');

  try {
    const result = await pool
      .request()
      .input('userId', sql.VarChar(50), userId)
      .input('id', sql.VarChar(50), userId) // 내부 관리용 서브 ID: 우선 userId와 동일하게 저장
      .input('email', sql.VarChar(255), email.slice(0, 255))
      .input('name', sql.NVarChar(100), name.slice(0, 100))
      .input('provider', sql.VarChar(50), provider)
      .input('providerId', sql.VarChar(100), providerId.slice(0, 100))
      .query(`
        INSERT INTO ${USERS} (userId, id, email, name, provider, providerId)
        OUTPUT INSERTED.*
        VALUES (@userId, @id, @email, @name, @provider, @providerId)
      `);
    return { user: result.recordset[0], isNewUser: true };
  } catch (err) {
    // 동시에 두 번 로그인해서 이미 생성된 경우(PK 중복)에는 기존 사용자를 반환
    if (err.number === 2627 || err.number === 2601) {
      return { user: await getUserById(userId), isNewUser: false };
    }
    throw err;
  }
}
