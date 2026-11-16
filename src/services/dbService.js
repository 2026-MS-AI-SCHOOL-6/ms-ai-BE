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

export async function saveStyleHistoryToDB(styleHistoryData) {
  try {
    const pool = await poolPromise; 

    await pool.request()
      .input('id', sql.VarChar, styleHistoryData.id)
      .input('userId', sql.VarChar, styleHistoryData.userId)
      .input('userImageId', sql.VarChar, styleHistoryData.userImageId)
      .input('styleId', sql.VarChar, styleHistoryData.styleId)
      .input('lengthId', sql.VarChar, styleHistoryData.lengthId)
      .input('curlId', sql.VarChar, styleHistoryData.curlId)
      .input('colorId', sql.VarChar, styleHistoryData.colorId)
      .input('resultImageUrl', sql.VarChar, styleHistoryData.resultImageUrl)
      // 레퍼런스 합성일 때만 값이 있다 (원하는 머리 사진 주소). 그 외에는 NULL
      .input('referenceImageUrl', sql.VarChar(500), styleHistoryData.referenceImageUrl ?? null)
      .input('status', sql.VarChar, styleHistoryData.status)
      .input('createdAt', sql.DateTime, new Date(styleHistoryData.createdAt))
      .query(`
        INSERT INTO ${TABLES.STYLE_HISTORY} (Id, UserId, UserImageId, StyleId, LengthId, CurlId, ColorId, ResultImageUrl, ReferenceImageUrl, Status, CreatedAt)
        VALUES (@id, @userId, @userImageId, @styleId, @lengthId, @curlId, @colorId, @resultImageUrl, @referenceImageUrl, @status, @createdAt)
      `);
      
    console.log('StyleHistory 테이블 저장 완료!');
  } catch (error) {
    console.error('StyleHistory 저장 실패:', error);
    throw error;
  }
}