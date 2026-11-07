import { processHairTransform } from '../services/imageService.js';


// AI 헤어스타일 변환 파이프라인 처리 (업로드 -> ML 통신 -> 결과 저장)

export async function handleHairTransformController(req, res) {
  try {
    const { userId, length, style, color } = req.body;
    const file = req.file;

    // 유효성 검사
    if (!file || !file.mimetype.startsWith('image/')) {
      return res.status(400).json({ success: false, error: '유효한 이미지 파일이 필요합니다.' });
    }
    if (!userId || !length || !style || !color) {
      return res.status(400).json({ success: false, error: '필수 데이터(userId, length, style, color)가 누락되었습니다.' });
    }

    // 서비스 계층에 비즈니스 로직 위임
    const historyData = await processHairTransform(file, req.body);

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