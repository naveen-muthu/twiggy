import assert from 'node:assert/strict';
import test from 'node:test';
import {
  normalizeCityAlias,
  normalizeDishSearchTerm,
  searchRestaurants,
} from '../src/commerce/services/restaurantService.js';
import { closePool } from '../src/db/pool.js';
import { evaluateDishHealth } from '../src/safety/healthAdvisoryService.js';

test.after(async () => {
  await closePool();
});

test('1. Health advisory service warns clearly on diabetes, acid reflux, and heart health conflicts', () => {
  const sweetRes = evaluateDishHealth({
    dish: { name: 'Gulab Jamun', spice_level: 0 },
    healthConditions: ['diabetes'],
  });
  assert.equal(sweetRes.has_warnings, true);
  assert.equal(sweetRes.warnings[0].condition, 'diabetes');

  const spicyRes = evaluateDishHealth({
    dish: { name: 'Chettinad Chicken', spice_level: 4 },
    healthConditions: ['acid_reflux'],
  });
  assert.equal(spicyRes.has_warnings, true);
  assert.equal(spicyRes.warnings[0].condition, 'acid_reflux');

  const richRes = evaluateDishHealth({
    dish: { name: 'Butter Chicken', spice_level: 2 },
    healthConditions: ['heart_cholesterol'],
  });
  assert.equal(richRes.has_warnings, true);

  const mildSafe = evaluateDishHealth({
    dish: { name: 'Idli Sambar', spice_level: 1 },
    healthConditions: ['diabetes', 'acid_reflux', 'heart_cholesterol'],
  });
  assert.equal(mildSafe.has_warnings, false);
});

test('2. Dish & city search normalizes common typos (chenni, biriyani) and returns matching dishes', async () => {
  assert.equal(normalizeCityAlias('chenni'), 'Chennai');
  assert.equal(normalizeDishSearchTerm('show biriyani'), 'show biryani');

  const results = await searchRestaurants({
    city: 'chenni',
    q: 'biriyani',
    max_budget: 350,
  });
  assert.ok(results.length > 0, 'Expected Chennai restaurants serving biryani under 350');
  const withDishes = results.filter((r) => Array.isArray(r.matching_dishes) && r.matching_dishes.length > 0);
  assert.ok(withDishes.length > 0, 'Expected matching_dishes array populated');
  assert.ok(
    withDishes[0].matching_dishes.some((d) => /biryani/i.test(d.name) && d.price <= 350)
  );
});
