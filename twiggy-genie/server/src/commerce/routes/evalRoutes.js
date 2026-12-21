import { Router } from 'express';
import { createEvalToken } from '../services/authService.js';

const router = Router();

router.post('/token', async (req, res) => {
  const result = await createEvalToken(req.body || {});
  res.status(201).json(result);
});

export default router;
