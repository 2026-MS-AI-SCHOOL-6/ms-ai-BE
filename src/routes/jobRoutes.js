import express from 'express';
import multer from 'multer';
import verifyToken from '../middlewares/authMiddleware.js';
import { validateFaceMiddleware } from '../controllers/imageController.js';
import { create, status } from '../controllers/jobController.js';

const router = express.Router();

const MAX_FILE_SIZE = 10 * 1024 * 1024; // 10MB (얼굴 검사는 6MB 초과를 따로 413 으로 거절한다)
// 사진을 메모리로만 읽는다. 용량 초과 같은 multer 오류는 server.js 의 오류 처리기가 JSON 으로 돌려준다.
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: MAX_FILE_SIZE } });

// 토큰이 없으면 비회원으로 통과, 있으면 기존 verifyToken 으로 검증 (잘못된 토큰이면 401)
function optionalAuth(req, res, next) {
  if (!req.headers.authorization) return next();
  return verifyToken(req, res, next);
}

// 재생성(sourceJobId)은 이미 검사를 통과한 이전 작업의 사진을 쓰므로 얼굴 검사를 건너뛴다
function faceCheckUnlessRegen(req, res, next) {
  if (req.body?.sourceJobId) return next();
  return validateFaceMiddleware(req, res, next);
}

// POST /api/jobs -> 사진 읽기 -> 얼굴 검사(줄 서기 전, 재생성은 생략) -> 대기열에 등록 (회원/비회원)
router.post('/', optionalAuth, upload.single('image'), faceCheckUnlessRegen, create);

// GET /api/jobs/:id -> 작업 상태 조회 (?download=1 이면 결과 주소가 바로 저장되는 형태)
router.get('/:id', optionalAuth, status);

export default router;