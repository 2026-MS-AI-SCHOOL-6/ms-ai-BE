import crypto from 'node:crypto';
import multer from 'multer';
import {
  createJob, getJob, markFailed, getQueueInfo, countQueued, styleAndColorExist,
} from '../services/jobService.js';
import { sendJobMessage } from '../services/queueService.js';
import { uploadBuffer, getReadUrl, containers } from '../services/blobService.js';

const MAX_FILE_SIZE = 10 * 1024 * 1024; // 10MB
const MAX_QUEUE = Number(process.env.MAX_QUEUE_SIZE) || 100; // 대기열 상한 (넘으면 503)

const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: MAX_FILE_SIZE } }).single('image');

function parseUpload(req, res) {
  return new Promise((resolve, reject) => upload(req, res, (err) => (err ? reject(err) : resolve())));
}

const EXT = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' };

// POST /api/jobs  (로그인 토큰은 선택)
export async function create(req, res) {
  try {
    await parseUpload(req, res);
  } catch (err) {
    if (err.code === 'LIMIT_FILE_SIZE') {
      return res.status(413).json({ error: '파일이 10MB를 초과했습니다.' });
    }
    return res.status(400).json({ error: '파일을 읽을 수 없습니다.' });
  }

  const file = req.file;
  const styleId = String(req.body?.styleId ?? '').trim();
  const colorId = String(req.body?.colorId ?? '').trim();
  if (!file || !file.mimetype.startsWith('image/')) {
    return res.status(400).json({ error: '이미지 파일(image)이 필요합니다.' });
  }
  if (!styleId || !colorId || styleId.length > 50 || colorId.length > 50) {
    return res.status(400).json({ error: 'styleId, colorId 가 필요합니다.' });
  }
  // TODO: 사진 유효성 검사(합성에 적합한 사진인지)는 여기에서 호출 (MediaPipe 방식 결정 후)

  try {
    if (!(await styleAndColorExist(styleId, colorId))) {
      return res.status(400).json({ error: '존재하지 않는 스타일 또는 컬러입니다.' });
    }
    if ((await countQueued()) >= MAX_QUEUE) {
      return res.status(503).json({ error: '지금은 대기열이 가득 찼습니다. 잠시 후 다시 시도해 주세요.' });
    }

    const jobId = crypto.randomUUID();
    const owner = req.firebaseUser?.uid ?? null; // 토큰이 있을 때만 회원 작업
    const ext = EXT[file.mimetype] || 'jpg';
    const inputBlobPath = `${owner ?? 'guest'}/${jobId}.${ext}`;

    await uploadBuffer(containers.userImages, inputBlobPath, file.buffer, file.mimetype);
    await createJob({ id: jobId, userId: owner, inputBlobPath, styleId, colorId });

    try {
      await sendJobMessage(jobId);
    } catch (queueErr) {
      console.error('큐 전송 실패:', queueErr);
      await markFailed(jobId, '대기열 등록에 실패했습니다.');
      return res.status(503).json({ error: '대기열 등록에 실패했습니다. 잠시 후 다시 시도해 주세요.' });
    }

    const job = await getJob(jobId);
    const info = await getQueueInfo(job);
    return res.status(202).json({ jobId, status: 'queued', ...info });
  } catch (err) {
    console.error('작업 등록 오류:', err);
    return res.status(503).json({ error: '작업 등록에 실패했습니다. 잠시 후 다시 시도해 주세요.' });
  }
}

// GET /api/jobs/:id
export async function status(req, res) {
  try {
    const job = await getJob(req.params.id);
    if (!job) return res.status(404).json({ error: '작업을 찾을 수 없습니다.' });

    // 회원 작업은 같은 계정만 조회 가능
    if (job.userId) {
      const uid = req.firebaseUser?.uid;
      if (!uid) return res.status(401).json({ error: '로그인이 필요합니다.' });
      if (uid !== job.userId) return res.status(404).json({ error: '작업을 찾을 수 없습니다.' });
    }

    const body = { jobId: job.id, status: job.status };
    if (job.status === 'queued') {
      Object.assign(body, await getQueueInfo(job));
    } else if (job.status === 'done') {
      body.resultImageUrl = await getReadUrl(containers.resultImages, job.outputBlobPath);
    } else if (job.status === 'failed') {
      body.errorMessage = job.errorMessage || '처리에 실패했습니다.';
    }
    return res.json(body);
  } catch (err) {
    console.error('작업 상태 조회 오류:', err);
    return res.status(500).json({ error: '작업 상태를 불러오지 못했습니다.' });
  }
}