import express from 'express';
import verifyToken from '../middlewares/authMiddleware.js';
import { login, me } from '../controllers/authController.js';

const router = express.Router();

router.post('/login', verifyToken, login);
router.get('/me', verifyToken, me);

export default router;