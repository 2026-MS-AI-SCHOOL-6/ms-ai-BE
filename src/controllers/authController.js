import { findOrCreateUser, getUserById } from '../services/userService.js';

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

// GET /auth/me  (내 정보 조회)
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