import { getPool, withTransaction } from '../../db/pool.js';
import { assertDishSafeForUser } from '../../safety/safetyService.js';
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
import { getUserProfile } from './profileService.js';

/**
 * Cancels any pending/confirmed unconsumed confirmations for a cart whenever
 * its items or delivery details change.
 */
export async function invalidateCartConfirmations(conn, cartId) {
  await conn.execute(
    `UPDATE order_confirmations
     SET status = 'cancelled'
     WHERE cart_id = ?
       AND status IN ('pending', 'confirmed')
       AND consumed_at IS NULL`,
    [cartId]
  );
}

/**
 * Loads user profile + allergen IDs/codes inside the given connection/pool.
 */
export async function loadUserSafetyContext(conn, userId) {
  const { profile } = await getUserProfile(conn, userId);
  return {
    userProfile: { primary_diet: profile.diet },
    userAllergens: profile.allergen_details || [],
    defaultAddress: profile.default_address,
    defaultLat: profile.default_lat,
    defaultLng: profile.default_lng,
  };
}

/**
 * Builds the detailed cart response using live database dish prices & ETA.
 */
export async function buildCartResponse(conn, cartRow, userSafetyCtx) {
  if (!cartRow) {
    return {
      cart: null,
      restaurant: null,
      items: [],
      summary: {
        item_count: 0,
        subtotal: 0,
        delivery_fee: 0,
        service_fee: 0,
        tax_amount: 0,
        total_amount: 0,
        estimated_prep_minutes: 0,
        estimated_travel_minutes: 0,
        estimated_eta_minutes: 0,
      },
    };
  }

  let restaurant = null;
  if (cartRow.restaurant_id) {
    const [rRows] = await conn.query('SELECT * FROM restaurants WHERE id = ? LIMIT 1', [
      cartRow.restaurant_id,
    ]);
    if (rRows.length > 0) {
      restaurant = rRows[0];
    }
  }

  const [itemRows] = await conn.query(
    `SELECT ci.id AS cart_item_id, ci.dish_id, ci.quantity, ci.unit_price AS stored_unit_price,
            d.name, d.veg_type, d.jain_friendly, d.spice_level, d.allergens_verified,
            d.price AS current_price, d.prep_minutes, d.rating,
            GROUP_CONCAT(a.code ORDER BY a.code SEPARATOR ',') AS allergen_codes
     FROM cart_items ci
     JOIN dishes d ON d.id = ci.dish_id
     LEFT JOIN dish_allergens da ON da.dish_id = d.id
     LEFT JOIN allergens a ON a.id = da.allergen_id
     WHERE ci.cart_id = ?
     GROUP BY ci.id
     ORDER BY ci.id ASC`,
    [cartRow.id]
  );

  const items = itemRows.map((row) => {
    const livePrice = Number(row.current_price);
    const qty = Number(row.quantity);
    return {
      id: row.cart_item_id,
      dish_id: row.dish_id,
      name: row.name,
      veg_type: row.veg_type,
      jain_friendly: Boolean(row.jain_friendly),
      spice_level: Number(row.spice_level),
      allergens: row.allergen_codes ? row.allergen_codes.split(',') : [],
      allergens_verified: Boolean(row.allergens_verified),
      unit_price: livePrice,
      quantity: qty,
      line_total: Number((livePrice * qty).toFixed(2)),
      prep_minutes: Number(row.prep_minutes),
      rating: Number(row.rating),
    };
  });

  const deliveryLat =
    cartRow.delivery_lat !== null
      ? Number(cartRow.delivery_lat)
      : userSafetyCtx?.defaultLat ?? null;
  const deliveryLng =
    cartRow.delivery_lng !== null
      ? Number(cartRow.delivery_lng)
      : userSafetyCtx?.defaultLng ?? null;

  const charges = restaurant
    ? calculateEtaAndCharges({
        restaurant,
        items,
        deliveryLat,
        deliveryLng,
      })
    : {
        distanceKm: null,
        etaSource: 'none',
        prepMinutes: 0,
        travelMinutes: 0,
        etaMinutes: 0,
        subtotal: 0,
        deliveryFee: 0,
        serviceFee: 0,
        taxAmount: 0,
        totalAmount: 0,
      };

  const itemCount = items.reduce((acc, item) => acc + item.quantity, 0);

  return {
    cart: {
      id: cartRow.id,
      user_id: cartRow.user_id,
      restaurant_id: cartRow.restaurant_id,
      status: cartRow.status,
      delivery_address: cartRow.delivery_address || userSafetyCtx?.defaultAddress || null,
      delivery_lat: deliveryLat,
      delivery_lng: deliveryLng,
    },
    restaurant: restaurant
      ? {
          id: restaurant.id,
          name: restaurant.name,
          city: restaurant.city,
          cuisine: restaurant.cuisine,
          is_open: Boolean(restaurant.is_open),
          open_hours: restaurant.open_hours,
        }
      : null,
    items,
    summary: {
      item_count: itemCount,
      subtotal: charges.subtotal,
      delivery_fee: charges.deliveryFee,
      service_fee: charges.serviceFee,
      tax_amount: charges.taxAmount,
      total_amount: charges.totalAmount,
      estimated_distance_km: charges.distanceKm,
      eta_source: charges.etaSource,
      estimated_prep_minutes: itemCount > 0 ? charges.prepMinutes : 0,
      estimated_travel_minutes: itemCount > 0 ? charges.travelMinutes : 0,
      estimated_eta_minutes: itemCount > 0 ? charges.etaMinutes : 0,
    },
  };
}

/**
 * Retrieves the authenticated user's active cart (or an empty cart view).
 */
export async function getActiveCart(userId) {
  const pool = getPool();
  const safetyCtx = await loadUserSafetyContext(pool, userId);
  const [rows] = await pool.query(
    `SELECT * FROM carts WHERE user_id = ? AND status = 'active' ORDER BY id DESC LIMIT 1`,
    [userId]
  );
  return buildCartResponse(pool, rows[0] || null, safetyCtx);
}

/**
 * Fetches a cart by explicit ID, rejecting cross-user access with 403 Forbidden.
 */
export async function getCartByIdForUser(userId, cartId) {
  const pool = getPool();
  const [rows] = await pool.query('SELECT * FROM carts WHERE id = ? LIMIT 1', [cartId]);
  if (rows.length === 0) {
    throw new NotFoundError('Cart not found.', 'CART_NOT_FOUND');
  }
  const cartRow = rows[0];
  if (Number(cartRow.user_id) !== Number(userId)) {
    throw new ForbiddenError('You do not have permission to access another user cart.', 'CART_ACCESS_DENIED');
  }
  const safetyCtx = await loadUserSafetyContext(pool, userId);
  return buildCartResponse(pool, cartRow, safetyCtx);
}

/**
 * Adds a dish to the authenticated user's active cart after enforcing:
 * - Restaurant open status & opening-hours schedule (including overnight)
 * - Diet & allergen safety (never allows unsafe dishes)
 * - Single-restaurant cart rule
 * - Live DB pricing
 */
export async function addToCart(
  userId,
  { dishId, quantity = 1, deliveryAddress, deliveryLat, deliveryLng, now }
) {
  if (typeof dishId !== 'string' || !dishId.trim()) {
    throw new ValidationError('dish_id is required.');
  }
  const qty = Number(quantity);
  if (!Number.isInteger(qty) || qty < 1 || qty > 50) {
    throw new ValidationError('quantity must be an integer between 1 and 50.');
  }

  return withTransaction(async (conn) => {
    const safetyCtx = await loadUserSafetyContext(conn, userId);

    // 1. Load dish and restaurant
    const [dishRows] = await conn.query(
      `SELECT d.*, r.is_open, r.open_hours, r.opens_at, r.closes_at, r.is_overnight, r.name AS restaurant_name
       FROM dishes d
       JOIN restaurants r ON r.id = d.restaurant_id
       WHERE d.id = ?
       LIMIT 1`,
      [dishId.trim()]
    );
    if (dishRows.length === 0) {
      throw new NotFoundError(`Dish "${dishId}" not found.`, 'DISH_NOT_FOUND');
    }
    const dish = dishRows[0];

    // 2. Check restaurant availability (is_open + schedule)
    const availability = checkRestaurantAvailability(dish, now ? new Date(now) : new Date());
    if (!availability.available) {
      throw new ConflictError(
        `Cannot add dish from "${dish.restaurant_name}": ${availability.reason}`,
        'RESTAURANT_CLOSED'
      );
    }

    // 3. Load dish allergens and enforce diet & allergen safety
    const [dishAllergenRows] = await conn.query(
      `SELECT a.id, a.code, a.label
       FROM dish_allergens da
       JOIN allergens a ON a.id = da.allergen_id
       WHERE da.dish_id = ?`,
      [dish.id]
    );

    assertDishSafeForUser({
      dish: {
        id: dish.id,
        name: dish.name,
        veg_type: dish.veg_type,
        jain_friendly: Boolean(dish.jain_friendly),
        allergens_verified: Boolean(dish.allergens_verified),
      },
      dishAllergens: dishAllergenRows,
      userProfile: safetyCtx.userProfile,
      userAllergens: safetyCtx.userAllergens,
    });

    // 4. Lock or create active cart for userId
    const [cartRows] = await conn.query(
      `SELECT * FROM carts WHERE user_id = ? AND status = 'active' ORDER BY id DESC LIMIT 1 FOR UPDATE`,
      [userId]
    );

    let cartId;
    if (cartRows.length === 0) {
      const [insertRes] = await conn.execute(
        `INSERT INTO carts (user_id, restaurant_id, status, delivery_address, delivery_lat, delivery_lng)
         VALUES (?, ?, 'active', ?, ?, ?)`,
        [
          userId,
          dish.restaurant_id,
          deliveryAddress ?? safetyCtx.defaultAddress ?? null,
          deliveryLat ?? safetyCtx.defaultLat ?? null,
          deliveryLng ?? safetyCtx.defaultLng ?? null,
        ]
      );
      cartId = insertRes.insertId;
    } else {
      const cart = cartRows[0];
      cartId = cart.id;
      if (cart.restaurant_id && cart.restaurant_id !== dish.restaurant_id) {
        throw new ConflictError(
          `Your cart already contains items from restaurant ${cart.restaurant_id}. Clear your cart before adding dishes from ${dish.restaurant_id}.`,
          'CART_RESTAURANT_CONFLICT'
        );
      }

      const updates = [];
      const updateParams = [];
      if (!cart.restaurant_id) {
        updates.push('restaurant_id = ?');
        updateParams.push(dish.restaurant_id);
      }
      if (deliveryAddress !== undefined) {
        updates.push('delivery_address = ?');
        updateParams.push(deliveryAddress);
      }
      if (deliveryLat !== undefined) {
        updates.push('delivery_lat = ?');
        updateParams.push(deliveryLat);
      }
      if (deliveryLng !== undefined) {
        updates.push('delivery_lng = ?');
        updateParams.push(deliveryLng);
      }
      if (updates.length > 0) {
        updateParams.push(cartId);
        await conn.execute(`UPDATE carts SET ${updates.join(', ')} WHERE id = ?`, updateParams);
      }
    }

    // 5. Upsert cart item with live DB price (composite FK checks restaurant_id match)
    const livePrice = Number(dish.price);
    await conn.execute(
      `INSERT INTO cart_items (cart_id, restaurant_id, dish_id, quantity, unit_price)
       VALUES (?, ?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE
         quantity = quantity + VALUES(quantity),
         unit_price = VALUES(unit_price)`,
      [cartId, dish.restaurant_id, dish.id, qty, livePrice]
    );

    // Refresh prices of any other existing cart items from live dishes table
    await conn.execute(
      `UPDATE cart_items ci
       JOIN dishes d ON d.id = ci.dish_id
       SET ci.unit_price = d.price
       WHERE ci.cart_id = ?`,
      [cartId]
    );

    // 6. Invalidate stale confirmations
    await invalidateCartConfirmations(conn, cartId);

    const [updatedCartRows] = await conn.query('SELECT * FROM carts WHERE id = ? LIMIT 1', [cartId]);
    return buildCartResponse(conn, updatedCartRows[0], safetyCtx);
  });
}

/**
 * Updates the quantity of a dish in the authenticated user's active cart.
 * If quantity === 0, removes the dish.
 */
export async function updateCartItemQuantity(userId, dishId, quantity) {
  const qty = Number(quantity);
  if (!Number.isInteger(qty) || qty < 0 || qty > 50) {
    throw new ValidationError('quantity must be an integer between 0 and 50.');
  }

  if (qty === 0) {
    return removeCartItem(userId, dishId);
  }

  return withTransaction(async (conn) => {
    const [cartRows] = await conn.query(
      `SELECT * FROM carts WHERE user_id = ? AND status = 'active' ORDER BY id DESC LIMIT 1 FOR UPDATE`,
      [userId]
    );
    if (cartRows.length === 0) {
      throw new NotFoundError('No active cart found.', 'CART_NOT_FOUND');
    }
    const cart = cartRows[0];

    const [itemRows] = await conn.query(
      `SELECT ci.id, d.price
       FROM cart_items ci
       JOIN dishes d ON d.id = ci.dish_id
       WHERE ci.cart_id = ? AND ci.dish_id = ?
       LIMIT 1`,
      [cart.id, dishId]
    );
    if (itemRows.length === 0) {
      throw new NotFoundError(`Dish "${dishId}" is not in your cart.`, 'CART_ITEM_NOT_FOUND');
    }

    await conn.execute(
      `UPDATE cart_items SET quantity = ?, unit_price = ? WHERE id = ?`,
      [qty, Number(itemRows[0].price), itemRows[0].id]
    );

    await invalidateCartConfirmations(conn, cart.id);
    const safetyCtx = await loadUserSafetyContext(conn, userId);
    const [updatedCartRows] = await conn.query('SELECT * FROM carts WHERE id = ? LIMIT 1', [cart.id]);
    return buildCartResponse(conn, updatedCartRows[0], safetyCtx);
  });
}

/**
 * Removes a single dish from the user's active cart, resetting restaurant_id if empty.
 */
export async function removeCartItem(userId, dishId) {
  return withTransaction(async (conn) => {
    const [cartRows] = await conn.query(
      `SELECT * FROM carts WHERE user_id = ? AND status = 'active' ORDER BY id DESC LIMIT 1 FOR UPDATE`,
      [userId]
    );
    if (cartRows.length === 0) {
      throw new NotFoundError('No active cart found.', 'CART_NOT_FOUND');
    }
    const cart = cartRows[0];

    const [delRes] = await conn.execute(
      `DELETE FROM cart_items WHERE cart_id = ? AND dish_id = ?`,
      [cart.id, dishId]
    );
    if (delRes.affectedRows === 0) {
      throw new NotFoundError(`Dish "${dishId}" is not in your cart.`, 'CART_ITEM_NOT_FOUND');
    }

    const [[{ remaining }]] = await conn.query(
      'SELECT COUNT(*) AS remaining FROM cart_items WHERE cart_id = ?',
      [cart.id]
    );
    if (remaining === 0) {
      await conn.execute('UPDATE carts SET restaurant_id = NULL WHERE id = ?', [cart.id]);
    }

    await invalidateCartConfirmations(conn, cart.id);
    const safetyCtx = await loadUserSafetyContext(conn, userId);
    const [updatedCartRows] = await conn.query('SELECT * FROM carts WHERE id = ? LIMIT 1', [cart.id]);
    return buildCartResponse(conn, updatedCartRows[0], safetyCtx);
  });
}

/**
 * Clears all items from the user's active cart and cancels pending confirmations.
 */
export async function clearActiveCart(userId) {
  return withTransaction(async (conn) => {
    const [cartRows] = await conn.query(
      `SELECT * FROM carts WHERE user_id = ? AND status = 'active' ORDER BY id DESC LIMIT 1 FOR UPDATE`,
      [userId]
    );
    if (cartRows.length === 0) {
      const safetyCtx = await loadUserSafetyContext(conn, userId);
      return buildCartResponse(conn, null, safetyCtx);
    }
    const cart = cartRows[0];

    await invalidateCartConfirmations(conn, cart.id);
    await conn.execute('DELETE FROM cart_items WHERE cart_id = ?', [cart.id]);
    await conn.execute('UPDATE carts SET restaurant_id = NULL WHERE id = ?', [cart.id]);

    const safetyCtx = await loadUserSafetyContext(conn, userId);
    const [updatedCartRows] = await conn.query('SELECT * FROM carts WHERE id = ? LIMIT 1', [cart.id]);
    return buildCartResponse(conn, updatedCartRows[0], safetyCtx);
  });
}

/**
 * Updates delivery address/coordinates on the active cart and invalidates stale confirmations.
 */
export async function updateCartDelivery(userId, { deliveryAddress, deliveryLat, deliveryLng }) {
  return withTransaction(async (conn) => {
    const [cartRows] = await conn.query(
      `SELECT * FROM carts WHERE user_id = ? AND status = 'active' ORDER BY id DESC LIMIT 1 FOR UPDATE`,
      [userId]
    );
    if (cartRows.length === 0) {
      throw new NotFoundError('No active cart found.', 'CART_NOT_FOUND');
    }
    const cart = cartRows[0];

    await conn.execute(
      `UPDATE carts
       SET delivery_address = COALESCE(?, delivery_address),
           delivery_lat = ?,
           delivery_lng = ?
       WHERE id = ?`,
      [
        deliveryAddress !== undefined ? deliveryAddress : null,
        deliveryLat !== undefined ? deliveryLat : cart.delivery_lat,
        deliveryLng !== undefined ? deliveryLng : cart.delivery_lng,
        cart.id,
      ]
    );

    await invalidateCartConfirmations(conn, cart.id);
    const safetyCtx = await loadUserSafetyContext(conn, userId);
    const [updatedCartRows] = await conn.query('SELECT * FROM carts WHERE id = ? LIMIT 1', [cart.id]);
    return buildCartResponse(conn, updatedCartRows[0], safetyCtx);
  });
}
