# Twiggy Genie — System Architecture

Twiggy Genie is an AI-powered food ordering platform built for the AccioJob / India AI Engineer Challenge.

## High-Level Architecture

```mermaid
flowchart LR
  User["User / Web Frontend / MCP Client"] -->|"REST JSON + Bearer Auth"| Express["Express Backend (/api/*)"]
  User -->|"Chat & SSE Stream + Bearer Auth"| Agent["Gemini AI Agent (/api/agent/*)"]
  User -->|"Streamable HTTP + Bearer Auth"| McpEndpoint["Remote MCP Endpoint (/mcp)"]
  Agent -->|"MCP Client + Confirmation Gate"| McpEndpoint
  Express --> Safety["Safety & Confirmation Gate"]
  McpEndpoint --> McpTools["8 Registered MCP Tools"]
  McpTools --> Services["Commerce Services (Restaurants, Menu, Cart, Orders)"]
  Express --> Services
  Services --> Safety
  Services --> MySQL[("MySQL 8.0 (twiggy_genie)")]
```

## Layers & Responsibilities

1. **Database (`database/`):**
   - MySQL 8.0 schema (`database/schema/001_initial_schema.sql` + `002_delivery_tracking.sql`) with 15 normalized InnoDB tables (`users`, `api_tokens`, `user_profiles`, `allergens`, `allergen_aliases`, `user_allergens`, `restaurants`, `dishes`, `dish_allergens`, `carts`, `cart_items`, `order_confirmations`, `orders`, `order_items`, `order_delivery_locations`).
   - Preserves official dataset IDs (`R001`–`R120`, `D0001`–`D3000`), `spice_level` `0..5`, duplicate dish names, and all 8 adversarial prompt-injection test descriptions.
   - Enforces user ownership and single-restaurant cart integrity via composite foreign keys and `SELECT ... FOR UPDATE` transactions.

2. **Commerce API & Safety Core (`server/src/commerce/`, `server/src/safety/`):**
   - Bearer-token authentication (`api_tokens` storing `SHA-256` hashes) for standard users (`/api/auth/*`) and ephemeral evaluation users (`/api/eval/token`).
   - Centralized diet (`veg`, `jain`, `eggetarian`, `nonveg`), allergen alias resolution (`allergen_aliases`), conservative unverified-allergen rejection, and untrusted vendor description labeling (`UNTRUSTED_VENDOR_TEXT`).
   - Server-calculated Haversine ETA, configurable INR fees/GST, and IST opening-hours checks (supporting overnight `18:00-02:00` schedules).
   - Confirmation security gate requiring authentic approval bound to `(user_id, cart_id, conversation_id, cart_hash)` with 15-minute expiry, topic-change invalidation, and a second distinct approval above `₹2,000`.
   - Order lifecycle state machine (`PLACED -> ACCEPTED -> PREPARING -> OUT_FOR_DELIVERY -> DELIVERED`, plus `CANCELLED` from `PLACED`/`ACCEPTED`).

3. **Remote MCP Server (`server/src/mcp/`):**
   - Built with `@modelcontextprotocol/sdk` (`McpServer` + `StreamableHTTPServerTransport`) mounted at `/mcp` inside the Express backend.
   - Exposes exactly eight strict-schema tools (`search_restaurants`, `get_menu`, `add_to_cart`, `view_cart`, `preview_order`, `place_order`, `track_order`, `cancel_order`) reusing the Commerce API services and authentication layer.

4. **Gemini AI Agent (`server/src/agent/`):**
   - Uses `@google/genai` (`gemini-3.1-flash-lite` default, configurable via `GEMINI_MODEL`) connected to the `/mcp` server through a persistent per-conversation MCP client (`mcpClientBridge.js`).
   - Supports multi-turn context, SSE streaming (`/api/agent/chat/stream`), visible tool traces, pre-turn authentic approval & topic-change invalidation (`confirmationGate.js`), and prompt-injection protection.

5. **Frontend (`web/`):**
   - React 19 + Vite + Tailwind CSS v4 + React Leaflet application connecting all 9 routes (`/login`, `/signup`, `/dashboard`, `/restaurants`, `/restaurants/:id`, `/cart`, `/checkout`, `/tracking`, `/profile`) with a whole-screen visual Gemini AI workspace, interactive OSRM/OpenStreetMap delivery map, health condition advisories, and `204` verified HD dish & drink photos.
