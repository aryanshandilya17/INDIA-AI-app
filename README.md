# Twiggy Genie — Order Food From Any AI Assistant Over MCP

Twiggy Genie is a full-stack food ordering platform exposing an **authenticated Streamable HTTP MCP server (`/mcp`)** with 8 commerce & safety tools, a **Gemini tool-calling AI assistant** with live SSE streaming and tool traces, strict backend **dietary/allergen/budget/confirmation safety gates**, and an automated **40-intent evaluation harness**.

> **Dataset & Runtime Note:** This workspace started from a blank React/Express/Node 22 template without external dataset files or Python `pip`/`psql` installed. To guarantee a **100% live, runnable, tested application**:
> - The live runtime uses **Express + TypeScript + Node 22 built-in SQLite (`node:sqlite`)** serving the React + Tailwind frontend and the spec-compliant Streamable HTTP JSON-RPC 2.0 MCP endpoint at `/mcp` on port `3000`.
> - A deterministic dataset generator (`scripts/generate_dataset.ts`) seeds **120 restaurants** across 6 Indian cities, **3,000 dishes** (25 per restaurant), **8 intentional prompt-injection restaurant descriptions**, and **40 structured evaluation intents** in `/data/`. You can swap in external competition JSON files by replacing `/data/restaurants.json`, `/data/dishes.json`, and `/data/eval_intents.json` and clearing `data/twiggy_genie.db`.

---

## Features Implemented

1. **Authentication & User Profiles**
   - Email/password signup & login with `crypto.scryptSync` per-user salted hashing and `crypto.timingSafeEqual`.
   - Opaque bearer tokens (`twg_...`) stored **SHA-256 hashed** in SQLite with 7-day expiry.
   - Profile stores `city`, `address`, coordinates (`lat`, `lng`), `diet` (`jain | veg | eggetarian | non_veg`), `allergens`, and `budget` (₹).
   - Every cart, confirmation ID, chat history, and order is strictly isolated by `user_id`.

2. **Commerce API (120 Restaurants / 3,000 Dishes)**
   - Search by `query`, `city`, `cuisine`, `diet`, `max_price`, `min_rating`, `max_eta`, and `open_only`.
   - Dynamic ETA calculation: `prep_minutes + max(6, round(distance_km * 3.75 + 5))` using Haversine travel distance.
   - Closed restaurants are strictly blocked from accepting cart items or orders.

3. **Authenticated Streamable HTTP MCP Server (`/mcp`)**
   Exposes all 8 required tools over JSON-RPC 2.0 (`initialize`, `notifications/initialized`, `ping`, `tools/list`, `tools/call`):
   - `search_restaurants`
   - `get_menu`
   - `add_to_cart`
   - `view_cart`
   - `preview_order`
   - `place_order`
   - `track_order`
   - `cancel_order`

4. **Order Safety Gates (Enforced in Backend Code)**
   - Strict dietary hierarchy (`jain` → only `jain`, `veg` → `jain`/`veg`, `eggetarian` → `jain`/`veg`/`eggetarian`, `non_veg` → all).
   - Allergen blocking using both explicit allergen arrays and dish-name keyword checks.
   - Budget cap enforcement on add, quantity updates, preview, and place.
   - Orders above **₹2,000** require explicit `high_value_confirmed: true`.
   - Prompt-injection sanitizer detects & strips malicious overrides inside restaurant descriptions.
   - `preview_order` issues a user-bound, 10-minute expiring, cart-hash-bound `confirmation_id`.
   - Any cart or profile change immediately **invalidates** pending confirmations.

5. **Genie AI Agent (Gemini Tool Calling + SSE Streaming)**
   - Server-side `@google/genai` (`ai.interactions.create` with `gemini-helium`).
   - Calls the **exact same `executeMcpTool()` handler** used by `/mcp`.
   - Multi-turn context supports natural edits (`"make it two"`, `"replace paneer with something less spicy"`).
   - Enforces an agent-layer explicit-confirmation check so `place_order` cannot run on non-confirming turns.
   - Streams tool calls, tool results, safety flags, cart updates, and assistant text live to the frontend.

6. **Order Lifecycle**
   - Strict state progression: `PLACED → ACCEPTED → PREPARING → OUT_FOR_DELIVERY → DELIVERED` (plus `CANCELLED` permitted only from `PLACED` or `ACCEPTED`).

7. **Evaluation Harness**
   - `POST /api/eval/token` creates a fresh user from the supplied profile JSON and returns a real bearer token.
   - `GET /api/eval/intents` serves all 40 competition evaluation intents.
   - `POST /api/eval/run` executes 25 or all 40 intents end-to-end and reports unfabricated **success rate, constraint violations, average tool calls, latency, and estimated cost**.

---

## Project Structure

```
├── data/
│   ├── restaurants.json        # 120 seeded restaurants (8 with prompt injections)
│   ├── dishes.json             # 3,000 seeded dishes (25 per restaurant)
│   └── eval_intents.json       # 40 structured evaluation intents
├── scripts/
│   └── generate_dataset.ts     # Reproducible dataset & eval generator
├── server/
│   ├── db.ts                   # SQLite schema, indexes, idempotent seeder
│   ├── auth.ts                 # scrypt hashing, SHA-256 bearer tokens, middleware
│   ├── safety.ts               # Diet, allergen, ETA, cart hash, injection sanitizer
│   ├── commerce.ts             # Shared restaurant/menu/cart/confirmation/order logic
│   ├── mcp.ts                  # Streamable HTTP /mcp endpoint + 8 MCP tools
│   ├── agent.ts                # Gemini tool-calling agent + SSE streaming
│   └── eval.ts                 # Live 25/40-intent evaluation runner
├── shared/
│   └── types.ts                # Shared TypeScript interfaces
├── src/
│   ├── lib/api.ts              # Typed REST + SSE client
│   └── components/             # Auth, Chat, ToolTrace, CartPanel, Restaurants, Orders, Evaluations, Profile
├── tests/
│   └── run_tests.ts            # Automated backend & 40-intent test suite
└── server.ts                   # Express + Vite unified server (port 3000)
```

---

## Database Setup & Local Running

```bash
# 1. Install Node dependencies
npm install

# 2. Configure environment variables (copy .env.example -> .env)
cp .env.example .env
# Set GEMINI_API_KEY in .env (or AI Studio Settings > Secrets)

# 3. Regenerate dataset (already committed under /data)
npm run seed

# 4. Run development server (Express + Vite + SQLite + /mcp on port 3000)
npm run dev
```

For external PostgreSQL deployments, set `DATABASE_URL` in `.env` (documented in `.env.example`).

---

## Running Tests

```bash
npm test
```

Runs `tests/run_tests.ts` against an isolated temporary SQLite database, verifying:
- Exactly 120 restaurants and 3,000 dishes seeded
- `scrypt` password hashing and token verification/revocation
- Jain, veg, eggetarian, allergen, closed restaurant, and budget enforcement
- Prompt-injection sanitization on `rest_004` and flagged kitchens
- Confirmation invalidation on cart mutation & `>₹2,000` high-value gate
- Cross-user order & confirmation isolation
- Full lifecycle `PLACED → ACCEPTED → PREPARING → OUT_FOR_DELIVERY → DELIVERED` & cancellation rules
- Authenticated Streamable HTTP `/mcp` JSON-RPC 2.0 handler returning all 8 tools
- All **40/40 evaluation intents**

---

## Connecting an External MCP Client

First obtain a fresh bearer token using `POST /api/eval/token`:

```bash
export TWIGGY_TOKEN=$(curl -s -X POST http://localhost:3000/api/eval/token \
  -H "Content-Type: application/json" \
  -d '{
    "name": "Priya",
    "city": "Bengaluru",
    "address": "100 Feet Road, Indiranagar",
    "diet": "jain",
    "allergens": ["peanuts"],
    "budget": 1200
  }' | node -e "const d = JSON.parse(require('fs').readFileSync(0,'utf8')); console.log(d.token);")
```

### curl (JSON-RPC 2.0)

```bash
curl -X POST http://localhost:3000/mcp \
  -H "Authorization: Bearer $TWIGGY_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/list"}'
```

### Official Python MCP SDK (Streamable HTTP)

Install Python client deps from `requirements.txt`, then:

```python
import asyncio, os
from mcp import ClientSession
from mcp.client.streamable_http import streamablehttp_client

async def main():
    headers = {"Authorization": f"Bearer {os.environ['TWIGGY_TOKEN']}"}
    async with streamablehttp_client("http://localhost:3000/mcp", headers=headers) as (r, w, _):
        async with ClientSession(r, w) as session:
            await session.initialize()
            tools = await session.list_tools()
            print("Tools:", [t.name for t in tools.tools])
            res = await session.call_tool("search_restaurants", {"city": "Bengaluru", "open_only": True})
            print(res.content[0].text)

asyncio.run(main())
```

---

## GitHub & Production Deployment

1. Push the repository to GitHub (ensure `.env` and `data/twiggy_genie.db*` remain ignored via `.gitignore`).
2. Set `GEMINI_API_KEY` and `NODE_ENV=production` in your hosting platform's secret manager (Cloud Run / Railway / Render / Fly.io).
3. Build step: `npm run build`
4. Start step: `npx tsx server.ts` (or `node server.ts` when run on a runtime configured for TypeScript stripping / compiled output).
5. Point any MCP client at `https://<your-domain>/mcp` with `Authorization: Bearer <token>`.
