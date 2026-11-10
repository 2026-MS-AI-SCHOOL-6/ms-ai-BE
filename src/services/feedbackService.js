import { randomUUID } from 'crypto';
import { poolPromise, sql } from '../config/db.js';

export class FeedbackError extends Error {
  constructor(status, code, message) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

// 피드백 등록: 내 히스토리 + 완료된 건만 가능, 한 건당 1개
export async function createFeedback(userId, { generationId, rating, comment }) {
  const pool = await poolPromise;

  // 1) 내 히스토리인지 / 완료된 변환인지 확인 (남의 기록이면 존재 여부도 노출하지 않음)
  const history = await pool
    .request()
    .input('userId', sql.VarChar(50), userId)
    .input('generationId', sql.VarChar(50), generationId)
    .query('SELECT status FROM StyleHistory WHERE userId = @userId AND id = @generationId');

  const row = history.recordset[0];
  if (!row) throw new FeedbackError(404, 'HISTORY_NOT_FOUND', '해당 변환 기록을 찾을 수 없습니다.');
  if (row.status !== 'completed') {
    throw new FeedbackError(400, 'HISTORY_NOT_COMPLETED', '완료된 변환에만 피드백을 남길 수 있습니다.');
  }

  // 2) 저장 (동시 요청으로 중복이 들어오면 유니크 인덱스가 막음)
  const id = `feed_${randomUUID()}`; // 'feed_' + 36자 = 41자 (VARCHAR(50) 이내)
  try {
    const result = await pool
      .request()
      .input('id', sql.VarChar(50), id)
      .input('userId', sql.VarChar(50), userId)
      .input('generationId', sql.VarChar(50), generationId)
      .input('rating', sql.Int, rating)
      .input('comment', sql.NVarChar(sql.MAX), comment)
      .query(`
        INSERT INTO Feedback (id, userId, generationId, rating, comment)
        OUTPUT INSERTED.id, INSERTED.generationId, INSERTED.rating,
               INSERTED.comment, INSERTED.createdAt
        VALUES (@id, @userId, @generationId, @rating, @comment)
      `);
    return result.recordset[0];
  } catch (error) {
    // 2601: 유니크 인덱스 위반, 2627: PK/유니크 제약 위반
    if (error.number === 2601 || error.number === 2627) {
      throw new FeedbackError(409, 'FEEDBACK_ALREADY_EXISTS', '이미 피드백을 남긴 변환입니다.');
    }
    throw error;
  }
}

