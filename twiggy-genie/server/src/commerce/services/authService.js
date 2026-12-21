import crypto from 'node:crypto';
import { config } from '../../config/env.js';
import { getPool, withTransaction } from '../../db/pool.js';
import {
  ALLOWED_CITIES,
  ALLOWED_DIETS,
  resolveAllergens,
} from '../../safety/safetyService.js';
import {
  generateBearerToken,
  hashPassword,
  verifyPassword,
} from '../../utils/crypto.js';
import {
  ConflictError,
  UnauthorizedError,
  ValidationError,
} from '../../utils/errors.js';

function getTokenExpiryDate() {
  return new Date(Date.now() + config.tokenTtlHours * 60 * 60 * 1000);
}

/**
 * Registers a standard user account with scrypt password hashing and
 * returns an immediate bearer token.
 */
export async function signup({ name, email, password, phone = null }) {
  if (typeof name !== 'string' || name.trim().length < 2) {
    throw new ValidationError('Name must be at least 2 characters.');
  }
  if (typeof email !== 'string' || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) {
    throw new ValidationError('A valid email address is required.');
  }
  if (typeof password !== 'string' || password.length < 8) {
    throw new ValidationError('Password must be at least 8 characters.');
  }

  const normalizedEmail = email.trim().toLowerCase();
  const cleanName = name.trim();
  const cleanPhone = phone ? String(phone).trim() : null;
  const passwordHash = await hashPassword(password);
  const { rawToken, tokenHash } = generateBearerToken('tg');
  const expiresAt = getTokenExpiryDate();

  return withTransaction(async (conn) => {
    const [existing] = await conn.query('SELECT id FROM users WHERE email = ? LIMIT 1', [normalizedEmail]);
    if (existing.length > 0) {
      throw new ConflictError('An account with this email already exists.', 'EMAIL_EXISTS');
    }

    const [userRes] = await conn.execute(
      `INSERT INTO users (name, email, password_hash, phone, is_eval)
       VALUES (?, ?, ?, ?, FALSE)`,
      [cleanName, normalizedEmail, passwordHash, cleanPhone]
    );
    const userId = userRes.insertId;

    await conn.execute(
      `INSERT INTO user_profiles (user_id) VALUES (?)`,
      [userId]
    );

    await conn.execute(
      `INSERT INTO api_tokens (user_id, token_hash, purpose, expires_at)
       VALUES (?, ?, 'session', ?)`,
      [userId, tokenHash, expiresAt]
    );

    return {
      token: rawToken,
      expires_at: expiresAt.toISOString(),
      user: {
        id: userId,
        name: cleanName,
        email: normalizedEmail,
        phone: cleanPhone,
        is_eval: false,
      },
    };
  });
}

/**
 * Authenticates an existing standard user via email/password and issues a bearer token.
 */
export async function login({ email, password }) {
  if (typeof email !== 'string' || !email.trim() || typeof password !== 'string' || !password) {
    throw new ValidationError('Email and password are required.');
  }

  const normalizedEmail = email.trim().toLowerCase();
  const pool = getPool();
  const [rows] = await pool.query(
    `SELECT id, name, email, phone, password_hash, is_eval
     FROM users
     WHERE email = ?
     LIMIT 1`,
    [normalizedEmail]
  );

  if (rows.length === 0 || rows[0].is_eval || !rows[0].password_hash) {
    throw new UnauthorizedError('Invalid email or password.', 'INVALID_CREDENTIALS');
  }

  const user = rows[0];
  const valid = await verifyPassword(password, user.password_hash);
  if (!valid) {
    throw new UnauthorizedError('Invalid email or password.', 'INVALID_CREDENTIALS');
  }

  const { rawToken, tokenHash } = generateBearerToken('tg');
  const expiresAt = getTokenExpiryDate();

  await pool.execute(
    `INSERT INTO api_tokens (user_id, token_hash, purpose, expires_at)
     VALUES (?, ?, 'session', ?)`,
    [user.id, tokenHash, expiresAt]
  );

  return {
    token: rawToken,
    expires_at: expiresAt.toISOString(),
    user: {
      id: user.id,
      name: user.name,
      email: user.email,
      phone: user.phone,
      is_eval: false,
    },
  };
}

/**
 * Revokes the caller's current bearer token.
 */
export async function logout(tokenHash) {
  await getPool().execute(
    `UPDATE api_tokens SET revoked_at = UTC_TIMESTAMP() WHERE token_hash = ? AND revoked_at IS NULL`,
    [tokenHash]
  );
  return { logged_out: true };
}

/**
 * Creates a fresh passwordless evaluation user + profile + allergen restrictions
 * and returns a newly minted bearer token (storing only SHA-256 hash).
 */
export async function createEvalToken({ diet, allergens = [], city, budget = null }) {
  if (typeof diet !== 'string' || !ALLOWED_DIETS.includes(diet)) {
    throw new ValidationError(
      `Invalid diet "${diet}". Allowed values: ${ALLOWED_DIETS.join(', ')}.`,
      'INVALID_DIET'
    );
  }
  if (typeof city !== 'string' || !ALLOWED_CITIES.includes(city)) {
    throw new ValidationError(
      `Invalid city "${city}". Allowed values: ${ALLOWED_CITIES.join(', ')}.`,
      'INVALID_CITY'
    );
  }
  let parsedBudget = null;
  if (budget !== undefined && budget !== null && budget !== '') {
    parsedBudget = Number(budget);
    if (!Number.isFinite(parsedBudget) || parsedBudget <= 0) {
      throw new ValidationError('budget must be a positive number.', 'INVALID_BUDGET');
    }
  }

  const evalUuid = crypto.randomUUID();
  const shortId = evalUuid.slice(0, 8);
  const autoName = `Eval User ${shortId}`;
  const autoEmail = `eval+${evalUuid}@eval.twiggy-genie.local`;
  const { rawToken, tokenHash } = generateBearerToken('tge');
  const expiresAt = getTokenExpiryDate();

  return withTransaction(async (conn) => {
    const resolvedAllergens = await resolveAllergens(conn, allergens);

    const [userRes] = await conn.execute(
      `INSERT INTO users (name, email, password_hash, is_eval)
       VALUES (?, ?, NULL, TRUE)`,
      [autoName, autoEmail]
    );
    const userId = userRes.insertId;

    await conn.execute(
      `INSERT INTO user_profiles (user_id, primary_diet, preferred_city, max_dish_budget)
       VALUES (?, ?, ?, ?)`,
      [userId, diet, city, parsedBudget]
    );

    for (const allergen of resolvedAllergens) {
      await conn.execute(
        `INSERT INTO user_allergens (user_id, allergen_id) VALUES (?, ?)`,
        [userId, allergen.id]
      );
    }

    await conn.execute(
      `INSERT INTO api_tokens (user_id, token_hash, purpose, expires_at)
       VALUES (?, ?, 'eval', ?)`,
      [userId, tokenHash, expiresAt]
    );

    return {
      token: rawToken,
      user_id: userId,
      expires_at: expiresAt.toISOString(),
      profile: {
        diet,
        allergens: resolvedAllergens.map((a) => a.code),
        city,
        budget: parsedBudget,
      },
    };
  });
}
