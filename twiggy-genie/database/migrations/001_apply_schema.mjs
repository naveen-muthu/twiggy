#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import mysql from 'mysql2/promise';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PROJECT_ROOT = path.resolve(__dirname, '../..');
const ENV_PATH = path.join(PROJECT_ROOT, '.env');
const SCHEMA_PATH = path.resolve(__dirname, '../schema/001_initial_schema.sql');

const EXPECTED_TABLES = [
  'users',
  'api_tokens',
  'user_profiles',
  'allergens',
  'allergen_aliases',
  'user_allergens',
  'restaurants',
  'dishes',
  'dish_allergens',
  'carts',
  'cart_items',
  'order_confirmations',
  'orders',
  'order_items',
];

function loadEnv() {
  if (fs.existsSync(ENV_PATH) && typeof process.loadEnvFile === 'function') {
    process.loadEnvFile(ENV_PATH);
  }
  const host = process.env.DB_HOST || '127.0.0.1';
  const port = Number(process.env.DB_PORT || 3306);
  const user = process.env.DB_USER || 'root';
  const password = process.env.DB_PASSWORD ?? '';
  const database = process.env.DB_NAME || 'twiggy_genie';

  if (!/^[a-zA-Z0-9_]+$/.test(database)) {
    throw new Error(`Invalid DB_NAME "${database}". Only alphanumeric and underscore allowed.`);
  }
  return { host, port, user, password, database };
}

function splitSqlStatements(sqlText) {
  const withoutComments = sqlText
    .split(/\r?\n/)
    .filter((line) => !line.trim().startsWith('--'))
    .join('\n');

  return withoutComments
    .split(';')
    .map((stmt) => stmt.trim())
    .filter(Boolean);
}

async function main() {
  const cfg = loadEnv();
  if (!cfg.password) {
    console.error('Error: DB_PASSWORD is empty. Please set your MySQL credentials in twiggy-genie/.env');
    process.exitCode = 1;
    return;
  }

  let conn;
  try {
    conn = await mysql.createConnection({
      host: cfg.host,
      port: cfg.port,
      user: cfg.user,
      password: cfg.password,
      ssl: { rejectUnauthorized: false },
    });

    console.log(`Connected to MySQL at ${cfg.host}:${cfg.port} as ${cfg.user}.`);

    // 1. Inspect existing database state non-destructively
    const [schemas] = await conn.query(
      'SELECT SCHEMA_NAME FROM INFORMATION_SCHEMA.SCHEMATA WHERE SCHEMA_NAME = ?',
      [cfg.database]
    );

    if (schemas.length > 0) {
      const [existingTables] = await conn.query(
        'SELECT TABLE_NAME, TABLE_ROWS FROM INFORMATION_SCHEMA.TABLES WHERE TABLE_SCHEMA = ? ORDER BY TABLE_NAME',
        [cfg.database]
      );
      if (existingTables.length > 0) {
        const names = existingTables.map((t) => t.TABLE_NAME);
        const exactMatch =
          names.length === EXPECTED_TABLES.length &&
          EXPECTED_TABLES.every((t) => names.includes(t));

        console.error(
          `Conflict/Existing Schema Detected: Database "${cfg.database}" already exists with ${existingTables.length} table(s):`
        );
        existingTables.forEach((t) => {
          console.error(`  - ${t.TABLE_NAME} (approx rows: ${t.TABLE_ROWS ?? 0})`);
        });
        console.error(
          exactMatch
            ? 'All 14 expected tables already exist. Stopping without modifying or dropping existing tables.'
            : 'Partial or conflicting schema detected. Stopping without dropping or overwriting anything.'
        );
        process.exitCode = 1;
        return;
      }
      console.log(`Database "${cfg.database}" exists with 0 tables. Proceeding to create schema.`);
    } else {
      console.log(`Database "${cfg.database}" does not exist yet. Creating database and schema.`);
    }

    // 2. Execute approved SQL statements cleanly
    const rawSql = fs.readFileSync(SCHEMA_PATH, 'utf8');
    const statements = splitSqlStatements(rawSql);

    for (const stmt of statements) {
      if (/^CREATE DATABASE/i.test(stmt)) {
        await conn.query(
          `CREATE DATABASE IF NOT EXISTS \`${cfg.database}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`
        );
      } else if (/^USE\s+/i.test(stmt)) {
        await conn.changeUser({ database: cfg.database });
      } else {
        await conn.query(stmt);
      }
    }

    // 3. Verify tables, foreign keys, indexes, and CHECK constraints
    const [tables] = await conn.query(
      'SELECT TABLE_NAME FROM INFORMATION_SCHEMA.TABLES WHERE TABLE_SCHEMA = ? ORDER BY TABLE_NAME',
      [cfg.database]
    );
    const [fks] = await conn.query(
      `SELECT TABLE_NAME, CONSTRAINT_NAME, REFERENCED_TABLE_NAME
       FROM INFORMATION_SCHEMA.REFERENTIAL_CONSTRAINTS
       WHERE CONSTRAINT_SCHEMA = ?
       ORDER BY TABLE_NAME, CONSTRAINT_NAME`,
      [cfg.database]
    );
    const [checks] = await conn.query(
      `SELECT tc.TABLE_NAME, tc.CONSTRAINT_NAME
       FROM INFORMATION_SCHEMA.TABLE_CONSTRAINTS tc
       WHERE tc.CONSTRAINT_SCHEMA = ? AND tc.CONSTRAINT_TYPE = 'CHECK'
       ORDER BY tc.TABLE_NAME, tc.CONSTRAINT_NAME`,
      [cfg.database]
    );
    const [indexes] = await conn.query(
      `SELECT TABLE_NAME, COUNT(DISTINCT INDEX_NAME) AS index_count
       FROM INFORMATION_SCHEMA.STATISTICS
       WHERE TABLE_SCHEMA = ?
       GROUP BY TABLE_NAME
       ORDER BY TABLE_NAME`,
      [cfg.database]
    );

    const tableNames = tables.map((r) => r.TABLE_NAME);
    const missing = EXPECTED_TABLES.filter((t) => !tableNames.includes(t));
    if (missing.length > 0 || tableNames.length !== EXPECTED_TABLES.length) {
      console.error(`Schema verification failed. Expected 14 tables, missing: ${missing.join(', ')}`);
      process.exitCode = 1;
      return;
    }

    console.log(`\nSchema created and verified in "${cfg.database}":`);
    console.log(`- Tables (${tableNames.length}): ${tableNames.join(', ')}`);
    console.log(`- Foreign Keys: ${fks.length}`);
    console.log(`- CHECK Constraints: ${checks.length}`);
    console.log('- Indexes per table:');
    indexes.forEach((row) => console.log(`  - ${row.TABLE_NAME}: ${row.index_count}`));
  } catch (err) {
    console.error(`Migration failed: ${err.message}`);
    process.exitCode = 1;
  } finally {
    if (conn) await conn.end();
  }
}

main();
