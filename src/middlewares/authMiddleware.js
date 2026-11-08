import { getAuth } from '../config/firebaseAdmin.js';

function extractToken(req) {
  const header = req.headers.authorization || '';
  return header.startsWith('Bearer ') ? header.slice(7) : null;
}

// 로그인 필수: 토큰이 없거나 잘못되면 401
export default async function verifyToken(req, res, next) {
  const token = extractToken(req);
  if (!token) {
    return res.status(401).json({ error: '인증 토큰이 없습니다.' });
  }

  // 서버 설정(환경변수, 비공개 키) 문제는 토큰 문제와 구분해서 500으로 돌려준다.
  let auth;
  try {
    auth = getAuth();
  } catch (err) {
    console.error('Firebase 설정 오류:', err.stack || err.message);
    return res.status(500).json({ error: '서버의 Firebase 설정에 문제가 있습니다.' });
  }

  try {
    req.firebaseUser = await auth.verifyIdToken(token);
    next();
  } catch (err) {
    // 원인을 터미널에서 확인할 수 있게 남긴다 (토큰 값은 남기지 않는다)
    console.error('토큰 검증 실패:', err.code || '', err.message);
    return res.status(401).json({ error: '유효하지 않거나 만료된 토큰입니다.' });
  }
}

// 로그인 선택: 비회원도 통과, 유효한 토큰이 있으면 req.firebaseUser를 채운다.
export async function optionalAuth(req, res, next) {
  const token = extractToken(req);
  if (token) {
    try {
      req.firebaseUser = await getAuth().verifyIdToken(token);
    } catch (err) {
      // 잘못된 토큰이나 설정 문제는 비회원으로 취급
      console.error('optionalAuth 토큰 검증 실패:', err.code || '', err.message);
    }
  }
  next();
}