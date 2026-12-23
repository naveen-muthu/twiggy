/**
 * Shared frontend health condition definitions and dish advisory evaluator
 * aligned with backend server/src/safety/healthAdvisoryService.js.
 */

export const HEALTH_CONDITION_OPTIONS = [
  ['diabetes', 'Diabetes / Low Sugar'],
  ['acid_reflux', 'Acid Reflux / Low Spice'],
  ['hypertension', 'High BP / Low Sodium'],
  ['heart_cholesterol', 'Heart Health / Low Butter & Fried'],
  ['weight_management', 'Weight / Calorie Conscious'],
];

const SWEET_DISH_RE = /(gulab jamun|rasmalai|chocolate brownie|fruit custard|peanut chikki|halwa|sweet)/i;
const FRIED_OR_BUTTER_RE =
  /(butter chicken|paneer butter masala|dal makhani|chole bhature|vada pav|medu vada|pav bhaji|fish fry|samosa|bhatura|manchurian)/i;
const SALTY_CHAAT_RE =
  /(pani puri|bhel puri|dabeli|pav bhaji|vada pav|schezwan|chilli paneer|manchurian|crab masala)/i;

export function getHealthLabels(tags = []) {
  const byCode = Object.fromEntries(HEALTH_CONDITION_OPTIONS);
  return (tags || []).map((t) => byCode[t] || t);
}

export function evaluateDishHealthClient(dish, healthConditions = []) {
  if (dish?.health_advisory && typeof dish.health_advisory.has_warnings === 'boolean') {
    return dish.health_advisory;
  }

  const tags = Array.isArray(healthConditions)
    ? healthConditions.map((t) => String(t).trim().toLowerCase()).filter(Boolean)
    : [];
  if (tags.length === 0 || !dish) {
    return { has_warnings: false, warnings: [] };
  }

  const name = String(dish.name || '');
  const spice = Number(dish.spice_level ?? 0);
  const warnings = [];

  if (tags.includes('diabetes')) {
    if (SWEET_DISH_RE.test(name)) {
      warnings.push({
        condition: 'diabetes',
        label: 'Diabetes / Low Sugar',
        reason: `"${name}" is a high-sugar dessert/sweet item.`,
      });
    } else if (/chole bhature|aloo paratha/i.test(name)) {
      warnings.push({
        condition: 'diabetes',
        label: 'Diabetes / Low Sugar',
        reason: `"${name}" is heavy in refined carbs.`,
      });
    }
  }

  if (tags.includes('acid_reflux') && (spice >= 3 || /schezwan|chilli|chettinad|mysore masala|pani puri/i.test(name))) {
    warnings.push({
      condition: 'acid_reflux',
      label: 'Acid Reflux / Low Spice',
      reason: `Spice ${spice}/5 or masala may trigger acid reflux.`,
    });
  }

  if (tags.includes('hypertension') && SALTY_CHAAT_RE.test(name)) {
    warnings.push({
      condition: 'hypertension',
      label: 'High BP / Low Sodium',
      reason: `"${name}" tends to be higher in sodium.`,
    });
  }

  if (tags.includes('heart_cholesterol') && (FRIED_OR_BUTTER_RE.test(name) || SWEET_DISH_RE.test(name))) {
    warnings.push({
      condition: 'heart_cholesterol',
      label: 'Heart Health',
      reason: `Higher in butter, cream, or deep-frying.`,
    });
  }

  if (
    tags.includes('weight_management') &&
    (/\((large|combo)\)/i.test(name) ||
      SWEET_DISH_RE.test(name) ||
      /chole bhature|pav bhaji|butter chicken|paneer butter masala|dal makhani/i.test(name))
  ) {
    warnings.push({
      condition: 'weight_management',
      label: 'Calorie Conscious',
      reason: `Calorie-dense or large/combo portion.`,
    });
  }

  return { has_warnings: warnings.length > 0, warnings };
}
