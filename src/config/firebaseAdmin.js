import { initializeApp, getApps, cert } from 'firebase-admin/app';
import { getAuth as getFirebaseAuth } from 'firebase-admin/auth';

// 환경변수는 처음 사용하는 시점에 읽어요 (dotenv 로드 순서와 무관하게 동작)
export function getAuth() {
  if (getApps().length === 0) {
    const { FIREBASE_PROJECT_ID, FIREBASE_CLIENT_EMAIL, FIREBASE_PRIVATE_KEY } = process.env;

    if (!FIREBASE_PROJECT_ID || !FIREBASE_CLIENT_EMAIL || !FIREBASE_PRIVATE_KEY) {
      throw new Error(
        'Firebase 환경변수(FIREBASE_PROJECT_ID, FIREBASE_CLIENT_EMAIL, FIREBASE_PRIVATE_KEY)가 설정되지 않았습니다.'
      );
    }

    // 값 양끝에 따옴표가 섞여 들어와도(서버 환경) 제거하고,
    // 한 줄로 저장된 \n 문자를 실제 줄바꿈으로 바꿔요.
    const privateKey = FIREBASE_PRIVATE_KEY.trim()
      .replace(/^["']|["']$/g, '')
      .replace(/\\n/g, '\n');

    initializeApp({
      credential: cert({
        projectId: FIREBASE_PROJECT_ID,
        clientEmail: FIREBASE_CLIENT_EMAIL,
        privateKey,
      }),
    });
  }
  return getFirebaseAuth();
}