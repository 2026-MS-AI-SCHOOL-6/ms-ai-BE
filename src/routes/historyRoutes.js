import express from 'express';
import verifyToken from '../middlewares/authMiddleware.js';
import { list, detail, remove, removeGuest } from '../controllers/historyController.js';

const router = express.Router();

// DELETE /api/history/guest/:jobId -> 비회원 결과 사진 삭제 (로그인 불필요, /:id 보다 먼저 둔다)
router.delete('/guest/:jobId', removeGuest);

// GET /api/history -> 내 변환 히스토리 목록 (로그인 필수)
router.get('/', verifyToken, list);

// GET /api/history/:id -> 내 변환 히스토리 한 건 (로그인 필수)
router.get('/:id', verifyToken, detail);

// DELETE /api/history/:id -> 내 변환 히스토리 한 건 삭제 (로그인 필수)
router.delete('/:id', verifyToken, remove);

export default router;