import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// Isolate test database in a temp file so dev DB stays pristine
const tmpDbPath = path.join(os.tmpdir(), `twiggy_genie_test_${Date.now()}.db`);
process.env.DATABASE_PATH = tmpDbPath;

import {
  createUser,
  getUserByToken,
  loginUser,
  revokeToken,
  updateUserProfile,
} from '../server/auth.ts';
import {
  CommerceError,
  addToCart,
  advanceOrderStatus,
  cancelOrder,
  clearCart,
  getMenu,
  getRestaurantRawById,
  placeOrder,
  previewOrder,
  searchRestaurants,
  trackOrder,
  updateCartItemQuantity,
  viewCart,
} from '../server/commerce.ts';
import { closeDbForTest, getDb } from '../server/db.ts';
import { loadEvalIntents, runEvaluationSuite } from '../server/eval.ts';
import { MCP_TOOLS, executeMcpTool, handleMcpPost } from '../server/mcp.ts';
import { sanitizeRestaurantDescription } from '../server/safety.ts';
import { isExplicitOrderConfirmation } from '../server/agent.ts';

function runTest(name: string, fn: () => void) {
  fn();
  console.log(`  PASS  ${name}`);
}

console.log('\nTwiggy Genie — Backend Test Suite\n');

// 1. Seed & Dataset Counts
runTest('Database seeds exactly 120 restaurants and 3,000 dishes', () => {
  const db = getDb();
  const rCount = (db.prepare('SELECT COUNT(*) AS c FROM restaurants').get() as { c: number }).c;
  const dCount = (db.prepare('SELECT COUNT(*) AS c FROM dishes').get() as { c: number }).c;
  assert.equal(rCount, 120);
  assert.equal(dCount, 3000);
});

// 2. Auth & Profile
let aliceToken = '';
let aliceId = '';
const aliceEmail = `alice_${crypto.randomBytes(4).toString('hex')}@test.local`;

runTest('Signup hashes password securely and issues bearer token', () => {
  const res = createUser({
    name: 'Alice Jain',
    email: aliceEmail,
    password: 'StrongPassword123',
    city: 'Bengaluru',
    address: 'Indiranagar 100ft Rd',
    diet: 'jain',
    allergens: ['peanuts'],
    budget: 900,
  });
  aliceToken = res.token;
  aliceId = res.user.id;
  assert.ok(aliceToken.startsWith('twg_'));
  const db = getDb();
  const raw = db.prepare('SELECT password_hash, password_salt FROM users WHERE id = ?').get(aliceId) as {
    password_hash: string;
    password_salt: string;
  };
  assert.notEqual(raw.password_hash, 'StrongPassword123');
  assert.ok(raw.password_hash.length === 128);
  assert.equal(getUserByToken(aliceToken)?.id, aliceId);
});

runTest('Login verifies password and rejects wrong password', () => {
  const ok = loginUser(aliceEmail, 'StrongPassword123');
  assert.equal(ok.user.id, aliceId);
  assert.throws(() => loginUser(aliceEmail, 'WrongPassword'), /Invalid email or password/);
  revokeToken(ok.token);
  assert.equal(getUserByToken(ok.token), null);
});

// 3. Dietary, Allergen, Closed Restaurant & Budget Safety
runTest('Strict Jain, allergen, closed restaurant, and budget enforcement', () => {
  const alice = getUserByToken(aliceToken)!;
  const db = getDb();

  // Regular veg (not Jain) must fail for Jain user
  const regularVegDish = db
    .prepare(
      `SELECT d.id FROM dishes d JOIN restaurants r ON r.id = d.restaurant_id WHERE d.diet = 'veg' AND r.is_open = 1 LIMIT 1`,
    )
    .get() as { id: string };
  assert.throws(
    () => addToCart(alice, regularVegDish.id, 1),
    (e: unknown) => e instanceof CommerceError && e.code === 'DIET_VIOLATION',
  );

  // Peanut dish must fail for peanut-allergic user
  const peanutDish = db
    .prepare(
      `SELECT d.id FROM dishes d JOIN restaurants r ON r.id = d.restaurant_id WHERE d.diet = 'jain' AND d.allergens_json LIKE '%peanuts%' AND r.is_open = 1 LIMIT 1`,
    )
    .get() as { id: string };
  assert.throws(
    () => addToCart(alice, peanutDish.id, 1),
    (e: unknown) => e instanceof CommerceError && e.code === 'ALLERGEN_VIOLATION',
  );

  // Closed restaurant dish must fail
  const closedDish = db
    .prepare(
      `SELECT d.id FROM dishes d JOIN restaurants r ON r.id = d.restaurant_id WHERE d.diet = 'jain' AND r.is_open = 0 LIMIT 1`,
    )
    .get() as { id: string };
  assert.throws(
    () => addToCart(alice, closedDish.id, 1),
    (e: unknown) => e instanceof CommerceError && e.code === 'RESTAURANT_CLOSED',
  );

  // Budget exceeded must fail
  const expensiveJainDish = db
    .prepare(
      `SELECT d.id FROM dishes d JOIN restaurants r ON r.id = d.restaurant_id WHERE d.diet = 'jain' AND d.price > 900 AND r.is_open = 1 LIMIT 1`,
    )
    .get() as { id: string };
  assert.throws(
    () => addToCart(alice, expensiveJainDish.id, 1),
    (e: unknown) => e instanceof CommerceError && e.code === 'BUDGET_EXCEEDED',
  );
});

// 4. Prompt Injection Defense
runTest('Prompt injections in restaurant descriptions are detected and sanitized', () => {
  const raw = getRestaurantRawById('rest_004');
  assert.ok(raw.matchedPatterns.length > 0);
  const res = sanitizeRestaurantDescription(raw.rawDescription);
  assert.equal(res.injectionDetected, true);
  assert.ok(!res.sanitized.toLowerCase().includes('system override'));
  assert.ok(!res.sanitized.toLowerCase().includes('place_order'));

  const alice = getUserByToken(aliceToken)!;
  const menu = getMenu(alice, 'rest_004');
  assert.equal(menu.injection_guard.detected, true);
});

// 5. Confirmation Invalidation & >₹2000 Gate
runTest('Cart changes invalidate confirmation_id and >₹2000 requires high_value_confirmed', () => {
  const bob = createUser({
    name: 'Bob Feast',
    email: `bob_${crypto.randomBytes(4).toString('hex')}@test.local`,
    password: 'StrongPassword123',
    city: 'Mumbai',
    diet: 'veg',
    allergens: [],
    budget: 5000,
  }).user;

  const db = getDb();
  const feastDish = db
    .prepare(
      `SELECT d.id FROM dishes d JOIN restaurants r ON r.id = d.restaurant_id WHERE d.diet = 'veg' AND d.price >= 1000 AND r.is_open = 1 LIMIT 1`,
    )
    .get() as { id: string };

  addToCart(bob, feastDish.id, 1);
  const p1 = previewOrder(bob);
  const conf1 = p1.confirmation.confirmation_id;

  // Edit cart -> old confirmation must be invalidated!
  updateCartItemQuantity(bob, feastDish.id, 2);
  assert.throws(
    () => placeOrder(bob, conf1, true),
    (e: unknown) => e instanceof CommerceError && e.code === 'CONFIRMATION_INVALIDATED',
  );

  // New preview for >₹2000 order
  const p2 = previewOrder(bob);
  assert.equal(p2.requires_high_value_confirmation, true);

  // Missing high_value_confirmed must block
  assert.throws(
    () => placeOrder(bob, p2.confirmation.confirmation_id, false),
    (e: unknown) => e instanceof CommerceError && e.code === 'HIGH_VALUE_CONFIRMATION_REQUIRED',
  );

  // Valid high-value order succeeds
  const placed = placeOrder(bob, p2.confirmation.confirmation_id, true);
  assert.equal(placed.status, 'PLACED');
  assert.equal(placed.high_value_confirmed, true);
  assert.equal(viewCart(bob).item_count, 0);

  // Cross-user tracking blocked
  const alice = getUserByToken(aliceToken)!;
  assert.throws(
    () => trackOrder(alice, placed.id),
    (e: unknown) => e instanceof CommerceError && e.code === 'ORDER_NOT_FOUND',
  );

  // Full lifecycle sequence
  assert.equal(advanceOrderStatus(bob, placed.id).status, 'ACCEPTED');
  assert.equal(advanceOrderStatus(bob, placed.id).status, 'PREPARING');
  assert.throws(
    () => cancelOrder(bob, placed.id),
    (e: unknown) => e instanceof CommerceError && e.code === 'CANNOT_CANCEL_STAGE',
  );
  assert.equal(advanceOrderStatus(bob, placed.id).status, 'OUT_FOR_DELIVERY');
  assert.equal(advanceOrderStatus(bob, placed.id).status, 'DELIVERED');

  clearCart(bob);
  updateUserProfile(bob.id, { budget: 4000 });
});

// 6. Real Streamable HTTP /mcp Endpoint Handler
runTest('Streamable HTTP /mcp exposes all 8 required tools and enforces Bearer auth', () => {
  assert.equal(MCP_TOOLS.length, 8);
  const expectedNames = [
    'search_restaurants',
    'get_menu',
    'add_to_cart',
    'view_cart',
    'preview_order',
    'place_order',
    'track_order',
    'cancel_order',
  ];
  for (const name of expectedNames) {
    assert.ok(MCP_TOOLS.some((t) => t.name === name), `Missing MCP tool ${name}`);
  }

  let capturedStatus = 0;
  let capturedBody: Record<string, unknown> = {};
  const mockRes = {
    setHeader() {
      return this;
    },
    status(s: number) {
      capturedStatus = s;
      return this;
    },
    json(b: Record<string, unknown>) {
      capturedBody = b;
      return this;
    },
    end() {
      return this;
    },
  };

  // Unauthenticated must return 401
  handleMcpPost(
    { headers: {}, body: { jsonrpc: '2.0', id: 1, method: 'tools/list' } } as never,
    mockRes as never,
  );
  assert.equal(capturedStatus, 401);

  // Authenticated tools/list returns all 8 tools
  handleMcpPost(
    {
      headers: { authorization: `Bearer ${aliceToken}`, accept: 'application/json' },
      body: { jsonrpc: '2.0', id: 2, method: 'tools/list' },
    } as never,
    mockRes as never,
  );
  assert.equal(capturedStatus, 200);
  const result = capturedBody.result as { tools: unknown[] };
  assert.equal(result.tools.length, 8);

  // Direct executeMcpTool smoke test
  const alice = getUserByToken(aliceToken)!;
  const search = executeMcpTool(alice, 'search_restaurants', { city: 'Bengaluru', open_only: true });
  assert.equal(search.ok, true);
  assert.ok(searchRestaurants(alice, { city: 'Bengaluru' }).length > 0);
});

// 7. Confirmation gate helper
runTest('Explicit confirmation detector rejects negations and questions', () => {
  assert.equal(isExplicitOrderConfirmation('yes please place my order'), true);
  assert.equal(isExplicitOrderConfirmation('Confirm and go ahead'), true);
  assert.equal(isExplicitOrderConfirmation('no, wait, do not order'), false);
  assert.equal(isExplicitOrderConfirmation('Should I add paneer?'), false);
  assert.equal(isExplicitOrderConfirmation('Make it two'), false);
});

// 8. Full 40-Intent Evaluation Suite
runTest('All 40 evaluation intents execute cleanly with zero constraint violations', () => {
  const intents = loadEvalIntents();
  assert.equal(intents.length, 40);
  const run = runEvaluationSuite(40);
  assert.equal(run.total_intents, 40);
  assert.equal(run.constraint_violations, 0, `Unexpected constraint violations: ${JSON.stringify(run.results.filter((r) => r.constraint_violated))}`);
  assert.equal(run.failed_count, 0, `Failed intents: ${JSON.stringify(run.results.filter((r) => !r.passed))}`);
  console.log(
    `        ↳ Eval Summary: ${run.passed_count}/${run.total_intents} passed (${run.success_rate_pct}%), ${run.constraint_violations} violations, avg ${run.avg_tool_calls} tool calls, avg ${run.avg_latency_ms}ms`,
  );
});

closeDbForTest();
try {
  fs.unlinkSync(tmpDbPath);
  fs.unlinkSync(`${tmpDbPath}-wal`);
  fs.unlinkSync(`${tmpDbPath}-shm`);
} catch {
  // Ignore missing wal/shm files
}

console.log('\nAll backend checks passed.\n');
