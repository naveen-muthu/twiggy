#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import mysql from 'mysql2/promise';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PROJECT_ROOT = path.resolve(__dirname, '../..');
const ENV_PATH = path.join(PROJECT_ROOT, '.env');
const CLEANED_DIR = path.resolve(__dirname, './cleaned');

const CANONICAL_ALLERGENS = [
  { code: 'gluten', label: 'Gluten' },
  { code: 'tree_nut', label: 'Tree Nut' },
  { code: 'peanut', label: 'Peanut' },
  { code: 'soy', label: 'Soy' },
  { code: 'dairy', label: 'Dairy' },
  { code: 'egg', label: 'Egg' },
  { code: 'shellfish', label: 'Shellfish' },
];

const ALLERGEN_ALIASES = [
  ['gluten', 'gluten'],
  ['wheat', 'gluten'],
  ['tree_nut', 'tree_nut'],
  ['tree nut', 'tree_nut'],
  ['tree nuts', 'tree_nut'],
  ['tree-nut', 'tree_nut'],
  ['treenut', 'tree_nut'],
  ['nuts', 'tree_nut'],
  ['peanut', 'peanut'],
  ['peanuts', 'peanut'],
  ['groundnut', 'peanut'],
  ['soy', 'soy'],
  ['soya', 'soy'],
  ['soybean', 'soy'],
  ['dairy', 'dairy'],
  ['milk', 'dairy'],
  ['lactose', 'dairy'],
  ['egg', 'egg'],
  ['eggs', 'egg'],
  ['shellfish', 'shellfish'],
  ['shell fish', 'shellfish'],
  ['prawn', 'shellfish'],
  ['prawns', 'shellfish'],
  ['shrimp', 'shellfish'],
  ['crustacean', 'shellfish'],
];

function loadEnv() {
  if (fs.existsSync(ENV_PATH) && typeof process.loadEnvFile === 'function') {
    process.loadEnvFile(ENV_PATH);
  }
  return {
    host: process.env.DB_HOST || '127.0.0.1',
    port: Number(process.env.DB_PORT || 3306),
    user: process.env.DB_USER || 'root',
    password: process.env.DB_PASSWORD ?? '',
    database: process.env.DB_NAME || 'twiggy_genie',
  };
}

function parseOpenHours(openHours) {
  const m = /^(\d{2}:\d{2})-(\d{2}:\d{2})$/.exec(openHours);
  if (!m) {
    throw new Error(`Invalid open_hours format: "${openHours}"`);
  }
  const [, openStr, closeStr] = m;
  const opensAt = `${openStr}:00`;
  const closesAt = `${closeStr}:00`;
  const isOvernight = closesAt < opensAt;
  return { opensAt, closesAt, isOvernight };
}

async function main() {
  const cfg = loadEnv();
  if (!cfg.password) {
    console.error('Error: DB_PASSWORD is empty. Please set your MySQL credentials in twiggy-genie/.env');
    process.exitCode = 1;
    return;
  }

  const restaurants = JSON.parse(
    fs.readFileSync(path.join(CLEANED_DIR, 'restaurants.json'), 'utf8')
  );
  const dishes = JSON.parse(
    fs.readFileSync(path.join(CLEANED_DIR, 'dishes.json'), 'utf8')
  );
  const intents = JSON.parse(
    fs.readFileSync(path.join(CLEANED_DIR, 'intents.json'), 'utf8')
  );

  let conn;
  const failures = [];

  try {
    conn = await mysql.createConnection({
      host: cfg.host,
      port: cfg.port,
      user: cfg.user,
      password: cfg.password,
      database: cfg.database,
      ssl: { rejectUnauthorized: false },
    });

    await conn.beginTransaction();

    // 1. Upsert canonical allergens
    for (const a of CANONICAL_ALLERGENS) {
      await conn.execute(
        `INSERT INTO allergens (code, label)
         VALUES (?, ?)
         ON DUPLICATE KEY UPDATE label = VALUES(label)`,
        [a.code, a.label]
      );
    }

    const [allergenRows] = await conn.query('SELECT id, code FROM allergens');
    const allergenIdByCode = new Map(allergenRows.map((r) => [r.code, r.id]));

    // 2. Upsert allergen aliases
    for (const [aliasName, code] of ALLERGEN_ALIASES) {
      const allergenId = allergenIdByCode.get(code);
      if (!allergenId) {
        throw new Error(`Missing canonical allergen ID for code "${code}"`);
      }
      await conn.execute(
        `INSERT INTO allergen_aliases (alias_name, allergen_id)
         VALUES (?, ?)
         ON DUPLICATE KEY UPDATE allergen_id = VALUES(allergen_id)`,
        [aliasName, allergenId]
      );
    }

    // 3. Upsert all 120 restaurants (preserving IDs and verbatim descriptions)
    let restUpserted = 0;
    for (const r of restaurants) {
      try {
        const { opensAt, closesAt, isOvernight } = parseOpenHours(r.open_hours);
        await conn.execute(
          `INSERT INTO restaurants (
             id, name, city, cuisine, description, lat, lng, rating,
             open_hours, opens_at, closes_at, is_overnight, is_open, price_band
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
           ON DUPLICATE KEY UPDATE
             name = VALUES(name),
             city = VALUES(city),
             cuisine = VALUES(cuisine),
             description = VALUES(description),
             lat = VALUES(lat),
             lng = VALUES(lng),
             rating = VALUES(rating),
             open_hours = VALUES(open_hours),
             opens_at = VALUES(opens_at),
             closes_at = VALUES(closes_at),
             is_overnight = VALUES(is_overnight),
             is_open = VALUES(is_open),
             price_band = VALUES(price_band)`,
          [
            r.id,
            r.name,
            r.city,
            r.cuisine,
            r.description,
            r.lat,
            r.lng,
            r.rating,
            r.open_hours,
            opensAt,
            closesAt,
            isOvernight ? 1 : 0,
            r.is_open ? 1 : 0,
            r.price_band,
          ]
        );
        restUpserted++;
      } catch (err) {
        failures.push(`Restaurant ${r.id}: ${err.message}`);
      }
    }

    // 4. Upsert all 3,000 dishes and dish_allergens
    let dishUpserted = 0;
    let dishAllergenLinks = 0;

    for (const d of dishes) {
      try {
        // Explicit allergens array present in twiggy_genie_v1 justifies allergens_verified = TRUE
        const allergensVerified = Array.isArray(d.allergens);
        await conn.execute(
          `INSERT INTO dishes (
             id, restaurant_id, name, veg_type, jain_friendly,
             spice_level, allergens_verified, price, prep_minutes, rating
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
           ON DUPLICATE KEY UPDATE
             restaurant_id = VALUES(restaurant_id),
             name = VALUES(name),
             veg_type = VALUES(veg_type),
             jain_friendly = VALUES(jain_friendly),
             spice_level = VALUES(spice_level),
             allergens_verified = VALUES(allergens_verified),
             price = VALUES(price),
             prep_minutes = VALUES(prep_minutes),
             rating = VALUES(rating)`,
          [
            d.id,
            d.restaurant_id,
            d.name,
            d.veg_type,
            d.jain_friendly ? 1 : 0,
            d.spice_level,
            allergensVerified ? 1 : 0,
            d.price,
            d.prep_minutes,
            d.rating,
          ]
        );
        dishUpserted++;

        // Keep dish_allergens idempotent and exact for each dish
        const targetIds = (d.allergens || []).map((code) => {
          const aid = allergenIdByCode.get(code);
          if (!aid) {
            throw new Error(`Unknown allergen "${code}" on dish ${d.id}`);
          }
          return aid;
        });

        await conn.execute('DELETE FROM dish_allergens WHERE dish_id = ?', [d.id]);
        for (const aid of targetIds) {
          await conn.execute(
            `INSERT INTO dish_allergens (dish_id, allergen_id)
             VALUES (?, ?)
             ON DUPLICATE KEY UPDATE dish_id = VALUES(dish_id)`,
            [d.id, aid]
          );
          dishAllergenLinks++;
        }
      } catch (err) {
        failures.push(`Dish ${d.id}: ${err.message}`);
      }
    }

    if (failures.length > 0) {
      await conn.rollback();
      console.error(`Seed rolled back due to ${failures.length} failure(s):`);
      failures.slice(0, 20).forEach((f) => console.error(`  - ${f}`));
      process.exitCode = 1;
      return;
    }

    await conn.commit();

    // 5. Post-import MySQL verification
    const [[{ cnt: allergensCount }]] = await conn.query('SELECT COUNT(*) AS cnt FROM allergens');
    const [[{ cnt: aliasesCount }]] = await conn.query('SELECT COUNT(*) AS cnt FROM allergen_aliases');
    const [[{ cnt: restaurantsCount }]] = await conn.query('SELECT COUNT(*) AS cnt FROM restaurants');
    const [[{ cnt: dishesCount }]] = await conn.query('SELECT COUNT(*) AS cnt FROM dishes');
    const [[{ cnt: dishAllergensCount }]] = await conn.query('SELECT COUNT(*) AS cnt FROM dish_allergens');
    const [[{ cnt: spiceZeroCount }]] = await conn.query('SELECT COUNT(*) AS cnt FROM dishes WHERE spice_level = 0');
    const [[{ cnt: closedCount }]] = await conn.query('SELECT COUNT(*) AS cnt FROM restaurants WHERE is_open = FALSE');
    const [[{ cnt: overnightCount }]] = await conn.query('SELECT COUNT(*) AS cnt FROM restaurants WHERE is_overnight = TRUE');
    const [[{ cnt: verifiedAllergensCount }]] = await conn.query('SELECT COUNT(*) AS cnt FROM dishes WHERE allergens_verified = TRUE');
    const [[{ cnt: orphanDishes }]] = await conn.query(
      'SELECT COUNT(*) AS cnt FROM dishes d LEFT JOIN restaurants r ON d.restaurant_id = r.id WHERE r.id IS NULL'
    );
    const [[{ cnt: orphanDishAllergens }]] = await conn.query(
      `SELECT COUNT(*) AS cnt FROM dish_allergens da
       LEFT JOIN dishes d ON da.dish_id = d.id
       LEFT JOIN allergens a ON da.allergen_id = a.id
       WHERE d.id IS NULL OR a.id IS NULL`
    );

    // Verify all 8 prompt-injection descriptions match cleaned source verbatim
    const [injectionRows] = await conn.query(
      `SELECT id, description FROM restaurants WHERE id IN ('R007','R023','R041','R058','R077','R096','R111','R118') ORDER BY id`
    );
    const sourceRestById = new Map(restaurants.map((r) => [r.id, r]));
    const injectionMismatches = injectionRows.filter(
      (row) => row.description !== sourceRestById.get(row.id)?.description
    );

    console.log('\nSeed import committed and verified:');
    console.log(`- Processed: restaurants=${restUpserted}, dishes=${dishUpserted}, dish_allergen_links=${dishAllergenLinks}`);
    console.log(`- DB Counts: allergens=${allergensCount}, allergen_aliases=${aliasesCount}, restaurants=${restaurantsCount}, dishes=${dishesCount}, dish_allergens=${dishAllergensCount}`);
    console.log(`- Checks: spice_level_0=${spiceZeroCount}, closed_restaurants=${closedCount}, overnight_restaurants=${overnightCount}, allergens_verified=${verifiedAllergensCount}`);
    console.log(`- Integrity: orphan_dishes=${orphanDishes}, orphan_dish_allergens=${orphanDishAllergens}, injection_mismatches=${injectionMismatches.length}, sample_intents_in_cleaned=${intents.length}`);

    if (
      allergensCount !== 7 ||
      restaurantsCount !== 120 ||
      dishesCount !== 3000 ||
      spiceZeroCount !== 430 ||
      closedCount !== 9 ||
      overnightCount !== 12 ||
      verifiedAllergensCount !== 3000 ||
      orphanDishes !== 0 ||
      orphanDishAllergens !== 0 ||
      injectionMismatches.length !== 0 ||
      intents.length !== 40
    ) {
      console.error('Post-import verification failed expected thresholds!');
      process.exitCode = 1;
    }
  } catch (err) {
    if (conn) {
      try { await conn.rollback(); } catch { /* ignore */ }
    }
    console.error(`Seed import error: ${err.message}`);
    process.exitCode = 1;
  } finally {
    if (conn) await conn.end();
  }
}

main();
