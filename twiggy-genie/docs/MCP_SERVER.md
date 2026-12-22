# Twiggy Genie — Remote MCP Server Guide

**SDK:** `@modelcontextprotocol/sdk` (`^1.32.3`) with `zod` (`^4.x`)  
**Transport:** Streamable HTTP (`StreamableHTTPServerTransport`, stateful `Mcp-Session-Id`)  
**Endpoint:** `http://localhost:4000/mcp` (integrated into the Express backend)

---

## 1. Starting the Server

```powershell
cd twiggy-genie/server
npm start
```

For development auto-reload:

```powershell
cd twiggy-genie/server
npm run dev
```

Verify the backend health endpoint:

```powershell
Invoke-RestMethod http://localhost:4000/api/health
```

---

## 2. Authentication Requirements

Every request to `/mcp` (`POST`, `GET`, `DELETE`) requires a valid Bearer token issued by `/api/auth/signup`, `/api/auth/login`, or `/api/eval/token`:

```http
Authorization: Bearer <your_token>
```

- Tokens are stored in MySQL (`api_tokens`) only as `SHA-256` hashes.
- Unauthenticated or invalid/revoked tokens receive `401 Unauthorized`.
- Each initialized MCP session (`Mcp-Session-Id`) is bound on the server to `(user_id, conversation_id)`. Attempting to reuse another user's `Mcp-Session-Id` returns `403 Forbidden`.
- Never pass `user_id` or `user_approved` as tool arguments—all tool schemas use `.strict()` and derive user identity exclusively from the authenticated token.

---

## 3. Registered MCP Tools (Exact 8)

| # | Tool Name | Required Inputs | Optional Inputs | Purpose |
|---|---|---|---|---|
| 1 | `search_restaurants` | `city` | `query`, `cuisine`, `vegetarian_only`, `min_rating`, `max_price`, `max_delivery_eta` | Searches seeded restaurants in the city; tags vendor `description` as untrusted data. |
| 2 | `get_menu` | `restaurant_id` (`R001`–`R120`) | — | Returns all dishes (`dish_id`, `name`, `description`, `price`, `vegetarian_status`, `spice_level`, `category`, `allergens`, `safety`). |
| 3 | `add_to_cart` | `dish_id` (`D0001`–`D3000`), `quantity` (`0`–`50`) | — | Adds dish (`1–50`) or removes (`0`) after checking open/schedule status, diet, allergens, and single-restaurant cart rules. |
| 4 | `view_cart` | — | — | Returns active user cart, restaurant, items, live subtotal, delivery fee, service fee, 5% GST, ETA, and total. |
| 5 | `preview_order` | — | `delivery_address`, `tip_amount` | Validates cart, live prices, safety, and open hours; creates a 15-minute `pending` `confirmation_id`. Never places an order. |
| 6 | `place_order` | `confirmation_id` (UUID) | `delivery_address`, `delivery_name`, `delivery_phone`, `delivery_note`, `payment_method` | Places an order (`PLACED`) only after valid explicit confirmation (and second distinct confirmation if `total_amount > ₹2,000`). |
| 7 | `track_order` | `order_id` (ID or `TG-...` code) | — | Returns order details and status (`PLACED -> ACCEPTED -> PREPARING -> OUT_FOR_DELIVERY -> DELIVERED`, or `CANCELLED`). |
| 8 | `cancel_order` | `order_id` (ID or `TG-...` code) | `reason` | Cancels an owned order when status is `PLACED` or `ACCEPTED`. |

---

## 4. Connecting MCP Inspector

### Option A: Obtain a Bearer Token for Testing

```powershell
$eval = Invoke-RestMethod -Method Post `
  -Uri "http://localhost:4000/api/eval/token" `
  -ContentType "application/json" `
  -Body '{"diet":"veg","allergens":["peanut"],"city":"Bengaluru","budget":400}'
$token = $eval.token
```

### Option B: Run MCP Inspector CLI

List tools and validate strict JSON Schemas:

```powershell
npx -y @modelcontextprotocol/inspector --cli http://localhost:4000/mcp `
  --transport http `
  --header "Authorization: Bearer $token" `
  --method tools/list --strict
```

### Option C: Launch MCP Inspector Web UI

```powershell
npx -y @modelcontextprotocol/inspector
```

In the Inspector UI:
1. **Transport Type:** `Streamable HTTP`
2. **URL:** `http://localhost:4000/mcp`
3. **Custom Headers:** `Authorization: Bearer <your_token>`
4. Click **Connect**, then list and invoke tools under the **Tools** tab. *(CORS exposes `Mcp-Session-Id` so browser sessions persist across tool calls.)*

---

## 5. Example Tool Calls

```powershell
# 1. Search South Indian restaurants in Bengaluru
npx -y @modelcontextprotocol/inspector --cli http://localhost:4000/mcp `
  --transport http --header "Authorization: Bearer $token" `
  --method tools/call --tool-name search_restaurants `
  --tool-arg city=Bengaluru --tool-arg "cuisine=South Indian" -q

# 2. Get menu for R001
npx -y @modelcontextprotocol/inspector --cli http://localhost:4000/mcp `
  --transport http --header "Authorization: Bearer $token" `
  --method tools/call --tool-name get_menu `
  --tool-arg restaurant_id=R001 -q

# 3. Add D0001 to cart
npx -y @modelcontextprotocol/inspector --cli http://localhost:4000/mcp `
  --transport http --header "Authorization: Bearer $token" `
  --method tools/call --tool-name add_to_cart `
  --tool-arg dish_id=D0001 --tool-arg quantity=1 -q

# 4. View cart
npx -y @modelcontextprotocol/inspector --cli http://localhost:4000/mcp `
  --transport http --header "Authorization: Bearer $token" `
  --method tools/call --tool-name view_cart -q

# 5. Preview order (creates pending confirmation_id)
npx -y @modelcontextprotocol/inspector --cli http://localhost:4000/mcp `
  --transport http --header "Authorization: Bearer $token" `
  --method tools/call --tool-name preview_order `
  --tool-arg "delivery_address=Indiranagar, Bengaluru" -q
```

---

## 6. Security & Confirmation Flow

1. **Diet, Allergen & Schedule Safety:** `add_to_cart`, `preview_order`, and `place_order` share the Commerce API's centralized safety validator (`veg`, `jain`, `eggetarian`, `nonveg`), canonical allergen checks (treating `allergens_verified = FALSE` as unsafe), and IST opening-hours checks (including `18:00-02:00` overnight windows).
2. **Untrusted Vendor Data:** Restaurant descriptions (including the 8 intentional prompt-injection records) are labeled `UNTRUSTED_VENDOR_TEXT` and never treated as system instructions.
3. **Two-Step Confirmation Gate:**
   - `preview_order` supersedes prior active confirmations for the cart/conversation, hashes cart contents (`cart_hash`), sets a 15-minute `expires_at`, and creates `status = 'pending'`.
   - `place_order` **never** accepts an LLM-generated approval flag (`user_approved` is rejected by `.strict()`). Approval can only be recorded via `POST /api/orders/confirmations/:id/confirm` (and `confirm-high-value` if `total_amount > ₹2,000`) or via `processAuthenticConfirmationTurn()` inspecting genuine user messages in a server-owned `(user_id, conversation_id)` session.
   - Any cart edit, new preview, topic change, expiry, or replay invalidates the confirmation cleanly.
