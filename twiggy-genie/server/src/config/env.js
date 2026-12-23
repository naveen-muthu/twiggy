import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PROJECT_ROOT = path.resolve(__dirname, '../../..');
const ENV_PATH = path.join(PROJECT_ROOT, '.env');

if (fs.existsSync(ENV_PATH) && typeof process.loadEnvFile === 'function') {
  process.loadEnvFile(ENV_PATH);
}

/**
 * Simulated city-center coordinates used only when a user has not yet
 * provided exact delivery coordinates (lat/lng).
 */
export const CITY_CENTERS = {
  Bengaluru: { lat: 12.9716, lng: 77.5946 },
  Mumbai: { lat: 19.076, lng: 72.8777 },
  Delhi: { lat: 28.6139, lng: 77.209 },
  Hyderabad: { lat: 17.385, lng: 78.4867 },
  Pune: { lat: 18.5204, lng: 73.8567 },
  Chennai: { lat: 13.0827, lng: 80.2707 },
};

export const config = {
  port: Number(process.env.PORT || 4000),
  nodeEnv: process.env.NODE_ENV || 'development',
  db: {
    host: process.env.DB_HOST || '127.0.0.1',
    port: Number(process.env.DB_PORT || 3306),
    user: process.env.DB_USER || 'root',
    password: process.env.DB_PASSWORD ?? '',
    database: process.env.DB_NAME || 'twiggy_genie',
    connectionLimit: Number(process.env.DB_POOL_SIZE || 10),
  },
  tokenTtlHours: Number(process.env.TOKEN_TTL_HOURS || 24),
  confirmationTtlMinutes: Number(process.env.CONFIRMATION_TTL_MINUTES || 15),
  highValueThresholdInr: Number(process.env.HIGH_VALUE_THRESHOLD_INR || 2000),
  fees: {
    baseDeliveryFeeInr: Number(process.env.BASE_DELIVERY_FEE_INR || 25),
    extraPerKmInr: Number(process.env.EXTRA_DELIVERY_PER_KM_INR || 5),
    freeKmAllowance: Number(process.env.DELIVERY_FREE_KM_ALLOWANCE || 3),
    fallbackDeliveryFeeInr: Number(process.env.FALLBACK_DELIVERY_FEE_INR || 30),
    serviceFeeInr: Number(process.env.SERVICE_FEE_INR || 10),
    gstRate: Number(process.env.GST_RATE || 0.05),
  },
  eta: {
    courierSpeedKmh: Number(process.env.COURIER_SPEED_KMH || 22),
    handoffBufferMinutes: Number(process.env.ETA_HANDOFF_MINUTES || 5),
    minTravelMinutes: Number(process.env.MIN_TRAVEL_MINUTES || 5),
    defaultPrepMinutes: Number(process.env.DEFAULT_PREP_MINUTES || 15),
  },
  gemini: {
    apiKey: process.env.GEMINI_API_KEY || '',
    model: process.env.GEMINI_MODEL || 'gemini-3.1-flash-lite',
    timeoutMs: Number(process.env.GEMINI_TIMEOUT_MS || 35000),
    maxToolIterations: Number(process.env.AGENT_MAX_TOOL_ITERATIONS || 8),
  },
  routing: {
    osrmBaseUrl: process.env.OSRM_BASE_URL || 'https://router.project-osrm.org',
    nominatimBaseUrl: process.env.NOMINATIM_BASE_URL || 'https://nominatim.openstreetmap.org',
    timeoutMs: Number(process.env.ROUTING_TIMEOUT_MS || 6000),
  },
};
