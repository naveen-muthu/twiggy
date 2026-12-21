import { CITY_CENTERS, config } from '../config/env.js';

/**
 * Computes great-circle Haversine distance in kilometres between two lat/lng points.
 */
export function haversineKm(lat1, lng1, lat2, lng2) {
  const toRad = (deg) => (deg * Math.PI) / 180;
  const R = 6371;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

/**
 * Returns the current time formatted as "HH:MM:SS" in Asia/Kolkata (IST).
 */
export function getIstTimeString(nowDate = new Date()) {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Kolkata',
    hour12: false,
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  }).formatToParts(nowDate);

  const map = Object.fromEntries(parts.map((p) => [p.type, p.value]));
  const hour = map.hour === '24' ? '00' : map.hour;
  return `${hour}:${map.minute}:${map.second}`;
}

/**
 * Checks whether a restaurant is currently open using BOTH `is_open`
 * and its opening schedule (supporting overnight windows such as 18:00-02:00).
 */
export function checkRestaurantAvailability(restaurant, nowDate = new Date()) {
  if (!restaurant.is_open) {
    return { available: false, reason: 'Restaurant is marked closed (is_open=false).' };
  }

  const currentIst = getIstTimeString(nowDate);
  const opensAt = String(restaurant.opens_at);
  const closesAt = String(restaurant.closes_at);
  const isOvernight = Boolean(restaurant.is_overnight);

  const withinHours = isOvernight
    ? currentIst >= opensAt || currentIst <= closesAt
    : currentIst >= opensAt && currentIst <= closesAt;

  if (!withinHours) {
    return {
      available: false,
      reason: `Restaurant is outside opening hours (${restaurant.open_hours} IST; current IST time ${currentIst.slice(0, 5)}).`,
    };
  }

  return { available: true, reason: null };
}

/**
 * Calculates simulated delivery travel time, total ETA, delivery fee,
 * platform service fee, GST, and final total in INR.
 */
export function calculateEtaAndCharges({
  restaurant,
  items = [],
  deliveryLat = null,
  deliveryLng = null,
  tipAmount = 0,
}) {
  const hasExactUserCoords =
    typeof deliveryLat === 'number' &&
    !Number.isNaN(deliveryLat) &&
    typeof deliveryLng === 'number' &&
    !Number.isNaN(deliveryLng);

  const fallbackCenter = CITY_CENTERS[restaurant.city] || null;
  const targetLat = hasExactUserCoords ? deliveryLat : fallbackCenter?.lat ?? null;
  const targetLng = hasExactUserCoords ? deliveryLng : fallbackCenter?.lng ?? null;

  let distanceKm = null;
  let travelMinutes = config.eta.minTravelMinutes + config.eta.handoffBufferMinutes;
  let etaSource = 'default_fallback';

  if (targetLat !== null && targetLng !== null) {
    distanceKm = Number(haversineKm(Number(restaurant.lat), Number(restaurant.lng), targetLat, targetLng).toFixed(2));
    const rawTravel = Math.ceil((distanceKm / config.eta.courierSpeedKmh) * 60) + config.eta.handoffBufferMinutes;
    travelMinutes = Math.max(config.eta.minTravelMinutes, rawTravel);
    etaSource = hasExactUserCoords ? 'user_coordinates' : 'city_center_simulation';
  }

  const prepMinutes = items.length
    ? Math.max(...items.map((item) => Number(item.prep_minutes || config.eta.defaultPrepMinutes)))
    : config.eta.defaultPrepMinutes;
  const etaMinutes = prepMinutes + travelMinutes;

  const subtotal = Number(
    items
      .reduce((sum, item) => sum + Number(item.unit_price ?? item.price) * Number(item.quantity), 0)
      .toFixed(2)
  );

  let deliveryFee = 0;
  let serviceFee = 0;
  if (subtotal > 0) {
    if (distanceKm !== null) {
      const extraKm = Math.max(0, Math.ceil(distanceKm - config.fees.freeKmAllowance));
      deliveryFee = Number((config.fees.baseDeliveryFeeInr + extraKm * config.fees.extraPerKmInr).toFixed(2));
    } else {
      deliveryFee = Number(config.fees.fallbackDeliveryFeeInr.toFixed(2));
    }
    serviceFee = Number(config.fees.serviceFeeInr.toFixed(2));
  }

  const taxAmount = Number((subtotal * config.fees.gstRate).toFixed(2));
  const safeTip = Number(Math.max(0, Number(tipAmount || 0)).toFixed(2));
  const totalAmount = Number((subtotal + deliveryFee + serviceFee + taxAmount + safeTip).toFixed(2));

  return {
    distanceKm,
    etaSource,
    prepMinutes,
    travelMinutes,
    etaMinutes,
    subtotal,
    deliveryFee,
    serviceFee,
    taxAmount,
    tipAmount: safeTip,
    totalAmount,
  };
}
