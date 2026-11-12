import { listHistory, getHistoryById, deleteHistory, deleteGuestJob } from '../services/historyService.js';

const DEFAULT_LIMIT = 20;
const MAX_LIMIT = 50;

// 양의 정수가 아니면 기본값
function toPositiveInt(value, fallback) {
  const n = Number.parseInt(value, 10);
  return Number.isInteger(n) && n > 0 ? n : fallback;
}

// GET /api/history?page=1&limit=20&status=all
export async function list(req, res) {
  try {
    const userId = req.firebaseUser.uid; // 토큰에서 꺼낸 값만 사용
    const page = toPositiveInt(req.query.page, 1);
    const limit = Math.min(toPositiveInt(req.query.limit, DEFAULT_LIMIT), MAX_LIMIT);
    const includeFailed = req.query.status === 'all';

    const data = await listHistory(userId, { page, limit, includeFailed });
    return res.json(data);
  } catch (err) {
    console.error('히스토리 목록 조회 오류:', err);
    return res.status(500).json({ error: '히스토리를 불러오지 못했습니다.' });
  }
}

// GET /api/history/:id
export async function detail(req, res) {
  try {
    const userId = req.firebaseUser.uid;
    const item = await getHistoryById(userId, req.params.id);
    if (!item) {
      return res.status(404).json({ error: '히스토리를 찾을 수 없습니다.' });
    }
    return res.json(item);
  } catch (err) {
    console.error('히스토리 상세 조회 오류:', err);
    return res.status(500).json({ error: '히스토리를 불러오지 못했습니다.' });
  }
}

// DELETE /api/history/:id
export async function remove(req, res) {
  try {
    const userId = req.firebaseUser.uid;
    const deleted = await deleteHistory(userId, req.params.id);
    if (!deleted) {
      return res.status(404).json({ error: '히스토리를 찾을 수 없습니다.' });
    }
    return res.status(204).end();
  } catch (err) {
    console.error('히스토리 삭제 오류:', err);
    return res.status(500).json({ error: '히스토리를 삭제하지 못했습니다.' });
  }
}
// DELETE /api/history/guest/:jobId  (비회원, 로그인 불필요)
export async function removeGuest(req, res) {
  try {
    const result = await deleteGuestJob(req.params.jobId);
    if (result === 'not_found') {
      return res.status(404).json({ error: '작업을 찾을 수 없습니다.' });
    }
    if (result === 'in_progress') {
      return res.status(409).json({ error: '아직 처리 중인 작업은 삭제할 수 없습니다.' });
    }
    return res.status(204).end();
  } catch (err) {
    console.error('비회원 결과 삭제 오류:', err);
    return res.status(500).json({ error: '결과를 삭제하지 못했습니다.' });
  }
}
