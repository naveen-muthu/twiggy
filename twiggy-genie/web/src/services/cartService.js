import { apiRequest } from './apiClient';

export function getCart() {
  return apiRequest('/api/cart');
}

export function addCartItem({ dishId, quantity = 1, deliveryAddress, deliveryLat, deliveryLng }) {
  return apiRequest('/api/cart/items', {
    method: 'POST',
    body: {
      dish_id: dishId,
      quantity,
      ...(deliveryAddress !== undefined ? { delivery_address: deliveryAddress } : {}),
      ...(deliveryLat !== undefined ? { delivery_lat: deliveryLat } : {}),
      ...(deliveryLng !== undefined ? { delivery_lng: deliveryLng } : {}),
    },
  });
}

export function updateCartItemQuantity(dishId, quantity) {
  return apiRequest(`/api/cart/items/${encodeURIComponent(dishId)}`, {
    method: 'PATCH',
    body: { quantity },
  });
}

export function removeCartItem(dishId) {
  return apiRequest(`/api/cart/items/${encodeURIComponent(dishId)}`, {
    method: 'DELETE',
  });
}

export function clearCart() {
  return apiRequest('/api/cart', {
    method: 'DELETE',
  });
}

export function updateCartDelivery({ deliveryAddress, deliveryLat, deliveryLng }) {
  return apiRequest('/api/cart/delivery', {
    method: 'PUT',
    body: {
      delivery_address: deliveryAddress,
      delivery_lat: deliveryLat,
      delivery_lng: deliveryLng,
    },
  });
}
