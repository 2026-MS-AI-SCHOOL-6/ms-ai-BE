import { poolPromise, sql, TABLES } from '../config/db.js';

const USERS = TABLES.USERS; // 'Users'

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
