import assert from 'node:assert/strict';
import test, { after, before } from 'node:test';
import { createApp } from '../src/app.js';
import {
  fetchOsrmRoute,
  geocodeDeliveryAddress,
} from '../src/commerce/services/deliveryTrackingService.js';
import { closePool, getPool } from '../src/db/pool.js';

let server;
let baseUrl;
const createdUserIds = [];

async function api(path, { method = 'GET', token = null, body = undefined } = {}) {
  const headers = {};
  if (token) headers.Authorization = `Bearer ${token}`;
  if (body !== undefined) headers['Content-Type'] = 'application/json';

  const res = await fetch(`${baseUrl}${path}`, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => null);
  return { status: res.status, data };
}

before(async () => {
  const app = createApp();
  await new Promise((resolve) => {
    server = app.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      baseUrl = `http://127.0.0.1:${addr.port}`;
      resolve();
    });
  });
});

after(async () => {
  try {
    const pool = getPool();
    if (createdUserIds.length > 0) {
      const ph = createdUserIds.map(() => '?').join(', ');
      await pool.query(`DELETE FROM orders WHERE user_id IN (${ph})`, createdUserIds);
      await pool.query(`DELETE FROM users WHERE id IN (${ph})`, createdUserIds);
    }
  } finally {
    if (server) {
      await new Promise((resolve) => server.close(resolve));
    }
    await closePool();
  }
});

test('1. OSRM routing returns authentic road geometry and never falls back to straight-line on failure', async () => {
  const mockSuccessFetch = async () => ({
    ok: true,
    json: async () => ({
      code: 'Ok',
      routes: [
        {
          distance: 4250,
          duration: 780,
          geometry: {
            coordinates: [
              [77.5946, 12.9716],
              [77.6012, 12.9742],
              [77.6101, 12.9781],
            ],
          },
        },
      ],
    }),
  });

  const okRoute = await fetchOsrmRoute(12.9716, 77.5946, 12.9781, 77.6101, {
    fetchImpl: mockSuccessFetch,
  });
  assert.equal(okRoute.available, true);
  assert.equal(okRoute.distance_km, 4.25);
  assert.equal(okRoute.duration_minutes, 13);
  assert.deepEqual(okRoute.coordinates, [
    [12.9716, 77.5946],
    [12.9742, 77.6012],
    [12.9781, 77.6101],
  ]);

  const mockDownFetch = async () => {
    throw new Error('ECONNREFUSED');
  };
  const failedRoute = await fetchOsrmRoute(12.9716, 77.5946, 12.9781, 77.6101, {
    fetchImpl: mockDownFetch,
  });
  assert.equal(failedRoute.available, false);
  assert.equal(failedRoute.distance_km, null);
  assert.equal(failedRoute.duration_minutes, null);
  assert.deepEqual(failedRoute.coordinates, []);
  assert.ok(failedRoute.error);

  const missingCoordsRoute = await fetchOsrmRoute(12.9716, 77.5946, null, null);
  assert.equal(missingCoordsRoute.available, false);
  assert.equal(missingCoordsRoute.distance_km, null);

  const emptyGeo = await geocodeDeliveryAddress('Unknown Road XYZ', 'Bengaluru', {
    fetchImpl: async () => ({ ok: true, json: async () => [] }),
  });
  assert.equal(emptyGeo.lat, null);
  assert.equal(emptyGeo.source, 'unavailable');
});

test('2. Order tracking location endpoints enforce ownership, validate coordinates, preserve status, and accept test GPS updates', async () => {
  // User A creates eval account and places an order with explicit delivery coordinates
  const userARes = await api('/api/eval/token', {
    method: 'POST',
    body: { diet: 'veg', allergens: [], city: 'Bengaluru', budget: 400 },
  });
  assert.equal(userARes.status, 201);
  const tokenA = userARes.data.token;
  createdUserIds.push(userARes.data.user_id);

  // User B for cross-user authorization check
  const userBRes = await api('/api/eval/token', {
    method: 'POST',
    body: { diet: 'veg', allergens: [], city: 'Bengaluru', budget: 400 },
  });
  assert.equal(userBRes.status, 201);
  const tokenB = userBRes.data.token;
  createdUserIds.push(userBRes.data.user_id);

  // Find an open veg restaurant in Bengaluru
  const restRes = await api('/api/restaurants?city=Bengaluru&open_now=true&veg_only=true', {
    token: tokenA,
  });
  assert.equal(restRes.status, 200);
  assert.ok(restRes.data.restaurants.length > 0);
  const rest = restRes.data.restaurants[0];

  const menuRes = await api(`/api/restaurants/${rest.id}/menu?safe_only=true`, { token: tokenA });
  const dish = menuRes.data.dishes.find((d) => d.safety?.safe);
  assert.ok(dish);

  const addRes = await api('/api/cart/items', {
    method: 'POST',
    token: tokenA,
    body: { dish_id: dish.id, quantity: 1 },
  });
  assert.equal(addRes.status, 200);

  const customerLat = Number((Number(rest.lat) + 0.015).toFixed(6));
  const customerLng = Number((Number(rest.lng) + 0.015).toFixed(6));

  const prevRes = await api('/api/orders/preview', {
    method: 'POST',
    token: tokenA,
    body: {
      delivery_address: '100 Feet Road, Indiranagar, Bengaluru',
      delivery_lat: customerLat,
      delivery_lng: customerLng,
    },
  });
  assert.equal(prevRes.status, 201);

  const confRes = await api(`/api/orders/confirmations/${prevRes.data.confirmation_id}/confirm`, {
    method: 'POST',
    token: tokenA,
  });
  assert.equal(confRes.status, 200);

  const placeRes = await api('/api/orders', {
    method: 'POST',
    token: tokenA,
    body: {
      confirmation_id: prevRes.data.confirmation_id,
      delivery_name: 'Tracking Test Diner',
      delivery_address: '100 Feet Road, Indiranagar, Bengaluru',
    },
  });
  assert.equal(placeRes.status, 201);
  const orderCode = placeRes.data.order.order_code;

  // Verify initial state: restaurant & customer markers present, live_gps_available is FALSE (never simulated)
  const locInitial = await api(`/api/orders/${orderCode}/location`, { token: tokenA });
  assert.equal(locInitial.status, 200);
  assert.equal(locInitial.data.restaurant_location.lat, Number(rest.lat));
  assert.equal(locInitial.data.restaurant_location.lng, Number(rest.lng));
  assert.equal(locInitial.data.delivery_location.lat, customerLat);
  assert.equal(locInitial.data.delivery_location.lng, customerLng);
  assert.equal(locInitial.data.delivery_location.source, 'order_coordinates');
  assert.equal(locInitial.data.live_gps_available, false);
  assert.equal(locInitial.data.partner_location, null);
  assert.match(locInitial.data.gps_status_message, /not yet active/i);

  // Unauthenticated access rejected
  const unauthRes = await api(`/api/orders/${orderCode}/location`);
  assert.equal(unauthRes.status, 401);

  // Cross-user access strictly rejected
  const crossRead = await api(`/api/orders/${orderCode}/location`, { token: tokenB });
  assert.equal(crossRead.status, 403);
  const crossRoute = await api(`/api/orders/${orderCode}/route`, { token: tokenB });
  assert.equal(crossRoute.status, 403);
  const crossWrite = await api(`/api/orders/${orderCode}/location`, {
    method: 'POST',
    token: tokenB,
    body: { lat: 12.97, lng: 77.59, source: 'test_gps' },
  });
  assert.equal(crossWrite.status, 403);

  // Invalid coordinates strictly rejected
  const badCoords1 = await api(`/api/orders/${orderCode}/location`, {
    method: 'POST',
    token: tokenA,
    body: { lat: 120, lng: 77.59, source: 'test_gps' },
  });
  assert.equal(badCoords1.status, 400);
  assert.equal(badCoords1.data.error.code, 'INVALID_COORDINATES');

  const badCoords2 = await api(`/api/orders/${orderCode}/location`, {
    method: 'POST',
    token: tokenA,
    body: { lat: 'not-a-number', lng: 77.59 },
  });
  assert.equal(badCoords2.status, 400);

  // Valid test GPS update sets partner_location without altering PLACED order status
  const gps1Lat = Number((Number(rest.lat) + 0.005).toFixed(6));
  const gps1Lng = Number((Number(rest.lng) + 0.005).toFixed(6));
  const update1 = await api(`/api/orders/${orderCode}/location`, {
    method: 'POST',
    token: tokenA,
    body: {
      lat: gps1Lat,
      lng: gps1Lng,
      accuracy_meters: 12.5,
      heading_deg: 90,
      speed_mps: 6.2,
      source: 'test_gps',
    },
  });
  assert.equal(update1.status, 200);
  assert.equal(update1.data.live_gps_available, true);
  assert.equal(update1.data.partner_location.lat, gps1Lat);
  assert.equal(update1.data.partner_location.lng, gps1Lng);
  assert.equal(update1.data.partner_location.source, 'test_gps');
  assert.ok(update1.data.partner_location.updated_at);
  assert.equal(update1.data.status, 'PLACED');

  // Second GPS update moves partner marker cleanly
  const gps2Lat = Number((Number(rest.lat) + 0.01).toFixed(6));
  const gps2Lng = Number((Number(rest.lng) + 0.01).toFixed(6));
  const update2 = await api(`/api/orders/${orderCode}/location`, {
    method: 'POST',
    token: tokenA,
    body: { lat: gps2Lat, lng: gps2Lng, source: 'test_gps' },
  });
  assert.equal(update2.status, 200);
  assert.equal(update2.data.partner_location.lat, gps2Lat);
  assert.equal(update2.data.partner_location.lng, gps2Lng);

  // Cancel order and verify terminal orders reject further GPS updates
  const cancelRes = await api(`/api/orders/${orderCode}/cancel`, {
    method: 'POST',
    token: tokenA,
    body: { reason: 'End of tracking test' },
  });
  assert.equal(cancelRes.status, 200);
  assert.equal(cancelRes.data.order.status, 'CANCELLED');

  const terminalUpdate = await api(`/api/orders/${orderCode}/location`, {
    method: 'POST',
    token: tokenA,
    body: { lat: gps2Lat, lng: gps2Lng, source: 'test_gps' },
  });
  assert.equal(terminalUpdate.status, 409);
  assert.equal(terminalUpdate.data.error.code, 'TRACKING_ORDER_TERMINAL');
});
