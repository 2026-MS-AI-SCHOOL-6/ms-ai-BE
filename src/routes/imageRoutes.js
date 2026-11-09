import express from 'express';
import multer from 'multer';
import { validateFaceMiddleware, handleHairTransformController } from '../controllers/imageController.js';

const router = express.Router();
const upload = multer({ storage: multer.memoryStorage() });

// AI 헤어스타일 변환 파이프라인용 라우터
router.post(
  '/transform', 
  upload.single('image'),
  validateFaceMiddleware,        
  handleHairTransformController  
);

export default router;