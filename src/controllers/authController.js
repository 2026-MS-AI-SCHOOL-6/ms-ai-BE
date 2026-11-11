import { findOrCreateUser, getUserById, deleteUserAccount, AccountDeletionError, } from '../services/userService.js';
import { getAuth } from '../config/firebaseAdmin.js';

// POST /auth/login  (회원가입 + 로그인 통합)
export const login = async (req, res) => {
  try {
    const { user, isNewUser } = await findOrCreateUser(req.firebaseUser);
    res.status(isNewUser ? 201 : 200).json({ user, isNewUser });
  } catch (err) {
    console.error('login error:', err);
    res.status(500).json({ message: '로그인 처리 중 오류가 발생했습니다.' });
  }
};

// GET /auth/me  (내 정보 조회)s
export const me = async (req, res) => {
  try {
    const user = await getUserById(req.firebaseUser.uid);
    if (!user) {
      return res
        .status(404)
        .json({ message: '가입되지 않은 사용자입니다. 먼저 /auth/login을 호출하세요.' });
    }
    res.json({ user });
  } catch (err) {
    console.error('me error:', err);
    res.status(500).json({ message: '사용자 조회 중 오류가 발생했습니다.' });
  }
};

// DELETE /auth/me  (회원 탈퇴)
// DB 와 Blob 을 지운 뒤 Firebase 계정도 지운다. Firebase 계정이 남아 있으면
// 같은 토큰으로 /auth/login 을 호출했을 때 다시 가입되기 때문.
export const withdraw = async (req, res) => {
  const userId = req.firebaseUser.uid;
  try {
    const result = await deleteUserAccount(userId);
    if (!result) {
      return res.status(404).json({ message: '가입되지 않은 사용자입니다.' });
    }

    try {
      await getAuth().deleteUser(userId);
    } catch (err) {
      // DB 는 이미 지웠으므로 실패를 응답으로 돌려주지 않고 로그만 남긴다
      if (err.code !== 'auth/user-not-found') {
        console.error('Firebase 계정 삭제 실패:', err.code || '', err.message);
      }
    }

    console.log('회원 탈퇴 완료:', { userId, ...result.deleted, blobFailed: result.blobFailed });
    return res.status(204).end();
  } catch (err) {
    if (err instanceof AccountDeletionError) {
      return res.status(err.status).json({ code: err.code, message: err.message });
    }
    console.error('withdraw error:', err);
    return res.status(500).json({ message: '회원 탈퇴 처리 중 오류가 발생했습니다.' });
  }
};