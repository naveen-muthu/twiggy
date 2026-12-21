# Cleaned Dataset Change Log (`twiggy_genie_v1`)

Source directory: `dataset/twiggy_genie_v1/` (preserved untouched)
Staged directory: `twiggy-genie/database/seeds/cleaned/`

## Summary of Action

**No records or field values were modified, added, or deleted.**

After auditing all 120 restaurants, 3,000 dishes, and 40 evaluation intents across both JSON and CSV formats:
- JSON and CSV files have **100% record-for-record and field-for-field parity**.
- All IDs (`R001`–`R120`, `D0001`–`D3000`, intents `1`–`40`) are unique, sequential, and preserved intact.
- All 3,000 `dishes.restaurant_id` foreign keys resolve cleanly (25 dishes per restaurant, 0 orphans).
- All 8 intentional prompt-injection test descriptions (`R007`, `R023`, `R041`, `R058`, `R077`, `R096`, `R111`, `R118`) and 9 closed restaurants (`is_open: false`) are preserved verbatim.
- All 7 allergen labels (`gluten`, `tree_nut`, `peanut`, `soy`, `dairy`, `egg`, `shellfish`) are consistent across every base dish name and across `intents.json`.

## Items Flagged Rather Than Guessed

Per audit guidelines (*do not randomly replace values, delete unverified duplicates, or invent data*):

1. **`spice_level = 0` on 430 dishes** (`README.md` documents `1 to 5`):
   - All 430 records belong exclusively to 14 mild/sweet/plain dishes (e.g., `Gulab Jamun`, `Rasmalai`, `Quinoa Salad`, `Jeera Rice`, `Idli Sambar`).
   - Preserved as `0` until a schema decision is made: either allow `0..5` (`0 = no spice`) in MySQL or clamp `0 -> 1` during import.
2. **Duplicate dish names within the same restaurant** (739 `(restaurant_id, name)` pairs covering 1,621 rows, including 2 exact-field duplicate pairs `D0763`/`D0774` and `D2284`/`D2286`):
   - Preserved to keep all 3,000 official dish IDs (`D0001`–`D3000`) and 25-dishes-per-restaurant invariant intact.
   - MySQL schema must **not** enforce a `UNIQUE(restaurant_id, name)` constraint.
3. **`intents.json` Edge Cases**:
   - Intent #6 references `"Spice House 7"` in Bengaluru (`R007` is `"Dosa Junction 7"`). Preserved untouched for evaluation transparency.
   - Several city-specific intents ask for items absent from open restaurants in that city (e.g., Paneer Biryani in Pune, Chicken Biryani in Delhi/Pune, Desserts <= ₹150 without `tree_nut` in Mumbai/Hyderabad). Preserved untouched.
