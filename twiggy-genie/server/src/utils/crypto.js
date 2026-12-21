import crypto from 'node:crypto';
import { promisify } from 'node:util';

const scryptAsync = promisify(crypto.scrypt);

/**
 * Hashes a plain-text password using scrypt with a random 16-byte salt.
 */
export async function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = await scryptAsync(password, salt, 64);
  return `${salt}:${derived.toString('hex')}`;
}

/**
 * Verifies a plain-text password against a stored scrypt "salt:hash" string.
 */
export async function verifyPassword(password, storedHash) {
  if (!storedHash || !storedHash.includes(':')) return false;
  const [salt, keyHex] = storedHash.split(':');
  const keyBuf = Buffer.from(keyHex, 'hex');
  const derived = await scryptAsync(password, salt, 64);
  if (keyBuf.length !== derived.length) return false;
  return crypto.timingSafeEqual(keyBuf, derived);
}

/**
 * Generates a cryptographically secure random bearer token and its SHA-256 hash.
 */
export function generateBearerToken(prefix = 'tg') {
  const rawToken = `${prefix}_${crypto.randomBytes(32).toString('hex')}`;
  return { rawToken, tokenHash: hashToken(rawToken) };
}

/**
 * Computes the SHA-256 hex digest of a bearer token.
 */
export function hashToken(rawToken) {
  return crypto.createHash('sha256').update(String(rawToken)).digest('hex');
}

/**
 * Computes a deterministic SHA-256 hash of cart items (dish_id, quantity, unit_price).
 * Any item addition, removal, quantity change, or DB price change produces a new hash.
 */
export function computeCartHash(items) {
  const normalized = [...items]
    .map((item) => ({
      dish_id: String(item.dish_id),
      quantity: Number(item.quantity),
      unit_price: Number(item.unit_price).toFixed(2),
    }))
    .sort((a, b) => a.dish_id.localeCompare(b.dish_id));

  return crypto.createHash('sha256').update(JSON.stringify(normalized)).digest('hex');
}
