# Twiggy Genie — MySQL Schema Design & Seed-Import Plan (For Review - Rev 3)

**Target Database:** MySQL 8.0 (`MySQL80` service detected running locally)  
**Schema Draft File:** `twiggy-genie/database/schema/001_initial_schema.sql`  
**Seed Source:** `twiggy-genie/database/seeds/cleaned/` (SHA-256 verified identical to `dataset/twiggy_genie_v1/`)

> **Status:** Draft for review only. No SQL has been executed, no database tables have been created, and no seed data has been imported yet.

---

## 1. Existing Project Inspection Summary

- **Database service:** Local `MySQL80` Windows service is running.
- **Project configuration:** `twiggy-genie/.env.example` is currently empty (no secrets configured or exposed). `twiggy-genie/server/` and `twiggy-genie/database/migrations/` have no implementation files yet.
- **UI design alignment:** Inspected `ui design/twiggy-genie/` (`app.js`, `profile.html`, `checkout.html`, `tracking.html`) read-only without modifying any UI files.
- **Staged cleaned dataset verification:** SHA-256 hashes of `restaurants.json`, `dishes.json`, and `intents.json` inside `twiggy-genie/database/seeds/cleaned/` match `dataset/twiggy_genie_v1/` identically.

---

## 2. Normalized Database Design (14 Tables)

```mermaid
erDiagram
  users ||--o{ api_tokens : authenticates_with
  users ||--o| user_profiles : has
  users ||--o{ user_allergens : avoids
  allergens ||--o{ allergen_aliases : mapped_from
  allergens ||--o{ user_allergens : referenced_by
  restaurants ||--o{ dishes : serves
  dishes ||--o{ dish_allergens : contains
  allergens ||--o{ dish_allergens : tagged_on
  users ||--o{ carts : owns
  restaurants ||--o{ carts : scoped_to
  carts ||--o{ cart_items : holds
  dishes ||--o{ cart_items : added_as
  users ||--o{ order_confirmations : authorizes
  carts ||--o{ order_confirmations : freezes
  order_confirmations ||--o| orders : unlocks
  users ||--o{ orders : places
  restaurants ||--o{ orders : fulfills
  orders ||--o{ order_items : contains
  dishes ||--o{ order_items : ordered_as
```

### Table-by-Table Purpose & Constraints

1. **`users`** — Core account identity (`id`, `name`, `email`, `password_hash`, `phone`, `is_eval`). `password_hash` is nullable for evaluation users created by `/api/eval/token`.
2. **`api_tokens`** — Bearer-token authentication table (`id`, `user_id`, `token_hash`, `purpose`, `created_at`, `expires_at`, `revoked_at`, `last_used_at`). Stores only `SHA-256(token)` in `token_hash` (`UNIQUE`).
3. **`user_profiles`** — 1-to-1 profile (`primary_diet ENUM('veg','jain','eggetarian','nonveg')`, `extra_dietary_tags`, `preferred_city`, `max_dish_budget`, `default_address`, `default_lat`, `default_lng`, notification flags).
4. **`allergens`** — Canonical 7-row lookup table (`gluten`, `tree_nut`, `peanut`, `soy`, `dairy`, `egg`, `shellfish`).
5. **`allergen_aliases`** — Canonical synonym mapping (`alias_name` -> `allergen_id`, e.g., `milk`/`lactose` -> `dairy`, `wheat` -> `gluten`, `nuts`/`tree nuts` -> `tree_nut`, `peanuts` -> `peanut`, `eggs` -> `egg`, `soya`/`soybean` -> `soy`, `prawn`/`shrimp`/`crustacean` -> `shellfish`). Unknown values are rejected (`400 Bad Request`).
6. **`user_allergens`** — Many-to-many join (`user_id`, `allergen_id`).
7. **`restaurants`** — Preserves `R001`–`R120`, raw `description` verbatim (including all 8 adversarial prompt-injection strings), coordinates, rating, `is_open`, `price_band`, raw `open_hours`, and parsed `opens_at`, `closes_at`, and `is_overnight`.
8. **`dishes`** — Preserves `D0001`–`D3000`, dataset `veg_type ENUM('veg','egg','nonveg')`, `jain_friendly`, `spice_level` (`0..5`), `allergens_verified BOOLEAN`, `price`, `prep_minutes`, and `rating`. Has `UNIQUE KEY uq_dishes_id_rest (id, restaurant_id)` for composite FK enforcement, and intentionally **no** `UNIQUE(restaurant_id, name)` constraint.
9. **`dish_allergens`** — Normalized many-to-many join (`dish_id`, `allergen_id`) with reverse index `(allergen_id, dish_id)`.
10. **`carts`** — Strictly user-owned (`user_id NOT NULL`) with `UNIQUE KEY uq_carts_id_rest (id, restaurant_id)` and `UNIQUE KEY uq_carts_id_user_rest (id, user_id, restaurant_id)`.
11. **`cart_items`** — Includes `restaurant_id NOT NULL` alongside `cart_id` and `dish_id`, enforced by two composite FKs (`(cart_id, restaurant_id) -> carts(id, restaurant_id)` and `(dish_id, restaurant_id) -> dishes(id, restaurant_id)`).
12. **`order_confirmations`** — User-owned (`user_id NOT NULL`), cart-bound via composite FK `(cart_id, user_id, restaurant_id) -> carts(id, user_id, restaurant_id)`, conversation-bound via `conversation_id` (`idx_confirmations_user_conv_status`) when initiated from chat, with `cart_hash`, `expires_at`, `consumed_at`, `requires_high_value_confirm`, `high_value_confirmed`, and `high_value_confirmed_at`.
13. **`orders`** — User-owned (`user_id NOT NULL`, `cart_id NOT NULL`, `confirmation_id NOT NULL`), bound by composite FK `(confirmation_id, user_id, cart_id, restaurant_id) -> order_confirmations(id, user_id, cart_id, restaurant_id)`. Exact lifecycle statuses: `PLACED`, `ACCEPTED`, `PREPARING`, `OUT_FOR_DELIVERY`, `DELIVERED`, and `CANCELLED`.
14. **`order_items`** — Immutable line-item snapshots with `restaurant_id` enforced by composite FKs to `orders(id, restaurant_id)` and `dishes(id, restaurant_id)`.

---

## 3. Ownership & Relationship Integrity (Composite Foreign Keys + `SELECT ... FOR UPDATE`)

Database-level composite foreign keys guarantee structural integrity even against application bugs:

1. **Cart items always belong to the cart's restaurant:**
   - `carts` defines `UNIQUE(id, restaurant_id)` and `dishes` defines `UNIQUE(id, restaurant_id)`.
   - `cart_items(cart_id, restaurant_id)` references `carts(id, restaurant_id)`, and `cart_items(dish_id, restaurant_id)` references `dishes(id, restaurant_id)`.
   - Result: MySQL physically prevents inserting a dish from restaurant `R002` into a cart scoped to `R001`. When the last item is removed from `cart_items`, the service clears `carts.restaurant_id = NULL` inside the transaction.
2. **Confirmations always belong to the cart's owner and restaurant:**
   - `carts` defines `UNIQUE(id, user_id, restaurant_id)`.
   - `order_confirmations(cart_id, user_id, restaurant_id)` references `carts(id, user_id, restaurant_id)`.
   - Result: MySQL physically prevents creating a confirmation for user B on user A's cart, or for a mismatched restaurant.
3. **Orders always belong to the confirmation and cart owner and restaurant:**
   - `order_confirmations` defines `UNIQUE(id, user_id, cart_id, restaurant_id)`.
   - `orders(confirmation_id, user_id, cart_id, restaurant_id)` references `order_confirmations(id, user_id, cart_id, restaurant_id)`.
   - Result: MySQL physically prevents placing an order under a different user, cart, or restaurant than the confirmation.
4. **Order items always belong to the order's restaurant:**
   - `orders` defines `UNIQUE(id, restaurant_id)`.
   - `order_items(order_id, restaurant_id)` references `orders(id, restaurant_id)` and `order_items(dish_id, restaurant_id)` references `dishes(id, restaurant_id)`.
5. **Transactional `SELECT ... FOR UPDATE` guards:**
   - Inside `add_to_cart`, `preview_order`, `place_order`, and `cancel_order`, the backend locks the user's cart (`SELECT ... FROM carts WHERE id = ? AND user_id = ? FOR UPDATE`), confirmation (`SELECT ... FROM order_confirmations WHERE id = ? AND user_id = ? FOR UPDATE`), or order (`SELECT ... FROM orders WHERE id = ? AND user_id = ? FOR UPDATE`) and performs explicit checks before mutating any row.

---

## 4. Evaluation User Creation (`POST /api/eval/token`)

- **Endpoint:** `POST /api/eval/token`
- **Input JSON (no `name` or `email` required):**
  ```json
  {
    "diet": "veg | jain | eggetarian | nonveg",
    "allergens": ["peanut"],
    "city": "Bengaluru",
    "budget": 400
  }
  ```
- **Automatic user & token generation (single DB transaction):**
  1. Validates `diet` (`veg`, `jain`, `eggetarian`, `nonveg`), `city` (one of the 6 dataset cities), `budget` (`null` or positive number), and resolves every allergen through `allergens` / `allergen_aliases` (rejecting unknown values with `400 Bad Request`).
  2. Generates a unique UUID (`evalUuid = crypto.randomUUID()`) and short display suffix (`shortId = evalUuid.slice(0, 8)`).
  3. Automatically creates a fresh `users` row without evaluator input:
     - `name`: `"Eval User " + shortId`
     - `email`: `"eval+" + evalUuid + "@eval.twiggy-genie.local"` (guaranteed unique via UUIDv4, never collides with real accounts)
     - `password_hash`: `NULL`
     - `is_eval`: `TRUE`
  4. Inserts `user_profiles` and `user_allergens` for the new `user_id`.
  5. Generates `rawToken = crypto.randomBytes(32).toString('hex')`, stores `SHA-256(rawToken)` in `api_tokens` (`purpose = 'eval'`, 24-hour TTL), and returns `{ token: rawToken, user_id, expires_at, profile }`.
- **MCP authentication:** Every MCP request validates `Authorization: Bearer <token>` against `api_tokens` (`WHERE token_hash = ? AND revoked_at IS NULL AND expires_at > UTC_TIMESTAMP()`), attaching `req.userId`.

---

## 5. Explicit Confirmation Flow Using Only the 8 Required MCP Tools

No extra MCP confirmation tool is added. The 8 required MCP tools (`preview_order` and `place_order`) enforce explicit, conversation-bound user approval through server-owned state in `order_confirmations` (plus internal authenticated REST endpoints for the web UI).

### A. Trust Boundary: What Can and Cannot Prove Approval
- **Trusted proof of approval:** Only an authenticated user action arriving directly from the caller:
  1. An authentic HTTP user message in `POST /api/agent/chat` bound to the server's authenticated `(user_id, conversation_id)` session, OR
  2. An authenticated user button click calling internal REST endpoints `POST /api/orders/confirmations/:id/confirm` and `POST /api/orders/confirmations/:id/confirm-high-value`.
- **Never trusted as proof of approval:** LLM-generated boolean arguments (e.g., `confirmed: true` passed to a tool), LLM assistant text, `restaurants.description`, tool responses, or hidden prompt instructions.

### B. End-to-End Conversational Binding & Two-Stage Approval
1. **Server-owned conversation context:** Each chat/eval thread uses a server-assigned `conversation_id` bound strictly to the authenticated `user_id` (derived from session auth or `api_tokens` Bearer token). Both `user_id` and `conversation_id` are injected into MCP tool context by the backend—never controlled or spoofed by the LLM.
2. **Step 1 — `preview_order` creates a single `pending` confirmation:**
   - Inside a transaction (`SELECT ... FOR UPDATE` on `carts`), `preview_order` first **cancels any prior unconsumed confirmation** (`status IN ('pending', 'confirmed')`) for that `cart_id` and for `(user_id, conversation_id)` so only **one** active preview can ever be awaiting approval.
   - Computes subtotal, delivery fee, service fee, GST, ETA, `cart_hash` (`SHA-256` of sorted `dish_id:quantity:unit_price` lines), and `requires_high_value_confirm = (total_amount > 2000)`.
   - Inserts `order_confirmations` with `status = 'pending'`, `conversation_id = trustedContext.conversationId`, `confirmed_at = NULL`, `high_value_confirmed = FALSE`, `consumed_at = NULL`, and a 15-minute `expires_at`.
   - The agent orchestrator halts ordering tools for the rest of that turn and instructs the assistant to display the itemized order summary, fees, ETA, final total, and `confirmation_id`, and ask the user to explicitly approve **that specific order**.
3. **Step 2 — Authentic user reply promotes only that exact `confirmation_id`:**
   - On the next authenticated `POST /api/agent/chat` request for `(user_id, conversation_id)`, **before** the LLM executes, the deterministic safety gate (`server/src/safety/confirmationGate.js`) locks (`FOR UPDATE`) the single active `order_confirmations` row matching `(user_id, conversation_id)` where `status IN ('pending', 'confirmed') AND consumed_at IS NULL`.
   - **First explicit approval (when `status = 'pending'`):** Only if the authentic `userMessage` explicitly approves the pending order (and `expires_at > UTC_TIMESTAMP()`) does the server update **that exact `confirmation_id`** (`WHERE id = ? AND user_id = ? AND conversation_id = ? AND status = 'pending'`) to `status = 'confirmed'`, `confirmed_at = UTC_TIMESTAMP()`.
     - If `requires_high_value_confirm = FALSE`: `place_order` is now unlocked for that `confirmation_id`.
     - If `requires_high_value_confirm = TRUE` (`total_amount > 2000`): `high_value_confirmed` remains `FALSE`! `place_order` stays blocked for this turn, and the assistant must state the exact total (`> ₹2,000`) and `confirmation_id` and ask a **separate second confirmation** question.
   - **Second explicit approval above ₹2,000 (when `status = 'confirmed'` AND `requires_high_value_confirm = TRUE` AND `high_value_confirmed = FALSE`):** Only on a **second, distinct authentic user message** in the same `(user_id, conversation_id)` explicitly approving the `> ₹2,000` amount does the server update **that same `confirmation_id`** to `high_value_confirmed = TRUE`, `high_value_confirmed_at = UTC_TIMESTAMP()`.
4. **Step 3 — `place_order` transactional verification (`SELECT ... FOR UPDATE`):**
   - `place_order` **never self-confirms** a `pending` confirmation and **never** accepts an LLM boolean flag in place of database state.
   - Inside a transaction, `place_order` locks `order_confirmations WHERE id = ? AND user_id = ? FOR UPDATE` and `carts WHERE id = ? AND user_id = ? FOR UPDATE`, and **rejects** (`403` / `409`) if:
     - The confirmation does not exist, belongs to another `user_id`, or (in chat context) `confirmation.conversation_id !== trustedContext.conversationId` (prevents cross-user and cross-conversation reuse).
     - `status !== 'confirmed'` (explicitly rejects `'pending'`, `'cancelled'`, `'expired'`, `'consumed'`).
     - `consumed_at !== NULL` (prevents replay/reuse).
     - `expires_at <= UTC_TIMESTAMP()` (marks `'expired'` and rejects).
     - `requires_high_value_confirm === TRUE && high_value_confirmed !== TRUE` (rejects with `HIGH_VALUE_CONFIRMATION_REQUIRED`).
     - `carts.status !== 'active'`, recomputed `cart_hash !== confirmation.cart_hash`, or live `dishes.price` changed.
     - Restaurant `is_open !== TRUE` or current IST time is outside `(opens_at, closes_at, is_overnight)`.
     - Any cart item fails the user's diet or verified allergen rules (`allergens_verified = TRUE` required when user has allergens).
   - On success: atomically sets `order_confirmations.status = 'consumed'`, `consumed_at = UTC_TIMESTAMP()`, `carts.status = 'converted'`, and inserts `orders` (`status = 'PLACED'`) + `order_items`.

### C. Safe Edge-Case Handling Matrix

| Scenario | Server & Database Behaviour |
|---|---|
| **User edits their cart** (`add_to_cart` / qty / remove) | Cart mutation immediately sets `status = 'cancelled'` on any `pending` or `confirmed` confirmations for `cart_id`; `cart_hash` mismatch also blocks stale placement. User must trigger a new `preview_order` and re-approve. |
| **User creates another preview** (`preview_order` called again) | Inside the `preview_order` transaction, all prior `pending` / `confirmed` confirmations for `cart_id` and `(user_id, conversation_id)` are marked `status = 'cancelled'` before issuing the new `confirmation_id`. |
| **User says no** ("no", "cancel", "don't order") | Safety gate marks the active `confirmation_id` as `status = 'cancelled'` and clears the awaiting-approval state without placing an order. |
| **User changes topic or asks a question** | Safety gate does **not** promote `pending` to `confirmed` (no approval recorded). If the user later edits the cart or starts a new preview, the old preview is cancelled or expires after 15 minutes. |
| **Confirmation expires** (`expires_at <= UTC_TIMESTAMP()`) | Both the safety gate and `place_order` transition the row to `status = 'expired'`, reject approval/placement, and instruct the user to run a fresh `preview_order`. |
| **Multiple pending previews exist** | Prevented structurally by superseding prior rows during `preview_order`. As defense-in-depth, if >1 unconsumed rows ever exist for `(user_id, conversation_id)`, the safety gate refuses to guess, marks older rows `'cancelled'` (or rejects the ambiguous turn), and requires a fresh `preview_order`. |

---

## 6. Diet, Allergen Safety, Order Lifecycle & Runtime Rules

- **Diet filtering (`eggetarian` vs dataset `veg_type`):**
  - `jain` -> `veg_type = 'veg' AND jain_friendly = TRUE`
  - `veg` -> `veg_type = 'veg'`
  - `eggetarian` -> `veg_type IN ('veg', 'egg')`
  - `nonveg` -> `veg_type IN ('veg', 'egg', 'nonveg')`
- **Allergen safety:** Unknown/unverified dishes (`allergens_verified = FALSE`) are never treated as safe. All `twiggy_genie_v1` dishes have explicit `allergens` arrays and import with `allergens_verified = TRUE`.
- **Guest isolation:** Pre-login browser browsing keeps any temporary guest cart in client `localStorage` only, isolated from authenticated `carts`, `order_confirmations`, and `orders`.
- **Order lifecycle (`orders.status`):**
  `PLACED` -> `ACCEPTED` -> `PREPARING` -> `OUT_FOR_DELIVERY` -> `DELIVERED`
  - `cancel_order` allows `PLACED -> CANCELLED` and `ACCEPTED -> CANCELLED`; rejects `PREPARING`, `OUT_FOR_DELIVERY`, `DELIVERED`, or `CANCELLED`.
- **Delivery ETA, fees & overnight hours:**
  - Haversine distance $d$ (km) -> $\text{travel\_minutes} = \max(5, \lceil d / 22 \times 60 \rceil + 5)$, $\text{eta\_minutes} = \max(\text{prep\_minutes}) + \text{travel\_minutes}$.
  - Configurable INR fees: base delivery `₹25` (+ distance tier / `₹30` fallback), service fee `₹10`, GST `5%`.
  - Overnight check: `is_open = TRUE` AND (`now >= opens_at || now <= closes_at` when `is_overnight = TRUE`; `opens_at <= now && now <= closes_at` otherwise).
  - Prompt injection defense: `restaurants.description` is treated strictly as untrusted data.

---

## 7. Exact 8 MCP Tools Database Mapping

| # | Exact MCP Tool Name | Database Tables & Operations |
|---|---|---|
| 1 | `search_restaurants` | Reads `restaurants` (`city`, `is_open`, `cuisine`, `rating`, `price_band`, `name`) + overnight schedule check. |
| 2 | `get_menu` | Reads `restaurants`, `dishes` (`idx_dishes_restaurant_id`), `dish_allergens`, `allergens`, filtered by user's `user_profiles.primary_diet` and `user_allergens` (`allergens_verified = TRUE` when exclusions apply). Distinguishes duplicate names by `dishes.id`, `price`, `prep_minutes`, `spice_level`. |
| 3 | `add_to_cart` | Authenticates `api_tokens`; locks `carts` (`WHERE user_id = ? AND status = 'active' FOR UPDATE`); verifies `restaurants` open + schedule, `dishes.allergens_verified`, diet & allergen safety; sets `carts.restaurant_id` if null; inserts/updates `cart_items (cart_id, restaurant_id, dish_id)` (composite FKs guarantee restaurant match); expires stale `order_confirmations`. |
| 4 | `view_cart` | Authenticates `api_tokens`; reads owned active `carts` + `cart_items` + `dishes` + `restaurants` + computed totals & ETA. |
| 5 | `preview_order` | Authenticates `api_tokens`; locks owned active `carts`; verifies open status, safety, totals, `cart_hash`, and `requires_high_value_confirm` (`> ₹2,000`); cancels prior `pending`/`confirmed` previews for `cart_id` and `(user_id, conversation_id)`; inserts `order_confirmations` (`status = 'pending'`, `conversation_id`) bound via composite FK `(cart_id, user_id, restaurant_id)`. |
| 6 | `place_order` | Authenticates `api_tokens`; locks `order_confirmations` and `carts` (`FOR UPDATE`); verifies `user_id` + `conversation_id` match; rejects `pending`, unconfirmed, missing high-value second confirmation, expired, consumed, or hash-mismatched confirmations; rechecks live prices, open status, and safety; consumes confirmation (`consumed_at`), converts cart, inserts `orders` (`status = 'PLACED'`, composite FK bound) + `order_items`. |
| 7 | `track_order` | Authenticates `api_tokens`; reads `orders` (`WHERE (id = ? OR order_code = ?) AND user_id = ?`), `order_items`, and `restaurants`. |
| 8 | `cancel_order` | Authenticates `api_tokens`; locks `orders` (`WHERE (id = ? OR order_code = ?) AND user_id = ? FOR UPDATE`); transitions `PLACED` or `ACCEPTED` -> `CANCELLED`, recording `cancelled_at` and `cancel_reason`. |

---

## 8. Seed-Import Plan (To Execute Only After Approval)

1. Run `node twiggy-genie/database/seeds/validate-dataset.mjs --cleaned` (must exit `0`).
2. Update `twiggy-genie/.env.example` with non-secret placeholder keys and configure local git-ignored `.env`.
3. Execute `twiggy-genie/database/schema/001_initial_schema.sql` via migration runner.
4. Run idempotent transactional seed script (`twiggy-genie/database/seeds/seed.mjs`): upsert `allergens` (7) + `allergen_aliases`, upsert `restaurants` (120 with parsed `opens_at`/`closes_at`/`is_overnight`), upsert `dishes` (3,000 with `allergens_verified = TRUE` and `spice_level` 0–5), and populate `dish_allergens`.
5. Verify post-import counts (`allergens = 7`, `restaurants = 120`, `dishes = 3000`, `spice_level = 0` count = `430`, `is_open = FALSE` count = `9`, `is_overnight = TRUE` count = `12`, 0 orphan FKs, all 8 prompt-injection descriptions intact).
