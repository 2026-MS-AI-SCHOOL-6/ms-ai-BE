import { sql, poolPromise, TABLES } from '../config/db.js';

// 1. 사용 가능한 모든 헤어스타일 목록 조회
export async function getAllHairStyles() {
  try {
    const pool = await poolPromise;
    const result = await pool.request()
      .query(`SELECT * FROM ${TABLES.HAIR_STYLE} WHERE isAvailable = 1`);
    
    return result.recordset; 
  } catch (error) {
    throw new Error(`헤어스타일 목록 조회 실패: ${error.message}`);
  }
}

// 2. 사용 가능한 모든 헤어컬러 목록 조회
export async function getAllHairColors() {
  try {
    const pool = await poolPromise;
    const result = await pool.request()
      .query(`SELECT * FROM ${TABLES.HAIR_COLOR} WHERE isAvailable = 1`);
    
    return result.recordset;
  } catch (error) {
    throw new Error(`헤어컬러 목록 조회 실패: ${error.message}`);
  }
}