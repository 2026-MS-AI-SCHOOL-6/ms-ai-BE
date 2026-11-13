import crypto from 'node:crypto';
import {
  createJob, getJob, markFailed, getQueueInfo, countQueued,
} from '../services/jobService.js';
import { resolveSelection } from '../services/catalogService.js';
import { sendJobMessage } from '../services/queueService.js';
import {
  uploadUserImageToBlob, deleteImageFromBlob, toResultReadUrl,
} from '../services/azureBlobService.js';

const MAX_QUEUE = Number(process.env.MAX_QUEUE_SIZE) || 100; // 대기열 상한 (넘으면 503)

// 문자열이고 비어 있지 않으며 너무 길지 않은지
function cleanText(value, maxLength) {
  const text = String(value ?? '').trim();
  return text && text.length <= maxLength ? text : null;
}

// POST /api/jobs  (로그인 토큰은 선택)
// jobRoutes 에서 이미 사진 읽기(multer)와 얼굴 검사(validateFaceMiddleware)를 마친 뒤에 호출된다.
export async function create(req, res) {
  const file = req.file;
  const styleId = cleanText(req.body?.styleId, 50);
  const lengthId = cleanText(req.body?.lengthId, 50);
  const curlId = cleanText(req.body?.curlId, 50);
  const colorId = cleanText(req.body?.colorId, 50);

  if (!styleId || !lengthId || !curlId || !colorId) {
    return res.status(400).json({ error: 'styleId, lengthId, curlId, colorId 가 필요합니다.' });
  }

  let inputImageUrl = null;
  try {
    // 조합 검증 + ML 에 넘길 modelTag 조회 (없는 조합으로 업로드부터 하는 낭비를 막는다)
    const options = await resolveSelection({ styleId, lengthId, curlId, colorId });
    if (!options) {
      return res.status(400).json({ error: '선택할 수 없는 스타일/기장/컬/컬러 조합입니다.' });
    }
    if ((await countQueued()) >= MAX_QUEUE) {
      return res.status(503).json({ error: '지금은 대기열이 가득 찼습니다. 잠시 후 다시 시도해 주세요.' });
    }

    const jobId = crypto.randomUUID();
    const owner = req.firebaseUser?.uid ?? null; // 토큰이 있을 때만 회원 작업

    // 대기하는 동안 사진을 Blob 에 둔다 (비회원은 guest/ 아래라서 수명 주기 규칙으로 지워진다)
    inputImageUrl = await uploadUserImageToBlob(file, { guest: !owner });
    await createJob({
      id: jobId,
      userId: owner,
      inputImageUrl,
      styleId,
      lengthId,
      curlId,
      colorId,
      options,
    });

    try {
      await sendJobMessage(jobId);
    } catch (queueErr) {
      console.error('큐 전송 실패:', queueErr);
      await markFailed(jobId, '대기열 등록에 실패했습니다.');
      await deleteImageFromBlob(inputImageUrl);
      return res.status(503).json({ error: '대기열 등록에 실패했습니다. 잠시 후 다시 시도해 주세요.' });
    }

    const job = await getJob(jobId);
    const info = await getQueueInfo(job);
    return res.status(202).json({ jobId, status: 'queued', ...info });
  } catch (err) {
    console.error('작업 등록 오류:', err);
    // 사진만 올라가고 작업 등록에 실패한 경우 남은 사진을 지운다 (실패해도 무시)
    if (inputImageUrl) await deleteImageFromBlob(inputImageUrl);
    return res.status(503).json({ error: '작업 등록에 실패했습니다. 잠시 후 다시 시도해 주세요.' });
  }
}

// GET /api/jobs/:id
export async function status(req, res) {
  try {
    const job = await getJob(req.params.id);
    if (!job) return res.status(404).json({ error: '작업을 찾을 수 없습니다.' });

    // 회원 작업은 같은 계정만 조회 가능 (남의 작업은 존재 자체를 숨긴다)
    if (job.userId) {
      const uid = req.firebaseUser?.uid;
      if (!uid) return res.status(401).json({ error: '로그인이 필요합니다.' });
      if (uid !== job.userId) return res.status(404).json({ error: '작업을 찾을 수 없습니다.' });
    }

    const body = { jobId: job.id, status: job.status };
    if (job.status === 'queued') {
      Object.assign(body, await getQueueInfo(job));
    } else if (job.status === 'done') {
      // 조회할 때마다 새 임시 주소를 만든다 (?download=1 이면 열지 않고 바로 저장되는 주소)
      body.resultImageUrl = await toResultReadUrl(job.resultUrl, 10, { download: req.query.download === '1' });
      // 회원이면 이 작업으로 만들어진 히스토리 id (피드백·삭제에 사용), 비회원이면 null
      body.historyId = job.historyId ?? null;
    } else if (job.status === 'failed') {
      body.errorMessage = job.errorMessage || '처리에 실패했습니다.';
    }
    return res.json(body);
  } catch (err) {
    console.error('작업 상태 조회 오류:', err);
    return res.status(500).json({ error: '작업 상태를 불러오지 못했습니다.' });
  }
}