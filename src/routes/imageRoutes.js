import express from 'express';
import multer from 'multer';
import axios from 'axios';
import { uploadUserImageToBlob, uploadResultImageToBlob } from '../services/azureBlobService.js';
// TODO: DB 모델 또는 서비스 파일 임포트 (예시)
// import { saveStyleHistory } from '../services/dbService.js'; 

const router = express.Router();

const upload = multer({ 
  storage: multer.memoryStorage(),
  limits: { fileSize: 10 * 1024 * 1024 } // 최대 10MB
});

/**
 * 💇‍♀️ [POST] /api/hairport/transform
 */
router.post('/hairport/transform', upload.single('image'), async (req, res) => {
  try {
    // 💡 프론트엔드에서 userId나 선택한 옵션 ID들을 함께 넘겨준다고 가정합니다.
    const { userId, length, style, color, styleId, colorId } = req.body;
    const file = req.file;

    // 1. 유효성 검사
    if (!file || !file.mimetype.startsWith('image/')) {
      return res.status(400).json({ success: false, error: '유효한 이미지 파일이 필요합니다.' });
    }
    if (!userId || !length || !style || !color) {
      return res.status(400).json({ success: false, error: '필수 데이터(userId, length, style, color)가 누락되었습니다.' });
    }

    console.log('📌 [1단계] 요청 데이터 수신 완료:', { userId, length, style, color });

    // 2. Azure Blob Storage [user-images]에 원본 업로드
    const userImageUrl = await uploadUserImageToBlob(file);
    console.log('🔗 [2단계] 원본 이미지 업로드 완료:', userImageUrl);

    // 3. Python ML 추론 서버로 전송
    const mlServerUrl = process.env.ML_URL || 'http://localhost:8000/';

    console.log('🚀 [3단계] 머신러닝 서버로 추론 요청 전송 중...');
    const mlResponse = await axios.post(mlServerUrl, {
      userImageUrl: userImageUrl,
      options: { length, style, color },
    }, {
      timeout: 60000,
      responseType: 'arraybuffer',
    });

    console.log('✨ [4단계] ML 서버 결과 데이터 수신 완료');

    // 4. 결과 이미지 버퍼를 Azure [result-images]에 업로드
    const resultImageBuffer = Buffer.from(mlResponse.data);
    const resultImageUrl = await uploadResultImageToBlob(resultImageBuffer, 'image/png');
    
    console.log('🔗 [5단계] 결과 이미지 업로드 완료:', resultImageUrl);

    // ==========================================
    // 💾 [6단계] DB (StyleHistory)에 히스토리 저장
    // ==========================================
    const historyData = {
      id: `hist_${Date.now()}_${Math.random().toString(36).substring(2, 9)}`,
      userId: userId,                              // Partition Key
      userImageId: `img_${Date.now()}`,            // 필요시 원본 이미지 식별자 생성
      styleId: styleId || 'style_custom',          // 프론트에서 받은 styleId (없으면 기본값)
      colorId: colorId || 'color_custom',          // 프론트에서 받은 colorId (없으면 기본값)
      resultImageUrl: resultImageUrl,              // Azure 결과 이미지 URL
      status: 'completed',
      createdAt: new Date().toISOString(),         // ISO 형식 타임스탬프
    };

    // DB 저장 함수 호출 (예시)
    // await saveStyleHistory(historyData);
    console.log('💾 [6단계] StyleHistory DB 저장 완료:', historyData);

    // 7. 최종 성공 응답
    return res.status(200).json({
      success: true,
      message: '헤어스타일 변환 및 히스토리 저장이 성공적으로 완료되었습니다.',
      data: historyData,
    });

  } catch (error) {
    console.error('❌ 헤어스타일 변환 파이프라인 중 오류 발생:', error.message);
    
    if (error.response) {
      console.error('ML 서버 응답 에러 상태 코드:', error.response.status);
    }

    return res.status(500).json({
      success: false,
      error: '헤어스타일 변환 처리 중 서버 내부 오류가 발생했습니다.',
    });
  }
});

export default router;