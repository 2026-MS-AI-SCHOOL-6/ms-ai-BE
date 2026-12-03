<p align="center">
  <img src="docs/images/miro_logo.png" alt="MIRO" width="250">
</p>

<h3 align="center">변화를 고민하는 순간, MIRO</h3>

<p align="center">
  🔗 <a href="https://miro-hair.kro.kr/">https://miro-hair.kro.kr</a>
</p>

# MIRO Backend

얼굴 사진 한 장으로 다양한 헤어스타일을 미리 입혀 볼 수 있는 **MIRO** 서비스의 백엔드입니다.
사진을 받아 얼굴을 검사하고, 합성 작업을 대기열에 넣은 뒤, 워커가 추론 서버(ML)에 합성을 요청해 결과를 저장합니다.

<p align="center">
  <img src="https://img.shields.io/badge/Node.js-24-5FA04E?logo=nodedotjs&logoColor=white" alt="Node.js">
  <img src="https://img.shields.io/badge/Express-5.1-000000?logo=express&logoColor=white" alt="Express">
  <img src="https://img.shields.io/badge/Firebase-Auth-DD2C00?logo=firebase&logoColor=white" alt="Firebase">
  <img src="https://img.shields.io/badge/Docker-Container-2496ED?logo=docker&logoColor=white" alt="Docker">
  <br>
  <img src="https://img.shields.io/badge/Azure_SQL-Database-0078D4" alt="Azure SQL">
  <img src="https://img.shields.io/badge/Azure_Blob-Storage-0078D4" alt="Azure Blob Storage">
  <img src="https://img.shields.io/badge/Azure_Service_Bus-Queue-0078D4" alt="Azure Service Bus">
  <img src="https://img.shields.io/badge/Azure_AI-Face-0078D4" alt="Azure AI Face">
</p>

프로젝트 전체 소개는 [2026-MS-AI-SCHOOL-6](https://github.com/2026-MS-AI-SCHOOL-6)에서 볼 수 있습니다.

| 레포지토리 | 설명 |
|---|---|
| [ms-ai-FE](https://github.com/2026-MS-AI-SCHOOL-6/ms-ai-FE) | 프론트엔드 (React, nginx) |
| **ms-ai-BE** | 백엔드 (이 레포지토리) |
| [ms-ai-ML](https://github.com/2026-MS-AI-SCHOOL-6/ms-ai-ML) | 헤어스타일 합성 추론 서버 (FastAPI) |

## 목차

1. [기술 스택](#기술-스택)
2. [서비스 아키텍처](#서비스-아키텍처)
3. [주요 기능](#주요-기능)
4. [데이터베이스](#데이터베이스)
5. [API](#api)
6. [폴더 구조](#폴더-구조)
7. [실행 방법](#실행-방법)
8. [트렌드 수집 파이프라인](#트렌드-수집-파이프라인)
9. [배포](#배포)
10. [알아 둘 점](#알아-둘-점)

<br>

## 기술 스택

| 구분 | 기술 | 용도 |
|---|---|---|
| 런타임 | Node.js 24 (ES Modules) | 서버 실행 환경 |
| 웹 프레임워크 | Express (`express` 5.1) | REST API |
| 데이터베이스 | Azure SQL Database (`mssql` 12) | 회원, 히스토리, 작업 상태, 카탈로그 |
| 이미지 저장소 | Azure Blob Storage (`@azure/storage-blob` 12) | 원본·결과 이미지 저장, SAS URL 발급, 고객 관리형 키(CMK) 암호화 |
| 작업 대기열 | Azure Service Bus (`@azure/service-bus` 7) | 합성 작업을 순서대로 워커에 전달 |
| 얼굴 유효성 검사 | Azure AI Face API | 얼굴 수, 머리 착용물, 얼굴 위치 확인 |
| 인증 | Firebase Authentication (`firebase-admin` 14) | ID 토큰 검증, 회원 탈퇴 시 계정 삭제 |
| 파일 업로드 | Multer (`multer` 2) | 이미지를 메모리로만 받기 (디스크에 남기지 않음) |
| ML 호출 | Axios (`axios` 1, `form-data` 4) | 추론 서버에 이미지와 선택값 전송 |
| API 문서 | OpenAPI 3 · Swagger UI (`swagger-ui-express` 5) | `/docs`에서 API 명세 제공 |
| 배포 | Docker (`node:24-alpine`) · GitHub Actions | self-hosted runner로 BE VM에 배포 |
| 인프라 | Azure VM (Ubuntu 24.04) · VNet · NSG | BE는 내부망에서만 접근 가능 |
| 보안·모니터링 | Azure Key Vault · Log Analytics | Blob 암호화 키 보관, 진단 로그 |

<br>

## 서비스 아키텍처

<p align="center">
  <img src="docs/images/architecture.png" alt="MIRO 서비스 아키텍처" width="100%">
</p>

- FE·BE·ML은 각각 Azure VM에서 **Docker 컨테이너**로 실행되고, 세 VM은 같은 **가상 네트워크(VNet)** 안에 있습니다.
- 인터넷에 열려 있는 곳은 FE VM(nginx)뿐입니다. BE와 ML은 **NSG**로 외부 접근을 막고, VNet 안에서만 통신합니다.
- 브라우저의 `/api` 요청은 nginx가 BE로 전달합니다.
- 로그인·회원가입은 브라우저가 Firebase와 직접 처리하고, BE는 요청에 담긴 ID 토큰만 검증합니다.

<br>

## 주요 기능

사용자가 서비스를 이용하는 순서대로 정리했습니다. 결과가 나온 뒤에는 회원·비회원에 따라 저장과 삭제 방식이 나뉩니다.

<p align="center">
  <img src="docs/images/feature_flow.png" alt="MIRO 기능 흐름" width="100%">
</p>

**핵심 요약**
- 합성 요청을 **대기열(Service Bus)** 에 넣고 워커가 한 건씩 처리해, GPU 서버 한 대로도 요청이 몰릴 때 안정적으로 동작합니다.
- 합성 전에 **얼굴 유효성 검사**로 쓸 수 없는 사진을 미리 걸러 GPU 시간을 아낍니다.
- 이미지는 공개 주소 없이 **유효 시간이 정해진 SAS URL**로만 내려주고, 저장할 때는 **CMK로 암호화**합니다.
- 회원 탈퇴와 히스토리 삭제는 **한 트랜잭션**으로 DB를 지운 뒤 이미지 파일까지 정리합니다.

### 1. 회원 인증
- 로그인과 회원가입은 브라우저가 Firebase Authentication으로 직접 처리합니다. BE는 모든 회원 API에서 `Authorization: Bearer <ID 토큰>`을 검증해 사용자를 확인하고, 우리 DB의 회원 정보를 관리합니다. 토큰이 없거나 잘못되면 401입니다.
- `POST /api/auth/login`은 회원가입과 로그인을 함께 처리합니다. 처음이면 회원을 만들어 `201`, 이미 있으면 마지막 접속 시간을 갱신해 `200`을 돌려줍니다.
- 같은 사용자가 동시에 두 번 로그인해 생성이 겹쳐도, 오류 대신 기존 회원 정보를 돌려줍니다.

### 2. 헤어스타일 선택지 (카탈로그)
- 헤어스타일·기장·컬러 목록을 제공하고, 스타일과 기장을 고르면 선택할 수 있는 컬을 알려 줍니다(`GET /api/styles/:id/options`).
- 스타일 목록은 기장별로 거를 수 있고(`category`), 띄어쓰기를 무시하고 이름으로 검색할 수 있습니다(`search`).
- 네이버 검색어 트렌드로 만든 데이터와 맞춰 **트렌드 TOP 10**을 제공하고, 목록의 각 스타일에 트렌드 여부(`isTrend`)를 표시합니다.
- 비활성(`isAvailable = 0`) 항목은 목록과 합성 조합에서 모두 빠집니다.

### 3. 얼굴 유효성 검사
합성에 쓸 수 있는 사진인지 Azure Face API로 먼저 확인합니다. 원본 사진과 레퍼런스 사진 모두 검사합니다.

| 거절 사유 | 응답 |
|---|---|
| 얼굴이 없거나 두 명 이상 | 422 |
| 모자 같은 머리 착용물 (신뢰도 0.8 이상) | 422 |
| 얼굴이 사진 가장자리에 너무 붙음 (여백 2% 미만) | 422 |
| JPG·PNG가 아니거나 6MB 초과 | 415 / 413 |
| Face API 응답 없음 (10초) | 504 |

### 4. 헤어스타일 합성 (대기열 처리)
GPU 서버 한 대가 한 번에 한 건씩 처리하기 때문에, 합성 요청을 바로 처리하지 않고 **대기열에 넣어 순서대로** 처리합니다.
API 서버는 작업을 등록하고 바로 응답하며, 실제 합성은 **대기열 워커**가 맡습니다.

<p align="center">
  <img src="docs/images/job_flow.png" alt="합성 작업 처리 순서" width="100%">
</p>

1. **작업 등록**: 얼굴 유효성 검사를 통과하면 선택한 조합이 실제로 고를 수 있는 조합인지 확인하고, 원본 이미지를 Blob에 올립니다. 작업을 `queued`로 기록한 뒤 Service Bus 큐(`inference-jobs`)에 `jobId`를 보내고, FE에 바로 `202`와 대기 순번·예상 대기 시간을 돌려줍니다.
2. **합성**: 워커가 `jobId`를 받아 작업을 `processing`으로 바꾸고, ML 서버에 합성을 요청합니다(최대 60초). 받은 결과 이미지를 Blob에 저장하고, 회원이면 히스토리에도 기록합니다.
3. **결과 확인**: FE는 `GET /api/jobs/:id`로 상태를 확인하고, 완료되면 받은 SAS URL(10분)로 결과 이미지를 표시합니다.

**합성 종류** — `POST /api/jobs` 하나로 처리하며, 요청에 담긴 필드에 따라 합성 종류와 ML 주소가 정해집니다.

| 종류 | 설명 | 요청 필드 | ML 주소 |
|---|---|---|---|
| 스타일 합성 | 목록에서 고른 스타일·기장·컬·컬러를 입힘 | `image` + `styleId` · `lengthId` · `curlId` · `colorId` | `/v1/transform` |
| 염색 | 지금 헤어스타일은 두고 컬러만 바꿈 | `image` + `colorId` | `/v1/dye` |
| 레퍼런스 합성 | 다른 사진 속 헤어스타일을 내 얼굴에 따라 입힘 | `image` + `referenceImage` + `colorId` | `/v1/reference` |
| 재생성 | 이전 작업과 같은 조건으로 다른 결과를 다시 만듦 | `sourceJobId` + 위와 같은 선택값 (이미지 없음) | 각 주소 뒤에 `/retry` |

- 염색과 레퍼런스 합성은 서버가 스타일·기장·컬을 "현재 스타일 유지" 조합으로 채웁니다.
- 재생성은 이전 원본을 그대로 쓰므로 얼굴 검사와 업로드를 건너뜁니다. 재생성 번호를 ML에 함께 보내서 매번 다른 결과가 나옵니다.
- **예상 대기 시간** = (내 앞 작업 수 ÷ 동시 처리 수 + 1) × 최근 완료된 20건의 평균 처리 시간 (동시 처리 수 = `WORKER_CONCURRENCY`, 기본 1)
- **대기열 상한**: 대기 중인 작업이 100건 이상이면 새 요청을 `503`으로 거절합니다.
- **실패 처리**: 등록 중 오류가 나면 이번에 올린 이미지를 지웁니다. 합성은 다시 시도하지 않고, 처리 도중 서버가 재시작돼 같은 메시지가 다시 오면 실패로 기록합니다.
- **중복 처리 방지**: 상태가 `queued`인 작업만 `processing`으로 바꿀 수 있어서, 같은 작업이 두 번 처리되지 않습니다.

### 5. 작업 상태와 정리
작업은 `queued` → `processing` → `done` 순서로 바뀌고, 문제가 생기면 `failed`가 됩니다.
완료 후에는 회원·비회원에 따라 결과를 보관하는 방식이 다릅니다.

<p align="center">
  <img src="docs/images/job_status.png" alt="합성 작업 상태 변화" width="90%">
</p>

- `GET /api/jobs/:id` 응답: 대기 중이면 대기 순번·예상 시간, 완료면 결과 이미지 주소와 히스토리 id(회원), 실패면 실패 사유
- 회원 작업은 본인만 조회할 수 있고, 다른 계정에는 작업이 없는 것처럼 `404`로 응답합니다.
- 10분마다 도는 정리 작업이 15분 넘게 처리 중이거나 120분 넘게 대기 중인 작업을 실패로 바꾸고, 끝난 지 24시간이 지난 작업 기록을 지웁니다.

FE는 `GET /api/jobs/:id`로 받은 대기 순번과 예상 시간을 화면에 이렇게 보여 줍니다.

<p align="center">
  <img src="docs/images/queue_wait.png" alt="대기 순번과 예상 시간 화면" width="60%">
</p>

### 6. 히스토리
- 회원의 합성 결과를 최신순으로 보여 줍니다. 한 번에 20건씩(최대 50건) 페이지로 나눠 조회합니다.
- 결과·원본·레퍼런스 사진은 조회할 때마다 **30분짜리 SAS URL**로 바꿔서 내려줍니다.
- 삭제할 때는 한 트랜잭션으로 피드백 → 히스토리 → 원본 이미지 기록 → 작업 기록 순서로 지우고, 커밋한 뒤 Blob 파일을 지웁니다.
- 같은 원본으로 만든 다른 히스토리(재생성 결과)가 남아 있으면 원본 이미지는 지우지 않습니다.

### 7. 피드백
- 본인의 완료된 히스토리 한 건마다 별점(1~5)과 의견(최대 1000자)을 **한 번** 남길 수 있습니다.
- 다른 사람의 히스토리는 `404`, 완료되지 않은 결과는 `400`, 이미 남겼으면 `409`입니다.

### 8. 회원 · 비회원 데이터 보관
로그인 없이도 합성할 수 있습니다. 결과를 보관하고 지우는 방식은 회원 여부에 따라 다릅니다.

| | 회원 | 비회원 |
|---|---|---|
| 히스토리 | 저장 (목록·상세 조회) | 남기지 않음 |
| 피드백 | 남길 수 있음 | 없음 |
| 이미지 저장 위치 | `user-images/`, `result-images/` | `user-images/guest/`, `result-images/guest/` |
| 결과 이미지 보기 | 히스토리 조회 시 30분짜리 SAS URL | 작업 조회 시 10분짜리 SAS URL |
| 직접 삭제 | 히스토리 삭제·회원 탈퇴 시 **DB와 이미지를 바로 삭제** | 결과 이미지를 직접 삭제 가능 (`DELETE /api/history/guest/:jobId`) |
| 자동 삭제 | 없음 (본인이 지울 때까지 보관) | **1일 후 자동 삭제** (Blob 수명 주기 규칙) |

- 회원은 데이터를 본인이 관리합니다. 히스토리를 지우거나 탈퇴하면 DB 행과 Blob 이미지가 곧바로 함께 지워집니다.
- 비회원은 계정이 없어 데이터를 남기지 않는 쪽으로 설계했습니다. `guest/` 이미지는 하루가 지나면 저장소가 자동으로 지웁니다.
- 비회원의 직접 삭제는 `guest/` 아래 결과 이미지만 지우며, 아직 끝나지 않은 작업은 `409`입니다.
- 작업 기록(`InferenceJob`)은 회원·비회원 모두 끝난 지 24시간이 지나면 정리 작업이 지웁니다.

### 9. 회원 탈퇴
1. 처리 중인 합성 작업이 있으면 `409`로 막습니다. 워커가 처리 도중 결과 이미지를 새로 올릴 수 있기 때문입니다.
2. 한 트랜잭션으로 피드백 → 히스토리 → 원본 이미지 기록 → 작업 기록 → 회원 순서로 지웁니다.
3. 커밋한 뒤 이 회원의 Blob 이미지를 모두 지웁니다. 일부가 실패해도 DB는 되돌리지 않고 로그를 남깁니다.
4. 마지막으로 Firebase 계정을 지웁니다. 계정이 남으면 같은 토큰으로 다시 가입될 수 있기 때문입니다.

<br>

## 데이터베이스

Azure SQL Database의 실제 스키마 기준 ERD입니다.

<p align="center">
  <img src="docs/images/erd.png" alt="MIRO ERD" width="100%">
</p>

| 테이블 | 용도 |
|---|---|
| `Users` | 회원 (`userId` = Firebase uid) |
| `UserImage` | 회원이 올린 원본 이미지 |
| `StyleHistory` | 회원의 합성 결과 (히스토리) |
| `Feedback` | 히스토리 한 건에 대한 별점·의견 (한 건에 하나) |
| `InferenceJob` | 합성 작업과 상태 (`queued` / `processing` / `done` / `failed`) |
| `HairStyle` · `HairLength` · `HairCurl` · `HairColor` | 카탈로그. 각 행의 `modelTag`를 ML에 넘깁니다 |
| `HairStyleLength` · `HairStyleLengthCurl` | 고를 수 있는 스타일·기장·컬 조합 |

- `StyleHistory`와 `InferenceJob`의 `styleId`·`lengthId`·`curlId`는 `HairStyleLengthCurl`의 조합을 함께 참조해서, 없는 조합은 저장되지 않습니다.
- 점선(`StyleHistory.userImageId` → `UserImage`)은 DB 제약조건 없이 코드에서만 맞추는 참조입니다. `(userId, userImageId)` 복합 외래 키를 추가하면 DB에서도 보장할 수 있습니다.

<br>

## API

전체 명세는 서버 실행 후 **`/docs`**(Swagger UI)에서 볼 수 있습니다. 원본은 [`openapi.yaml`](openapi.yaml)입니다.

| 메서드 | 경로 | 인증 | 설명 |
|---|---|---|---|
| GET | `/api/health` | - | 헬스체크 (BE, ML 연결 상태) |
| GET | `/api/styles` | - | 헤어스타일 목록 |
| GET | `/api/styles/:id/options` | - | 스타일·기장별 선택 가능한 컬 |
| GET | `/api/lengths` | - | 기장 목록 |
| GET | `/api/colors` | - | 헤어컬러 목록 |
| POST | `/api/auth/login` | 필수 | 로그인 (처음이면 회원가입) |
| GET | `/api/auth/me` | 필수 | 내 정보 조회 |
| DELETE | `/api/auth/me` | 필수 | 회원 탈퇴 |
| POST | `/api/jobs` | 선택 | 합성 작업 등록·재생성 |
| GET | `/api/jobs/:id` | 선택 | 작업 상태·대기 순번·결과 조회 |
| GET | `/api/history` | 필수 | 히스토리 목록 |
| GET | `/api/history/:id` | 필수 | 히스토리 상세 |
| DELETE | `/api/history/:id` | 필수 | 히스토리 삭제 |
| DELETE | `/api/history/guest/:jobId` | - | 비회원 결과 삭제 |
| POST | `/api/feedback` | 필수 | 합성 결과 피드백 등록 |
| POST | `/api/upload` | - | FE ↔ BE ↔ ML 연결 확인용 (실제 합성은 `/api/jobs`) |

인증 `선택`은 토큰이 없으면 비회원, 있으면 회원으로 처리합니다.

<br>

## 폴더 구조

```
ms-ai-BE
├── src
│   ├── server.js          # 진입점: 라우터 연결, DB 연결 후 서버 시작, 워커 시작
│   ├── config             # DB 연결, Firebase Admin, 염색·레퍼런스 합성용 기본 조합
│   ├── routes             # URL과 컨트롤러 연결
│   ├── controllers        # 요청 검증과 응답
│   ├── middlewares        # Firebase 토큰 검증
│   ├── services           # DB·Blob·Service Bus·Face API·ML 호출 로직
│   └── workers
│       ├── inferenceWorker.js   # 대기열 워커 (Service Bus → ML 합성 → 결과 저장)
│       └── jobCleanup.js        # 오래된 작업 정리 (10분 주기)
├── naver-hair-trends      # 네이버 검색어 트렌드 수집 스크립트 (Python, 별도 실행)
├── docs/images            # README 이미지
├── openapi.yaml           # API 명세 (Swagger UI 원본)
├── Dockerfile
└── .github/workflows/cd.yml   # 배포 워크플로
```

요청은 `routes → (middlewares) → controllers → services` 순서로 흐릅니다.

| 계층 | 역할 |
|---|---|
| `routes` | 주소와 미들웨어 실행 순서를 정합니다 |
| `middlewares` | Firebase 토큰을 검증합니다 |
| `controllers` | 입력을 검증하고, 상태 코드와 응답 모양을 정합니다 |
| `services` | DB 쿼리, Blob, Service Bus, Face API, ML 호출을 맡습니다 |
| `workers` | 대기열 처리와 주기적인 작업 정리를 맡습니다 (API 서버와 같은 프로세스) |
| `config` | DB 연결 풀, Firebase Admin 초기화, 공용 상수를 둡니다 |

<br>

## 실행 방법

**필요한 것**: Node.js 24 이상, 아래 환경 변수에 넣을 Azure·Firebase 리소스

**1. 패키지 설치**

```bash
npm ci
```

**2. 환경 변수 파일 만들기** (`local.env`는 git에 올라가지 않습니다)

```bash
# macOS · Linux
cp .env.sample local.env
```

```powershell
# Windows PowerShell
Copy-Item .env.sample local.env
```

`local.env`에 아래 값을 채웁니다. 전체 키 목록은 [`.env.sample`](.env.sample)을 참고하세요.

| 이름 | 설명 |
|---|---|
| `AZURE_SQL_*` | Azure SQL 접속 정보 (서버·DB·계정·비밀번호). 연결되지 않으면 서버가 시작하지 않습니다 |
| `AZURE_STORAGE_CONNECTION_STRING` | 이미지를 저장하는 Blob Storage 연결 문자열 |
| `SERVICEBUS_CONNECTION_STRING` | 합성 작업 대기열(Service Bus) 연결 문자열 |
| `AZURE_FACE_ENDPOINT` / `AZURE_FACE_KEY` | 얼굴 유효성 검사(Face API) 주소와 키 |
| `FIREBASE_*` | 로그인 토큰 검증용 Firebase 서비스 계정 정보 |
| `ML_URL` | 합성을 요청할 추론 서버 주소 (기본 `http://127.0.0.1:8000`) |
| `RUN_WORKER` | `true`일 때만 대기열 워커가 함께 실행됩니다. 없으면 작업이 대기 상태에서 넘어가지 않습니다 |

**3. 개발 서버 실행** (파일이 바뀌면 자동으로 다시 시작합니다)

```bash
npm run dev
```

- 서버 주소는 `http://localhost:<PORT>`이고, API 문서는 `http://localhost:<PORT>/docs`입니다.
- DB에 연결되지 않으면 서버를 시작하지 않고 종료합니다.
- 대기열 워커와 작업 정리는 `RUN_WORKER=true`일 때만 함께 실행됩니다.

<br>

## 트렌드 수집 파이프라인

`naver-hair-trends/`는 네이버 검색어 트렌드를 모아 `recommendations.json`을 만드는 Python 스크립트입니다.
BE 서버는 이 스크립트를 실행하지 않고, 만들어진 JSON 파일만 읽어 **트렌드 TOP 10**을 만듭니다.

```bash
cd naver-hair-trends
python -X utf8 run_pipeline.py
```

- BE는 `recommendations.json`의 인기 스타일 상위 20개 이름을 DB의 헤어스타일 이름과 맞춰 TOP 10을 고릅니다.
- 맞는 스타일이 부족하면 코드에 정해 둔 기본 스타일로 채웁니다. JSON을 읽지 못해도 오류 없이 기본 스타일을 씁니다.
- 실행에 필요한 네이버 API 키 설정과 결과 파일 설명은 [`naver-hair-trends/README.md`](naver-hair-trends/README.md)를 참고하세요.

<br>

## 배포

`master` 브랜치에 push하면 GitHub Actions가 BE VM의 self-hosted runner에서 배포합니다.

1. 레포 Secrets의 `BE_ENV`를 VM의 env 파일로 저장합니다. 비밀 값은 이미지에 넣지 않습니다.
2. Docker 이미지를 빌드하고 기존 컨테이너를 새 컨테이너로 교체합니다 (`--restart unless-stopped`).
3. `/api/health`가 응답할 때까지 헬스체크를 하고, 실패하면 컨테이너 로그를 남깁니다.

<br>

## 알아 둘 점

- **워커는 API 서버와 같은 프로세스에서 돕니다.** `RUN_WORKER=true`인 서버가 하나도 없으면 작업이 `queued`에서 넘어가지 않습니다. 시간 초과 작업을 실패로 바꾸는 정리 작업도 같이 멈춥니다.
- `/api/upload` 는 FE ↔ BE ↔ ML 연결 확인용이며, 실제 합성은 `/api/jobs`로 합니다.