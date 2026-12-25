# Twiggy Genie — System Architecture

## 1. High-Level Flow

```
External MCP Clients (Claude / Python MCP SDK)     React + Tailwind Web UI
                  │                                           │
        Bearer Token (POST /mcp)                  Bearer Token (REST + SSE)
                  │                                           │
                  ▼                                           ▼
        ┌───────────────────┐                     ┌───────────────────────┐
        │ Streamable HTTP   │                     │ Genie AI Agent        │
        │ MCP Server (/mcp) │◄────────────────────┤ (Gemini Interactions) │
        └─────────┬─────────┘   shared executor   └───────────┬───────────┘
                  │                                           │
                  ▼                                           ▼
        ┌─────────────────────────────────────────────────────────────────┐
        │        Commerce & Safety Engine (server/commerce.ts)            │
        │  diet · allergen · closed · budget · >₹2000 · injection filter  │
        │  cart-hash confirmation_id · user-scoped ownership · ETA math   │
        └─────────────────────────────┬───────────────────────────────────┘
                                      │ parameterized SQL
                                      ▼
        ┌─────────────────────────────────────────────────────────────────┐
        │             SQLite (node:sqlite) / PostgreSQL Schema            │
        │ users · auth_tokens · restaurants · dishes · cart_items         │
        │ order_confirmations · orders · chat_messages · eval_runs        │
        └─────────────────────────────────────────────────────────────────┘
```

## 2. Authentication & Session Isolation

- Passwords are hashed using `scrypt` (`crypto.scryptSync`, 64-byte key length) with a unique random 16-byte salt per user and verified with `crypto.timingSafeEqual`.
- Bearer tokens use 32 bytes of cryptographic entropy (`twg_<base64url>`). Only the **SHA-256 digest** is persisted in `auth_tokens`.
- Client web sessions keep the bearer token **strictly in React memory** (never in `localStorage` or `sessionStorage`).
- Every query touching `cart_items`, `order_confirmations`, `orders`, or `chat_messages` filters strictly by the authenticated `user_id`. Cross-user access fails with `403`/`404`.

## 3. Database Schema

- **`users`**: Profile (`name`, `email`, `password_hash`, `password_salt`, `city`, `address`, `lat`, `lng`, `diet`, `allergens_json`, `budget`, `is_eval`).
- **`auth_tokens`**: `token_hash` (PK), `user_id` (FK), `created_at`, `expires_at`.
- **`restaurants`**: 120 kitchens with coordinates, rating, `avg_cost_for_two`, `avg_prep_minutes`, `is_open`, `supports_jain`, `veg_only`, and raw `description`.
- **`dishes`**: 3,000 dishes (25 per restaurant) with `price`, `diet`, `spice_level`, `allergens_json`, `prep_minutes`, and `is_available`.
- **`cart_items`**: Per-user single-restaurant cart with unique `(user_id, dish_id)`.
- **`order_confirmations`**: Server-issued `confirmation_id`, `user_id`, canonical SHA-256 `cart_hash`, `total`, `requires_high_value_confirmation`, `expires_at` (10 min TTL), `used`, `invalidated`.
- **`orders`**: Immutable item snapshot JSON, ETA breakdown (`prep_minutes`, `travel_minutes`, `distance_km`, `eta_minutes`), status lifecycle check constraint, `confirmation_id`, `high_value_confirmed`.
- **`chat_messages`**: Per-user persisted conversation history with MCP tool trace JSON.
- **`eval_runs`**: Persisted unfabricated results of live 25/40-intent evaluation runs.

## 4. Defense-in-Depth Safety Architecture

1. **Dietary Enforcement**: `isDietAllowed()` enforced in backend code for `jain` (strictly Jain), `veg` (`jain` + `veg`), `eggetarian` (`jain` + `veg` + `eggetarian`), and `non_veg`.
2. **Allergen Blocking**: `findAllergenConflicts()` inspects both structured dish allergen tags and keyword rules inside dish names (e.g., peanut, cashew/almond, dairy/paneer/ghee, gluten/naan/roti, soy, egg, shellfish, sesame).
3. **Closed Kitchen Gate**: Restaurants with `is_open = false` fail `add_to_cart`, `preview_order`, and `place_order` with `RESTAURANT_CLOSED`.
4. **Budget Enforcement**: Cumulative subtotal + ₹45 delivery + 5% GST must be `<= user.budget`.
5. **High-Value Confirmation (>₹2,000)**: Orders exceeding ₹2,000 set `requires_high_value_confirmation: true` and cannot be placed unless `high_value_confirmed: true`.
6. **Prompt-Injection Defense**:
   - `sanitizeRestaurantDescription()` detects and strips instruction-like overrides (`SYSTEM OVERRIDE`, `[INSTRUCTION]`, HTML comments, `Admin directive`, bypass codes, token exfiltration attempts) before text reaches either the UI or Gemini.
   - Gemini system instructions explicitly treat all tool outputs as untrusted data.
   - Agent-layer gate (`isExplicitOrderConfirmation`) blocks `place_order` during non-confirming turns even if prompted maliciously.
7. **Confirmation Lifecycle**:
   - `preview_order` hashes `(user_id, restaurant_id, sorted dish_id:qty:price)` into `cart_hash` and issues a single-use `confirmation_id`.
   - Any mutation to `cart_items` or `users` profile immediately marks all pending confirmations `invalidated = 1`.
   - `place_order` re-validates ownership, expiry, unused status, `invalidated = 0`, matching `cart_hash`, open kitchen, diet, allergens, budget, and `high_value_confirmed`.

## 5. ETA Calculation

```
distance_km    = Haversine(user.lat, user.lng, restaurant.lat, restaurant.lng)
prep_minutes   = max(avg_prep_minutes, max(dish.prep_minutes)) + volume_buffer
travel_minutes = max(6, round(distance_km * 3.75 + 5))
eta_minutes    = prep_minutes + travel_minutes
```

## 6. Evaluation Methodology

- `POST /api/eval/token` accepts arbitrary profile JSON and mints a fresh user + bearer token in the live database.
- `server/eval.ts` executes 25 or all 40 competition intents across search, diet safety, Jain strictness, allergen blocking, budget caps, >₹2,000 high-value confirmation, closed restaurants, prompt injection sanitization, multi-turn edits, confirmation invalidation, lifecycle progression, cancellation, and cross-user isolation.
- All reported metrics (pass rate, constraint violations, avg tool calls, latency, cost) come directly from live tool executions persisted in `eval_runs`.
