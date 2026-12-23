import { config } from '../../config/env.js';
import { getPool } from '../../db/pool.js';
import { ConflictError, ValidationError } from '../../utils/errors.js';
import { getUserOrder } from './orderService.js';

let ensuredTablePromise = null;

/**
 * Ensures the additive delivery location table exists even in fresh environments.
 */
async function ensureLocationTable() {
  if (!ensuredTablePromise) {
    ensuredTablePromise = getPool()
      .query(
        `CREATE TABLE IF NOT EXISTS order_delivery_locations (
           order_id BIGINT UNSIGNED NOT NULL,
           lat DECIMAL(9, 6) NOT NULL,
           lng DECIMAL(9, 6) NOT NULL,
           accuracy_meters DECIMAL(8, 2) NULL DEFAULT NULL,
           heading_deg DECIMAL(6, 2) NULL DEFAULT NULL,
           speed_mps DECIMAL(6, 2) NULL DEFAULT NULL,
           source VARCHAR(48) NOT NULL DEFAULT 'test_gps',
           recorded_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
           updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
           PRIMARY KEY (order_id),
           CONSTRAINT fk_order_delivery_locations_order
             FOREIGN KEY (order_id) REFERENCES orders(id) ON DELETE CASCADE,
           CONSTRAINT chk_odl_lat CHECK (lat >= -90 AND lat <= 90),
           CONSTRAINT chk_odl_lng CHECK (lng >= -180 AND lng <= 180)
         ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`
      )
      .catch((err) => {
        ensuredTablePromise = null;
        throw err;
      });
  }
  return ensuredTablePromise;
}

/**
 * Strictly validates geographic latitude and longitude values.
 */
export function validateCoordinates(lat, lng, label = 'Coordinates') {
  if (lat === undefined || lat === null || lat === '' || lng === undefined || lng === null || lng === '') {
    throw new ValidationError(`${label} require both lat and lng.`, 'INVALID_COORDINATES');
  }
  const nLat = Number(lat);
  const nLng = Number(lng);
  if (!Number.isFinite(nLat) || !Number.isFinite(nLng)) {
    throw new ValidationError(`${label} must be finite numbers.`, 'INVALID_COORDINATES');
  }
  if (nLat < -90 || nLat > 90 || nLng < -180 || nLng > 180) {
    throw new ValidationError(
      `${label} out of range (lat must be -90..90, lng must be -180..180).`,
      'INVALID_COORDINATES'
    );
  }
  return {
    lat: Number(nLat.toFixed(6)),
    lng: Number(nLng.toFixed(6)),
  };
}

/**
 * Geocodes a customer delivery address via OpenStreetMap Nominatim when exact order coordinates are absent.
 * Never fabricates street coordinates if geocoding fails or returns no match.
 */
export async function geocodeDeliveryAddress(address, city, { fetchImpl = globalThis.fetch } = {}) {
  const cleanAddress = String(address || '').trim();
  const cleanCity = String(city || '').trim();
  if (!cleanAddress) {
    return { lat: null, lng: null, source: 'unavailable', reason: 'Delivery address is empty.' };
  }

  const query = [cleanAddress, cleanCity, 'India'].filter(Boolean).join(', ');
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), config.routing.timeoutMs);

  try {
    const url = `${config.routing.nominatimBaseUrl}/search?format=json&limit=1&q=${encodeURIComponent(query)}`;
    const res = await fetchImpl(url, {
      headers: {
        'User-Agent': 'TwiggyGenieDeliveryTracker/1.0',
        Accept: 'application/json',
      },
      signal: controller.signal,
    });
    if (!res.ok) {
      return {
        lat: null,
        lng: null,
        source: 'unavailable',
        reason: `Address geocoding unavailable (HTTP ${res.status}).`,
      };
    }
    const items = await res.json();
    if (!Array.isArray(items) || items.length === 0) {
      return {
        lat: null,
        lng: null,
        source: 'unavailable',
        reason: 'Could not resolve delivery street address to coordinates.',
      };
    }
    const lat = Number(items[0].lat);
    const lng = Number(items[0].lon);
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) {
      return {
        lat: null,
        lng: null,
        source: 'unavailable',
        reason: 'Geocoder returned invalid coordinates.',
      };
    }
    return {
      lat: Number(lat.toFixed(6)),
      lng: Number(lng.toFixed(6)),
      source: 'nominatim_geocoded',
      reason: null,
    };
  } catch (err) {
    return {
      lat: null,
      lng: null,
      source: 'unavailable',
      reason:
        err?.name === 'AbortError'
          ? 'Geocoding service timed out.'
          : 'Geocoding service unavailable.',
    };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Fetches an authentic driving route from OSRM between two coordinates.
 * Never returns straight-line Haversine distance disguised as road distance.
 */
export async function fetchOsrmRoute(
  fromLat,
  fromLng,
  toLat,
  toLng,
  { fetchImpl = globalThis.fetch } = {}
) {
  let origin;
  let destination;
  try {
    origin = validateCoordinates(fromLat, fromLng, 'Origin coordinates');
    destination = validateCoordinates(toLat, toLng, 'Destination coordinates');
  } catch (err) {
    return {
      available: false,
      provider: 'OSRM (OpenStreetMap)',
      error: err.message,
      coordinates: [],
      distance_km: null,
      duration_minutes: null,
    };
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), config.routing.timeoutMs);

  try {
    const url =
      `${config.routing.osrmBaseUrl}/route/v1/driving/` +
      `${origin.lng},${origin.lat};${destination.lng},${destination.lat}` +
      '?overview=full&geometries=geojson';

    const res = await fetchImpl(url, {
      headers: { Accept: 'application/json' },
      signal: controller.signal,
    });

    if (!res.ok) {
      return {
        available: false,
        provider: 'OSRM (OpenStreetMap)',
        error: `Road routing provider returned HTTP ${res.status}.`,
        coordinates: [],
        distance_km: null,
        duration_minutes: null,
      };
    }

    const data = await res.json();
    const route = data?.routes?.[0];
    const coords = route?.geometry?.coordinates;
    if (data?.code !== 'Ok' || !route || !Array.isArray(coords) || coords.length < 2) {
      return {
        available: false,
        provider: 'OSRM (OpenStreetMap)',
        error: 'No drivable road route found between these coordinates.',
        coordinates: [],
        distance_km: null,
        duration_minutes: null,
      };
    }

    const latLngPath = coords.map(([lngVal, latVal]) => [Number(latVal), Number(lngVal)]);
    return {
      available: true,
      provider: 'OSRM (OpenStreetMap)',
      error: null,
      coordinates: latLngPath,
      distance_km: Number((Number(route.distance) / 1000).toFixed(2)),
      duration_minutes: Math.max(1, Math.round(Number(route.duration) / 60)),
    };
  } catch (err) {
    return {
      available: false,
      provider: 'OSRM (OpenStreetMap)',
      error:
        err?.name === 'AbortError'
          ? 'Road routing provider timed out.'
          : 'Road routing service is currently unreachable.',
      coordinates: [],
      distance_km: null,
      duration_minutes: null,
    };
  } finally {
    clearTimeout(timer);
  }
}

function formatPartnerLocation(row) {
  if (!row) return null;
  return {
    lat: Number(row.lat),
    lng: Number(row.lng),
    accuracy_meters: row.accuracy_meters !== null ? Number(row.accuracy_meters) : null,
    heading_deg: row.heading_deg !== null ? Number(row.heading_deg) : null,
    speed_mps: row.speed_mps !== null ? Number(row.speed_mps) : null,
    source: row.source,
    recorded_at: row.recorded_at,
    updated_at: row.updated_at,
  };
}

/**
 * Loads location state for an owned order without modifying lifecycle status.
 */
export async function getOrderLocationState(
  userId,
  orderIdOrCode,
  { resolveAddress = false, fetchImpl = globalThis.fetch } = {}
) {
  const order = await getUserOrder(userId, orderIdOrCode);
  await ensureLocationTable();

  const [locRows] = await getPool().query(
    `SELECT order_id, lat, lng, accuracy_meters, heading_deg, speed_mps, source, recorded_at, updated_at
     FROM order_delivery_locations
     WHERE order_id = ?
     LIMIT 1`,
    [order.id]
  );

  let deliveryLat = order.delivery.lat;
  let deliveryLng = order.delivery.lng;
  let deliveryCoordSource =
    deliveryLat !== null && deliveryLng !== null ? 'order_coordinates' : 'unavailable';
  let deliveryCoordReason = null;

  if (deliveryCoordSource === 'unavailable' && resolveAddress) {
    const geocoded = await geocodeDeliveryAddress(
      order.delivery.address,
      order.restaurant.city,
      { fetchImpl }
    );
    deliveryLat = geocoded.lat;
    deliveryLng = geocoded.lng;
    deliveryCoordSource = geocoded.source;
    deliveryCoordReason = geocoded.reason;
  } else if (deliveryCoordSource === 'unavailable') {
    deliveryCoordReason = 'Order does not have stored GPS delivery coordinates.';
  }

  const partnerLocation = formatPartnerLocation(locRows[0] || null);
  const liveGpsAvailable = Boolean(partnerLocation);

  return {
    order_id: order.id,
    order_code: order.order_code,
    status: order.status,
    eta: order.eta,
    timestamps: order.timestamps,
    restaurant_location: {
      id: order.restaurant.id,
      name: order.restaurant.name,
      city: order.restaurant.city,
      lat: order.restaurant.lat,
      lng: order.restaurant.lng,
    },
    delivery_location: {
      address: order.delivery.address,
      lat: deliveryLat,
      lng: deliveryLng,
      source: deliveryCoordSource,
      error: deliveryCoordReason,
    },
    partner_location: partnerLocation,
    live_gps_available: liveGpsAvailable,
    gps_status_message: liveGpsAvailable
      ? `Receiving GPS coordinates from "${partnerLocation.source}".`
      : 'Live delivery-partner GPS tracking is not yet active (no delivery-partner app GPS feed connected).',
  };
}

/**
 * Updates genuine delivery-partner GPS coordinates for an owned active order.
 * Kept strictly separate from the order status simulator.
 */
export async function updateDeliveryPartnerLocation(userId, orderIdOrCode, payload = {}) {
  const order = await getUserOrder(userId, orderIdOrCode);
  if (order.status === 'CANCELLED' || order.status === 'DELIVERED') {
    throw new ConflictError(
      `Cannot update delivery location for order in "${order.status}" status.`,
      'TRACKING_ORDER_TERMINAL'
    );
  }

  const { lat, lng } = validateCoordinates(payload.lat, payload.lng, 'Delivery partner location');

  let accuracyMeters = null;
  if (payload.accuracy_meters !== undefined && payload.accuracy_meters !== null && payload.accuracy_meters !== '') {
    accuracyMeters = Number(payload.accuracy_meters);
    if (!Number.isFinite(accuracyMeters) || accuracyMeters < 0) {
      throw new ValidationError('accuracy_meters must be a non-negative number.', 'INVALID_COORDINATES');
    }
  }

  let headingDeg = null;
  if (payload.heading_deg !== undefined && payload.heading_deg !== null && payload.heading_deg !== '') {
    headingDeg = Number(payload.heading_deg);
    if (!Number.isFinite(headingDeg) || headingDeg < 0 || headingDeg > 360) {
      throw new ValidationError('heading_deg must be between 0 and 360.', 'INVALID_COORDINATES');
    }
  }

  let speedMps = null;
  if (payload.speed_mps !== undefined && payload.speed_mps !== null && payload.speed_mps !== '') {
    speedMps = Number(payload.speed_mps);
    if (!Number.isFinite(speedMps) || speedMps < 0) {
      throw new ValidationError('speed_mps must be a non-negative number.', 'INVALID_COORDINATES');
    }
  }

  const cleanSource = String(payload.source || 'test_gps')
    .trim()
    .slice(0, 48) || 'test_gps';

  await ensureLocationTable();
  await getPool().query(
    `INSERT INTO order_delivery_locations (
       order_id, lat, lng, accuracy_meters, heading_deg, speed_mps, source, recorded_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, UTC_TIMESTAMP())
     ON DUPLICATE KEY UPDATE
       lat = VALUES(lat),
       lng = VALUES(lng),
       accuracy_meters = VALUES(accuracy_meters),
       heading_deg = VALUES(heading_deg),
       speed_mps = VALUES(speed_mps),
       source = VALUES(source),
       recorded_at = UTC_TIMESTAMP()`,
    [order.id, lat, lng, accuracyMeters, headingDeg, speedMps, cleanSource]
  );

  return getOrderLocationState(userId, order.id, { resolveAddress: false });
}

/**
 * Returns complete location state plus OSRM driving road route(s) for an owned order.
 */
export async function getOrderRouteBundle(
  userId,
  orderIdOrCode,
  { fetchImpl = globalThis.fetch } = {}
) {
  const state = await getOrderLocationState(userId, orderIdOrCode, {
    resolveAddress: true,
    fetchImpl,
  });

  const restLat = state.restaurant_location.lat;
  const restLng = state.restaurant_location.lng;
  const delLat = state.delivery_location.lat;
  const delLng = state.delivery_location.lng;

  let route;
  if (restLat === null || restLng === null || delLat === null || delLng === null) {
    route = {
      available: false,
      provider: 'OSRM (OpenStreetMap)',
      error:
        state.delivery_location.error ||
        'Verified coordinates for both restaurant and delivery address are required to compute a road route.',
      coordinates: [],
      distance_km: null,
      duration_minutes: null,
    };
  } else {
    route = await fetchOsrmRoute(restLat, restLng, delLat, delLng, { fetchImpl });
  }

  let partnerRoute = null;
  if (state.partner_location && delLat !== null && delLng !== null) {
    partnerRoute = await fetchOsrmRoute(
      state.partner_location.lat,
      state.partner_location.lng,
      delLat,
      delLng,
      { fetchImpl }
    );
  }

  return {
    ...state,
    route,
    partner_route: partnerRoute,
  };
}
