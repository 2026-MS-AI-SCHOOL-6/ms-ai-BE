import express from 'express';
import verifyToken from '../middlewares/authMiddleware.js';
import { create, status } from '../controllers/jobController.js';

const router = express.Router();

// 토큰이 없으면 비회원으로 통과, 있으면 기존 verifyToken 으로 검증 (잘못된 토큰이면 401)
function optionalAuth(req, res, next) {
  if (!req.headers.authorization) return next();
  return verifyToken(req, res, next);
}

// POST /api/jobs -> 사진을 대기열에 등록 (회원/비회원)
router.post('/', optionalAuth, create);

// GET /api/jobs/:id -> 작업 상태 조회
router.get('/:id', optionalAuth, status);

export default router;