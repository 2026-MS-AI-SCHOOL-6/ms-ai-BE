import { createFeedback, FeedbackError } from '../services/feedbackService.js';

const MAX_COMMENT_LENGTH = 1000; // 컬럼은 MAX지만 악용 방지로 API에서 제한
export async function postFeedback(req, res) {
  try {
    const userId = req.firebaseUser.uid;
    if (!userId) return res.status(401).json({ success: false, error: '로그인이 필요합니다.' });

    const { generationId } = req.body;
    const rating = Number(req.body.rating);
    let comment = req.body.comment;

    if (!generationId || typeof generationId !== 'string') {
      return res.status(400).json({ success: false, code: 'INVALID_GENERATION_ID', error: 'generationId가 필요합니다.' });
    }
    if (!Number.isInteger(rating) || rating < 1 || rating > 5) {
      return res.status(400).json({ success: false, code: 'INVALID_RATING', error: '평점은 1~5 사이의 정수여야 합니다.' });
    }
    if (comment != null && typeof comment !== 'string') {
      return res.status(400).json({ success: false, code: 'INVALID_COMMENT', error: '코멘트는 문자열이어야 합니다.' });
    }
    comment = comment?.trim() || null; // 빈 문자열은 NULL로 저장
    if (comment && comment.length > MAX_COMMENT_LENGTH) {
      return res.status(400).json({ success: false, code: 'COMMENT_TOO_LONG', error: `코멘트는 ${MAX_COMMENT_LENGTH}자 이하여야 합니다.` });
    }

    const feedback = await createFeedback(userId, { generationId, rating, comment });
    return res.status(201).json({ success: true, data: feedback });
  } catch (error) {
    if (error instanceof FeedbackError) {
      return res.status(error.status).json({ success: false, code: error.code, error: error.message });
    }
    console.error('피드백 등록 실패:', error.message);
    return res.status(500).json({ success: false, error: '피드백 등록 중 오류가 발생했습니다.' });
  }
}
