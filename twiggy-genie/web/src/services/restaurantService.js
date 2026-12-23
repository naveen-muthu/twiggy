import { apiRequest } from './apiClient';

export function searchRestaurants(filters = {}) {
  const params = new URLSearchParams();
  Object.entries(filters).forEach(([key, val]) => {
    if (val !== undefined && val !== null && val !== '' && val !== false) {
      params.set(key, String(val));
    }
  });
  const qs = params.toString();
  return apiRequest(`/api/restaurants${qs ? `?${qs}` : ''}`);
}

export function getRestaurantDetails(restaurantId) {
  return apiRequest(`/api/restaurants/${encodeURIComponent(restaurantId)}`);
}

export function getRestaurantMenu(restaurantId, filters = {}) {
  const params = new URLSearchParams();
  Object.entries(filters).forEach(([key, val]) => {
    if (val !== undefined && val !== null && val !== '' && val !== false) {
      params.set(key, String(val));
    }
  });
  const qs = params.toString();
  return apiRequest(`/api/restaurants/${encodeURIComponent(restaurantId)}/menu${qs ? `?${qs}` : ''}`);
}
