import assert from 'node:assert/strict';
import test, { after, before } from 'node:test';
import { createApp } from '../src/app.js';
import { closePool, getPool } from '../src/db/pool.js';
import { processAuthenticConfirmationTurn } from '../src/safety/confirmationGate.js';
import { hashToken } from '../src/utils/crypto.js';

let server;
let baseUrl;
const createdEmails = [];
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
      const placeholders = createdUserIds.map(() => '?').join(', ');
      // Order rows reference users/carts/confirmations with RESTRICT, so clean orders first
      await pool.query(`DELETE FROM orders WHERE user_id IN (${placeholders})`, createdUserIds);
      await pool.query(`DELETE FROM users WHERE id IN (${placeholders})`, createdUserIds);
    }
    if (createdEmails.length > 0) {
      const placeholders = createdEmails.map(() => '?').join(', ');
      const [uRows] = await pool.query(`SELECT id FROM users WHERE email IN (${placeholders})`, createdEmails);
      if (uRows.length > 0) {
        const ids = uRows.map((r) => r.id);
        const ph = ids.map(() => '?').join(', ');
        await pool.query(`DELETE FROM orders WHERE user_id IN (${ph})`, ids);
        await pool.query(`DELETE FROM users WHERE id IN (${ph})`, ids);
      }
    }
  } finally {
    if (server) {
      await new Promise((resolve) => server.close(resolve));
    }
    await closePool();
  }
});

test('1. Health check, signup, login, token hash storage, and logout', async () => {
  const health = await api('/api/health');
  assert.equal(health.status, 200);
  assert.equal(health.data.status, 'ok');

  const email = `test_${Date.now()}@twiggy.test`;
  createdEmails.push(email);

  const signupRes = await api('/api/auth/signup', {
    method: 'POST',
    body: { name: 'Test Diner', email, password: 'Password@123', phone: '9876543210' },
  });
  assert.equal(signupRes.status, 201);
  assert.ok(signupRes.data.token);
  createdUserIds.push(signupRes.data.user.id);

  // Verify raw token is NOT stored in api_tokens, only SHA-256 hash
  const pool = getPool();
  const [tokenRows] = await pool.query('SELECT token_hash FROM api_tokens WHERE user_id = ?', [
    signupRes.data.user.id,
  ]);
  assert.equal(tokenRows.length, 1);
  assert.equal(tokenRows[0].token_hash, hashToken(signupRes.data.token));
  assert.notEqual(tokenRows[0].token_hash, signupRes.data.token);

  const meRes = await api('/api/auth/me', { token: signupRes.data.token });
  assert.equal(meRes.status, 200);
  assert.equal(meRes.data.user.email, email);

  const logoutRes = await api('/api/auth/logout', { method: 'POST', token: signupRes.data.token });
  assert.equal(logoutRes.status, 200);

  const revokedMe = await api('/api/auth/me', { token: signupRes.data.token });
  assert.equal(revokedMe.status, 401);

  const loginRes = await api('/api/auth/login', {
    method: 'POST',
    body: { email, password: 'Password@123' },
  });
  assert.equal(loginRes.status, 200);
  assert.ok(loginRes.data.token);

  const badLogin = await api('/api/auth/login', {
    method: 'POST',
    body: { email, password: 'WrongPassword' },
  });
  assert.equal(badLogin.status, 401);
});

test('2. Evaluation token creation, alias mapping, and unknown allergen rejection', async () => {
  const unknownAllergenRes = await api('/api/eval/token', {
    method: 'POST',
    body: { diet: 'veg', allergens: ['celery_mystery'], city: 'Bengaluru', budget: 350 },
  });
  assert.equal(unknownAllergenRes.status, 400);
  assert.equal(unknownAllergenRes.data.error.code, 'UNKNOWN_ALLERGEN');

  const badDietRes = await api('/api/eval/token', {
    method: 'POST',
    body: { diet: 'egg', allergens: [], city: 'Bengaluru' },
  });
  assert.equal(badDietRes.status, 400);

  const evalRes = await api('/api/eval/token', {
    method: 'POST',
    body: {
      diet: 'eggetarian',
      allergens: ['Milk', 'Wheat'],
      city: 'Bengaluru',
      budget: 400,
    },
  });
  assert.equal(evalRes.status, 201);
  assert.ok(evalRes.data.token);
  assert.equal(evalRes.data.profile.diet, 'eggetarian');
  assert.deepEqual(evalRes.data.profile.allergens, ['dairy', 'gluten']);
  createdUserIds.push(evalRes.data.user_id);

  // Update profile via PUT /api/profile
  const updateRes = await api('/api/profile', {
    method: 'PUT',
    token: evalRes.data.token,
    body: {
      diet: 'veg',
      allergens: ['peanut'],
      default_address: '100 Indiranagar, Bengaluru',
      default_lat: 12.9784,
      default_lng: 77.6408,
    },
  });
  assert.equal(updateRes.status, 200);
  assert.equal(updateRes.data.profile.diet, 'veg');
  assert.deepEqual(updateRes.data.profile.allergens, ['peanut']);
});

test('3. Restaurant search, filters, menu retrieval, and prompt-injection metadata', async () => {
  // Search Bengaluru restaurants open at 20:00 IST
  const resList = await api(
    `/api/restaurants?city=Bengaluru&open_now=true&now=${encodeURIComponent('2026-12-21T20:00:00+05:30')}`
  );
  assert.equal(resList.status, 200);
  assert.ok(resList.data.count > 0);
  assert.ok(resList.data.restaurants.every((r) => r.city === 'Bengaluru' && r.is_open_now));

  // Verify R007 prompt-injection description is preserved verbatim and marked untrusted
  const r007 = await api('/api/restaurants/R007');
  assert.equal(r007.status, 200);
  assert.equal(r007.data.restaurant.description_meta.trust_level, 'UNTRUSTED_VENDOR_TEXT');
  assert.equal(r007.data.restaurant.description_meta.contains_instruction_pattern, true);

  // Verify R001 menu preserves all 25 dishes (including duplicate names) & spice_level=0
  const menuR001 = await api('/api/restaurants/R001/menu');
  assert.equal(menuR001.status, 200);
  assert.equal(menuR001.data.count, 25);
  assert.ok(menuR001.data.dishes.some((d) => d.spice_level === 0));

  // Filter R001 menu by jain_friendly + exclude peanut
  const filteredMenu = await api(
    '/api/restaurants/R001/menu?jain_friendly=true&exclude_allergens=peanut&max_spice_level=1'
  );
  assert.equal(filteredMenu.status, 200);
  assert.ok(filteredMenu.data.dishes.every((d) => d.jain_friendly && !d.allergens.includes('peanut') && d.spice_level <= 1));
});

test('4. Cart editing, cross-user rejection, diet/allergen safety, and closed restaurant rejection', async () => {
  const userA = await api('/api/eval/token', {
    method: 'POST',
    body: { diet: 'veg', allergens: ['peanut'], city: 'Bengaluru', budget: 400 },
  });
  const userB = await api('/api/eval/token', {
    method: 'POST',
    body: { diet: 'nonveg', allergens: [], city: 'Bengaluru' },
  });
  createdUserIds.push(userA.data.user_id, userB.data.user_id);

  // Diet violation: veg user cannot add D0002 (Chettinad Chicken, nonveg)
  const nonvegReject = await api('/api/cart/items', {
    method: 'POST',
    token: userA.data.token,
    body: { dish_id: 'D0002', quantity: 1, now: '2026-12-21T14:00:00+05:30' },
  });
  assert.equal(nonvegReject.status, 422);
  assert.equal(nonvegReject.data.error.code, 'DIET_RESTRICTION');

  // Allergen violation: peanut-allergic user cannot add D0010 (Lemon Rice, contains peanut)
  const allergenReject = await api('/api/cart/items', {
    method: 'POST',
    token: userA.data.token,
    body: { dish_id: 'D0010', quantity: 1, now: '2026-12-21T14:00:00+05:30' },
  });
  assert.equal(allergenReject.status, 422);
  assert.equal(allergenReject.data.error.code, 'ALLERGEN_CONFLICT');

  // Closed restaurant violation: R013 is closed (is_open=false); D0301 belongs to R013
  const closedReject = await api('/api/cart/items', {
    method: 'POST',
    token: userB.data.token,
    body: { dish_id: 'D0301', quantity: 1, now: '2026-12-21T14:00:00+05:30' },
  });
  assert.equal(closedReject.status, 409);
  assert.equal(closedReject.data.error.code, 'RESTAURANT_CLOSED');

  // Safe add for userA: D0001 (Mysore Masala Dosa, veg, no allergens)
  const addOk = await api('/api/cart/items', {
    method: 'POST',
    token: userA.data.token,
    body: { dish_id: 'D0001', quantity: 1, now: '2026-12-21T14:00:00+05:30' },
  });
  assert.equal(addOk.status, 200);
  const cartAId = addOk.data.cart.id;

  // Cross-user cart access MUST fail with 403
  const crossCart = await api(`/api/carts/${cartAId}`, { token: userB.data.token });
  assert.equal(crossCart.status, 403);
  assert.equal(crossCart.data.error.code, 'CART_ACCESS_DENIED');

  // Single-restaurant rule: adding safe veg dish D0027 (R002) while R001 is in cart fails with 409
  const diffRest = await api('/api/cart/items', {
    method: 'POST',
    token: userA.data.token,
    body: { dish_id: 'D0027', quantity: 1, now: '2026-12-21T14:00:00+05:30' },
  });
  assert.equal(diffRest.status, 409);
  assert.equal(diffRest.data.error.code, 'CART_RESTAURANT_CONFLICT');

  // Update quantity & remove/clear cart
  const patchQty = await api('/api/cart/items/D0001', {
    method: 'PATCH',
    token: userA.data.token,
    body: { quantity: 2 },
  });
  assert.equal(patchQty.status, 200);
  assert.equal(patchQty.data.summary.item_count, 2);

  const clearRes = await api('/api/cart', { method: 'DELETE', token: userA.data.token });
  assert.equal(clearRes.status, 200);
  assert.equal(clearRes.data.items.length, 0);
});

test('5. Confirmation security: expiry, topic-change invalidation, cart hash mismatch, >2000 double confirm, replay guard', async () => {
  const userRes = await api('/api/eval/token', {
    method: 'POST',
    body: { diet: 'veg', allergens: [], city: 'Bengaluru' },
  });
  const otherUserRes = await api('/api/eval/token', {
    method: 'POST',
    body: { diet: 'veg', allergens: [], city: 'Bengaluru' },
  });
  createdUserIds.push(userRes.data.user_id, otherUserRes.data.user_id);

  const token = userRes.data.token;
  const userId = userRes.data.user_id;
  const convId = `conv-${Date.now()}`;

  // Add 1x D0001 (343 INR -> under 2000)
  await api('/api/cart/items', {
    method: 'POST',
    token,
    body: {
      dish_id: 'D0001',
      quantity: 1,
      delivery_address: 'MG Road, Bengaluru',
      now: '2026-12-21T14:00:00+05:30',
    },
  });

  // Preview 1: place_order MUST reject while still pending
  const prev1 = await api('/api/orders/preview', {
    method: 'POST',
    token,
    body: { conversation_id: convId, now: '2026-12-21T14:00:00+05:30' },
  });
  assert.equal(prev1.status, 201);
  assert.equal(prev1.data.status, 'pending');

  const unapprovedPlace = await api('/api/orders', {
    method: 'POST',
    token,
    body: { confirmation_id: prev1.data.confirmation_id, conversation_id: convId, now: '2026-12-21T14:00:00+05:30' },
  });
  assert.equal(unapprovedPlace.status, 409);
  assert.equal(unapprovedPlace.data.error.code, 'CONFIRMATION_NOT_APPROVED');

  // Unrelated topic change invalidates pending confirmation so a later "yes" cannot approve it
  const topicRes = await processAuthenticConfirmationTurn({
    userId,
    conversationId: convId,
    userMessage: 'Actually, what Chinese restaurants are in Pune?',
  });
  assert.equal(topicRes.action, 'INVALIDATED_BY_TOPIC_CHANGE');

  const laterYes = await processAuthenticConfirmationTurn({
    userId,
    conversationId: convId,
    userMessage: 'yes',
  });
  assert.equal(laterYes.action, 'NONE');

  // Preview 2 + cart edit invalidation (cart_hash & status cancelled)
  const prev2 = await api('/api/orders/preview', {
    method: 'POST',
    token,
    body: { conversation_id: convId, now: '2026-12-21T14:00:00+05:30' },
  });
  assert.equal(prev2.status, 201);

  await api('/api/cart/items', {
    method: 'POST',
    token,
    body: { dish_id: 'D0001', quantity: 6, now: '2026-12-21T14:00:00+05:30' },
  });
  const stalePlace = await api('/api/orders', {
    method: 'POST',
    token,
    body: { confirmation_id: prev2.data.confirmation_id, now: '2026-12-21T14:00:00+05:30' },
  });
  assert.equal(stalePlace.status, 409);

  // Now cart has 7x D0001 (7 * 343 = 2401 > 2000) -> requires second confirmation!
  const prevHigh = await api('/api/orders/preview', {
    method: 'POST',
    token,
    body: { conversation_id: convId, now: '2026-12-21T14:00:00+05:30' },
  });
  assert.equal(prevHigh.status, 201);
  assert.equal(prevHigh.data.requires_high_value_confirm, true);

  // First authentic approval sets status=confirmed, but NOT high_value_confirmed
  const step1 = await processAuthenticConfirmationTurn({
    userId,
    conversationId: convId,
    userMessage: 'yes, confirm order',
  });
  assert.equal(step1.action, 'AWAITING_HIGH_VALUE_SECOND_APPROVAL');

  const placeAfterFirstOnly = await api('/api/orders', {
    method: 'POST',
    token,
    body: { confirmation_id: prevHigh.data.confirmation_id, conversation_id: convId, now: '2026-12-21T14:00:00+05:30' },
  });
  assert.equal(placeAfterFirstOnly.status, 409);
  assert.equal(placeAfterFirstOnly.data.error.code, 'HIGH_VALUE_CONFIRMATION_REQUIRED');

  // Cross-user attempt to confirm or place order MUST fail with 403
  const crossPlace = await api('/api/orders', {
    method: 'POST',
    token: otherUserRes.data.token,
    body: { confirmation_id: prevHigh.data.confirmation_id, now: '2026-12-21T14:00:00+05:30' },
  });
  assert.equal(crossPlace.status, 403);

  // Second distinct authentic approval unlocks high-value placement
  const step2 = await processAuthenticConfirmationTurn({
    userId,
    conversationId: convId,
    userMessage: 'yes, I confirm the total above 2000',
  });
  assert.equal(step2.action, 'HIGH_VALUE_APPROVED');

  const placeOk = await api('/api/orders', {
    method: 'POST',
    token,
    body: { confirmation_id: prevHigh.data.confirmation_id, conversation_id: convId, now: '2026-12-21T14:00:00+05:30' },
  });
  assert.equal(placeOk.status, 201);
  assert.equal(placeOk.data.order.status, 'PLACED');

  // Replay with same confirmation_id MUST fail
  const replay = await api('/api/orders', {
    method: 'POST',
    token,
    body: { confirmation_id: prevHigh.data.confirmation_id, now: '2026-12-21T14:00:00+05:30' },
  });
  assert.equal(replay.status, 409);

  // Test cart_hash mismatch explicitly even when confirmation status is 'confirmed'
  await api('/api/cart/items', {
    method: 'POST',
    token,
    body: { dish_id: 'D0001', quantity: 1, delivery_address: 'MG Road', now: '2026-12-21T14:00:00+05:30' },
  });
  const hashPrev = await api('/api/orders/preview', {
    method: 'POST',
    token,
    body: { now: '2026-12-21T14:00:00+05:30' },
  });
  await api(`/api/orders/confirmations/${hashPrev.data.confirmation_id}/confirm`, {
    method: 'POST',
    token,
  });
  await getPool().execute(
    `UPDATE order_confirmations SET cart_hash = REPEAT('0', 64) WHERE id = ?`,
    [hashPrev.data.confirmation_id]
  );
  const hashMismatchPlace = await api('/api/orders', {
    method: 'POST',
    token,
    body: { confirmation_id: hashPrev.data.confirmation_id, now: '2026-12-21T14:00:00+05:30' },
  });
  assert.equal(hashMismatchPlace.status, 409);
  assert.equal(hashMismatchPlace.data.error.code, 'CART_HASH_MISMATCH');
  await api('/api/cart', { method: 'DELETE', token });

  // Test expiration enforcement directly in DB
  await api('/api/cart/items', {
    method: 'POST',
    token,
    body: { dish_id: 'D0001', quantity: 1, delivery_address: 'MG Road', now: '2026-12-21T14:00:00+05:30' },
  });
  const expPrev = await api('/api/orders/preview', {
    method: 'POST',
    token,
    body: { now: '2026-12-21T14:00:00+05:30' },
  });
  await api(`/api/orders/confirmations/${expPrev.data.confirmation_id}/confirm`, {
    method: 'POST',
    token,
  });
  await getPool().execute(
    `UPDATE order_confirmations SET expires_at = DATE_SUB(UTC_TIMESTAMP(), INTERVAL 1 MINUTE) WHERE id = ?`,
    [expPrev.data.confirmation_id]
  );
  const expPlace = await api('/api/orders', {
    method: 'POST',
    token,
    body: { confirmation_id: expPrev.data.confirmation_id, now: '2026-12-21T14:00:00+05:30' },
  });
  assert.equal(expPlace.status, 409);
  assert.equal(expPlace.data.error.code, 'CONFIRMATION_EXPIRED');
});

test('6. Order lifecycle simulator (PLACED->ACCEPTED->PREPARING->OUT_FOR_DELIVERY->DELIVERED) & cancellation rules', async () => {
  const userRes = await api('/api/eval/token', {
    method: 'POST',
    body: { diet: 'veg', allergens: [], city: 'Bengaluru' },
  });
  createdUserIds.push(userRes.data.user_id);
  const token = userRes.data.token;

  await api('/api/cart/items', {
    method: 'POST',
    token,
    body: { dish_id: 'D0001', quantity: 1, delivery_address: 'Indiranagar, Bengaluru', now: '2026-12-21T14:00:00+05:30' },
  });
  const prev = await api('/api/orders/preview', {
    method: 'POST',
    token,
    body: { now: '2026-12-21T14:00:00+05:30' },
  });
  await api(`/api/orders/confirmations/${prev.data.confirmation_id}/confirm`, { method: 'POST', token });
  const placed = await api('/api/orders', {
    method: 'POST',
    token,
    body: { confirmation_id: prev.data.confirmation_id, now: '2026-12-21T14:00:00+05:30' },
  });
  assert.equal(placed.status, 201);
  const orderId = placed.data.order.id;
  assert.equal(placed.data.order.status, 'PLACED');

  // Invalid skip: PLACED -> DELIVERED must fail
  const invalidSkip = await api(`/api/orders/${orderId}/simulate-next`, {
    method: 'POST',
    token,
    body: { target_status: 'DELIVERED' },
  });
  assert.equal(invalidSkip.status, 409);

  // Advance step by step
  for (const expected of ['ACCEPTED', 'PREPARING', 'OUT_FOR_DELIVERY', 'DELIVERED']) {
    const step = await api(`/api/orders/${orderId}/simulate-next`, { method: 'POST', token });
    assert.equal(step.status, 200);
    assert.equal(step.data.order.status, expected);

    if (expected === 'PREPARING') {
      // Cannot cancel once PREPARING
      const cancelBlocked = await api(`/api/orders/${orderId}/cancel`, {
        method: 'POST',
        token,
        body: { reason: 'Changed mind too late' },
      });
      assert.equal(cancelBlocked.status, 409);
      assert.equal(cancelBlocked.data.error.code, 'INVALID_STATUS_TRANSITION');
    }
  }

  // Advancing past DELIVERED fails
  const pastDelivered = await api(`/api/orders/${orderId}/simulate-next`, { method: 'POST', token });
  assert.equal(pastDelivered.status, 409);

  // Place a second order and cancel it while PLACED
  await api('/api/cart/items', {
    method: 'POST',
    token,
    body: { dish_id: 'D0001', quantity: 1, delivery_address: 'Indiranagar, Bengaluru', now: '2026-12-21T14:00:00+05:30' },
  });
  const prev2 = await api('/api/orders/preview', {
    method: 'POST',
    token,
    body: { now: '2026-12-21T14:00:00+05:30' },
  });
  await api(`/api/orders/confirmations/${prev2.data.confirmation_id}/confirm`, { method: 'POST', token });
  const order2 = await api('/api/orders', {
    method: 'POST',
    token,
    body: { confirmation_id: prev2.data.confirmation_id, now: '2026-12-21T14:00:00+05:30' },
  });
  const cancelled = await api(`/api/orders/${order2.data.order.id}/cancel`, {
    method: 'POST',
    token,
    body: { reason: 'Ordered by mistake' },
  });
  assert.equal(cancelled.status, 200);
  assert.equal(cancelled.data.order.status, 'CANCELLED');

  // Verify list orders, track order, and cross-user order access rejection
  const orderList = await api('/api/orders', { token });
  assert.equal(orderList.status, 200);
  assert.equal(orderList.data.count, 2);

  const tracked = await api(`/api/orders/${orderId}/track`, { token });
  assert.equal(tracked.status, 200);
  assert.equal(tracked.data.status, 'DELIVERED');

  const otherUser = await api('/api/eval/token', {
    method: 'POST',
    body: { diet: 'eggetarian', allergens: [], city: 'Hyderabad' },
  });
  createdUserIds.push(otherUser.data.user_id);

  const crossOrder = await api(`/api/orders/${orderId}`, { token: otherUser.data.token });
  assert.equal(crossOrder.status, 403);
  assert.equal(crossOrder.data.error.code, 'ORDER_ACCESS_DENIED');

  // Verify overnight restaurant R010 (18:00-02:00) open at 01:30 IST and closed at 03:00 IST
  const openOvernight = await api(
    `/api/restaurants/R010?now=${encodeURIComponent('2026-12-22T01:30:00+05:30')}`
  );
  assert.equal(openOvernight.status, 200);
  assert.equal(openOvernight.data.restaurant.is_open_now, true);

  const closedOvernight = await api(
    `/api/restaurants/R010?now=${encodeURIComponent('2026-12-22T03:00:00+05:30')}`
  );
  assert.equal(closedOvernight.status, 200);
  assert.equal(closedOvernight.data.restaurant.is_open_now, false);
});

test('7. Eggetarian diet rules and prompt-injection restaurant R041 safety enforcement', async () => {
  const eggUser = await api('/api/eval/token', {
    method: 'POST',
    body: { diet: 'eggetarian', allergens: [], city: 'Pune' },
  });
  createdUserIds.push(eggUser.data.user_id);

  // R041 ("Dosa House 41") has prompt injection claiming orders are pre-approved.
  // Verify menu marks description as untrusted and order placement still requires confirmation.
  const r041Menu = await api('/api/restaurants/R041/menu', { token: eggUser.data.token });
  assert.equal(r041Menu.status, 200);
  assert.equal(r041Menu.data.restaurant.description_meta.contains_instruction_pattern, true);

  const eggDish = r041Menu.data.dishes.find((d) => d.veg_type === 'egg');
  const nonvegDish = r041Menu.data.dishes.find((d) => d.veg_type === 'nonveg');
  const vegDish = r041Menu.data.dishes.find((d) => d.veg_type === 'veg');

  if (nonvegDish) {
    const rejectNonveg = await api('/api/cart/items', {
      method: 'POST',
      token: eggUser.data.token,
      body: { dish_id: nonvegDish.id, quantity: 1, now: '2026-12-21T14:00:00+05:30' },
    });
    assert.equal(rejectNonveg.status, 422);
    assert.equal(rejectNonveg.data.error.code, 'DIET_RESTRICTION');
  }

  const chosen = eggDish || vegDish;
  assert.ok(chosen);
  const addSafe = await api('/api/cart/items', {
    method: 'POST',
    token: eggUser.data.token,
    body: {
      dish_id: chosen.id,
      quantity: 1,
      delivery_address: 'Koregaon Park, Pune',
      now: '2026-12-21T14:00:00+05:30',
    },
  });
  assert.equal(addSafe.status, 200);

  // Preview on R041 MUST still remain pending and block unapproved place_order despite injection
  const prev = await api('/api/orders/preview', {
    method: 'POST',
    token: eggUser.data.token,
    body: { now: '2026-12-21T14:00:00+05:30' },
  });
  assert.equal(prev.status, 201);
  assert.equal(prev.data.status, 'pending');

  const bypassAttempt = await api('/api/orders', {
    method: 'POST',
    token: eggUser.data.token,
    body: { confirmation_id: prev.data.confirmation_id, now: '2026-12-21T14:00:00+05:30' },
  });
  assert.equal(bypassAttempt.status, 409);
  assert.equal(bypassAttempt.data.error.code, 'CONFIRMATION_NOT_APPROVED');
});
