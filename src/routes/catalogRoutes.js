import express from 'express';
import { getHairStyles, getHairColors, getHairLengths, getTrendTop10, getHairStyleOptions } from '../controllers/catalogController.js';

const router = express.Router();

// GET /api/styles -> 헤어스타일 목록 조회
router.get('/styles', getHairStyles);

// GET /api/styles/:id/options?lengthId=... -> 이 스타일 + 기장에서 고를 수 있는 컬 목록
router.get('/styles/:id/options', getHairStyleOptions);

// GET /api/lengths -> 기장 목록 조회
router.get('/lengths', getHairLengths);

// GET /api/colors -> 헤어컬러 목록 조회
router.get('/colors', getHairColors);

// GET /api/trend -> 헤어트렌드 목록 조회
// router.get("/trend", getTrendTop10);

export default router;