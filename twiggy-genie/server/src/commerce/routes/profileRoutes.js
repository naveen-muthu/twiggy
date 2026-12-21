import { Router } from 'express';
import { requireAuth } from '../middleware/auth.js';
import { fetchUserProfile, updateUserProfile } from '../services/profileService.js';

const router = Router();

router.use(requireAuth);

router.get('/', async (req, res) => {
  const result = await fetchUserProfile(req.user.id);
  res.status(200).json(result);
});

router.put('/', async (req, res) => {
  const result = await updateUserProfile(req.user.id, req.body || {});
  res.status(200).json(result);
});

router.patch('/', async (req, res) => {
  const result = await updateUserProfile(req.user.id, req.body || {});
  res.status(200).json(result);
});

export default router;
