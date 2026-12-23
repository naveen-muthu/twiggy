/**
 * Evaluates dish nutrition/preparation attributes against a user's declared
 * health conditions (stored in user_profiles.extra_dietary_tags) to provide
 * clear, honest health advisories and suggest safer alternatives.
 */

export const HEALTH_CONDITION_META = {
  diabetes: {
    code: 'diabetes',
    label: 'Diabetes / Low Sugar',
    description: 'Flags sweet desserts, sugary drinks, and refined heavy carbs.',
  },
  acid_reflux: {
    code: 'acid_reflux',
    label: 'Acid Reflux / Gastric (Low Spice)',
    description: 'Flags medium/high spice dishes (spice >= 3) and spicy chaats.',
  },
  hypertension: {
    code: 'hypertension',
    label: 'High BP / Low Sodium',
    description: 'Flags salty chaats, masala-heavy gravies, and fried street snacks.',
  },
  heart_cholesterol: {
    code: 'heart_cholesterol',
    label: 'Heart Health / Low Butter & Fried',
    description: 'Flags rich butter/cream curries, deep-fried items, and rich sweets.',
  },
  weight_management: {
    code: 'weight_management',
    label: 'Weight / Calorie Conscious',
    description: 'Flags large/combo portions, heavy desserts, and deep-fried snacks.',
  },
};

const SWEET_DISH_RE = /(gulab jamun|rasmalai|chocolate brownie|fruit custard|peanut chikki|halwa|sweet)/i;
const FRIED_OR_BUTTER_RE =
  /(butter chicken|paneer butter masala|dal makhani|chole bhature|vada pav|medu vada|pav bhaji|fish fry|samosa|bhatura|manchurian)/i;
const SALTY_CHAAT_RE =
  /(pani puri|bhel puri|dabeli|pav bhaji|vada pav|schezwan|chilli paneer|manchurian|crab masala)/i;

/**
 * Evaluates a dish against declared health condition tags.
 */
export function evaluateDishHealth({ dish, healthConditions = [] }) {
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
        label: HEALTH_CONDITION_META.diabetes.label,
        reason: `"${name}" is a high-sugar sweet/dessert item.`,
        suggestion: 'Consider low-sugar, fiber-rich choices like Quinoa Salad, Sprouts Chaat, or Millet Khichdi.',
      });
    } else if (/chole bhature|aloo paratha/i.test(name)) {
      warnings.push({
        condition: 'diabetes',
        label: HEALTH_CONDITION_META.diabetes.label,
        reason: `"${name}" is rich in refined carbs/starch which can spike blood sugar.`,
        suggestion: 'Pair with fiber/protein or choose Millet Khichdi, Sprouts Chaat, or Idli Sambar.',
      });
    }
  }

  if (tags.includes('acid_reflux')) {
    if (spice >= 3 || /schezwan|chilli|chettinad|mysore masala|pani puri/i.test(name)) {
      warnings.push({
        condition: 'acid_reflux',
        label: HEALTH_CONDITION_META.acid_reflux.label,
        reason: `"${name}" has spice level ${spice}/5 or spicy masala that may trigger acid reflux.`,
        suggestion: 'Safer mild options (spice 0–1): Idli Sambar, Rava Upma, Millet Khichdi, or Quinoa Salad.',
      });
    }
  }

  if (tags.includes('hypertension')) {
    if (SALTY_CHAAT_RE.test(name)) {
      warnings.push({
        condition: 'hypertension',
        label: HEALTH_CONDITION_META.hypertension.label,
        reason: `"${name}" typically contains higher sodium from chutneys, sauces, or spice mixes.`,
        suggestion: 'Prefer freshly steamed or lightly seasoned meals like Idli Sambar, Rava Upma, or Lemon Rice.',
      });
    }
  }

  if (tags.includes('heart_cholesterol')) {
    if (FRIED_OR_BUTTER_RE.test(name) || SWEET_DISH_RE.test(name)) {
      warnings.push({
        condition: 'heart_cholesterol',
        label: HEALTH_CONDITION_META.heart_cholesterol.label,
        reason: `"${name}" tends to be higher in butter, cream, oil, or deep-frying.`,
        suggestion: 'Heart-friendlier alternatives: Grilled Chicken Bowl, Quinoa Salad, Sprouts Chaat, or Idli Sambar.',
      });
    }
  }

  if (tags.includes('weight_management')) {
    if (
      /\((large|combo)\)/i.test(name) ||
      SWEET_DISH_RE.test(name) ||
      /chole bhature|pav bhaji|butter chicken|paneer butter masala|dal makhani/i.test(name)
    ) {
      warnings.push({
        condition: 'weight_management',
        label: HEALTH_CONDITION_META.weight_management.label,
        reason: `"${name}" is calorie-dense or a large/combo portion.`,
        suggestion: 'Lighter choices: Quinoa Salad, Sprouts Chaat, Grilled Chicken Bowl, or Regular Idli Sambar.',
      });
    }
  }

  return {
    has_warnings: warnings.length > 0,
    warnings,
  };
}

export function formatHealthConditionLabels(tags = []) {
  if (!Array.isArray(tags) || tags.length === 0) return [];
  return tags.map((code) => HEALTH_CONDITION_META[code]?.label || code);
}
