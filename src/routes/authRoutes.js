import express from 'express';
import verifyToken from '../middlewares/authMiddleware.js';
import { login, me, withdraw } from '../controllers/authController.js';

const router = express.Router();

router.post('/login', verifyToken, login);
router.get('/me', verifyToken, me);
router.delete('/me', verifyToken, withdraw);

export default router;