# Twiggy Genie

AI-powered food ordering web application built with React + Vite + Tailwind CSS, Node.js + Express, MySQL 8.0, a Remote Streamable HTTP Model Context Protocol (MCP) server, and the Google Gemini AI Agent.

## Project Structure

- `database/` — Dataset validator, staged cleaned seed data (`120` restaurants, `3,000` dishes, `40` intents), MySQL 8.0 schema (`001_initial_schema.sql`, `002_delivery_tracking.sql`), migration runners, and idempotent seed script.
- `server/` — Express Commerce API, centralized safety & health advisory checks, confirmation gate, OSRM delivery routing & live GPS tracking endpoints, Remote MCP Server (`/mcp`), Gemini AI Agent (`/api/agent/*`), and `27` automated unit/E2E tests.
- `web/` — Responsive React + Vite + Tailwind CSS website featuring whole-screen visual AI ordering, OpenStreetMap + Leaflet + OSRM delivery tracking map, and `204` verified HD food & drink photos across all `3,000` dishes.
- `docs/` — Dataset audit report, database schema/import plan, MCP server guide, and AI agent guide.
- `evals/` — Evaluation intents and reports directory.

---

## Environment Variables

1. Copy `.env.example` to `.env`:
   ```powershell
   Copy-Item twiggy-genie/.env.example twiggy-genie/.env
   ```
2. Configure `twiggy-genie/.env` locally (never commit `.env`):
   - `PORT` — Backend server port (default `4000`)
   - `NODE_ENV` — `development` / `production`
   - `DB_HOST`, `DB_PORT`, `DB_NAME`, `DB_USER`, `DB_PASSWORD` — MySQL 8.0 connection details
   - `TOKEN_TTL_HOURS` — Bearer token lifetime in hours (default `24`)
   - `GEMINI_API_KEY` — Google Gemini API key (backend-only, never exposed to browser)
   - `GEMINI_MODEL` — Gemini model ID (default `gemini-3.1-flash-lite`)
   - `GEMINI_TIMEOUT_MS` — Per-round Gemini timeout in milliseconds (default `35000`)
   - Optional OSRM/Nominatim overrides: `OSRM_BASE_URL`, `NOMINATIM_BASE_URL`, `ROUTING_TIMEOUT_MS`
   - Optional frontend override (`web/.env`): `VITE_API_BASE_URL` (leave unset in dev to use Vite's `/api` proxy to `http://127.0.0.1:4000`).

---

## Database Setup & Validation

```powershell
# Validate staged dataset
node twiggy-genie/database/seeds/validate-dataset.mjs --cleaned

# Install MySQL driver, create 15 tables (core + delivery GPS tracking), and seed 120 restaurants + 3,000 dishes
cd twiggy-genie/database
npm install
npm run migrate
node migrations/002_apply_delivery_tracking.mjs
npm run seed
```

---

## Backend Setup (Commerce API + MCP Server + AI Agent)

```powershell
cd twiggy-genie/server
npm install
npm start
```

- **Commerce API Base:** `http://localhost:4000/api`
- **AI Agent Endpoints:** `POST /api/agent/chat` and `POST /api/agent/chat/stream` (SSE)
- **Remote MCP Endpoint:** `http://localhost:4000/mcp` (Streamable HTTP, Bearer Auth)
- **Health Check:** `GET http://localhost:4000/api/health`

---

## Frontend Setup (React + Vite)

```powershell
cd twiggy-genie/web
npm install
npm run dev
```

- **Frontend URL:** `http://localhost:5173/` (proxies `/api/*` to `http://127.0.0.1:4000`)
- **Production Build:** `npm run build`

---

## Application Routes (9 Screens)

| # | Route | Screen | Access |
|---|---|---|---|
| 1 | `/login` | Member Login | Public |
| 2 | `/signup` | Member Registration | Public |
| 3 | `/dashboard` | AI Genie Dashboard & Live Chat | Protected |
| 4 | `/restaurants` | Restaurant Search & Filters | Protected |
| 5 | `/restaurants/:id` | Restaurant Menu & Safety Guards | Protected |
| 6 | `/cart` | Shopping Cart | Protected |
| 7 | `/checkout` | Order Preview & Two-Step Checkout | Protected |
| 8 | `/tracking` | Order Tracking & Cancellation | Protected |
| 9 | `/profile` | Profile, Diet, Allergens & Settings | Protected |

---

## Key Application Flows

- **Authentication Flow:** Signup (`POST /api/auth/signup`) hashes passwords with `scrypt`, Login (`POST /api/auth/login`) returns a Bearer token stored in `sessionStorage` (or `localStorage` only if "Remember me" is checked; passwords are never stored), protected routes verify `/api/auth/me`, and `401` or Sign out clears all auth, profile, cart, and chat state.
- **AI Chat Flow:** Dashboard submits messages to `POST /api/agent/chat/stream`, rendering SSE events (`session`, `confirmation_state`, `tool_start`, `tool_result`, `tool_error`, `text_delta`, `done`, `error`), maintaining server-assigned `conversation_id`, and auto-refreshing the live cart when cart/order tools complete.
- **Cart & Checkout Flow:** Adding dishes enforces restaurant open/overnight status, user diet (`veg`, `jain`, `eggetarian`, `nonveg`), canonical allergens, and single-restaurant cart rules. Checkout requires generating a live backend preview (`POST /api/orders/preview`), explicit confirmation (`POST /api/orders/confirmations/:id/confirm`), a second distinct confirmation above `₹2,000` (`confirm-high-value`), and final transactional placement (`POST /api/orders`).

---

## Running Automated Tests

```powershell
# Run all backend, MCP, AI agent, and full-stack E2E tests
cd twiggy-genie/server
npm test

# Build frontend bundle
cd twiggy-genie/web
npm run build
```

---

## Known Limitations

- The official dataset does not include dish photographs; `web/src/services/dishImages.js` maps all `3,000` dishes across `204` verified HD local dish/drink photos under `web/public/images/dishes/`.
- Live delivery-partner GPS tracking persists real coordinates sent to `POST /api/orders/:id/location` (including browser Geolocation as an explicit test GPS source); automatic courier tracking in production requires an external delivery-partner app posting GPS updates, and the UI clearly displays when live GPS is not connected rather than simulating movement.
- Agent chat transcripts are stored in-memory on the backend per server process (while users, profiles, carts, confirmations, orders, and delivery GPS locations persist in MySQL).

## Documentation

- [ARCHITECTURE.md](ARCHITECTURE.md)
- [docs/AI_AGENT.md](docs/AI_AGENT.md)
- [docs/MCP_SERVER.md](docs/MCP_SERVER.md)
- [docs/DATASET_AUDIT_REPORT.md](docs/DATASET_AUDIT_REPORT.md)
- [docs/DATABASE_SCHEMA_AND_IMPORT_PLAN.md](docs/DATABASE_SCHEMA_AND_IMPORT_PLAN.md)
