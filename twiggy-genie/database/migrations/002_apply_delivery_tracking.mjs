#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import mysql from 'mysql2/promise';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PROJECT_ROOT = path.resolve(__dirname, '../..');
const ENV_PATH = path.join(PROJECT_ROOT, '.env');
const SQL_PATH = path.resolve(__dirname, '../schema/002_delivery_tracking.sql');

if (fs.existsSync(ENV_PATH) && typeof process.loadEnvFile === 'function') {
  process.loadEnvFile(ENV_PATH);
}

async function main() {
  const host = process.env.DB_HOST || '127.0.0.1';
  const port = Number(process.env.DB_PORT || 3306);
  const user = process.env.DB_USER || 'root';
  const password = process.env.DB_PASSWORD ?? '';
  const database = process.env.DB_NAME || 'twiggy_genie';

  const sql = fs
    .readFileSync(SQL_PATH, 'utf8')
    .split(/\r?\n/)
    .filter((l) => !l.trim().startsWith('--'))
    .join('\n')
    .trim();

  const conn = await mysql.createConnection({
    host,
    port,
    user,
    password,
    database,
    ssl: { rejectUnauthorized: false },
  });
  try {
    await conn.query(sql);
    const [tables] = await conn.query(
      `SELECT TABLE_NAME FROM INFORMATION_SCHEMA.TABLES WHERE TABLE_SCHEMA = ? AND TABLE_NAME = 'order_delivery_locations'`,
      [database]
    );
    if (tables.length !== 1) {
      throw new Error('Failed to verify order_delivery_locations table creation.');
    }
    console.log('Verified additive table: order_delivery_locations');
  } finally {
    await conn.end();
  }
}

main().catch((err) => {
  console.error('Migration 002 failed:', err.message);
  process.exitCode = 1;
});
