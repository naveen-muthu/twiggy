import { Router } from 'express';
import { optionalAuth } from '../middleware/auth.js';
import {
  getRestaurantById,
  getRestaurantMenu,
  searchRestaurants,
} from '../services/restaurantService.js';

const router = Router();

router.get('/', optionalAuth, async (req, res) => {
  const restaurants = await searchRestaurants(req.query, req.user);
  res.status(200).json({ count: restaurants.length, restaurants });
});

router.get('/:id', optionalAuth, async (req, res) => {
  const restaurant = await getRestaurantById(req.params.id, req.query, req.user);
  res.status(200).json({ restaurant });
});

router.get('/:id/menu', optionalAuth, async (req, res) => {
  const menu = await getRestaurantMenu(req.params.id, req.query, req.user);
  res.status(200).json(menu);
});

export default router;
