# Azure Face 사진 검사

헤어 합성 요청에 올라온 사진에서 얼굴이 한 개 감지되는지와 모자 등 머리 착용물이 있는지, 얼굴 영역과 사진 가장자리 사이에 여백이 있는지 검사합니다. 통과하면 얼굴 수와 위치를 반환합니다. Azure Face Detect v1.2를 사용하고, 요청에서 `detection_01`, `returnFaceAttributes=accessories`, `returnFaceId=false`를 지정합니다. `headwear` 신뢰도가 0.80 이상이면 재촬영을 안내합니다. 이 모듈은 사진과 검사 결과를 파일이나 DB에 저장하지 않습니다. [Microsoft Detect API](https://learn.microsoft.com/en-us/rest/api/face/face-detection-operations/detect?view=rest-face-v1.2)

## 로컬에서 실제 Azure 호출

Node.js 24에서 실행합니다. 별도 npm 패키지 설치는 필요 없습니다.

1. Azure Portal의 **Face 리소스 → 키 및 엔드포인트**에서 **Endpoint**와 **Key 1** 또는 **Key 2**를 확인합니다.
2. PowerShell에서 이 폴더를 열고 `.env`가 없을 때만 `if (-not (Test-Path -LiteralPath .env)) { Copy-Item .env.example .env }`로 만듭니다. `notepad .env`로 열어 `AZURE_FACE_ENDPOINT`에 HTTPS 리소스 주소, `AZURE_FACE_KEY`에 키 값을 입력한 뒤 Ctrl+S로 저장합니다. 이 파일은 Git에서 제외됩니다.
3. 얼굴이 한 명 나온 JPG 또는 PNG 파일을 아래 명령으로 검사합니다.

```powershell
node --env-file-if-exists=.env check-photo.mjs 'C:\사진\test.jpg'
```

통과 응답의 예입니다. 위치의 단위는 픽셀입니다.

```json
{
  "faceCount": 1,
  "headwearDetected": 0,
  "faceRectangle": {"left": 120, "top": 80, "width": 230, "height": 230}
}
```

`headwearDetected`는 정수입니다. `0`은 재촬영 기준 이상의 머리 착용물이 감지되지 않아 사진 검사를 통과했다는 뜻입니다. 감지된 경우에는 HTTP 422 응답에 `headwearDetected: 1`과 재촬영 메시지가 포함됩니다. 얼굴이 없거나 서비스가 실패한 경우에는 이 필드를 생략합니다.

| 결과 | 코드 | HTTP |
| --- | --- | --- |
| 파일 없음 또는 읽을 수 없는 이미지 | `IMAGE_REQUIRED` 또는 `INVALID_IMAGE` | 400 |
| 사진이 6MB 초과 | `IMAGE_TOO_LARGE` | 413 |
| JPG·PNG 외의 형식 | `UNSUPPORTED_IMAGE_FORMAT` | 415 |
| 얼굴 0개 또는 2개 이상 | `NO_FACE` 또는 `MULTIPLE_FACES` | 422 |
| 머리 착용물 감지 | `HEADWEAR_DETECTED` | 422 |
| 얼굴 영역이 사진 가장자리에 너무 가까움 | `FACE_NEAR_EDGE` | 422 |
| 설정 누락 또는 Azure 호출량 제한 | `FACE_NOT_CONFIGURED` 또는 `FACE_BUSY` | 503 |
| Azure 호출·응답 오류 또는 타임아웃 | `FACE_UNAVAILABLE`, `FACE_INVALID_RESPONSE`, `FACE_TIMEOUT` | 502 또는 504 |

여백 검사는 좌우에 사진 너비의 2%, 상하에 사진 높이의 2% 이상을 요구합니다. JPEG는 EXIF 회전을 반영한 크기로 비교합니다. 얼굴 영역 기준이므로 정수리나 머리카락 전체가 보이는지까지 판정하지는 않습니다.

CLI에서 `Azure HTTP 401`이나 `403`이 표시되면 해당 Face 리소스의 키와 엔드포인트가 한 쌍인지, 키 인증과 리소스 네트워크 접근이 허용돼 있는지 확인합니다. `404`면 포털의 리소스 엔드포인트를 다시 확인합니다. 이 예제의 입력은 JPG·PNG 및 최대 6MB로 제한합니다. [Microsoft 입력 요건](https://learn.microsoft.com/en-us/azure/ai-services/face/concept-face-detection)

## ms-ai-BE에 연결

1. `azureFaceService.mjs`를 백엔드의 `src/services/`에 복사합니다.
2. 로컬 개발은 기존 `local.env`에, 서버는 기존 배포 환경 변수에 `AZURE_FACE_ENDPOINT`와 `AZURE_FACE_KEY`를 설정합니다. 키는 서버 설정으로 전달합니다.
3. 프론트에서 사용하는 사진 경로에 검사 코드를 넣습니다. `src/server.js`의 `POST /api/upload`라면 ML에 전송할 `FormData`를 만들기 직전입니다. `src/routes/imageRoutes.js`의 `POST /api/hairport/transform`이라면 필수 필드 검사 뒤, 원본을 Azure Blob Storage에 올리기 직전입니다.

`src/server.js` 기준 import입니다. `src/routes/imageRoutes.js`에서 쓸 때는 경로 앞부분을 `../services/`로 바꿉니다.

```js
import { FacePhotoError, requireSingleFace } from './services/azureFaceService.mjs';
```

기존 업로드 핸들러 내부에 추가합니다. 사진 검사 성공 응답에서 감지값이 필요하면 `requireSingleFace`의 반환 객체에서 `headwearDetected`를 읽습니다.

```js
try {
  await requireSingleFace(req.file.buffer);
} catch (error) {
  if (!(error instanceof FacePhotoError)) throw error;
  if (error.status >= 500) {
    console.warn('Azure Face 검사 실패', { code: error.code, azureStatus: error.azureStatus });
  }
  const body = { code: error.code, error: error.message };
  if (error.headwearDetected === 1) body.headwearDetected = error.headwearDetected;
  return res.status(error.status).json(body);
}
```

`/api/hairport/transform`의 오류 응답 형식을 유지하려면 위 JSON에 `success: false`도 넣습니다. 얼굴 수, 머리 착용물, 여백 검사를 통과하면 기존 합성 흐름이 계속되고, 검사 실패면 ML이나 Blob Storage로 전달하기 전에 응답합니다. 업로드 화면에도 **JPG·PNG, 최대 6MB**를 표시하고, 백엔드의 Multer 제한을 서비스에서 내보내는 `MAX_PHOTO_BYTES`로 맞추면 큰 파일을 메모리에 올리기 전에 거절할 수 있습니다.
