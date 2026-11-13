import { processHairTransform } from '../services/imageService.js';
import { resolveSelection } from '../services/catalogService.js';
import { requireSingleFace, FacePhotoError } from '../services/azureFaceService.js';


// Azure face 
export async function validateFaceMiddleware(req, res, next) {
  try {
    const file = req.file;

    if (!file || !file.mimetype.startsWith('image/')) {
      return res.status(400).json({ 
        success: false, 
        code: 'IMAGE_REQUIRED', 
        error: '유효한 이미지 파일이 필요합니다.' 
      });
    }

    // Azure Face API 검증 실행 (1명인지, 모자 썼는지)
    await requireSingleFace(file.buffer);
    
    // 검증을 무사히 통과하면 다음 컨트롤러로 넘어감
    next();
  } catch (error) {
    if (error instanceof FacePhotoError) {
      return res.status(error.status).json({
        success: false,
        code: error.code,
        error: error.message,
        ...(error.headwearDetected !== undefined && { headwearDetected: error.headwearDetected }),
      });
    }
    
    return res.status(500).json({ 
      success: false, 
      error: '얼굴 검증 처리 중 오류가 발생했습니다.' 
    });
  }
}

// AI 헤어스타일 변환 파이프라인 처리 (업로드 -> ML 통신 -> 결과 저장)

export async function handleHairTransformController(req, res) {
  try {
    const { userId, styleId, lengthId, curlId, colorId } = req.body;
    const file = req.file;

    // 유효성 검사
    if (!file || !file.mimetype.startsWith('image/')) {
      return res.status(400).json({ success: false, error: '유효한 이미지 파일이 필요합니다.' });
    }
    if (!styleId || !lengthId || !curlId || !colorId) {
      return res.status(400).json({ success: false, error: '필수 데이터(styleId, lengthId, curlId, colorId)가 누락되었습니다.' });
    }

    // 조합 검증 + ML 에 넘길 modelTag 조회
    const options = await resolveSelection({ styleId, lengthId, curlId, colorId });
    if (!options) {
      return res.status(400).json({ success: false, error: '선택할 수 없는 스타일/기장/컬/컬러 조합입니다.' });
    }

    // 서비스 계층에 비즈니스 로직 위임
    const historyData = await processHairTransform(file, { ...options, userId, styleId, lengthId, curlId, colorId });

    // 최종 성공 응답 반환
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
}