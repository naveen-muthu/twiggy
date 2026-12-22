import mysql from 'mysql2/promise';
import { config } from '../config/env.js';

let poolInstance = null;

/**
 * Lazily creates and returns the shared MySQL connection pool.
 */
export function getPool() {
  if (!poolInstance) {
    poolInstance = mysql.createPool({
      host: config.db.host,
      port: config.db.port,
      user: config.db.user,
      password: config.db.password,
      database: config.db.database,
      ssl: { rejectUnauthorized: false },
      waitForConnections: true,
      connectionLimit: config.db.connectionLimit,
      queueLimit: 0,
      decimalNumbers: true,
      timezone: 'Z',
    });
  }
  return poolInstance;
}

/**
 * Executes a callback inside an ACID MySQL transaction, committing on success
 * and rolling back automatically on any error.
 */
export async function withTransaction(fn) {
  const conn = await getPool().getConnection();
  try {
    await conn.beginTransaction();
    const result = await fn(conn);
    await conn.commit();
    return result;
  } catch (err) {
    try {
      await conn.rollback();
    } catch {
      // Ignore rollback errors if connection already closed
    }
    throw err;
  } finally {
    conn.release();
  }
}

/**
 * Closes the shared MySQL connection pool (used by tests and graceful shutdown).
 */
export async function closePool() {
  if (poolInstance) {
    await poolInstance.end();
    poolInstance = null;
  }
}
