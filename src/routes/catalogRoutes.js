import express from 'express';
import { getHairStyles, getHairColors, getTrendTop10 } from '../controllers/catalogController.js';

const router = express.Router();

// GET /api/styles -> 헤어스타일 목록 조회
router.get('/styles', getHairStyles);

// GET /api/colors -> 헤어컬러 목록 조회
router.get('/colors', getHairColors);

// GET /api/trend -> 헤어트렌드 목록 조회
// router.get("/trend", getTrendTop10);

export default router;