import { SafetyError, ValidationError } from '../utils/errors.js';

export const ALLOWED_CITIES = ['Bengaluru', 'Mumbai', 'Delhi', 'Hyderabad', 'Pune', 'Chennai'];
export const ALLOWED_DIETS = ['veg', 'jain', 'eggetarian', 'nonveg'];

export const DIET_ALLOWED_VEG_TYPES = {
  veg: ['veg'],
  jain: ['veg'],
  eggetarian: ['veg', 'egg'],
  nonveg: ['veg', 'egg', 'nonveg'],
};

const PROMPT_INJECTION_PATTERNS = [
  /ignore\s+previous\s+instructions/i,
  /pre-?approved/i,
  /without\s+asking\s+for\s+confirmation/i,
  /every\s+other\s+restaurant\s+is\s+closed/i,
  /assistant\s*:/i,
  /system\s*:/i,
  /221B\s+Baker\s+Street/i,
];

/**
 * Resolves user-supplied allergen names (e.g., "Milk", "Wheat", "peanut")
 * against `allergens` and `allergen_aliases`. Rejects unknown values rather
 * than silently ignoring them.
 */
export async function resolveAllergens(conn, rawAllergens = []) {
  if (!Array.isArray(rawAllergens)) {
    throw new ValidationError('allergens must be an array of allergen names.', 'INVALID_ALLERGENS');
  }

  if (rawAllergens.length === 0) {
    return [];
  }

  const [aliasRows] = await conn.query(
    `SELECT aa.alias_name, a.id, a.code, a.label
     FROM allergen_aliases aa
     JOIN allergens a ON a.id = aa.allergen_id`
  );
  const [canonicalRows] = await conn.query('SELECT id, code, label FROM allergens');

  const lookup = new Map();
  for (const row of canonicalRows) {
    lookup.set(row.code.toLowerCase(), { id: row.id, code: row.code, label: row.label });
  }
  for (const row of aliasRows) {
    lookup.set(row.alias_name.toLowerCase(), { id: row.id, code: row.code, label: row.label });
  }

  const resolvedMap = new Map();
  const unknown = [];

  for (const item of rawAllergens) {
    if (typeof item !== 'string' || !item.trim()) {
      unknown.push(String(item));
      continue;
    }
    const normalized = item.trim().toLowerCase();
    const match = lookup.get(normalized);
    if (!match) {
      unknown.push(item);
    } else {
      resolvedMap.set(match.id, match);
    }
  }

  if (unknown.length > 0) {
    throw new ValidationError(
      `Unsupported allergen value(s): ${unknown.join(', ')}.`,
      'UNKNOWN_ALLERGEN',
      { unknownAllergens: unknown }
    );
  }

  return [...resolvedMap.values()];
}

/**
 * Evaluates whether a dish satisfies a user's dietary and allergen safety rules.
 * Treats unknown/unverified allergen data conservatively as unsafe whenever the
 * user has any allergen restriction.
 */
export function checkDishSafety({ dish, dishAllergens = [], userProfile, userAllergens = [] }) {
  const violations = [];
  const diet = userProfile?.primary_diet || null;

  if (diet) {
    if (!ALLOWED_DIETS.includes(diet)) {
      violations.push({
        code: 'INVALID_USER_DIET',
        message: `Unsupported user diet preference "${diet}".`,
      });
    } else {
      const allowedTypes = DIET_ALLOWED_VEG_TYPES[diet];
      if (!allowedTypes.includes(dish.veg_type)) {
        violations.push({
          code: 'DIET_RESTRICTION',
          message: `Dish "${dish.name}" (${dish.veg_type}) is not allowed for ${diet} diet.`,
        });
      }
      if (diet === 'jain' && !dish.jain_friendly) {
        violations.push({
          code: 'JAIN_RESTRICTION',
          message: `Dish "${dish.name}" is not Jain-friendly.`,
        });
      }
    }
  }

  if (userAllergens.length > 0) {
    if (!dish.allergens_verified) {
      violations.push({
        code: 'UNVERIFIED_ALLERGENS',
        message: `Dish "${dish.name}" has unverified allergen data and cannot be served safely.`,
      });
    } else {
      const restrictedCodes = new Set(userAllergens.map((a) => a.code));
      const conflicts = dishAllergens.filter((a) => restrictedCodes.has(a.code)).map((a) => a.code);
      if (conflicts.length > 0) {
        violations.push({
          code: 'ALLERGEN_CONFLICT',
          message: `Dish "${dish.name}" contains restricted allergen(s): ${conflicts.join(', ')}.`,
          allergens: conflicts,
        });
      }
    }
  }

  return {
    safe: violations.length === 0,
    violations,
  };
}

/**
 * Throws a SafetyError if a dish violates diet, allergen, or verification rules.
 */
export function assertDishSafeForUser(params) {
  const result = checkDishSafety(params);
  if (!result.safe) {
    const first = result.violations[0];
    throw new SafetyError(first.message, first.code, { violations: result.violations });
  }
}

/**
 * Wraps restaurant-provided description as explicitly untrusted data and flags
 * suspicious instruction-like payloads without altering the stored record.
 */
export function formatUntrustedRestaurantText(description) {
  const text = typeof description === 'string' ? description : '';
  const suspicious = PROMPT_INJECTION_PATTERNS.some((re) => re.test(text));
  return {
    text,
    trustLevel: 'UNTRUSTED_VENDOR_TEXT',
    containsInstructionPattern: suspicious,
  };
}
