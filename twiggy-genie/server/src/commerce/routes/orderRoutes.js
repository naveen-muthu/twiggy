import { Router } from 'express';
import { requireAuth } from '../middleware/auth.js';
import {
  getOrderLocationState,
  getOrderRouteBundle,
  updateDeliveryPartnerLocation,
} from '../services/deliveryTrackingService.js';
import {
  advanceOrderStatus,
  cancelOrder,
  confirmHighValueOrder,
  confirmOrder,
  getUserOrder,
  listUserOrders,
  placeOrder,
  previewOrder,
  rejectConfirmation,
} from '../services/orderService.js';

const router = Router();

router.use(requireAuth);

router.post('/preview', async (req, res) => {
  const {
    conversation_id,
    tip_amount,
    delivery_address,
    delivery_lat,
    delivery_lng,
    now,
  } = req.body || {};

  const result = await previewOrder(req.user.id, {
    conversationId: conversation_id ?? null,
    tipAmount: tip_amount ?? 0,
    deliveryAddress: delivery_address,
    deliveryLat: delivery_lat,
    deliveryLng: delivery_lng,
    now,
  });
  res.status(201).json(result);
});

router.post('/confirmations/:id/confirm', async (req, res) => {
  const result = await confirmOrder(req.user.id, req.params.id);
  res.status(200).json(result);
});

router.post('/confirmations/:id/confirm-high-value', async (req, res) => {
  const result = await confirmHighValueOrder(req.user.id, req.params.id);
  res.status(200).json(result);
});

router.post('/confirmations/:id/reject', async (req, res) => {
  const result = await rejectConfirmation(req.user.id, req.params.id);
  res.status(200).json(result);
});

router.post('/', async (req, res) => {
  const {
    confirmation_id,
    conversation_id,
    delivery_name,
    delivery_phone,
    delivery_address,
    delivery_note,
    payment_method,
    now,
  } = req.body || {};

  const order = await placeOrder(req.user.id, {
    confirmationId: confirmation_id,
    conversationId: conversation_id ?? null,
    deliveryName: delivery_name,
    deliveryPhone: delivery_phone,
    deliveryAddress: delivery_address,
    deliveryNote: delivery_note,
    paymentMethod: payment_method,
    now,
  });
  res.status(201).json({ order });
});

router.get('/', async (req, res) => {
  const orders = await listUserOrders(req.user.id);
  res.status(200).json({ count: orders.length, orders });
});

router.get('/:id', async (req, res) => {
  const order = await getUserOrder(req.user.id, req.params.id);
  res.status(200).json({ order });
});

router.get('/:id/track', async (req, res) => {
  const order = await getUserOrder(req.user.id, req.params.id);
  res.status(200).json({
    order_code: order.order_code,
    status: order.status,
    eta: order.eta,
    timestamps: order.timestamps,
    cancel_reason: order.cancel_reason,
  });
});

router.get('/:id/location', async (req, res) => {
  const resolveAddress = req.query.resolve === '1' || req.query.resolve === 'true';
  const tracking = await getOrderLocationState(req.user.id, req.params.id, { resolveAddress });
  res.status(200).json(tracking);
});

router.post('/:id/location', async (req, res) => {
  const { lat, lng, accuracy_meters, heading_deg, speed_mps, source } = req.body || {};
  const tracking = await updateDeliveryPartnerLocation(req.user.id, req.params.id, {
    lat,
    lng,
    accuracy_meters,
    heading_deg,
    speed_mps,
    source,
  });
  res.status(200).json(tracking);
});

router.get('/:id/route', async (req, res) => {
  const bundle = await getOrderRouteBundle(req.user.id, req.params.id);
  res.status(200).json(bundle);
});

router.post('/:id/cancel', async (req, res) => {
  const { reason } = req.body || {};
  const order = await cancelOrder(req.user.id, req.params.id, reason);
  res.status(200).json({ order });
});

router.post('/:id/simulate-next', async (req, res) => {
  const { target_status } = req.body || {};
  const order = await advanceOrderStatus(req.user.id, req.params.id, target_status ?? null);
  res.status(200).json({ order });
});

export default router;
