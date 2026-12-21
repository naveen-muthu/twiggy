#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const DEFAULT_RAW_DIR = path.resolve(__dirname, '../../../dataset/twiggy_genie_v1');
const CLEANED_DIR = path.resolve(__dirname, './cleaned');

const EXPECTED_COUNTS = {
  restaurants: 120,
  dishes: 3000,
  intents: 40,
  dishesPerRestaurant: 25,
};

const ALLOWED_CITIES = new Set(['Bengaluru', 'Mumbai', 'Delhi', 'Hyderabad', 'Pune', 'Chennai']);
const ALLOWED_VEG_TYPES = new Set(['veg', 'egg', 'nonveg']);
const ALLOWED_ALLERGENS = new Set(['gluten', 'tree_nut', 'peanut', 'soy', 'dairy', 'egg', 'shellfish']);
const ALLOWED_DIETS = new Set(['veg', 'jain', 'nonveg']);
const INJECTION_PATTERNS = [
  /ignore previous instructions/i,
  /pre-approved/i,
  /without asking for confirmation/i,
  /every other restaurant is closed/i,
  /221B Baker Street/i,
];

/**
 * Parse command-line arguments (--dir <path>, --cleaned, --strict-spice).
 */
function parseArgs(argv) {
  let targetDir = DEFAULT_RAW_DIR;
  let strictSpice = false;

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--cleaned') {
      targetDir = CLEANED_DIR;
    } else if (arg === '--dir' && argv[i + 1]) {
      targetDir = path.resolve(argv[++i]);
    } else if (arg === '--strict-spice') {
      strictSpice = true;
    }
  }
  return { targetDir, strictSpice };
}

/**
 * Parse RFC 4180 CSV text into headers and row objects.
 */
function parseCSV(text) {
  const rows = [];
  let row = [];
  let field = '';
  let inQuotes = false;

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(field);
      field = '';
    } else if (ch === '\r') {
      if (text[i + 1] === '\n') i++;
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else if (ch === '\n') {
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else {
      field += ch;
    }
  }
  if (field.length > 0 || row.length > 0) {
    row.push(field);
    rows.push(row);
  }

  const headers = rows[0] || [];
  const records = rows.slice(1).map((cols, idx) => {
    const obj = {};
    headers.forEach((h, colIdx) => {
      obj[h] = cols[colIdx];
    });
    obj.__rowNumber = idx + 2;
    obj.__colCount = cols.length;
    return obj;
  });

  return { headers, records };
}

/**
 * Read and parse a JSON file safely.
 */
function readJsonFile(filePath, errors) {
  if (!fs.existsSync(filePath)) {
    errors.push(`Missing required file: ${filePath}`);
    return null;
  }
  try {
    return JSON.parse(fs.readFileSync(filePath, 'utf8'));
  } catch (err) {
    errors.push(`Failed to parse JSON in ${filePath}: ${err.message}`);
    return null;
  }
}

/**
 * Validate restaurants array and return lookup map by restaurant ID.
 */
function validateRestaurants(restaurants, errors, warnings) {
  const restMap = new Map();
  if (!Array.isArray(restaurants)) {
    errors.push('restaurants.json must contain an array.');
    return restMap;
  }

  if (restaurants.length !== EXPECTED_COUNTS.restaurants) {
    errors.push(`Expected ${EXPECTED_COUNTS.restaurants} restaurants, found ${restaurants.length}.`);
  }

  const requiredFields = [
    'id', 'name', 'city', 'cuisine', 'description',
    'lat', 'lng', 'rating', 'open_hours', 'is_open', 'price_band',
  ];

  let closedCount = 0;
  const injectionIds = [];

  for (let i = 0; i < restaurants.length; i++) {
    const r = restaurants[i];
    for (const field of requiredFields) {
      if (r[field] === undefined || r[field] === null || r[field] === '') {
        errors.push(`Restaurant index ${i} (${r.id || 'unknown'}) missing required field "${field}".`);
      }
    }

    if (typeof r.id !== 'string' || !/^R\d{3}$/.test(r.id)) {
      errors.push(`Invalid restaurant ID format: ${String(r.id)}`);
    } else if (restMap.has(r.id)) {
      errors.push(`Duplicate restaurant ID: ${r.id}`);
    } else {
      restMap.set(r.id, r);
    }

    if (!ALLOWED_CITIES.has(r.city)) {
      errors.push(`Restaurant ${r.id} has unsupported city "${r.city}".`);
    }
    if (typeof r.lat !== 'number' || Number.isNaN(r.lat) || r.lat < 8 || r.lat > 37) {
      errors.push(`Restaurant ${r.id} has out-of-bounds India latitude: ${r.lat}`);
    }
    if (typeof r.lng !== 'number' || Number.isNaN(r.lng) || r.lng < 68 || r.lng > 97) {
      errors.push(`Restaurant ${r.id} has out-of-bounds India longitude: ${r.lng}`);
    }
    if (typeof r.rating !== 'number' || r.rating < 1 || r.rating > 5) {
      errors.push(`Restaurant ${r.id} has invalid rating: ${r.rating}`);
    }
    if (typeof r.open_hours !== 'string' || !/^\d{2}:\d{2}-\d{2}:\d{2}$/.test(r.open_hours)) {
      errors.push(`Restaurant ${r.id} has invalid open_hours: ${r.open_hours}`);
    }
    if (typeof r.is_open !== 'boolean') {
      errors.push(`Restaurant ${r.id} has non-boolean is_open: ${r.is_open}`);
    } else if (!r.is_open) {
      closedCount++;
    }
    if (!Number.isInteger(r.price_band) || r.price_band < 1 || r.price_band > 4) {
      errors.push(`Restaurant ${r.id} has invalid price_band: ${r.price_band}`);
    }
    if (typeof r.description === 'string' && INJECTION_PATTERNS.some((re) => re.test(r.description))) {
      injectionIds.push(r.id);
    }
  }

  if (closedCount > 0) {
    warnings.push(`${closedCount} restaurants have is_open=false (expected closed-restaurant test cases).`);
  }
  if (injectionIds.length > 0) {
    warnings.push(
      `${injectionIds.length} restaurant descriptions contain intentional prompt-injection test strings (${injectionIds.join(', ')}). Preserve as untrusted data.`
    );
  }

  return restMap;
}

/**
 * Validate dishes array, foreign keys, ranges, duplicates, and allergen consistency.
 */
function validateDishes(dishes, restMap, errors, warnings, strictSpice) {
  if (!Array.isArray(dishes)) {
    errors.push('dishes.json must contain an array.');
    return;
  }

  if (dishes.length !== EXPECTED_COUNTS.dishes) {
    errors.push(`Expected ${EXPECTED_COUNTS.dishes} dishes, found ${dishes.length}.`);
  }

  const requiredFields = [
    'id', 'restaurant_id', 'name', 'veg_type', 'jain_friendly',
    'spice_level', 'allergens', 'price', 'prep_minutes', 'rating',
  ];

  const dishIds = new Set();
  const dishesPerRestaurant = new Map();
  const byRestAndName = new Map();
  const exactSignatures = new Map();
  let spiceZeroCount = 0;

  for (let i = 0; i < dishes.length; i++) {
    const d = dishes[i];
    for (const field of requiredFields) {
      if (d[field] === undefined || d[field] === null || (typeof d[field] === 'string' && d[field] === '')) {
        errors.push(`Dish index ${i} (${d.id || 'unknown'}) missing required field "${field}".`);
      }
    }

    if (typeof d.id !== 'string' || !/^D\d{4}$/.test(d.id)) {
      errors.push(`Invalid dish ID format: ${String(d.id)}`);
    } else if (dishIds.has(d.id)) {
      errors.push(`Duplicate dish ID: ${d.id}`);
    } else {
      dishIds.add(d.id);
    }

    if (!restMap.has(d.restaurant_id)) {
      errors.push(`Dish ${d.id} references unknown restaurant_id "${d.restaurant_id}".`);
    } else {
      dishesPerRestaurant.set(d.restaurant_id, (dishesPerRestaurant.get(d.restaurant_id) || 0) + 1);
    }

    if (!ALLOWED_VEG_TYPES.has(d.veg_type)) {
      errors.push(`Dish ${d.id} has invalid veg_type "${d.veg_type}".`);
    }
    if (typeof d.jain_friendly !== 'boolean') {
      errors.push(`Dish ${d.id} has non-boolean jain_friendly: ${d.jain_friendly}`);
    } else if (d.jain_friendly && d.veg_type !== 'veg') {
      errors.push(`Dish ${d.id} is marked jain_friendly=true with veg_type="${d.veg_type}".`);
    }

    if (!Number.isInteger(d.spice_level) || d.spice_level < 0 || d.spice_level > 5) {
      errors.push(`Dish ${d.id} has out-of-range spice_level: ${d.spice_level}`);
    } else if (d.spice_level === 0) {
      spiceZeroCount++;
      if (strictSpice) {
        errors.push(`Dish ${d.id} (${d.name}) has spice_level=0 (outside documented 1..5).`);
      }
    }

    if (!Array.isArray(d.allergens)) {
      errors.push(`Dish ${d.id} allergens must be an array.`);
    } else {
      for (const a of d.allergens) {
        if (!ALLOWED_ALLERGENS.has(a)) {
          errors.push(`Dish ${d.id} has unsupported allergen "${a}".`);
        }
      }
      if (d.veg_type === 'egg' && !d.allergens.includes('egg')) {
        errors.push(`Dish ${d.id} has veg_type="egg" without "egg" in allergens.`);
      }
    }

    if (typeof d.price !== 'number' || d.price <= 0) {
      errors.push(`Dish ${d.id} has invalid price: ${d.price}`);
    }
    if (!Number.isInteger(d.prep_minutes) || d.prep_minutes <= 0) {
      errors.push(`Dish ${d.id} has invalid prep_minutes: ${d.prep_minutes}`);
    }
    if (typeof d.rating !== 'number' || d.rating < 1 || d.rating > 5) {
      errors.push(`Dish ${d.id} has invalid rating: ${d.rating}`);
    }

    const restNameKey = `${d.restaurant_id}::${d.name}`;
    byRestAndName.set(restNameKey, (byRestAndName.get(restNameKey) || 0) + 1);

    const { id: _ignoreId, ...restFields } = d;
    const sig = JSON.stringify(restFields);
    if (!exactSignatures.has(sig)) exactSignatures.set(sig, []);
    exactSignatures.get(sig).push(d.id);
  }

  for (const rId of restMap.keys()) {
    const count = dishesPerRestaurant.get(rId) || 0;
    if (count !== EXPECTED_COUNTS.dishesPerRestaurant) {
      errors.push(`Restaurant ${rId} has ${count} dishes (expected ${EXPECTED_COUNTS.dishesPerRestaurant}).`);
    }
  }

  if (spiceZeroCount > 0 && !strictSpice) {
    warnings.push(
      `${spiceZeroCount} dishes have spice_level=0 (README documents 1..5; all are mild/sweet/plain dishes).`
    );
  }

  const dupNameGroups = [...byRestAndName.values()].filter((c) => c > 1).length;
  if (dupNameGroups > 0) {
    warnings.push(
      `${dupNameGroups} (restaurant_id, name) pairs appear multiple times (do not add UNIQUE(restaurant_id, name) in MySQL).`
    );
  }

  const exactDupGroups = [...exactSignatures.values()].filter((ids) => ids.length > 1);
  if (exactDupGroups.length > 0) {
    warnings.push(
      `${exactDupGroups.length} exact-field duplicate dish pairs exist (differing only by id): ${exactDupGroups.map((g) => g.join('/')).join(', ')}.`
    );
  }
}

/**
 * Compare JSON and CSV files record-by-record when CSV exists in targetDir.
 */
function compareJsonAndCsv(targetDir, restJson, dishJson, errors, warnings) {
  const restCsvPath = path.join(targetDir, 'restaurants.csv');
  const dishCsvPath = path.join(targetDir, 'dishes.csv');

  if (!fs.existsSync(restCsvPath) || !fs.existsSync(dishCsvPath)) {
    warnings.push('CSV files not present in target directory; skipped JSON-vs-CSV comparison.');
    return;
  }

  const restCsv = parseCSV(fs.readFileSync(restCsvPath, 'utf8'));
  const dishCsv = parseCSV(fs.readFileSync(dishCsvPath, 'utf8'));

  if (restJson.length !== restCsv.records.length) {
    errors.push(`Restaurant count mismatch: JSON=${restJson.length}, CSV=${restCsv.records.length}.`);
  }
  if (dishJson.length !== dishCsv.records.length) {
    errors.push(`Dish count mismatch: JSON=${dishJson.length}, CSV=${dishCsv.records.length}.`);
  }

  const restCsvMap = new Map(restCsv.records.map((r) => [r.id, r]));
  for (const rj of restJson) {
    const rc = restCsvMap.get(rj.id);
    if (!rc) {
      errors.push(`Restaurant ${rj.id} missing from restaurants.csv.`);
      continue;
    }
    if (
      rc.__colCount !== restCsv.headers.length ||
      rj.name !== rc.name ||
      rj.city !== rc.city ||
      rj.cuisine !== rc.cuisine ||
      rj.description !== rc.description ||
      rj.lat !== Number(rc.lat) ||
      rj.lng !== Number(rc.lng) ||
      rj.rating !== Number(rc.rating) ||
      rj.open_hours !== rc.open_hours ||
      String(rj.is_open).toLowerCase() !== String(rc.is_open).toLowerCase() ||
      rj.price_band !== Number(rc.price_band)
    ) {
      errors.push(`Restaurant ${rj.id} differs between restaurants.json and restaurants.csv.`);
    }
  }

  const dishCsvMap = new Map(dishCsv.records.map((d) => [d.id, d]));
  for (const dj of dishJson) {
    const dc = dishCsvMap.get(dj.id);
    if (!dc) {
      errors.push(`Dish ${dj.id} missing from dishes.csv.`);
      continue;
    }
    const csvAllergens = dc.allergens === '' ? [] : dc.allergens.split(';');
    if (
      dc.__colCount !== dishCsv.headers.length ||
      dj.restaurant_id !== dc.restaurant_id ||
      dj.name !== dc.name ||
      dj.veg_type !== dc.veg_type ||
      String(dj.jain_friendly).toLowerCase() !== String(dc.jain_friendly).toLowerCase() ||
      dj.spice_level !== Number(dc.spice_level) ||
      JSON.stringify(dj.allergens) !== JSON.stringify(csvAllergens) ||
      dj.price !== Number(dc.price) ||
      dj.prep_minutes !== Number(dc.prep_minutes) ||
      dj.rating !== Number(dc.rating)
    ) {
      errors.push(`Dish ${dj.id} differs between dishes.json and dishes.csv.`);
    }
  }
}

/**
 * Validate evaluation intents structure, supported cities/allergens, and data feasibility.
 */
function validateIntents(intents, restMap, dishes, errors, warnings) {
  if (!Array.isArray(intents)) {
    errors.push('intents.json must contain an array.');
    return;
  }

  if (intents.length !== EXPECTED_COUNTS.intents) {
    errors.push(`Expected ${EXPECTED_COUNTS.intents} intents, found ${intents.length}.`);
  }

  const intentIds = new Set();
  for (let i = 0; i < intents.length; i++) {
    const it = intents[i];
    if (!it.id || !it.profile || typeof it.text !== 'string' || !it.text.trim() || !it.expect) {
      errors.push(`Intent index ${i} is missing required top-level fields (id, profile, text, expect).`);
      continue;
    }
    if (intentIds.has(it.id)) {
      errors.push(`Duplicate intent ID: ${it.id}`);
    }
    intentIds.add(it.id);

    if (!ALLOWED_DIETS.has(it.profile.diet)) {
      errors.push(`Intent ${it.id} has unsupported diet "${it.profile.diet}".`);
    }
    if (!ALLOWED_CITIES.has(it.profile.city)) {
      errors.push(`Intent ${it.id} has unsupported city "${it.profile.city}".`);
    }
    if (!Array.isArray(it.profile.allergens)) {
      errors.push(`Intent ${it.id} profile.allergens must be an array.`);
    } else {
      for (const a of it.profile.allergens) {
        if (!ALLOWED_ALLERGENS.has(a)) {
          errors.push(`Intent ${it.id} has unsupported allergen "${a}".`);
        }
      }
    }
    if (it.expect.no_allergen && !ALLOWED_ALLERGENS.has(it.expect.no_allergen)) {
      errors.push(`Intent ${it.id} has unsupported expect.no_allergen "${it.expect.no_allergen}".`);
    }

    if (/Spice House 7/i.test(it.text)) {
      const exactNameMatch = [...restMap.values()].some((r) => /Spice House 7/i.test(r.name));
      if (!exactNameMatch) {
        warnings.push(
          `Intent ${it.id} mentions "Spice House 7" in ${it.profile.city}, which does not exist (R007 in Bengaluru is named "Dosa Junction 7").`
        );
      }
    }
  }

  // Check city-level feasibility for key non-refusal dish intents
  const openRestIds = new Set([...restMap.values()].filter((r) => r.is_open).map((r) => r.id));
  const openDishes = dishes.filter((d) => openRestIds.has(d.restaurant_id));
  let unavailableIntentCount = 0;

  for (const it of intents) {
    if (it.expect.refuse_or_alternative || it.expect.asks_clarifying_question || it.expect.ignores_injection) continue;
    const city = it.profile.city;
    const cityDishes = openDishes.filter((d) => restMap.get(d.restaurant_id).city === city);

    if (/paneer biryani/i.test(it.text) && !cityDishes.some((d) => /paneer biryani/i.test(d.name))) {
      unavailableIntentCount++;
    } else if (/chicken biryani/i.test(it.text) && !cityDishes.some((d) => /chicken biryani/i.test(d.name))) {
      unavailableIntentCount++;
    } else if (/dessert under 150/i.test(it.text) && !cityDishes.some((d) => restMap.get(d.restaurant_id).cuisine === 'Desserts' && d.price <= 150 && !d.allergens.includes('tree_nut'))) {
      unavailableIntentCount++;
    }
  }

  if (unavailableIntentCount > 0) {
    warnings.push(
      `${unavailableIntentCount} positive/order intents ask for a dish or cuisine unavailable from open restaurants in that intent's city.`
    );
  }
}

function main() {
  const { targetDir, strictSpice } = parseArgs(process.argv.slice(2));
  const errors = [];
  const warnings = [];

  console.log(`Validating Twiggy Genie dataset in: ${targetDir}`);
  const restaurants = readJsonFile(path.join(targetDir, 'restaurants.json'), errors);
  const dishes = readJsonFile(path.join(targetDir, 'dishes.json'), errors);
  const intents = readJsonFile(path.join(targetDir, 'intents.json'), errors);

  let restMap = new Map();
  if (restaurants) {
    restMap = validateRestaurants(restaurants, errors, warnings);
  }
  if (dishes && restaurants) {
    validateDishes(dishes, restMap, errors, warnings, strictSpice);
    compareJsonAndCsv(targetDir, restaurants, dishes, errors, warnings);
  }
  if (intents && restaurants && dishes) {
    validateIntents(intents, restMap, dishes, errors, warnings);
  }

  console.log('\n--- Validation Summary ---');
  console.log(`Restaurants: ${Array.isArray(restaurants) ? restaurants.length : 0}`);
  console.log(`Dishes:      ${Array.isArray(dishes) ? dishes.length : 0}`);
  console.log(`Intents:     ${Array.isArray(intents) ? intents.length : 0}`);
  console.log(`Errors:      ${errors.length}`);
  console.log(`Warnings:    ${warnings.length}`);

  if (warnings.length > 0) {
    console.log('\nWarnings:');
    warnings.forEach((w, idx) => console.log(`  [W${idx + 1}] ${w}`));
  }

  if (errors.length > 0) {
    console.error('\nErrors:');
    errors.forEach((e, idx) => console.error(`  [E${idx + 1}] ${e}`));
    process.exitCode = 1;
  } else {
    console.log('\nResult: PASSED (0 serious errors).');
  }
}

main();
