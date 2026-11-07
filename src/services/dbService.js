import { sql, poolPromise, TABLES } from '../config/db.js'; // 경로에 맞게 조정

export async function saveUserImageToDB(userImageData) {
  try {
    const pool = await poolPromise; 

    await pool.request()
      .input('id', sql.VarChar, userImageData.id)
      .input('userId', sql.VarChar, userImageData.userId)
      .input('imageUrl', sql.VarChar, userImageData.imageUrl)
      .input('createdAt', sql.DateTime, new Date(userImageData.createdAt))
      .query(`
        INSERT INTO ${TABLES.USER_IMAGE} (Id, UserId, ImageUrl, CreatedAt)
        VALUES (@id, @userId, @imageUrl, @createdAt)
      `);
      
    console.log('UserImage 테이블 저장 완료!');
  } catch (error) {
    console.error('UserImage 저장 실패:', error);
    throw error;
  }
}