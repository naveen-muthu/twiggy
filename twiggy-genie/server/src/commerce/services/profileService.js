import { getPool, withTransaction } from '../../db/pool.js';
import {
  ALLOWED_CITIES,
  ALLOWED_DIETS,
  resolveAllergens,
} from '../../safety/safetyService.js';
import { NotFoundError, ValidationError } from '../../utils/errors.js';

/**
 * Loads the authenticated user's full profile and canonical allergen restrictions.
 */
export async function getUserProfile(connOrPool, userId) {
  const [userRows] = await connOrPool.query(
    `SELECT u.id, u.name, u.email, u.phone, u.is_eval,
            p.primary_diet, p.extra_dietary_tags, p.preferred_city,
            p.max_dish_budget, p.default_address, p.default_lat, p.default_lng,
            p.notify_orders, p.notify_recs, p.notify_offers
     FROM users u
     LEFT JOIN user_profiles p ON p.user_id = u.id
     WHERE u.id = ?
     LIMIT 1`,
    [userId]
  );

  if (userRows.length === 0) {
    throw new NotFoundError('User profile not found.');
  }

  const row = userRows[0];
  const [allergenRows] = await connOrPool.query(
    `SELECT a.id, a.code, a.label
     FROM user_allergens ua
     JOIN allergens a ON a.id = ua.allergen_id
     WHERE ua.user_id = ?
     ORDER BY a.code`,
    [userId]
  );

  let extraTags = [];
  if (Array.isArray(row.extra_dietary_tags)) {
    extraTags = row.extra_dietary_tags;
  } else if (typeof row.extra_dietary_tags === 'string') {
    try {
      extraTags = JSON.parse(row.extra_dietary_tags);
    } catch {
      extraTags = [];
    }
  }

  return {
    user: {
      id: row.id,
      name: row.name,
      email: row.email,
      phone: row.phone,
      is_eval: Boolean(row.is_eval),
    },
    profile: {
      diet: row.primary_diet,
      extra_dietary_tags: extraTags,
      city: row.preferred_city,
      budget: row.max_dish_budget !== null ? Number(row.max_dish_budget) : null,
      allergens: allergenRows.map((a) => a.code),
      allergen_details: allergenRows,
      default_address: row.default_address,
      default_lat: row.default_lat !== null ? Number(row.default_lat) : null,
      default_lng: row.default_lng !== null ? Number(row.default_lng) : null,
      notify_orders: Boolean(row.notify_orders),
      notify_recs: Boolean(row.notify_recs),
      notify_offers: Boolean(row.notify_offers),
    },
  };
}

/**
 * Updates the authenticated user's profile, diet, allergens, budget, and delivery address.
 */
export async function updateUserProfile(userId, payload) {
  const {
    name,
    phone,
    diet,
    extra_dietary_tags,
    city,
    budget,
    allergens,
    default_address,
    default_lat,
    default_lng,
    notify_orders,
    notify_recs,
    notify_offers,
  } = payload || {};

  if (diet !== undefined && diet !== null && !ALLOWED_DIETS.includes(diet)) {
    throw new ValidationError(
      `Invalid diet "${diet}". Allowed values: ${ALLOWED_DIETS.join(', ')}.`,
      'INVALID_DIET'
    );
  }
  if (city !== undefined && city !== null && !ALLOWED_CITIES.includes(city)) {
    throw new ValidationError(
      `Invalid city "${city}". Allowed values: ${ALLOWED_CITIES.join(', ')}.`,
      'INVALID_CITY'
    );
  }
  if (budget !== undefined && budget !== null && budget !== '') {
    const num = Number(budget);
    if (!Number.isFinite(num) || num <= 0) {
      throw new ValidationError('budget must be a positive number.', 'INVALID_BUDGET');
    }
  }
  if (
    (default_lat !== undefined && default_lat !== null && !Number.isFinite(Number(default_lat))) ||
    (default_lng !== undefined && default_lng !== null && !Number.isFinite(Number(default_lng)))
  ) {
    throw new ValidationError('default_lat and default_lng must be valid numbers.');
  }

  return withTransaction(async (conn) => {
    if (name !== undefined || phone !== undefined) {
      const updates = [];
      const params = [];
      if (name !== undefined) {
        if (typeof name !== 'string' || name.trim().length < 2) {
          throw new ValidationError('Name must be at least 2 characters.');
        }
        updates.push('name = ?');
        params.push(name.trim());
      }
      if (phone !== undefined) {
        updates.push('phone = ?');
        params.push(phone ? String(phone).trim() : null);
      }
      params.push(userId);
      await conn.execute(`UPDATE users SET ${updates.join(', ')} WHERE id = ?`, params);
    }

    const profileUpdates = [];
    const profileParams = [];

    if (diet !== undefined) {
      profileUpdates.push('primary_diet = ?');
      profileParams.push(diet);
    }
    if (extra_dietary_tags !== undefined) {
      if (!Array.isArray(extra_dietary_tags)) {
        throw new ValidationError('extra_dietary_tags must be an array.');
      }
      profileUpdates.push('extra_dietary_tags = ?');
      profileParams.push(JSON.stringify(extra_dietary_tags));
    }
    if (city !== undefined) {
      profileUpdates.push('preferred_city = ?');
      profileParams.push(city);
    }
    if (budget !== undefined) {
      profileUpdates.push('max_dish_budget = ?');
      profileParams.push(budget === null || budget === '' ? null : Number(budget));
    }
    if (default_address !== undefined) {
      profileUpdates.push('default_address = ?');
      profileParams.push(default_address ? String(default_address).trim() : null);
    }
    if (default_lat !== undefined) {
      profileUpdates.push('default_lat = ?');
      profileParams.push(default_lat === null ? null : Number(default_lat));
    }
    if (default_lng !== undefined) {
      profileUpdates.push('default_lng = ?');
      profileParams.push(default_lng === null ? null : Number(default_lng));
    }
    if (notify_orders !== undefined) {
      profileUpdates.push('notify_orders = ?');
      profileParams.push(Boolean(notify_orders) ? 1 : 0);
    }
    if (notify_recs !== undefined) {
      profileUpdates.push('notify_recs = ?');
      profileParams.push(Boolean(notify_recs) ? 1 : 0);
    }
    if (notify_offers !== undefined) {
      profileUpdates.push('notify_offers = ?');
      profileParams.push(Boolean(notify_offers) ? 1 : 0);
    }

    if (profileUpdates.length > 0) {
      profileParams.push(userId);
      await conn.execute(
        `UPDATE user_profiles SET ${profileUpdates.join(', ')} WHERE user_id = ?`,
        profileParams
      );
    }

    if (allergens !== undefined) {
      const resolved = await resolveAllergens(conn, allergens);
      await conn.execute('DELETE FROM user_allergens WHERE user_id = ?', [userId]);
      for (const a of resolved) {
        await conn.execute(
          'INSERT INTO user_allergens (user_id, allergen_id) VALUES (?, ?)',
          [userId, a.id]
        );
      }
    }

    return getUserProfile(conn, userId);
  });
}

/**
 * Convenience read-only helper using the shared pool.
 */
export async function fetchUserProfile(userId) {
  return getUserProfile(getPool(), userId);
}
