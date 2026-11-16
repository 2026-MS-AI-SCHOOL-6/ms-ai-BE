import express from 'express';
import multer from 'multer';
import verifyToken from '../middlewares/authMiddleware.js';
import { validateFaceMiddleware, validateReferenceFaceMiddleware } from '../controllers/imageController.js';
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

// 사진 2장까지 받는다: image(원본, 필수) + referenceImage(원하는 머리 사진, 레퍼런스 합성일 때만)
const uploadImages = upload.fields([
  { name: 'image', maxCount: 1 },
  { name: 'referenceImage', maxCount: 1 },
]);

// 뒤의 미들웨어·컨트롤러가 쓰기 쉽게 req.file / req.referenceFile 로 꺼내 둔다
function pickFiles(req, _res, next) {
  req.file = req.files?.image?.[0];
  req.referenceFile = req.files?.referenceImage?.[0];
  next();
}

// 재생성(sourceJobId)은 이미 검사를 통과한 이전 작업의 원본 사진을 쓰므로 원본 얼굴 검사를 건너뛴다
function skipIfRegen(check) {
  return (req, res, next) => (req.body?.sourceJobId ? next() : check(req, res, next));
}

// POST /api/jobs -> 사진 읽기 -> 얼굴 검사 -> 대기열에 등록
//   원본: 새 생성일 때만 검사 (재생성은 이전 원본을 그대로 씀)
//   레퍼런스 사진: 보냈으면 항상 검사 (레퍼런스 재생성도 사진을 새로 보내므로)
router.post(
  '/',
  optionalAuth,
  uploadImages,
  pickFiles,
  skipIfRegen(validateFaceMiddleware),
  validateReferenceFaceMiddleware,
  create,
);

// GET /api/jobs/:id -> 작업 상태 조회 (?download=1 이면 결과 주소가 바로 저장되는 형태)
router.get('/:id', optionalAuth, status);

export default router;