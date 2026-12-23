import { apiRequest } from './apiClient';

export function previewOrder({ conversationId, tipAmount, deliveryAddress, deliveryLat, deliveryLng }) {
  return apiRequest('/api/orders/preview', {
    method: 'POST',
    body: {
      ...(conversationId ? { conversation_id: conversationId } : {}),
      tip_amount: tipAmount ?? 0,
      ...(deliveryAddress !== undefined ? { delivery_address: deliveryAddress } : {}),
      ...(deliveryLat !== undefined ? { delivery_lat: deliveryLat } : {}),
      ...(deliveryLng !== undefined ? { delivery_lng: deliveryLng } : {}),
    },
  });
}

export function confirmOrder(confirmationId) {
  return apiRequest(`/api/orders/confirmations/${encodeURIComponent(confirmationId)}/confirm`, {
    method: 'POST',
  });
}

export function confirmHighValueOrder(confirmationId) {
  return apiRequest(
    `/api/orders/confirmations/${encodeURIComponent(confirmationId)}/confirm-high-value`,
    { method: 'POST' }
  );
}

export function rejectConfirmation(confirmationId) {
  return apiRequest(`/api/orders/confirmations/${encodeURIComponent(confirmationId)}/reject`, {
    method: 'POST',
  });
}

export function placeOrder({
  confirmationId,
  conversationId,
  deliveryName,
  deliveryPhone,
  deliveryAddress,
  deliveryNote,
  paymentMethod,
}) {
  return apiRequest('/api/orders', {
    method: 'POST',
    body: {
      confirmation_id: confirmationId,
      ...(conversationId ? { conversation_id: conversationId } : {}),
      delivery_name: deliveryName,
      delivery_phone: deliveryPhone,
      delivery_address: deliveryAddress,
      delivery_note: deliveryNote,
      payment_method: paymentMethod,
    },
  });
}

export function listOrders() {
  return apiRequest('/api/orders');
}

export function getOrderDetails(orderIdOrCode) {
  return apiRequest(`/api/orders/${encodeURIComponent(orderIdOrCode)}`);
}

export function cancelOrder(orderIdOrCode, reason) {
  return apiRequest(`/api/orders/${encodeURIComponent(orderIdOrCode)}/cancel`, {
    method: 'POST',
    body: { ...(reason ? { reason } : {}) },
  });
}

export function simulateNextOrderStep(orderIdOrCode) {
  return apiRequest(`/api/orders/${encodeURIComponent(orderIdOrCode)}/simulate-next`, {
    method: 'POST',
  });
}

export function getOrderLocation(orderIdOrCode, { resolveAddress = false } = {}) {
  const qs = resolveAddress ? '?resolve=1' : '';
  return apiRequest(`/api/orders/${encodeURIComponent(orderIdOrCode)}/location${qs}`);
}

export function updateOrderLocation(
  orderIdOrCode,
  { lat, lng, accuracy_meters, heading_deg, speed_mps, source }
) {
  return apiRequest(`/api/orders/${encodeURIComponent(orderIdOrCode)}/location`, {
    method: 'POST',
    body: {
      lat,
      lng,
      ...(accuracy_meters !== undefined ? { accuracy_meters } : {}),
      ...(heading_deg !== undefined ? { heading_deg } : {}),
      ...(speed_mps !== undefined ? { speed_mps } : {}),
      ...(source ? { source } : {}),
    },
  });
}

export function getOrderRoute(orderIdOrCode) {
  return apiRequest(`/api/orders/${encodeURIComponent(orderIdOrCode)}/route`);
}
