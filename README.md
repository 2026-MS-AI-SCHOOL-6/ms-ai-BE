# ms-ai-BE

헤어스타일 가상 합성 서비스의 백엔드입니다. 사용자가 올린 얼굴 사진을 검사한 뒤 대기열에 등록하고, 워커가 ML 추론 서버에 합성을 요청해 결과를 돌려줍니다.

- **Node.js 24 / Express 5**
- **Azure SQL** (카탈로그, 회원, 히스토리, 작업 상태), **Azure Blob Storage** (원본·결과 사진)
- **Azure Face API** (얼굴 검사), **Azure Service Bus** (작업 대기열)
- **Firebase Auth** (로그인 토큰 검증)
- **NAVER API HUB** (헤어 검색 트렌드 수집, [naver-hair-trends/](naver-hair-trends/))

## 전체 흐름

```mermaid
flowchart LR
    FE[FE] -->|사진 업로드| API
    subgraph BE["BE (이 레포)"]
        API["POST /api/jobs"] -->|얼굴 검사| FACE[(Azure Face)]
        API -->|원본 업로드| BLOB[(Blob Storage)]
        API -->|작업 행 생성| SQL[(Azure SQL)]
        API -->|jobId 전송| SB[[Service Bus 큐]]
        SB --> W1[워커 VM 1]
        SB --> W2[워커 VM 2 …]
    end
    W1 & W2 -->|합성 요청| ML[ML 추론 서버]
    W1 & W2 -->|결과 저장 / 상태 갱신| BLOB & SQL
    FE -->|"GET /api/jobs/:id 폴링"| SQL
```

### 1. 얼굴 검사 (Azure Face)

[azureFaceService.js](src/services/azureFaceService.js)가 Azure Face API로 사진을 검사합니다. 통과하지 못하면 대기열에 넣지 않고 바로 422 등을 돌려줍니다.

거절하는 경우:

- JPG/PNG가 아니거나 6MB를 넘는 사진
- 얼굴이 없음(`NO_FACE`), 2명 이상(`MULTIPLE_FACES`)
- 모자 착용, 신뢰도 0.8 이상(`HEADWEAR_DETECTED`)
- 얼굴이 사진 가장자리 2% 안에 붙어 있음(`FACE_NEAR_EDGE`). 머리 전체가 나와야 합성할 수 있기 때문이다. EXIF 회전을 반영해 계산한다.

레퍼런스 합성(원하는 머리 사진을 함께 올리는 방식)은 레퍼런스 사진도 같은 검사를 거칩니다. 재생성은 이미 검사를 통과한 원본을 다시 쓰므로 원본 검사를 건너뜁니다.

### 2. 대기열과 병렬 처리 (Azure Service Bus)

ML 합성은 한 건에 수십 초가 걸립니다. 요청을 바로 처리하지 않고 대기열에 넣은 뒤 202로 응답합니다.

1. `POST /api/jobs`: 조합을 검증하고, 원본을 Blob에 올리고, `InferenceJob` 행(`queued`)을 만든 뒤 Service Bus에 `jobId`만 담아 보낸다. 응답에는 `jobId`, 순번, 예상 대기 시간이 들어 있다.
2. 워커([inferenceWorker.js](src/workers/inferenceWorker.js)): 큐에서 메시지를 꺼내 `processing`으로 바꾸고, 원본을 내려받아 ML에 보낸다. 결과를 Blob에 저장한 뒤 `done` 또는 `failed`로 기록한다.
3. FE는 `GET /api/jobs/:id`를 1~2초마다 호출해 상태를 확인한다. 완료되면 10분짜리 읽기 전용 SAS 주소를 받는다.

**수평 확장:** 메시지에는 `jobId`만 들어 있고 작업 내용과 상태는 모두 Azure SQL에 있습니다. 그래서 `RUN_WORKER=true`로 띄운 VM이나 컨테이너를 늘리면, 같은 큐를 나눠 받아 병렬로 처리합니다. 인스턴스 하나가 동시에 처리하는 건수는 `WORKER_CONCURRENCY`로 정하며, ML 서버가 동시에 받을 수 있는 건수에 맞춥니다.

중복 실행 방지와 장애 처리:

- `peekLock` 방식으로 받고, 처리 중에는 잠금을 최대 10분까지 자동 연장한다.
- 상태는 `queued`일 때만 `processing`으로 바뀐다. 그래서 같은 메시지가 다시 와도 두 번 실행되지 않는다.
- 재시도하지 않는다. 처리 도중 서버가 죽어 메시지가 다시 오면 그 작업은 `failed`로 기록한다.
- 대기열이 `MAX_QUEUE_SIZE`(기본 100)를 넘으면 새 요청에 503을 돌려준다.
- [jobCleanup.js](src/workers/jobCleanup.js)가 10분마다 정리한다. 오래 멈춘 작업(`processing` 15분, `queued` 120분)은 실패로 바꾸고, 끝난 지 24시간이 지난 작업 행은 지운다.

### 3. 합성 모드

[imageService.js](src/services/imageService.js)가 요청에 따라 ML 엔드포인트를 고릅니다.

| 모드 | 조건 | ML 엔드포인트 |
| --- | --- | --- |
| 일반 합성 | 스타일·기장·컬·컬러 선택 | `/v1/transform` |
| 염색 | 컬러만 선택(서버가 "현재 스타일 유지" 조합을 채움) | `/v1/dye` |
| 레퍼런스 합성 | 원본 + 레퍼런스 사진 + 컬러 | `/v1/reference` |
| 재생성 | `sourceJobId` 전달 | 위 경로 + `/retry` (`retry` 값으로 시드 변경) |

### 4. 회원 / 비회원 저장 정책

| | 원본·결과 사진 | 히스토리 |
| --- | --- | --- |
| 회원(Firebase 토큰 있음) | Blob에 저장 | `UserImage`, `StyleHistory`에 저장. 본인만 조회·삭제 가능 |
| 비회원 | Blob `guest/` 아래에 저장. 수명 주기 규칙으로 자동 삭제 | 저장하지 않음 |

사진은 서버 디스크에 남기지 않고 메모리에서만 다룹니다(multer memoryStorage). Blob 주소는 짧은 유효기간의 SAS로만 내려줍니다.

### 5. 헤어 트렌드 (NAVER API HUB)

[naver-hair-trends/](naver-hair-trends/)의 Python 파이프라인이 네이버 검색어 트렌드와 블로그 검색으로 스타일별 관심도와 신규 후보를 모아 `recommendations.json`을 만듭니다. [trendService.js](src/services/trendService.js)는 이 파일을 DB 스타일과 맞춰 TOP 10을 만듭니다. 자세한 내용은 [naver-hair-trends/README.md](naver-hair-trends/README.md)를 참고하세요.

## API

실행 후 `http://localhost:<PORT>/docs`에서 Swagger 문서([openapi.yaml](openapi.yaml))를 볼 수 있습니다.

| 메서드 | 경로 | 인증 | 설명 |
| --- | --- | --- | --- |
| GET | `/api/health` | - | BE 상태와 ML 연결 상태 |
| GET | `/api/styles`, `/api/lengths`, `/api/colors` | - | 카탈로그 |
| GET | `/api/styles/:id/options` | - | 스타일 + 기장에서 고를 수 있는 컬 |
| POST | `/api/jobs` | 선택 | 합성 작업 등록 (202) |
| GET | `/api/jobs/:id` | 선택 | 작업 상태와 결과 주소 |
| POST | `/api/auth/login` | 필수 | 로그인 / 회원 생성 |
| GET, DELETE | `/api/auth/me` | 필수 | 내 정보 / 탈퇴 |
| GET | `/api/history`, `/api/history/:id` | 필수 | 내 합성 히스토리 |
| DELETE | `/api/history/:id` | 필수 | 히스토리 삭제 |
| DELETE | `/api/history/guest/:jobId` | - | 비회원 결과 사진 삭제 |
| POST | `/api/feedback` | 필수 | 결과 피드백 |

인증은 `Authorization: Bearer <Firebase ID 토큰>` 헤더로 합니다.

## 로컬 실행

```bash
npm install
cp .env.sample local.env   # 값은 팀 노션 참고. local.env는 절대 커밋하지 않는다
npm run dev                # local.env를 읽어 --watch로 실행
```

- DB 연결에 성공해야 포트를 엽니다. 연결에 실패하면 프로세스를 종료합니다.
- 워커까지 돌리려면 `local.env`에 `RUN_WORKER=true`를 넣습니다. 값이 없으면 API만 동작합니다.
- ML 서버는 `ML_URL`(기본 `http://127.0.0.1:8000`)에서 따로 띄워야 합니다.

### 환경 변수

키 이름은 [.env.sample](.env.sample)에 있습니다.

| 이름 | 용도 |
| --- | --- |
| `PORT`, `ML_URL` | 서버 포트, ML 추론 서버 주소 |
| `AZURE_SQL_*` | Azure SQL 접속 정보 |
| `AZURE_STORAGE_CONNECTION_STRING`, `AZURE_CONTAINER_USER`, `AZURE_CONTAINER_RESULT` | Blob Storage와 원본·결과 컨테이너 |
| `AZURE_FACE_ENDPOINT`, `AZURE_FACE_KEY` | Azure Face API |
| `SERVICEBUS_CONNECTION_STRING`, `SERVICEBUS_QUEUE_NAME` | 작업 대기열 (기본 큐 이름 `inference-jobs`) |
| `FIREBASE_PROJECT_ID`, `FIREBASE_CLIENT_EMAIL`, `FIREBASE_PRIVATE_KEY` | Firebase Admin |
| `NAVER_CLIENT_ID`, `NAVER_CLIENT_SECRET` | NAVER API HUB (트렌드 파이프라인) |
| `RUN_WORKER` | `true`면 이 인스턴스에서 워커와 정리 작업 실행 |
| `WORKER_CONCURRENCY` | 인스턴스당 동시 처리 건수 (기본 1) |
| `MAX_QUEUE_SIZE` | 대기열 상한 (기본 100) |
| `DEFAULT_PROCESS_SECONDS` | 처리 기록이 없을 때 쓰는 예상 처리 시간 (기본 30초) |
| `STALE_PROCESSING_MINUTES`, `STALE_QUEUED_MINUTES`, `JOB_TTL_HOURS` | 작업 정리 기준 (기본 15분 / 120분 / 24시간) |

## 배포

`master`에 push하면 [.github/workflows/cd.yml](.github/workflows/cd.yml)이 VM의 self-hosted 러너(`vi-be`)에서 실행됩니다.

1. 레포 Secrets의 `BE_ENV`를 VM의 `/opt/vi/be.env`(권한 600)로 쓴다.
2. Docker 이미지를 빌드하고, 컨테이너를 교체해 `--env-file`로 실행한다. 비밀 값은 이미지에 넣지 않는다.
3. `/api/health`가 60초 안에 응답하지 않으면 로그를 출력하고 배포를 실패로 처리한다.

환경 변수 값만 바꿨을 때는 Actions에서 수동 실행(`workflow_dispatch`)으로 다시 배포합니다.

## 폴더 구조

```
src/
  server.js            앱 진입점, 라우터 연결, 워커 시작/종료
  config/              DB 연결, Firebase Admin, 기본 조합 상수
  routes/              URL ↔ 컨트롤러 연결
  controllers/         요청 검증, 응답 (얼굴 검사 미들웨어 포함)
  services/            Azure SQL, Blob, Face, Service Bus, ML 호출 로직
  middlewares/         Firebase 토큰 검증
  workers/             큐 워커, 작업 정리
naver-hair-trends/     네이버 트렌드 수집 파이프라인 (Python)
openapi.yaml           API 문서
```

## 보안 메모

- `local.env`, `.env*`(`.env.sample` 제외), `*.pem`, `*.key`, `*credential*.json`, `naver_key.txt`는 `.gitignore`로 막혀 있습니다.
- 사용자 사진(`*.jpg`, `*.png` 등)도 커밋되지 않게 막혀 있습니다.
- 운영 값은 GitHub Secrets의 `BE_ENV` 하나로만 관리합니다.
