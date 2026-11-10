// ms-ai-BE 스텁: FE에서 받은 사진을 메모리에만 두고 추론 서버(ML)로 넘긴 뒤, 결과를 그대로 돌려준다.
import { readFileSync } from 'node:fs';
import express from 'express';
import multer from 'multer';
import swaggerUi from 'swagger-ui-express';
import YAML from 'yaml';

import catalogRoutes from './routes/catalogRoutes.js';
import imageRoutes from './routes/imageRoutes.js';
import authRoutes from './routes/authRoutes.js';
import historyRoutes from './routes/historyRoutes.js';
import jobRoutes from './routes/jobRoutes.js';
import feedbackRoutes from './routes/feedbackRoutes.js';
// (수정 이유) DB 연결 결과를 받아서, 연결된 뒤에 서버를 열기 위해 가져온다 (맨 아래 참고)
import { poolPromise } from './config/db.js';
// 큐잉: 같은 프로세스에서 도는 워커(대기열 처리)와 작업 정리. RUN_WORKER=true 일 때만 시작한다.
import { startWorker, stopWorker } from './workers/inferenceWorker.js';
import { startCleanup, stopCleanup } from './workers/jobCleanup.js';

const PORT = Number(process.env.PORT ?? 3000);
const ML_URL = process.env.ML_URL ?? 'http://127.0.0.1:8000';
const MAX_MB = 10;

const app = express();
const upload = multer({
  storage: multer.memoryStorage(), // 사진을 디스크에 남기지 않는다
  limits: { fileSize: MAX_MB * 1024 * 1024 },
});

// Swagger 화면: http://localhost:3000/docs (openapi.yaml 을 읽어서 보여준다)
const openapi = YAML.parse(readFileSync(new URL('../openapi.yaml', import.meta.url), 'utf8'));
app.use('/docs', swaggerUi.serve, swaggerUi.setup(openapi));

// 헬스체크: 응답이 오면 FE -> BE 연결 정상, ml 값은 BE -> ML 연결 상태
app.get('/api/health', async (_req, res) => {
  let ml = 'down';
  try {
    const r = await fetch(`${ML_URL}/health`, { signal: AbortSignal.timeout(3000) });
    if (r.ok) ml = 'ok';
  } catch {
    // 연결 실패나 시간 초과는 down 으로 표시한다
  }
  res.json({ backend: 'ok', ml });
});

// 사진 업로드: 받은 사진을 그대로 ML에 넘기고, ML이 돌려준 사진을 그대로 응답한다
app.post('/api/upload', upload.single('image'), async (req, res) => {
  if (!req.file?.mimetype.startsWith('image/')) {
    return res.status(400).json({ error: 'image 필드에 이미지 파일이 필요합니다.' });
  }
  const form = new FormData();
  form.append('image', new Blob([req.file.buffer], { type: req.file.mimetype }), 'upload');

  let mlRes;
  try {
    mlRes = await fetch(`${ML_URL}/v1/infer`, {
      method: 'POST',
      body: form,
      signal: AbortSignal.timeout(60_000),
    });
  } catch {
    return res.status(502).json({ error: '추론 서버에 연결할 수 없습니다.' });
  }
  if (!mlRes.ok) {
    const body = await mlRes.json().catch(() => ({}));
    const message = typeof body.detail === 'string' ? body.detail : `추론 서버 오류 (${mlRes.status})`;
    return res.status(mlRes.status === 400 ? 400 : 502).json({ error: message });
  }
  res.type(mlRes.headers.get('content-type') ?? 'application/octet-stream');
  res.send(Buffer.from(await mlRes.arrayBuffer()));
});

// 라우터 연결 (예: /api 주소 아래로 장착)
// (수정 이유) 원래 맨 아래에 있던 두 줄. Express는 등록된 순서대로 요청을 처리하고, 오류 처리기는 자기보다 위에 있는
// 라우트의 오류만 받는다. 아래 오류 처리기보다 뒤에 있으면 이 라우터의 오류가 HTML 500으로 나가서 위로 옮겼다.
app.use(express.json()); 
app.use('/api', catalogRoutes);
app.use('/api/hairport', imageRoutes);
app.use('/api/auth', authRoutes);
app.use('/api/history', historyRoutes);
app.use('/api/jobs', jobRoutes);
app.use('/api', feedbackRoutes);

// TODO(큐잉): 아직 구현하지 않음. 동시 접속 100명 목표에 맞춰 나중에 추가한다. -> 기존 주석 남겨둠
//   추론 서버가 1대라 요청을 대기열에 넣고 한 건씩 처리하며, FE 로딩 화면에 순번과 예상 대기 시간을 보여준다.
//   구현하면 위의 /api/upload(바로 처리해서 바로 응답)를 아래 방식으로 바꾼다.
//   - POST /api/jobs                사진을 대기열에 등록 → 202 { jobId, position, etaSeconds }, 가득 차면 503
//   - GET  /api/jobs/:jobId         상태 조회 → { status: queued|processing|done|failed, position, etaSeconds }
//                                   (FE 로딩 화면이 1~2초마다 호출)
//   - GET  /api/jobs/:jobId/result  완료된 결과 사진
//   - 워커: 대기열에서 한 건씩 꺼내 ML /v1/infer 호출. 원본 사진은 처리 직후, 결과는 보관 시간이 지나면 지운다
//   - 대기열 저장소: 처음엔 BE 메모리. 재시작해도 남아야 하거나 BE를 여러 대로 늘리면 Azure 큐로 옮긴다
//   - 구현할 때 openapi.yaml 과 FE 로딩 화면도 같이 고친다

// 업로드 용량 초과 등의 오류를 JSON으로 돌려준다 (Express는 인자가 4개인 함수를 오류 처리기로 인식)
app.use((err, _req, res, _next) => {
  if (err instanceof multer.MulterError) {
    const tooLarge = err.code === 'LIMIT_FILE_SIZE';
    const message = tooLarge ? `사진은 ${MAX_MB}MB까지 올릴 수 있습니다.` : err.message;
    return res.status(tooLarge ? 413 : 400).json({ error: message });
  }
  console.error(err);
  res.status(500).json({ error: '서버 오류' });
});

// (수정 이유) DB 연결을 기다린 뒤에 포트를 연다. 원래는 포트를 먼저 열어서, DB 연결이 늦게 실패하면 배포 헬스체크가
// 먼저 통과(초록색)한 뒤 서버가 꺼졌다. 연결에 실패하면 이유를 출력하고 서버를 시작하지 않고 종료하며,
// 종료되면 Docker가 재시작하면서 다시 연결한다.
try {
  await poolPromise;
} catch (err) {
  console.error('DB 연결에 실패해서 서버를 시작하지 않습니다:', err.message);
  process.exit(1);
}

// 기존 서버 시작 코드
// app.listen(PORT, () => {
//   console.log(`BE http://localhost:${PORT}  Swagger: /docs  ML: ${ML_URL}`);
// });

const server = app.listen(PORT, () => {
  console.log(`BE http://localhost:${PORT}  Swagger: /docs  ML: ${ML_URL}`);
  // 큐잉: 배포 서버(와 내 로컬 테스트)에서만 워커를 돌린다. 값이 없으면 API 만 동작한다.
  if (process.env.RUN_WORKER === 'true') {
    startWorker();
    startCleanup();
  }
});

// docker rm -f / 재배포 때 오는 종료 신호를 받으면 워커를 먼저 멈추고 서버를 닫는다.
async function shutdown() {
  stopCleanup();
  await stopWorker().catch((e) => console.error('워커 종료 오류:', e.message));
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 10_000).unref(); // 안 닫히면 10초 뒤 강제 종료
}
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);