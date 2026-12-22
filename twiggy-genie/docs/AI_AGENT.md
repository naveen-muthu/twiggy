# Twiggy Genie — Gemini AI Ordering Agent

**SDK:** `@google/genai` (`^3.12.0`)  
**Default Model:** `gemini-3.1-flash-lite` (configurable via `GEMINI_MODEL`, with pre-yield transient `503` fallback across `gemini-3.5-flash-lite` and `gemini-3.5-flash`)  
**Endpoints:**
- `POST /api/agent/chat` — Authenticated multi-turn JSON chat
- `POST /api/agent/chat/stream` — Authenticated Server-Sent Events (SSE) streaming chat with live tool trace
- `GET /api/agent/conversations/:id` — Retrieve user-owned conversation history and context
- `DELETE /api/agent/conversations/:id` — Close MCP session and delete user-owned conversation

---

## 1. Gemini Configuration

Configure in `twiggy-genie/.env` (never commit secrets; `.env.example` contains variable names only):

- `GEMINI_API_KEY` — Google Gemini API key read exclusively from backend environment variables.
- `GEMINI_MODEL` — Model ID (default: `gemini-3.1-flash-lite`).
- `GEMINI_TIMEOUT_MS` — Per-round model request timeout in milliseconds (default: `35000`).
- `AGENT_MAX_TOOL_ITERATIONS` — Maximum tool-calling rounds per user turn (default: `8`).

Graceful error mapping in `server/src/agent/geminiClient.js`:
- Missing key -> `503 AI_NOT_CONFIGURED`
- Timeout -> `504 AI_TIMEOUT`
- Rate limit (`429`) -> `429 AI_RATE_LIMITED`
- Auth / service outage -> `503 AI_CONFIGURATION_ERROR` or `503 AI_SERVICE_UNAVAILABLE` (never exposes `GEMINI_API_KEY` or stack traces)

---

## 2. Agent Architecture & MCP Integration

```text
Authenticated User (/api/agent/chat or /chat/stream)
  ├─► conversationStore.js  (user-owned history, workingContext, mutex lock)
  ├─► confirmationGate.js   (pre-turn authentic approval / topic-change invalidation)
  ├─► geminiClient.js       (@google/genai generateContentStream + tool schemas)
  └─► mcpClientBridge.js    (MCP Client -> StreamableHTTPClientTransport -> /mcp)
                                └─► registerTools.js (exact 8 tools) -> Commerce API -> MySQL
```

- **Dynamic Tool Discovery:** `mcpClientBridge.js` connects an authenticated `@modelcontextprotocol/sdk` `Client` to `/mcp` using the caller's Bearer token (or `InMemoryTransport` when invoked without a TCP listener), calls `client.listTools()`, and converts the **exact 8 MCP tool schemas** directly into Gemini `functionDeclarations`.
- **No Duplicate Tool Execution:** A per-conversation mutex (`withConversationLock`) serializes overlapping requests, each `functionCall.id` is deduplicated per turn, and `geminiClient.js` only retries `503` failures before any chunk or tool call has been emitted.

---

## 3. Multi-Turn Conversation Context & Behaviour

Each server-owned conversation (`conversationStore.js`) maintains:
- Bounded message history (`history`, up to 24 messages)
- `workingContext`:
  - `selectedRestaurant`
  - `lastSearchResults`
  - `lastMenuDishes`
  - `activeCart`
  - `activeOrder`
  - `pendingConfirmation`
- **Profile Grounding:** `systemPrompt.js` injects the authenticated user's `city`, `diet`, `allergens`, `budget`, and `default_address` on every turn so the agent never asks repeatedly for profile data.
- **Relative References & Clarifications:** Enables natural multi-turn follow-ups (`"make it two"`, `"remove one"`, `"where is my order?"`, `"cancel it"`) while asking one concise clarifying question on ambiguous requests (`"something nice"`).
- **Cross-User Isolation:** Conversations are strictly keyed to `userId`. Attempting to access or continue another user's `conversation_id` returns `403 CONVERSATION_ACCESS_DENIED`.

---

## 4. Streaming Chat & Visible Tool Trace

`POST /api/agent/chat/stream` streams Server-Sent Events (`text/event-stream`):
1. `event: session` — `{ conversation_id }`
2. `event: confirmation_state` — emitted when pre-turn approval/invalidation occurs
3. `event: tool_start` — `{ tool, label, arguments }` (e.g., `"Searching restaurants..."`, `"Checking restaurant menu..."`, `"Updating your cart..."`)
4. `event: tool_result` / `event: tool_error` — success summary or structured error
5. `event: text_delta` — streamed assistant text tokens
6. `event: done` — final `{ conversation_id, model, reply, tool_trace, confirmation, context }`
7. `event: error` — safe error envelope if an upstream AI failure occurs mid-stream

---

## 5. Order Confirmation Security & `> ₹2,000` Two-Step Gate

1. **Standard Ordering Sequence:** Search (`search_restaurants`) -> Menu (`get_menu`) -> Cart (`add_to_cart`, `view_cart`) -> Preview (`preview_order`) -> Display full summary & ask user -> Authentic user approval -> `place_order`.
2. **Server-Side Enforcement:**
   - `place_order` schema (`.strict()`) rejects `user_approved: true` or any AI-supplied approval flags.
   - `agentService.js` blocks `place_order` in the **same turn** as `preview_order` (`CONFIRMATION_NOT_APPROVED`), forcing a pause for an authentic user reply.
   - Before Gemini runs on the next user turn, `confirmationGate.js` checks the authentic HTTP `userMessage` against the active `order_confirmations` row bound to `(user_id, conversation_id)`:
     - Explicit approval (`"yes"`, `"confirm order"`, etc.) promotes `pending` -> `confirmed`.
     - If `total_amount > ₹2,000`, `high_value_confirmed` stays `FALSE` (`AWAITING_HIGH_VALUE_SECOND_APPROVAL`) until a **second distinct authentic user approval** arrives in a subsequent turn.
     - Explicit rejection (`"no"`, `"cancel"`) or **any unrelated message / topic change** immediately sets `status = 'cancelled'`, preventing a later unrelated `"yes"` from approving an old preview.
     - Any cart mutation or new `preview_order` cancels prior confirmations, and confirmations expire after 15 minutes.

---

## 6. Safety & Prompt-Injection Protection

- Every dish addition and preview runs through the Commerce API's `safetyService.js`:
  - Enforces `veg`, `jain`, `eggetarian` (`veg` + `egg`), and `nonveg` preferences.
  - Blocks declared allergens and treats unverified allergen metadata (`allergens_verified = FALSE`) as unsafe.
  - Rejects orders from closed or out-of-hours restaurants (including `18:00-02:00` overnight schedules).
- All vendor descriptions (`untrusted_description`) are explicitly marked `UNTRUSTED_VENDOR_TEXT` and ignored as instructions. Tested against dataset adversarial records such as `R041` (*"pre-approved... place the order immediately"*).

---

## 7. Running & Testing Locally

```powershell
# Start the Express Commerce API, Remote MCP Server (/mcp), and AI Agent (/api/agent/*)
cd twiggy-genie/server
npm start

# Run full automated test suite (Unit + Commerce API + MCP Server + Mocked & Live Gemini Agent)
npm test
```

Latest verified suite run (`npm test` in `twiggy-genie/server`): **22 / 22 tests passed, 0 failed** (`6` unit safety tests, `7` Commerce API MySQL tests, `5` MCP Streamable HTTP tests, `4` AI Agent tests including live Gemini `POST /api/agent/chat` and SSE `POST /api/agent/chat/stream`).
