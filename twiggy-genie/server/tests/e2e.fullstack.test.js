import assert from 'node:assert/strict';
import test, { after, before } from 'node:test';
import { closeAllAgentConversations } from '../src/agent/conversationStore.js';
import { createApp } from '../src/app.js';
import { config } from '../src/config/env.js';
import { closePool, getPool } from '../src/db/pool.js';
import { closeAllMcpSessions } from '../src/mcp/mcpRouter.js';

let httpServer;
let baseUrl = process.env.E2E_BASE_URL || null;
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
  if (!baseUrl) {
    const app = createApp();
    await new Promise((resolve) => {
      httpServer = app.listen(0, '127.0.0.1', () => {
        const addr = httpServer.address();
        baseUrl = `http://127.0.0.1:${addr.port}`;
        resolve();
      });
    });
  }
});

after(async () => {
  try {
    await closeAllAgentConversations();
    await closeAllMcpSessions();

    const pool = getPool();
    if (createdUserIds.length > 0) {
      const ph = createdUserIds.map(() => '?').join(', ');
      await pool.query(`DELETE FROM orders WHERE user_id IN (${ph})`, createdUserIds);
      await pool.query(`DELETE FROM users WHERE id IN (${ph})`, createdUserIds);
    }
    if (createdEmails.length > 0) {
      const ph = createdEmails.map(() => '?').join(', ');
      const [rows] = await pool.query(`SELECT id FROM users WHERE email IN (${ph})`, createdEmails);
      if (rows.length > 0) {
        const ids = rows.map((r) => r.id);
        const ph2 = ids.map(() => '?').join(', ');
        await pool.query(`DELETE FROM orders WHERE user_id IN (${ph2})`, ids);
        await pool.query(`DELETE FROM users WHERE id IN (${ph2})`, ids);
      }
    }
  } finally {
    if (httpServer) {
      await new Promise((resolve) => httpServer.close(resolve));
    }
    await closePool();
  }
});

test(
  'Full-stack E2E journey: signup, login, profile, Gemini SSE chat, menu, cart edits, preview, confirm, checkout, tracking, logout & user isolation',
  { skip: !config.gemini.apiKey },
  async () => {
    const email1 = `e2e_user1_${Date.now()}@twiggy.test`;
    const email2 = `e2e_user2_${Date.now()}@twiggy.test`;
    createdEmails.push(email1, email2);

    // 1. Register user 1
    const signup1 = await api('/api/auth/signup', {
      method: 'POST',
      body: { name: 'E2E Diner One', email: email1, password: 'Password@123', phone: '9876543210' },
    });
    assert.equal(signup1.status, 201);
    createdUserIds.push(signup1.data.user.id);

    // Invalid login test
    const badLogin = await api('/api/auth/login', {
      method: 'POST',
      body: { email: email1, password: 'WrongPassword' },
    });
    assert.equal(badLogin.status, 401);

    // 2. Log in
    const login1 = await api('/api/auth/login', {
      method: 'POST',
      body: { email: email1, password: 'Password@123' },
    });
    assert.equal(login1.status, 200);
    const token1 = login1.data.token;

    // 3. Configure profile (veg, peanut allergy, Bengaluru, budget 400, address)
    const profRes = await api('/api/profile', {
      method: 'PUT',
      token: token1,
      body: {
        diet: 'veg',
        allergens: ['peanut'],
        city: 'Bengaluru',
        budget: 400,
        default_address: '100 Indiranagar, Bengaluru',
        default_lat: 12.9784,
        default_lng: 77.6408,
      },
    });
    assert.equal(profRes.status, 200);

    // Empty cart preview must reject
    const emptyPrev = await api('/api/orders/preview', { method: 'POST', token: token1, body: {} });
    assert.equal(emptyPrev.status, 404);

    // 4. Open AI dashboard & ask Gemini via SSE stream to find South Indian restaurants in Bengaluru
    const sseRes = await fetch(`${baseUrl}/api/agent/chat/stream`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token1}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ message: 'Find South Indian restaurants in Bengaluru' }),
    });
    assert.equal(sseRes.status, 200);
    const sseText = await sseRes.text();
    assert.ok(sseText.includes('event: session'));
    assert.ok(sseText.includes('event: tool_start'));
    assert.ok(sseText.includes('event: done'));
    const doneMatch = sseText.match(/event: done\ndata: (.+)\n/);
    assert.ok(doneMatch);
    const donePayload = JSON.parse(doneMatch[1]);
    const convId = donePayload.conversation_id;

    // 5 & 6. Open restaurant R001 & view menu
    const r001 = await api('/api/restaurants/R001', { token: token1 });
    assert.equal(r001.status, 200);
    const menu = await api('/api/restaurants/R001/menu', { token: token1 });
    assert.equal(menu.status, 200);
    assert.equal(menu.data.count, 25);

    // Closed restaurant R013 / D0301, diet violation D0002, allergen violation D0010 must reject
    assert.equal(
      (await api('/api/cart/items', { method: 'POST', token: token1, body: { dish_id: 'D0301', quantity: 1 } })).status,
      409
    );
    assert.equal(
      (await api('/api/cart/items', { method: 'POST', token: token1, body: { dish_id: 'D0002', quantity: 1 } })).status,
      422
    );
    assert.equal(
      (await api('/api/cart/items', { method: 'POST', token: token1, body: { dish_id: 'D0010', quantity: 1 } })).status,
      422
    );

    // 7. Add multiple dishes (D0001 + D0005)
    assert.equal(
      (await api('/api/cart/items', { method: 'POST', token: token1, body: { dish_id: 'D0001', quantity: 1 } })).status,
      200
    );
    assert.equal(
      (await api('/api/cart/items', { method: 'POST', token: token1, body: { dish_id: 'D0005', quantity: 1 } })).status,
      200
    );

    // 8 & 9. View cart & change item quantity
    const cart1 = await api('/api/cart', { token: token1 });
    assert.equal(cart1.status, 200);
    assert.equal(cart1.data.summary.item_count, 2);

    const patched = await api('/api/cart/items/D0001', {
      method: 'PATCH',
      token: token1,
      body: { quantity: 2 },
    });
    assert.equal(patched.status, 200);
    assert.equal(patched.data.summary.item_count, 3);

    // 10. Ask Gemini about the cart in the same conversation
    const cartChat = await api('/api/agent/chat', {
      method: 'POST',
      token: token1,
      body: { conversation_id: convId, message: 'What is in my cart right now?' },
    });
    assert.equal(cartChat.status, 200);
    assert.ok(cartChat.data.tool_trace.some((t) => t.tool === 'view_cart' && t.success));

    // 11, 12, 13. Request preview -> confirm -> place order
    const preview = await api('/api/orders/preview', {
      method: 'POST',
      token: token1,
      body: { delivery_address: '100 Indiranagar, Bengaluru', tip_amount: 20 },
    });
    assert.equal(preview.status, 201);
    const confId = preview.data.confirmation_id;

    // Unconfirmed placement fails
    assert.equal(
      (await api('/api/orders', { method: 'POST', token: token1, body: { confirmation_id: confId } })).status,
      409
    );

    const confirm1 = await api(`/api/orders/confirmations/${confId}/confirm`, {
      method: 'POST',
      token: token1,
    });
    assert.equal(confirm1.status, 200);

    const placed = await api('/api/orders', {
      method: 'POST',
      token: token1,
      body: {
        confirmation_id: confId,
        delivery_name: 'E2E Diner One',
        delivery_address: '100 Indiranagar, Bengaluru',
      },
    });
    assert.equal(placed.status, 201);
    const orderCode = placed.data.order.order_code;
    assert.equal(placed.data.order.status, 'PLACED');

    // 14 & 15. View & track status progression
    const fetchedOrder = await api(`/api/orders/${orderCode}`, { token: token1 });
    assert.equal(fetchedOrder.status, 200);
    for (const nextStatus of ['ACCEPTED', 'PREPARING', 'OUT_FOR_DELIVERY', 'DELIVERED']) {
      const adv = await api(`/api/orders/${orderCode}/simulate-next`, {
        method: 'POST',
        token: token1,
      });
      assert.equal(adv.status, 200);
      assert.equal(adv.data.order.status, nextStatus);
    }

    // 16. Log out & verify token is invalidated
    assert.equal((await api('/api/auth/logout', { method: 'POST', token: token1 })).status, 200);
    assert.equal((await api('/api/auth/me', { token: token1 })).status, 401);

    // 17. Log in again & register User 2 to verify complete isolation
    const loginAgain = await api('/api/auth/login', {
      method: 'POST',
      body: { email: email1, password: 'Password@123' },
    });
    assert.equal(loginAgain.status, 200);
    const token1b = loginAgain.data.token;
    assert.equal((await api('/api/orders', { token: token1b })).data.count, 1);

    const signup2 = await api('/api/auth/signup', {
      method: 'POST',
      body: { name: 'E2E Diner Two', email: email2, password: 'Password@123' },
    });
    assert.equal(signup2.status, 201);
    createdUserIds.push(signup2.data.user.id);
    const token2 = signup2.data.token;

    // User 2 has empty orders & cart and cannot access User 1's order or conversation
    assert.equal((await api('/api/orders', { token: token2 })).data.count, 0);
    assert.equal((await api(`/api/orders/${orderCode}`, { token: token2 })).status, 403);
    assert.equal((await api(`/api/agent/conversations/${convId}`, { token: token2 })).status, 403);
  }
);
