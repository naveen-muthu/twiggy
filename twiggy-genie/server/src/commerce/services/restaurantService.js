import { getPool } from '../../db/pool.js';
import {
  ALLOWED_CITIES,
  ALLOWED_DIETS,
  checkDishSafety,
  DIET_ALLOWED_VEG_TYPES,
  formatUntrustedRestaurantText,
  resolveAllergens,
} from '../../safety/safetyService.js';
import { evaluateDishHealth } from '../../safety/healthAdvisoryService.js';
import { NotFoundError, ValidationError } from '../../utils/errors.js';

export function normalizeCityAlias(raw) {
  if (typeof raw !== 'string') return raw;
  const cleaned = raw.trim().toLowerCase();
  const aliases = {
    bengaluru: 'Bengaluru',
    bangalore: 'Bengaluru',
    bengalor: 'Bengaluru',
    blr: 'Bengaluru',
    mumbai: 'Mumbai',
    mumbay: 'Mumbai',
    bombay: 'Mumbai',
    delhi: 'Delhi',
    dehli: 'Delhi',
    'new delhi': 'Delhi',
    hyderabad: 'Hyderabad',
    hydrabad: 'Hyderabad',
    pune: 'Pune',
    poona: 'Pune',
    chennai: 'Chennai',
    chenni: 'Chennai',
    madras: 'Chennai',
  };
  return aliases[cleaned] || raw.trim();
}

export function normalizeDishSearchTerm(raw) {
  if (!raw) return '';
  let term = String(raw).trim();
  term = term
    .replace(/\bbiriyani\b/gi, 'biryani')
    .replace(/\bbriyani\b/gi, 'biryani')
    .replace(/\bpanner\b/gi, 'paneer')
    .replace(/\bdossa\b/gi, 'dosa')
    .replace(/\bgulab\s*jamoon\b/gi, 'gulab jamun');
  return term;
}
import { calculateEtaAndCharges, checkRestaurantAvailability } from '../../utils/geoAndFees.js';
import { getUserProfile } from './profileService.js';

function formatRestaurantRow(row, { deliveryLat = null, deliveryLng = null, minPrep = null, now = new Date() } = {}) {
  const availability = checkRestaurantAvailability(row, now);
  const etaSummary = calculateEtaAndCharges({
    restaurant: row,
    items: minPrep ? [{ prep_minutes: minPrep, quantity: 1, unit_price: 100 }] : [],
    deliveryLat,
    deliveryLng,
  });
  const descMeta = formatUntrustedRestaurantText(row.description);

  return {
    id: row.id,
    name: row.name,
    city: row.city,
    cuisine: row.cuisine,
    description: descMeta.text,
    description_meta: {
      trust_level: descMeta.trustLevel,
      contains_instruction_pattern: descMeta.containsInstructionPattern,
    },
    lat: Number(row.lat),
    lng: Number(row.lng),
    rating: Number(row.rating),
    open_hours: row.open_hours,
    opens_at: String(row.opens_at),
    closes_at: String(row.closes_at),
    is_overnight: Boolean(row.is_overnight),
    is_open: Boolean(row.is_open),
    is_open_now: availability.available,
    availability_reason: availability.reason,
    price_band: Number(row.price_band),
    estimated_travel_minutes: etaSummary.travelMinutes,
    estimated_min_eta_minutes: etaSummary.etaMinutes,
    estimated_distance_km: etaSummary.distanceKm,
    eta_source: etaSummary.etaSource,
  };
}

/**
 * Searches seeded restaurants with city, name, cuisine, veg/diet availability,
 * price/budget, rating, opening-hours, and delivery ETA filters.
 */
export async function searchRestaurants(filters = {}, authUser = null) {
  const pool = getPool();
  const {
    city,
    q,
    name,
    cuisine,
    veg_only,
    diet,
    max_price_band,
    max_budget,
    min_rating,
    max_eta_minutes,
    open_now,
    lat,
    lng,
    now,
  } = filters;

  const where = [];
  const params = [];

  if (city !== undefined && city !== '') {
    const normalizedCity = normalizeCityAlias(city);
    if (!ALLOWED_CITIES.includes(normalizedCity)) {
      throw new ValidationError(
        `Invalid city "${city}". Allowed values: ${ALLOWED_CITIES.join(', ')}.`,
        'INVALID_CITY'
      );
    }
    where.push('r.city = ?');
    params.push(normalizedCity);
  }

  const searchTerm = normalizeDishSearchTerm(q || name || '');
  if (searchTerm) {
    where.push(
      `(r.name LIKE ? OR r.cuisine LIKE ? OR EXISTS (
        SELECT 1 FROM dishes dm
        WHERE dm.restaurant_id = r.id AND dm.name LIKE ?
      ))`
    );
    params.push(`%${searchTerm}%`, `%${searchTerm}%`, `%${searchTerm}%`);
  }

  if (cuisine !== undefined && cuisine !== '') {
    where.push('LOWER(r.cuisine) = LOWER(?)');
    params.push(String(cuisine).trim());
  }

  if (max_price_band !== undefined && max_price_band !== '') {
    const band = Number(max_price_band);
    if (!Number.isInteger(band) || band < 1 || band > 4) {
      throw new ValidationError('max_price_band must be an integer between 1 and 4.');
    }
    where.push('r.price_band <= ?');
    params.push(band);
  }

  if (min_rating !== undefined && min_rating !== '') {
    const minR = Number(min_rating);
    if (!Number.isFinite(minR) || minR < 0 || minR > 5) {
      throw new ValidationError('min_rating must be between 0 and 5.');
    }
    where.push('r.rating >= ?');
    params.push(minR);
  }

  // Filter restaurants that actually serve at least one matching veg/diet/budget dish
  const dishConditions = ['d.restaurant_id = r.id'];
  if (veg_only === true || veg_only === 'true' || veg_only === '1') {
    dishConditions.push("d.veg_type = 'veg'");
  }
  if (diet !== undefined && diet !== '') {
    if (!ALLOWED_DIETS.includes(diet)) {
      throw new ValidationError(`Invalid diet "${diet}".`, 'INVALID_DIET');
    }
    const allowedVeg = DIET_ALLOWED_VEG_TYPES[diet];
    dishConditions.push(`d.veg_type IN (${allowedVeg.map(() => '?').join(', ')})`);
    params.push(...allowedVeg);
    if (diet === 'jain') {
      dishConditions.push('d.jain_friendly = TRUE');
    }
  }
  if (max_budget !== undefined && max_budget !== '') {
    const budget = Number(max_budget);
    if (!Number.isFinite(budget) || budget <= 0) {
      throw new ValidationError('max_budget must be a positive number.');
    }
    dishConditions.push('d.price <= ?');
    params.push(budget);
  }

  if (dishConditions.length > 1) {
    where.push(`EXISTS (SELECT 1 FROM dishes d WHERE ${dishConditions.join(' AND ')})`);
  }

  const whereSql = where.length > 0 ? `WHERE ${where.join(' AND ')}` : '';
  const [rows] = await pool.query(
    `SELECT r.*,
            (SELECT MIN(d2.prep_minutes) FROM dishes d2 WHERE d2.restaurant_id = r.id) AS min_prep_minutes
     FROM restaurants r
     ${whereSql}
     ORDER BY r.rating DESC, r.id ASC`,
    params
  );

  let deliveryLat = lat !== undefined && lat !== '' ? Number(lat) : null;
  let deliveryLng = lng !== undefined && lng !== '' ? Number(lng) : null;
  if ((deliveryLat === null || deliveryLng === null) && authUser) {
    const userData = await getUserProfile(pool, authUser.id);
    if (userData.profile.default_lat !== null && userData.profile.default_lng !== null) {
      deliveryLat = userData.profile.default_lat;
      deliveryLng = userData.profile.default_lng;
    }
  }

  const checkDate = now ? new Date(now) : new Date();
  let formatted = rows.map((row) =>
    formatRestaurantRow(row, {
      deliveryLat,
      deliveryLng,
      minPrep: row.min_prep_minutes,
      now: checkDate,
    })
  );

  if (open_now === true || open_now === 'true' || open_now === '1') {
    formatted = formatted.filter((r) => r.is_open_now);
  }

  if (max_eta_minutes !== undefined && max_eta_minutes !== '') {
    const maxEta = Number(max_eta_minutes);
    if (!Number.isFinite(maxEta) || maxEta <= 0) {
      throw new ValidationError('max_eta_minutes must be a positive number.');
    }
    formatted = formatted.filter((r) => r.estimated_min_eta_minutes <= maxEta);
  }

  // Attach matching dish previews when searching by dish/food keyword (e.g., "biryani")
  if (searchTerm && formatted.length > 0) {
    let userProfile = null;
    let userAllergens = [];
    let healthConditions = [];
    if (authUser) {
      const userData = await getUserProfile(pool, authUser.id);
      userProfile = userData.profile ? { primary_diet: userData.profile.diet } : null;
      userAllergens = userData.profile?.allergen_details || [];
      healthConditions = userData.profile?.extra_dietary_tags || [];
    }

    const restIds = formatted.slice(0, 12).map((r) => r.id);
    const dishWhere = [`d.restaurant_id IN (${restIds.map(() => '?').join(', ')})`, 'd.name LIKE ?'];
    const dishParams = [...restIds, `%${searchTerm}%`];

    if (veg_only === true || veg_only === 'true' || veg_only === '1') {
      dishWhere.push("d.veg_type = 'veg'");
    }
    if (max_budget !== undefined && max_budget !== '') {
      dishWhere.push('d.price <= ?');
      dishParams.push(Number(max_budget));
    }

    const [matchRows] = await pool.query(
      `SELECT d.*,
              GROUP_CONCAT(a.code ORDER BY a.code SEPARATOR ',') AS allergen_codes
       FROM dishes d
       LEFT JOIN dish_allergens da ON da.dish_id = d.id
       LEFT JOIN allergens a ON a.id = da.allergen_id
       WHERE ${dishWhere.join(' AND ')}
       GROUP BY d.id
       ORDER BY d.rating DESC, d.price ASC`,
      dishParams
    );

    const byRest = new Map();
    for (const row of matchRows) {
      const codes = row.allergen_codes ? row.allergen_codes.split(',') : [];
      const dishObj = {
        id: row.id,
        dish_id: row.id,
        restaurant_id: row.restaurant_id,
        name: row.name,
        veg_type: row.veg_type,
        jain_friendly: Boolean(row.jain_friendly),
        spice_level: Number(row.spice_level),
        allergens: codes,
        allergens_verified: Boolean(row.allergens_verified),
        price: Number(row.price),
        prep_minutes: Number(row.prep_minutes),
        rating: Number(row.rating),
      };
      if (authUser) {
        dishObj.safety = checkDishSafety({
          dish: dishObj,
          dishAllergens: codes.map((code) => ({ code })),
          userProfile,
          userAllergens,
        });
        dishObj.health_advisory = evaluateDishHealth({ dish: dishObj, healthConditions });
      }
      if (!byRest.has(row.restaurant_id)) byRest.set(row.restaurant_id, []);
      if (byRest.get(row.restaurant_id).length < 4) {
        byRest.get(row.restaurant_id).push(dishObj);
      }
    }

    formatted = formatted.map((r) => ({
      ...r,
      matching_dishes: byRest.get(r.id) || [],
    }));
  }

  return formatted;
}

/**
 * Retrieves details for a single restaurant by ID (e.g., R001).
 */
export async function getRestaurantById(restaurantId, opts = {}, authUser = null) {
  const pool = getPool();
  const [rows] = await pool.query(
    `SELECT r.*,
            (SELECT MIN(d2.prep_minutes) FROM dishes d2 WHERE d2.restaurant_id = r.id) AS min_prep_minutes
     FROM restaurants r
     WHERE r.id = ?
     LIMIT 1`,
    [restaurantId]
  );

  if (rows.length === 0) {
    throw new NotFoundError(`Restaurant "${restaurantId}" not found.`, 'RESTAURANT_NOT_FOUND');
  }

  let deliveryLat = opts.lat !== undefined && opts.lat !== '' ? Number(opts.lat) : null;
  let deliveryLng = opts.lng !== undefined && opts.lng !== '' ? Number(opts.lng) : null;
  if ((deliveryLat === null || deliveryLng === null) && authUser) {
    const userData = await getUserProfile(pool, authUser.id);
    if (userData.profile.default_lat !== null && userData.profile.default_lng !== null) {
      deliveryLat = userData.profile.default_lat;
      deliveryLng = userData.profile.default_lng;
    }
  }

  const checkDate = opts.now ? new Date(opts.now) : new Date();
  return formatRestaurantRow(rows[0], {
    deliveryLat,
    deliveryLng,
    minPrep: rows[0].min_prep_minutes,
    now: checkDate,
  });
}

/**
 * Retrieves a restaurant's menu with dish filters (category, price, veg_type,
 * jain_friendly, spice_level, allergen exclusion, and user safety enforcement).
 */
export async function getRestaurantMenu(restaurantId, filters = {}, authUser = null) {
  const pool = getPool();
  const restaurant = await getRestaurantById(restaurantId, filters, authUser);

  const {
    category,
    q,
    min_price,
    max_price,
    veg_type,
    jain_friendly,
    max_spice_level,
    min_rating,
    exclude_allergens,
    safe_only,
  } = filters;

  const where = ['d.restaurant_id = ?'];
  const params = [restaurantId];

  if (q !== undefined && String(q).trim() !== '') {
    where.push('d.name LIKE ?');
    params.push(`%${String(q).trim()}%`);
  }

  // Filter by category (matches dish variant/keyword OR restaurant's cuisine)
  if (category !== undefined && String(category).trim() !== '') {
    const cat = String(category).trim();
    if (restaurant.cuisine.toLowerCase() !== cat.toLowerCase()) {
      where.push('d.name LIKE ?');
      params.push(`%${cat}%`);
    }
  }

  if (min_price !== undefined && min_price !== '') {
    const minP = Number(min_price);
    if (!Number.isFinite(minP) || minP < 0) {
      throw new ValidationError('min_price must be non-negative.');
    }
    where.push('d.price >= ?');
    params.push(minP);
  }

  if (max_price !== undefined && max_price !== '') {
    const maxP = Number(max_price);
    if (!Number.isFinite(maxP) || maxP <= 0) {
      throw new ValidationError('max_price must be positive.');
    }
    where.push('d.price <= ?');
    params.push(maxP);
  }

  if (veg_type !== undefined && veg_type !== '') {
    if (!['veg', 'egg', 'nonveg'].includes(veg_type)) {
      throw new ValidationError('veg_type must be one of veg, egg, nonveg.');
    }
    where.push('d.veg_type = ?');
    params.push(veg_type);
  }

  if (jain_friendly === true || jain_friendly === 'true' || jain_friendly === '1') {
    where.push('d.jain_friendly = TRUE');
  }

  if (max_spice_level !== undefined && max_spice_level !== '') {
    const maxSpice = Number(max_spice_level);
    if (!Number.isInteger(maxSpice) || maxSpice < 0 || maxSpice > 5) {
      throw new ValidationError('max_spice_level must be an integer between 0 and 5.');
    }
    where.push('d.spice_level <= ?');
    params.push(maxSpice);
  }

  if (min_rating !== undefined && min_rating !== '') {
    const minR = Number(min_rating);
    if (!Number.isFinite(minR) || minR < 0 || minR > 5) {
      throw new ValidationError('min_rating must be between 0 and 5.');
    }
    where.push('d.rating >= ?');
    params.push(minR);
  }

  // Resolve explicit allergen exclusions (rejects unknown allergen labels)
  let excludedAllergenIds = [];
  if (exclude_allergens !== undefined && exclude_allergens !== '') {
    const rawList = Array.isArray(exclude_allergens)
      ? exclude_allergens
      : String(exclude_allergens)
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean);
    const resolved = await resolveAllergens(pool, rawList);
    excludedAllergenIds = resolved.map((a) => a.id);
    if (excludedAllergenIds.length > 0) {
      where.push('d.allergens_verified = TRUE');
      where.push(
        `NOT EXISTS (
          SELECT 1 FROM dish_allergens da
          WHERE da.dish_id = d.id AND da.allergen_id IN (${excludedAllergenIds.map(() => '?').join(', ')})
        )`
      );
      params.push(...excludedAllergenIds);
    }
  }

  let userProfile = null;
  let userAllergens = [];
  let healthConditions = [];
  if (authUser) {
    const userData = await getUserProfile(pool, authUser.id);
    userProfile = userData.profile ? { primary_diet: userData.profile.diet } : null;
    userAllergens = userData.profile?.allergen_details || [];
    healthConditions = userData.profile?.extra_dietary_tags || [];
  }

  const [dishRows] = await pool.query(
    `SELECT d.*,
            GROUP_CONCAT(a.code ORDER BY a.code SEPARATOR ',') AS allergen_codes
     FROM dishes d
     LEFT JOIN dish_allergens da ON da.dish_id = d.id
     LEFT JOIN allergens a ON a.id = da.allergen_id
     WHERE ${where.join(' AND ')}
     GROUP BY d.id
     ORDER BY d.id ASC`,
    params
  );

  let dishes = dishRows.map((row) => {
    const codes = row.allergen_codes ? row.allergen_codes.split(',') : [];
    const dishAllergenObjs = codes.map((code) => ({ code }));
    const dishObj = {
      id: row.id,
      restaurant_id: row.restaurant_id,
      name: row.name,
      veg_type: row.veg_type,
      jain_friendly: Boolean(row.jain_friendly),
      spice_level: Number(row.spice_level),
      allergens: codes,
      allergens_verified: Boolean(row.allergens_verified),
      price: Number(row.price),
      prep_minutes: Number(row.prep_minutes),
      rating: Number(row.rating),
      estimated_eta_minutes: Number(row.prep_minutes) + restaurant.estimated_travel_minutes,
    };

    if (authUser) {
      const safety = checkDishSafety({
        dish: dishObj,
        dishAllergens: dishAllergenObjs,
        userProfile,
        userAllergens,
      });
      dishObj.safety = safety;
      dishObj.health_advisory = evaluateDishHealth({ dish: dishObj, healthConditions });
    }
    return dishObj;
  });

  if (authUser && (safe_only === true || safe_only === 'true' || safe_only === '1')) {
    dishes = dishes.filter((d) => d.safety?.safe);
  }

  return {
    restaurant,
    count: dishes.length,
    dishes,
  };
}
