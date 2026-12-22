# Twiggy Genie

AI-powered food ordering application built with React + Vite + Tailwind CSS, Node.js + Express, MySQL 8.0, and a Remote Streamable HTTP Model Context Protocol (MCP) server.

## Project Structure

- `database/` — Dataset validator, staged cleaned seed data, MySQL 8.0 schema (`001_initial_schema.sql`), migration runner, and idempotent seed script.
- `server/` — Express Commerce API, centralized safety & confirmation gate, Remote MCP Server (`/mcp`), and automated unit/integration tests.
- `web/` — React + Vite + Tailwind CSS frontend application.
- `docs/` — Dataset audit report, database schema/import plan, and MCP server guide (`docs/MCP_SERVER.md`).
- `evals/` — Evaluation intents and reports directory.

## Environment Setup

1. Copy `.env.example` to `.env`:
   ```powershell
   Copy-Item twiggy-genie/.env.example twiggy-genie/.env
   ```
2. Set your local MySQL credentials (`DB_USER`, `DB_PASSWORD`) and optional `GEMINI_API_KEY` in `twiggy-genie/.env`. Never commit `.env`.

## Database Setup & Validation

```powershell
# Validate staged dataset
node twiggy-genie/database/seeds/validate-dataset.mjs --cleaned

# Create MySQL schema (14 tables) and seed 120 restaurants + 3,000 dishes
cd twiggy-genie/database
npm install
npm run migrate
npm run seed
```

## Commerce API & Remote MCP Server

```powershell
cd twiggy-genie/server
npm install
npm start
```

- **Commerce API Base:** `http://localhost:4000/api`
- **AI Agent Endpoints:** `POST http://localhost:4000/api/agent/chat` and `POST http://localhost:4000/api/agent/chat/stream` (SSE)
- **Health Check:** `GET http://localhost:4000/api/health`
- **Remote MCP Endpoint (Streamable HTTP):** `http://localhost:4000/mcp` (requires `Authorization: Bearer <token>`)

### Testing with MCP Inspector

See [docs/MCP_SERVER.md](docs/MCP_SERVER.md) for full details, tool inputs, and example calls:

```powershell
# List all 8 tools and validate strict schemas
npx -y @modelcontextprotocol/inspector --cli http://localhost:4000/mcp `
  --transport http `
  --header "Authorization: Bearer <token>" `
  --method tools/list --strict
```

### Run All Backend & MCP Tests

```powershell
cd twiggy-genie/server
npm test
```

## Documentation

- [ARCHITECTURE.md](ARCHITECTURE.md)
- [docs/AI_AGENT.md](docs/AI_AGENT.md)
- [docs/MCP_SERVER.md](docs/MCP_SERVER.md)
- [docs/DATASET_AUDIT_REPORT.md](docs/DATASET_AUDIT_REPORT.md)
- [docs/DATABASE_SCHEMA_AND_IMPORT_PLAN.md](docs/DATABASE_SCHEMA_AND_IMPORT_PLAN.md)
