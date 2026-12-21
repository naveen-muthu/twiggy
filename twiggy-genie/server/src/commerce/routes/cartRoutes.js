import { Router } from 'express';
import { requireAuth } from '../middleware/auth.js';
import {
  addToCart,
  clearActiveCart,
  getActiveCart,
  getCartByIdForUser,
  removeCartItem,
  updateCartDelivery,
  updateCartItemQuantity,
} from '../services/cartService.js';

const router = Router();

router.use(requireAuth);

router.get('/', async (req, res) => {
  const result = await getActiveCart(req.user.id);
  res.status(200).json(result);
});

router.get('/:cartId', async (req, res, next) => {
  if (!/^\d+$/.test(req.params.cartId)) {
    return next();
  }
  const result = await getCartByIdForUser(req.user.id, Number(req.params.cartId));
  res.status(200).json(result);
});

router.post('/items', async (req, res) => {
  const { dish_id, quantity, delivery_address, delivery_lat, delivery_lng, now } = req.body || {};
  const result = await addToCart(req.user.id, {
    dishId: dish_id,
    quantity: quantity ?? 1,
    deliveryAddress: delivery_address,
    deliveryLat: delivery_lat,
    deliveryLng: delivery_lng,
    now,
  });
  res.status(200).json(result);
});

router.patch('/items/:dishId', async (req, res) => {
  const { quantity } = req.body || {};
  const result = await updateCartItemQuantity(req.user.id, req.params.dishId, quantity);
  res.status(200).json(result);
});

router.delete('/items/:dishId', async (req, res) => {
  const result = await removeCartItem(req.user.id, req.params.dishId);
  res.status(200).json(result);
});

router.delete('/', async (req, res) => {
  const result = await clearActiveCart(req.user.id);
  res.status(200).json(result);
});

router.put('/delivery', async (req, res) => {
  const { delivery_address, delivery_lat, delivery_lng } = req.body || {};
  const result = await updateCartDelivery(req.user.id, {
    deliveryAddress: delivery_address,
    deliveryLat: delivery_lat,
    deliveryLng: delivery_lng,
  });
  res.status(200).json(result);
});

export default router;
