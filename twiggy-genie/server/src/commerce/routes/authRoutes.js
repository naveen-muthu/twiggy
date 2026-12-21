import { Router } from 'express';
import { requireAuth } from '../middleware/auth.js';
import { login, logout, signup } from '../services/authService.js';
import { fetchUserProfile } from '../services/profileService.js';

const router = Router();

router.post('/signup', async (req, res) => {
  const result = await signup(req.body || {});
  res.status(201).json(result);
});

router.post('/login', async (req, res) => {
  const result = await login(req.body || {});
  res.status(200).json(result);
});

router.post('/logout', requireAuth, async (req, res) => {
  const result = await logout(req.user.tokenHash);
  res.status(200).json(result);
});

router.get('/me', requireAuth, async (req, res) => {
  const data = await fetchUserProfile(req.user.id);
  res.status(200).json(data);
});

export default router;
