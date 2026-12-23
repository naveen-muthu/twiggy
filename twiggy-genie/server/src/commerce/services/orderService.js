import crypto from 'node:crypto';
import { config } from '../../config/env.js';
import { getPool, withTransaction } from '../../db/pool.js';
import { assertDishSafeForUser } from '../../safety/safetyService.js';
import { computeCartHash } from '../../utils/crypto.js';
import {
  ConflictError,
  ForbiddenError,
  NotFoundError,
  ValidationError,
} from '../../utils/errors.js';
import {
  calculateEtaAndCharges,
  checkRestaurantAvailability,
} from '../../utils/geoAndFees.js';
import { loadUserSafetyContext } from './cartService.js';
import { getUserProfile } from './profileService.js';

export const ORDER_LIFECYCLE = [
  'PLACED',
  'ACCEPTED',
  'PREPARING',
  'OUT_FOR_DELIVERY',
  'DELIVERED',
];

const NEXT_ORDER_STATUS = {
  PLACED: 'ACCEPTED',
  ACCEPTED: 'PREPARING',
  PREPARING: 'OUT_FOR_DELIVERY',
  OUT_FOR_DELIVERY: 'DELIVERED',
};

const STATUS_TIMESTAMP_COLUMN = {
  ACCEPTED: 'accepted_at',
  PREPARING: 'preparing_at',
  OUT_FOR_DELIVERY: 'out_for_delivery_at',
  DELIVERED: 'delivered_at',
};

const CANCELLABLE_STATUSES = new Set(['PLACED', 'ACCEPTED']);

async function fetchLiveCartForOrder(conn, userId, specificCartId = null) {
  const [cartRows] = specificCartId
    ? await conn.query('SELECT * FROM carts WHERE id = ? FOR UPDATE', [specificCartId])
    : await conn.query(
        `SELECT * FROM carts WHERE user_id = ? AND status = 'active' ORDER BY id DESC LIMIT 1 FOR UPDATE`,
        [userId]
      );

  if (cartRows.length === 0) {
    throw new NotFoundError('No active cart found.', 'EMPTY_CART');
  }
  const cart = cartRows[0];
  if (Number(cart.user_id) !== Number(userId)) {
    throw new ForbiddenError('Cannot access another user cart.', 'CART_ACCESS_DENIED');
  }
  if (cart.status !== 'active' || !cart.restaurant_id) {
    throw new ConflictError('Cart is empty or no longer active.', 'EMPTY_CART');
  }

  const [restRows] = await conn.query('SELECT * FROM restaurants WHERE id = ? LIMIT 1', [
    cart.restaurant_id,
  ]);
  if (restRows.length === 0) {
    throw new NotFoundError('Restaurant not found.', 'RESTAURANT_NOT_FOUND');
  }
  const restaurant = restRows[0];

  const [itemRows] = await conn.query(
    `SELECT ci.id AS cart_item_id, ci.dish_id, ci.quantity, ci.unit_price AS stored_unit_price,
            d.name, d.veg_type, d.jain_friendly, d.spice_level, d.allergens_verified,
            d.price AS current_price, d.prep_minutes
     FROM cart_items ci
     JOIN dishes d ON d.id = ci.dish_id
     WHERE ci.cart_id = ?
     ORDER BY ci.id ASC`,
    [cart.id]
  );

  if (itemRows.length === 0) {
    throw new ConflictError('Cart has no items.', 'EMPTY_CART');
  }

  const safetyCtx = await loadUserSafetyContext(conn, userId);

  const liveItems = [];
  for (const row of itemRows) {
    const [dishAllergens] = await conn.query(
      `SELECT a.id, a.code, a.label
       FROM dish_allergens da
       JOIN allergens a ON a.id = da.allergen_id
       WHERE da.dish_id = ?`,
      [row.dish_id]
    );

    assertDishSafeForUser({
      dish: {
        id: row.dish_id,
        name: row.name,
        veg_type: row.veg_type,
        jain_friendly: Boolean(row.jain_friendly),
        allergens_verified: Boolean(row.allergens_verified),
      },
      dishAllergens,
      userProfile: safetyCtx.userProfile,
      userAllergens: safetyCtx.userAllergens,
    });

    const livePrice = Number(row.current_price);
    liveItems.push({
      cart_item_id: row.cart_item_id,
      dish_id: row.dish_id,
      name: row.name,
      veg_type: row.veg_type,
      spice_level: Number(row.spice_level),
      quantity: Number(row.quantity),
      unit_price: livePrice,
      line_total: Number((livePrice * Number(row.quantity)).toFixed(2)),
      prep_minutes: Number(row.prep_minutes),
    });
  }

  return { cart, restaurant, liveItems, safetyCtx };
}

function formatConfirmation(row) {
  return {
    confirmation_id: row.id,
    cart_id: row.cart_id,
    user_id: row.user_id,
    restaurant_id: row.restaurant_id,
    conversation_id: row.conversation_id,
    subtotal: Number(row.subtotal),
    delivery_fee: Number(row.delivery_fee),
    service_fee: Number(row.service_fee),
    tax_amount: Number(row.tax_amount),
    tip_amount: Number(row.tip_amount),
    total_amount: Number(row.total_amount),
    requires_high_value_confirm: Boolean(row.requires_high_value_confirm),
    high_value_confirmed: Boolean(row.high_value_confirmed),
    high_value_confirmed_at: row.high_value_confirmed_at,
    cart_hash: row.cart_hash,
    status: row.status,
    confirmed_at: row.confirmed_at,
    consumed_at: row.consumed_at,
    expires_at: row.expires_at,
  };
}

/**
 * Generates an itemized order preview and creates a pending confirmation
 * bound to (user_id, cart_id, restaurant_id, optional conversation_id).
 */
export async function previewOrder(
  userId,
  {
    conversationId = null,
    tipAmount = 0,
    deliveryAddress,
    deliveryLat,
    deliveryLng,
    now,
  } = {}
) {
  const cleanTip = Number(tipAmount || 0);
  if (!Number.isFinite(cleanTip) || cleanTip < 0) {
    throw new ValidationError('tip_amount must be a non-negative number.');
  }

  return withTransaction(async (conn) => {
    const { cart, restaurant, liveItems, safetyCtx } = await fetchLiveCartForOrder(conn, userId);

    const checkDate = now ? new Date(now) : new Date();
    const availability = checkRestaurantAvailability(restaurant, checkDate);
    if (!availability.available) {
      throw new ConflictError(
        `Cannot preview order from "${restaurant.name}": ${availability.reason}`,
        'RESTAURANT_CLOSED'
      );
    }

    // Refresh stored unit prices from live dishes table
    for (const item of liveItems) {
      await conn.execute('UPDATE cart_items SET unit_price = ? WHERE id = ?', [
        item.unit_price,
        item.cart_item_id,
      ]);
    }

    const effLat =
      deliveryLat !== undefined && deliveryLat !== null
        ? Number(deliveryLat)
        : cart.delivery_lat !== null
        ? Number(cart.delivery_lat)
        : safetyCtx.defaultLat;
    const effLng =
      deliveryLng !== undefined && deliveryLng !== null
        ? Number(deliveryLng)
        : cart.delivery_lng !== null
        ? Number(cart.delivery_lng)
        : safetyCtx.defaultLng;
    const effAddr =
      deliveryAddress !== undefined
        ? deliveryAddress
        : cart.delivery_address || safetyCtx.defaultAddress || null;

    if (deliveryAddress !== undefined || deliveryLat !== undefined || deliveryLng !== undefined) {
      await conn.execute(
        `UPDATE carts SET delivery_address = ?, delivery_lat = ?, delivery_lng = ? WHERE id = ?`,
        [effAddr, effLat, effLng, cart.id]
      );
    }

    const charges = calculateEtaAndCharges({
      restaurant,
      items: liveItems,
      deliveryLat: effLat,
      deliveryLng: effLng,
      tipAmount: cleanTip,
    });

    const cartHash = computeCartHash(liveItems);
    const requiresHighValueConfirm = charges.totalAmount > config.highValueThresholdInr;
    const confirmationId = crypto.randomUUID();
    const expiresAt = new Date(Date.now() + config.confirmationTtlMinutes * 60 * 1000);

    // Supersede all prior active unconsumed previews for this cart or conversation
    await conn.execute(
      `UPDATE order_confirmations
       SET status = 'cancelled'
       WHERE user_id = ?
         AND status IN ('pending', 'confirmed')
         AND consumed_at IS NULL
         AND (cart_id = ? OR (? IS NOT NULL AND conversation_id = ?))`,
      [userId, cart.id, conversationId, conversationId]
    );

    await conn.execute(
      `INSERT INTO order_confirmations (
         id, cart_id, user_id, restaurant_id, conversation_id,
         subtotal, delivery_fee, service_fee, tax_amount, tip_amount, total_amount,
         requires_high_value_confirm, high_value_confirmed, cart_hash, status, expires_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, FALSE, ?, 'pending', ?)`,
      [
        confirmationId,
        cart.id,
        userId,
        restaurant.id,
        conversationId || null,
        charges.subtotal,
        charges.deliveryFee,
        charges.serviceFee,
        charges.taxAmount,
        charges.tipAmount,
        charges.totalAmount,
        requiresHighValueConfirm ? 1 : 0,
        cartHash,
        expiresAt,
      ]
    );

    const [confRows] = await conn.query('SELECT * FROM order_confirmations WHERE id = ? LIMIT 1', [
      confirmationId,
    ]);

    return {
      ...formatConfirmation(confRows[0]),
      restaurant: {
        id: restaurant.id,
        name: restaurant.name,
        city: restaurant.city,
        cuisine: restaurant.cuisine,
      },
      delivery: {
        address: effAddr,
        lat: effLat,
        lng: effLng,
        estimated_distance_km: charges.distanceKm,
        eta_source: charges.etaSource,
        estimated_prep_minutes: charges.prepMinutes,
        estimated_travel_minutes: charges.travelMinutes,
        estimated_eta_minutes: charges.etaMinutes,
      },
      items: liveItems,
    };
  });
}

/**
 * Records explicit authenticated user approval for a pending confirmation (UI / REST action).
 */
export async function confirmOrder(userId, confirmationId) {
  return withTransaction(async (conn) => {
    const [rows] = await conn.query('SELECT * FROM order_confirmations WHERE id = ? FOR UPDATE', [
      confirmationId,
    ]);
    if (rows.length === 0) {
      throw new NotFoundError('Confirmation not found.', 'CONFIRMATION_NOT_FOUND');
    }
    const conf = rows[0];
    if (Number(conf.user_id) !== Number(userId)) {
      throw new ForbiddenError('Cannot confirm another user order.', 'CONFIRMATION_ACCESS_DENIED');
    }
    if (conf.consumed_at !== null || conf.status === 'consumed') {
      throw new ConflictError('Confirmation has already been consumed.', 'CONFIRMATION_CONSUMED');
    }
    if (conf.status === 'cancelled') {
      throw new ConflictError('Confirmation was cancelled.', 'CONFIRMATION_CANCELLED');
    }
    if (conf.status === 'expired' || new Date(conf.expires_at) <= new Date()) {
      await conn.execute(`UPDATE order_confirmations SET status = 'expired' WHERE id = ?`, [
        conf.id,
      ]);
      throw new ConflictError('Confirmation has expired. Preview order again.', 'CONFIRMATION_EXPIRED');
    }
    if (conf.status !== 'pending') {
      throw new ConflictError(
        `Confirmation cannot be approved from status "${conf.status}".`,
        'INVALID_CONFIRMATION_STATE'
      );
    }

    await conn.execute(
      `UPDATE order_confirmations
       SET status = 'confirmed', confirmed_at = UTC_TIMESTAMP()
       WHERE id = ? AND user_id = ?`,
      [conf.id, userId]
    );

    const [updated] = await conn.query('SELECT * FROM order_confirmations WHERE id = ? LIMIT 1', [
      conf.id,
    ]);
    return formatConfirmation(updated[0]);
  });
}

/**
 * Records the separate second explicit approval required when total_amount > INR 2,000.
 */
export async function confirmHighValueOrder(userId, confirmationId) {
  return withTransaction(async (conn) => {
    const [rows] = await conn.query('SELECT * FROM order_confirmations WHERE id = ? FOR UPDATE', [
      confirmationId,
    ]);
    if (rows.length === 0) {
      throw new NotFoundError('Confirmation not found.', 'CONFIRMATION_NOT_FOUND');
    }
    const conf = rows[0];
    if (Number(conf.user_id) !== Number(userId)) {
      throw new ForbiddenError('Cannot confirm another user order.', 'CONFIRMATION_ACCESS_DENIED');
    }
    if (conf.consumed_at !== null || conf.status === 'consumed') {
      throw new ConflictError('Confirmation has already been consumed.', 'CONFIRMATION_CONSUMED');
    }
    if (conf.status === 'cancelled') {
      throw new ConflictError('Confirmation was cancelled.', 'CONFIRMATION_CANCELLED');
    }
    if (conf.status === 'expired' || new Date(conf.expires_at) <= new Date()) {
      await conn.execute(`UPDATE order_confirmations SET status = 'expired' WHERE id = ?`, [
        conf.id,
      ]);
      throw new ConflictError('Confirmation has expired. Preview order again.', 'CONFIRMATION_EXPIRED');
    }
    if (!conf.requires_high_value_confirm) {
      throw new ConflictError(
        'This order does not require high-value second confirmation.',
        'HIGH_VALUE_NOT_REQUIRED'
      );
    }
    if (conf.status !== 'confirmed') {
      throw new ConflictError(
        'Initial confirmation must be completed before high-value second confirmation.',
        'INITIAL_CONFIRMATION_REQUIRED'
      );
    }

    await conn.execute(
      `UPDATE order_confirmations
       SET high_value_confirmed = TRUE, high_value_confirmed_at = UTC_TIMESTAMP()
       WHERE id = ? AND user_id = ?`,
      [conf.id, userId]
    );

    const [updated] = await conn.query('SELECT * FROM order_confirmations WHERE id = ? LIMIT 1', [
      conf.id,
    ]);
    return formatConfirmation(updated[0]);
  });
}

/**
 * Cancels/rejects an unconsumed confirmation owned by the authenticated user.
 */
export async function rejectConfirmation(userId, confirmationId) {
  return withTransaction(async (conn) => {
    const [rows] = await conn.query('SELECT * FROM order_confirmations WHERE id = ? FOR UPDATE', [
      confirmationId,
    ]);
    if (rows.length === 0) {
      throw new NotFoundError('Confirmation not found.', 'CONFIRMATION_NOT_FOUND');
    }
    const conf = rows[0];
    if (Number(conf.user_id) !== Number(userId)) {
      throw new ForbiddenError('Cannot modify another user confirmation.', 'CONFIRMATION_ACCESS_DENIED');
    }
    if (conf.consumed_at !== null || conf.status === 'consumed') {
      throw new ConflictError('Confirmation was already consumed.', 'CONFIRMATION_CONSUMED');
    }

    await conn.execute(`UPDATE order_confirmations SET status = 'cancelled' WHERE id = ?`, [conf.id]);
    const [updated] = await conn.query('SELECT * FROM order_confirmations WHERE id = ? LIMIT 1', [
      conf.id,
    ]);
    return formatConfirmation(updated[0]);
  });
}

/**
 * Places an order ONLY if a valid, owned, approved, unexpired, unconsumed confirmation
 * matches the active cart hash, live prices, open schedule, and safety rules.
 */
export async function placeOrder(
  userId,
  {
    confirmationId,
    conversationId = null,
    deliveryName,
    deliveryPhone = null,
    deliveryAddress,
    deliveryNote = null,
    paymentMethod = 'pay_on_delivery',
    now,
  }
) {
  if (!confirmationId || typeof confirmationId !== 'string') {
    throw new ValidationError('confirmation_id is required to place an order.', 'MISSING_CONFIRMATION_ID');
  }

  return withTransaction(async (conn) => {
    const [confRows] = await conn.query('SELECT * FROM order_confirmations WHERE id = ? FOR UPDATE', [
      confirmationId.trim(),
    ]);
    if (confRows.length === 0) {
      throw new NotFoundError('Confirmation ID not found.', 'CONFIRMATION_NOT_FOUND');
    }
    const conf = confRows[0];

    if (Number(conf.user_id) !== Number(userId)) {
      throw new ForbiddenError('Confirmation belongs to another user.', 'CONFIRMATION_ACCESS_DENIED');
    }
    if (conf.conversation_id && conversationId && conf.conversation_id !== conversationId) {
      throw new ForbiddenError(
        'Confirmation belongs to a different conversation.',
        'CONFIRMATION_CONVERSATION_MISMATCH'
      );
    }
    if (conf.consumed_at !== null || conf.status === 'consumed') {
      throw new ConflictError('Confirmation has already been used.', 'CONFIRMATION_ALREADY_CONSUMED');
    }
    if (conf.status === 'cancelled') {
      throw new ConflictError('Confirmation was cancelled or invalidated.', 'CONFIRMATION_CANCELLED');
    }
    if (conf.status === 'expired' || new Date(conf.expires_at) <= new Date()) {
      await conn.execute(`UPDATE order_confirmations SET status = 'expired' WHERE id = ?`, [
        conf.id,
      ]);
      throw new ConflictError('Confirmation has expired. Preview order again.', 'CONFIRMATION_EXPIRED');
    }
    if (conf.status !== 'confirmed') {
      throw new ConflictError(
        'Order has not been explicitly approved by the user yet.',
        'CONFIRMATION_NOT_APPROVED'
      );
    }
    if (conf.requires_high_value_confirm && !conf.high_value_confirmed) {
      throw new ConflictError(
        `Orders above ₹${config.highValueThresholdInr} require a separate second explicit confirmation.`,
        'HIGH_VALUE_CONFIRMATION_REQUIRED'
      );
    }

    // Re-lock active cart, re-check live prices, hash, open status, and safety rules
    const { cart, restaurant, liveItems, safetyCtx } = await fetchLiveCartForOrder(
      conn,
      userId,
      conf.cart_id
    );

    if (restaurant.id !== conf.restaurant_id) {
      throw new ConflictError('Cart restaurant no longer matches confirmation.', 'CART_MISMATCH');
    }

    const checkDate = now ? new Date(now) : new Date();
    const availability = checkRestaurantAvailability(restaurant, checkDate);
    if (!availability.available) {
      throw new ConflictError(
        `Cannot place order with "${restaurant.name}": ${availability.reason}`,
        'RESTAURANT_CLOSED'
      );
    }

    const liveHash = computeCartHash(liveItems);
    if (liveHash !== conf.cart_hash) {
      throw new ConflictError(
        'Cart items or dish prices changed after preview. Please preview and confirm again.',
        'CART_HASH_MISMATCH'
      );
    }

    const { user } = await getUserProfile(conn, userId);
    const finalName = (deliveryName || user.name || '').trim();
    const finalPhone = deliveryPhone ?? user.phone ?? null;
    const finalAddress = (
      deliveryAddress ||
      cart.delivery_address ||
      safetyCtx.defaultAddress ||
      ''
    ).trim();

    if (!finalAddress) {
      throw new ValidationError(
        'A delivery_address is required (on the order, cart, or user profile).',
        'DELIVERY_ADDRESS_REQUIRED'
      );
    }

    const effLat = cart.delivery_lat !== null ? Number(cart.delivery_lat) : safetyCtx.defaultLat;
    const effLng = cart.delivery_lng !== null ? Number(cart.delivery_lng) : safetyCtx.defaultLng;
    const charges = calculateEtaAndCharges({
      restaurant,
      items: liveItems,
      deliveryLat: effLat,
      deliveryLng: effLng,
      tipAmount: Number(conf.tip_amount),
    });

    // Consume confirmation and convert cart atomically
    await conn.execute(
      `UPDATE order_confirmations
       SET status = 'consumed', consumed_at = UTC_TIMESTAMP()
       WHERE id = ? AND status = 'confirmed' AND consumed_at IS NULL`,
      [conf.id]
    );
    await conn.execute(`UPDATE carts SET status = 'converted' WHERE id = ?`, [cart.id]);

    const orderCode = `TG-${crypto.randomBytes(4).toString('hex').toUpperCase()}`;
    const [orderRes] = await conn.execute(
      `INSERT INTO orders (
         order_code, user_id, cart_id, restaurant_id, confirmation_id, status,
         delivery_name, delivery_phone, delivery_address, delivery_note,
         delivery_lat, delivery_lng, payment_method,
         subtotal, delivery_fee, service_fee, tax_amount, tip_amount, total_amount,
         estimated_prep_minutes, estimated_travel_minutes, estimated_eta_minutes
       ) VALUES (?, ?, ?, ?, ?, 'PLACED', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        orderCode,
        userId,
        cart.id,
        restaurant.id,
        conf.id,
        finalName,
        finalPhone,
        finalAddress,
        deliveryNote ? String(deliveryNote).trim() : null,
        effLat,
        effLng,
        String(paymentMethod || 'pay_on_delivery'),
        charges.subtotal,
        charges.deliveryFee,
        charges.serviceFee,
        charges.taxAmount,
        charges.tipAmount,
        charges.totalAmount,
        charges.prepMinutes,
        charges.travelMinutes,
        charges.etaMinutes,
      ]
    );
    const orderId = orderRes.insertId;

    for (const item of liveItems) {
      await conn.execute(
        `INSERT INTO order_items (
           order_id, restaurant_id, dish_id, dish_name_snapshot,
           veg_type_snapshot, spice_level_snapshot, unit_price, quantity, line_total
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          orderId,
          restaurant.id,
          item.dish_id,
          item.name,
          item.veg_type,
          item.spice_level,
          item.unit_price,
          item.quantity,
          item.line_total,
        ]
      );
    }

    return loadOrderDetails(conn, userId, orderId);
  });
}

async function loadOrderDetails(connOrPool, userId, orderIdOrCode) {
  const isNumericId = /^\d+$/.test(String(orderIdOrCode));
  const [rows] = await connOrPool.query(
    `SELECT o.*, r.name AS restaurant_name, r.city AS restaurant_city, r.cuisine AS restaurant_cuisine,
            r.lat AS restaurant_lat, r.lng AS restaurant_lng
     FROM orders o
     JOIN restaurants r ON r.id = o.restaurant_id
     WHERE ${isNumericId ? 'o.id = ?' : 'o.order_code = ?'}
     LIMIT 1`,
    [isNumericId ? Number(orderIdOrCode) : String(orderIdOrCode)]
  );

  if (rows.length === 0) {
    throw new NotFoundError('Order not found.', 'ORDER_NOT_FOUND');
  }
  const order = rows[0];
  if (Number(order.user_id) !== Number(userId)) {
    throw new ForbiddenError('You do not have permission to access another user order.', 'ORDER_ACCESS_DENIED');
  }

  const [itemRows] = await connOrPool.query(
    `SELECT id, dish_id, dish_name_snapshot, veg_type_snapshot, spice_level_snapshot,
            unit_price, quantity, line_total
     FROM order_items
     WHERE order_id = ?
     ORDER BY id ASC`,
    [order.id]
  );

  return {
    id: order.id,
    order_code: order.order_code,
    user_id: order.user_id,
    cart_id: order.cart_id,
    restaurant_id: order.restaurant_id,
    confirmation_id: order.confirmation_id,
    status: order.status,
    restaurant: {
      id: order.restaurant_id,
      name: order.restaurant_name,
      city: order.restaurant_city,
      cuisine: order.restaurant_cuisine,
      lat: order.restaurant_lat !== null ? Number(order.restaurant_lat) : null,
      lng: order.restaurant_lng !== null ? Number(order.restaurant_lng) : null,
    },
    delivery: {
      name: order.delivery_name,
      phone: order.delivery_phone,
      address: order.delivery_address,
      note: order.delivery_note,
      lat: order.delivery_lat !== null ? Number(order.delivery_lat) : null,
      lng: order.delivery_lng !== null ? Number(order.delivery_lng) : null,
    },
    payment_method: order.payment_method,
    charges: {
      subtotal: Number(order.subtotal),
      delivery_fee: Number(order.delivery_fee),
      service_fee: Number(order.service_fee),
      tax_amount: Number(order.tax_amount),
      tip_amount: Number(order.tip_amount),
      total_amount: Number(order.total_amount),
    },
    eta: {
      estimated_prep_minutes: Number(order.estimated_prep_minutes),
      estimated_travel_minutes: Number(order.estimated_travel_minutes),
      estimated_eta_minutes: Number(order.estimated_eta_minutes),
    },
    timestamps: {
      created_at: order.created_at,
      accepted_at: order.accepted_at,
      preparing_at: order.preparing_at,
      out_for_delivery_at: order.out_for_delivery_at,
      delivered_at: order.delivered_at,
      cancelled_at: order.cancelled_at,
    },
    cancel_reason: order.cancel_reason,
    items: itemRows.map((i) => ({
      id: i.id,
      dish_id: i.dish_id,
      name: i.dish_name_snapshot,
      veg_type: i.veg_type_snapshot,
      spice_level: Number(i.spice_level_snapshot),
      unit_price: Number(i.unit_price),
      quantity: Number(i.quantity),
      line_total: Number(i.line_total),
    })),
  };
}

/**
 * Lists orders belonging strictly to the authenticated user.
 */
export async function listUserOrders(userId) {
  const pool = getPool();
  const [rows] = await pool.query(
    `SELECT o.id, o.order_code, o.restaurant_id, r.name AS restaurant_name,
            o.status, o.total_amount, o.estimated_eta_minutes, o.created_at
     FROM orders o
     JOIN restaurants r ON r.id = o.restaurant_id
     WHERE o.user_id = ?
     ORDER BY o.created_at DESC, o.id DESC`,
    [userId]
  );

  return rows.map((row) => ({
    id: row.id,
    order_code: row.order_code,
    restaurant_id: row.restaurant_id,
    restaurant_name: row.restaurant_name,
    status: row.status,
    total_amount: Number(row.total_amount),
    estimated_eta_minutes: Number(row.estimated_eta_minutes),
    created_at: row.created_at,
  }));
}

/**
 * Fetches full details & tracking status for an order owned by the user.
 */
export async function getUserOrder(userId, orderIdOrCode) {
  return loadOrderDetails(getPool(), userId, orderIdOrCode);
}

/**
 * Cancels an owned order if its current status is PLACED or ACCEPTED.
 */
export async function cancelOrder(userId, orderIdOrCode, reason = null) {
  return withTransaction(async (conn) => {
    const isNumericId = /^\d+$/.test(String(orderIdOrCode));
    const [rows] = await conn.query(
      `SELECT * FROM orders WHERE ${isNumericId ? 'id = ?' : 'order_code = ?'} FOR UPDATE`,
      [isNumericId ? Number(orderIdOrCode) : String(orderIdOrCode)]
    );
    if (rows.length === 0) {
      throw new NotFoundError('Order not found.', 'ORDER_NOT_FOUND');
    }
    const order = rows[0];
    if (Number(order.user_id) !== Number(userId)) {
      throw new ForbiddenError('Cannot cancel another user order.', 'ORDER_ACCESS_DENIED');
    }
    if (!CANCELLABLE_STATUSES.has(order.status)) {
      throw new ConflictError(
        `Order in status "${order.status}" cannot be cancelled. Only PLACED or ACCEPTED orders can be cancelled.`,
        'INVALID_STATUS_TRANSITION'
      );
    }

    await conn.execute(
      `UPDATE orders
       SET status = 'CANCELLED', cancelled_at = UTC_TIMESTAMP(), cancel_reason = ?
       WHERE id = ?`,
      [reason ? String(reason).trim() : 'Cancelled by customer', order.id]
    );

    return loadOrderDetails(conn, userId, order.id);
  });
}

/**
 * Order-status simulator: advances an owned order exactly one valid step along
 * PLACED -> ACCEPTED -> PREPARING -> OUT_FOR_DELIVERY -> DELIVERED.
 * Rejects skipped, backwards, or terminal transitions.
 */
export async function advanceOrderStatus(userId, orderIdOrCode, requestedStatus = null) {
  return withTransaction(async (conn) => {
    const isNumericId = /^\d+$/.test(String(orderIdOrCode));
    const [rows] = await conn.query(
      `SELECT * FROM orders WHERE ${isNumericId ? 'id = ?' : 'order_code = ?'} FOR UPDATE`,
      [isNumericId ? Number(orderIdOrCode) : String(orderIdOrCode)]
    );
    if (rows.length === 0) {
      throw new NotFoundError('Order not found.', 'ORDER_NOT_FOUND');
    }
    const order = rows[0];
    if (Number(order.user_id) !== Number(userId)) {
      throw new ForbiddenError('Cannot modify another user order.', 'ORDER_ACCESS_DENIED');
    }

    const expectedNext = NEXT_ORDER_STATUS[order.status];
    if (!expectedNext) {
      throw new ConflictError(
        `Order in terminal status "${order.status}" cannot advance further.`,
        'INVALID_STATUS_TRANSITION'
      );
    }

    if (requestedStatus && requestedStatus !== expectedNext) {
      throw new ConflictError(
        `Invalid status transition from "${order.status}" to "${requestedStatus}". Expected "${expectedNext}".`,
        'INVALID_STATUS_TRANSITION'
      );
    }

    const tsCol = STATUS_TIMESTAMP_COLUMN[expectedNext];
    await conn.execute(
      `UPDATE orders SET status = ?, ${tsCol} = UTC_TIMESTAMP() WHERE id = ?`,
      [expectedNext, order.id]
    );

    return loadOrderDetails(conn, userId, order.id);
  });
}
