import { apiRequest } from './apiClient';

export function loginUser({ email, password }) {
  return apiRequest('/api/auth/login', {
    method: 'POST',
    body: { email, password },
    skipUnauthorizedHandler: true,
  });
}

export function signupUser({ name, email, password, phone }) {
  return apiRequest('/api/auth/signup', {
    method: 'POST',
    body: { name, email, password, ...(phone ? { phone } : {}) },
    skipUnauthorizedHandler: true,
  });
}

export function logoutUser() {
  return apiRequest('/api/auth/logout', {
    method: 'POST',
    skipUnauthorizedHandler: true,
  });
}

export function fetchCurrentUser() {
  return apiRequest('/api/auth/me');
}
