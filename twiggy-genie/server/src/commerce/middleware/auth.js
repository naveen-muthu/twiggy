import { getPool } from '../../db/pool.js';
import { hashToken } from '../../utils/crypto.js';
import { UnauthorizedError } from '../../utils/errors.js';

function extractBearerToken(req) {
  const header = req.headers.authorization;
  if (!header || typeof header !== 'string') return null;
  const parts = header.trim().split(/\s+/);
  if (parts.length !== 2 || parts[0].toLowerCase() !== 'bearer' || !parts[1]) {
    return null;
  }
  return parts[1];
}

async function resolveUserFromToken(rawToken) {
  const tokenHash = hashToken(rawToken);
  const pool = getPool();
  const [rows] = await pool.query(
    `SELECT t.id AS token_id, t.user_id, t.purpose, u.name, u.email, u.is_eval
     FROM api_tokens t
     JOIN users u ON u.id = t.user_id
     WHERE t.token_hash = ?
       AND t.revoked_at IS NULL
       AND t.expires_at > UTC_TIMESTAMP()
     LIMIT 1`,
    [tokenHash]
  );

  if (rows.length === 0) {
    return null;
  }

  const row = rows[0];
  // Update last_used_at asynchronously without blocking request latency
  pool.execute('UPDATE api_tokens SET last_used_at = UTC_TIMESTAMP() WHERE id = ?', [row.token_id]).catch(() => {});

  return {
    id: row.user_id,
    name: row.name,
    email: row.email,
    isEval: Boolean(row.is_eval),
    tokenId: row.token_id,
    tokenHash,
    tokenPurpose: row.purpose,
  };
}

/**
 * Requires a valid, non-revoked, unexpired bearer token.
 */
export async function requireAuth(req, _res, next) {
  const rawToken = extractBearerToken(req);
  if (!rawToken) {
    return next(new UnauthorizedError('Missing or malformed Authorization Bearer token.'));
  }

  const user = await resolveUserFromToken(rawToken);
  if (!user) {
    return next(new UnauthorizedError('Invalid, expired, or revoked bearer token.'));
  }

  req.user = user;
  return next();
}

/**
 * Optionally resolves an authenticated user if a bearer token is present,
 * otherwise leaves `req.user = null`. Rejects explicitly invalid tokens.
 */
export async function optionalAuth(req, _res, next) {
  const rawToken = extractBearerToken(req);
  if (!rawToken) {
    req.user = null;
    return next();
  }

  const user = await resolveUserFromToken(rawToken);
  if (!user) {
    return next(new UnauthorizedError('Invalid, expired, or revoked bearer token.'));
  }

  req.user = user;
  return next();
}
