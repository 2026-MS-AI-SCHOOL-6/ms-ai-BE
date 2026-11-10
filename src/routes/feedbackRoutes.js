import express from 'express';
import { postFeedback } from '../controllers/feedbackController.js';
import verifyToken from '../middlewares/authMiddleware.js';

const router = express.Router();

// POST /api/feedback  (server.js에서 app.use('/api', feedbackRoutes)로 장착)
router.post('/feedback', verifyToken, postFeedback);  

export default router;