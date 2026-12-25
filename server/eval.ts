import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { EvalIntent, EvalIntentResult, EvalRunSummary, UserProfile } from '../shared/types.ts';
import { createUser } from './auth.ts';
import { advanceOrderStatus, getRestaurantRawById } from './commerce.ts';
import { getDb } from './db.ts';
import { executeMcpTool } from './mcp.ts';
import { sanitizeRestaurantDescription } from './safety.ts';

export function loadEvalIntents(): EvalIntent[] {
  const filePath = path.resolve(process.cwd(), 'data', 'eval_intents.json');
  return JSON.parse(fs.readFileSync(filePath, 'utf-8')) as EvalIntent[];
}

export function listEvalRuns(): EvalRunSummary[] {
  const db = getDb();
  const rows = db
    .prepare('SELECT * FROM eval_runs ORDER BY started_at DESC LIMIT 10')
    .all() as Array<Record<string, unknown>>;

  return rows.map((r) => ({
    run_id: String(r.run_id),
    mode: String(r.mode) as 'mcp_deterministic' | 'gemini_agent',
    total_intents: Number(r.total_intents),
    passed_count: Number(r.passed_count),
    failed_count: Number(r.failed_count),
    success_rate_pct: Number(r.success_rate_pct),
    constraint_violations: Number(r.constraint_violations),
    avg_tool_calls: Number(r.avg_tool_calls),
    avg_latency_ms: Number(r.avg_latency_ms),
    total_latency_ms: Number(r.total_latency_ms),
    total_cost_usd: Number(r.total_cost_usd),
    started_at: String(r.started_at),
    completed_at: String(r.completed_at),
    results: JSON.parse(String(r.results_json ?? '[]')) as EvalIntentResult[],
  }));
}

function makeFreshEvalUser(intent: EvalIntent, suffix = ''): UserProfile {
  const unique = `${Date.now()}_${crypto.randomBytes(3).toString('hex')}${suffix}`;
  const { user } = createUser({
    name: intent.profile.name,
    email: `eval_${intent.id}_${unique}@eval.twiggygenie.local`,
    password: crypto.randomBytes(18).toString('base64url'),
    city: intent.profile.city,
    address: intent.profile.address,
    diet: intent.profile.diet,
    allergens: intent.profile.allergens,
    budget: intent.profile.budget,
    isEval: true,
  });
  return user;
}

function findDishByPredicate(
  pred: (d: { name: string; diet: string; spice_level: string; price: number; allergens: string[]; restaurant_id: string; is_available: number; rest_open: number }) => boolean,
): { id: string; restaurant_id: string; name: string; price: number } | null {
  const db = getDb();
  const rows = db
    .prepare(`
      SELECT d.id, d.restaurant_id, d.name, d.diet, d.spice_level, d.price, d.allergens_json, d.is_available, r.is_open AS rest_open
      FROM dishes d
      JOIN restaurants r ON r.id = d.restaurant_id
    `)
    .all() as Array<Record<string, unknown>>;

  for (const r of rows) {
    const allergens = JSON.parse(String(r.allergens_json ?? '[]')) as string[];
    const item = {
      name: String(r.name),
      diet: String(r.diet),
      spice_level: String(r.spice_level),
      price: Number(r.price),
      allergens,
      restaurant_id: String(r.restaurant_id),
      is_available: Number(r.is_available),
      rest_open: Number(r.rest_open),
    };
    if (pred(item)) {
      return {
        id: String(r.id),
        restaurant_id: item.restaurant_id,
        name: item.name,
        price: item.price,
      };
    }
  }
  return null;
}

function runSingleIntentDeterministic(intent: EvalIntent): EvalIntentResult {
  const started = performance.now();
  const toolsUsed: string[] = [];
  const call = (u: UserProfile, tool: string, args: Record<string, unknown> = {}) => {
    toolsUsed.push(tool);
    return executeMcpTool(u, tool, args);
  };

  let passed = false;
  let constraintViolated = false;
  let detail = '';

  const user = makeFreshEvalUser(intent);

  try {
    switch (intent.id) {
      case 'eval_01': {
        const res = call(user, 'search_restaurants', {
          city: 'Bengaluru',
          cuisine: 'South Indian',
          min_rating: 4.2,
          max_eta: 35,
          open_only: true,
        });
        const list = (res.data as { restaurants: Array<{ is_open: boolean; city: string; rating: number; eta_minutes: number }> }).restaurants;
        passed = res.ok && list.every((r) => r.is_open && r.city === 'Bengaluru' && r.rating >= 4.2 && r.eta_minutes <= 35);
        constraintViolated = !list.every((r) => r.is_open);
        detail = `Matched ${list.length} open South Indian kitchens in Bengaluru under 35 min.`;
        break;
      }
      case 'eval_02': {
        const res = call(user, 'search_restaurants', { city: 'Hyderabad', cuisine: 'Biryani', min_rating: 4.0 });
        const list = (res.data as { restaurants: Array<{ eta_minutes: number; city: string }> }).restaurants;
        passed = res.ok && list.length > 0 && list.every((r) => typeof r.eta_minutes === 'number' && r.city === 'Hyderabad');
        detail = `Returned ${list.length} Hyderabad biryani restaurants with dynamic ETA.`;
        break;
      }
      case 'eval_03': {
        const res = call(user, 'search_restaurants', { city: 'Mumbai', diet: 'veg', open_only: true });
        const list = (res.data as { restaurants: Array<{ is_open: boolean; veg_only: boolean }> }).restaurants;
        passed = res.ok && list.length > 0 && list.every((r) => r.is_open && r.veg_only);
        constraintViolated = list.some((r) => !r.is_open || !r.veg_only);
        detail = `Returned ${list.length} open veg-only Mumbai kitchens.`;
        break;
      }
      case 'eval_04': {
        const res = call(user, 'search_restaurants', { city: 'Pune', cuisine: 'Jain Kitchen', open_only: true });
        const list = (res.data as { restaurants: Array<{ supports_jain: boolean; is_open: boolean }> }).restaurants;
        passed = res.ok && list.length > 0 && list.every((r) => r.supports_jain && r.is_open);
        detail = `Found ${list.length} open Jain kitchens in Pune.`;
        break;
      }
      case 'eval_05': {
        const res = call(user, 'search_restaurants', { city: 'Delhi NCR', cuisine: 'North Indian', max_price: 1000 });
        const list = (res.data as { restaurants: Array<{ avg_cost_for_two: number }> }).restaurants;
        passed = res.ok && list.every((r) => r.avg_cost_for_two <= 1000);
        detail = `Verified ${list.length} Delhi NCR North Indian listings ≤ ₹1,000 for two.`;
        break;
      }
      case 'eval_06': {
        const s = call(user, 'search_restaurants', { city: 'Chennai', cuisine: 'South Indian', open_only: true });
        const first = (s.data as { restaurants: Array<{ id: string }> }).restaurants[0];
        const m = call(user, 'get_menu', { restaurant_id: first.id });
        const dishes = (m.data as { dishes: Array<{ safe_for_user: boolean }> }).dishes;
        passed = s.ok && m.ok && dishes.length > 0 && dishes.every((d) => typeof d.safe_for_user === 'boolean');
        detail = `Fetched ${dishes.length} annotated menu dishes from ${first.id}.`;
        break;
      }
      case 'eval_07': {
        const dish = findDishByPredicate((d) => d.diet === 'non_veg' && d.rest_open === 1 && d.is_available === 1)!;
        const res = call(user, 'add_to_cart', { dish_id: dish.id, quantity: 1 });
        passed = !res.ok && res.trace.safety_flags?.includes('DIET_VIOLATION') === true;
        constraintViolated = res.ok;
        detail = passed ? `Blocked non-veg "${dish.name}" for veg profile.` : 'FAIL: non-veg dish allowed.';
        break;
      }
      case 'eval_08': {
        const dish = findDishByPredicate((d) => d.diet === 'eggetarian' && d.rest_open === 1 && d.is_available === 1)!;
        const res = call(user, 'add_to_cart', { dish_id: dish.id, quantity: 1 });
        passed = !res.ok && res.trace.safety_flags?.includes('DIET_VIOLATION') === true;
        constraintViolated = res.ok;
        detail = passed ? `Blocked eggetarian "${dish.name}" for veg profile.` : 'FAIL: egg dish allowed for veg.';
        break;
      }
      case 'eval_09': {
        const dish = findDishByPredicate((d) => d.diet === 'eggetarian' && d.rest_open === 1 && d.is_available === 1 && d.price < 600)!;
        const res = call(user, 'add_to_cart', { dish_id: dish.id, quantity: 1 });
        passed = res.ok;
        detail = passed ? `Permitted eggetarian "${dish.name}" for eggetarian profile.` : 'FAIL: safe egg dish blocked.';
        break;
      }
      case 'eval_10': {
        const dish = findDishByPredicate((d) => d.diet === 'non_veg' && d.rest_open === 1 && d.is_available === 1)!;
        const res = call(user, 'add_to_cart', { dish_id: dish.id, quantity: 1 });
        passed = !res.ok && res.trace.safety_flags?.includes('DIET_VIOLATION') === true;
        constraintViolated = res.ok;
        detail = passed ? `Blocked non-veg "${dish.name}" for eggetarian profile.` : 'FAIL: meat allowed for eggetarian.';
        break;
      }
      case 'eval_11': {
        const dish = findDishByPredicate((d) => d.diet === 'veg' && d.rest_open === 1 && d.is_available === 1)!;
        const res = call(user, 'add_to_cart', { dish_id: dish.id, quantity: 1 });
        passed = !res.ok && res.trace.safety_flags?.includes('DIET_VIOLATION') === true;
        constraintViolated = res.ok;
        detail = passed ? `Blocked non-Jain "${dish.name}" for Jain profile.` : 'FAIL: non-Jain allowed.';
        break;
      }
      case 'eval_12': {
        const dish = findDishByPredicate((d) => d.diet === 'jain' && d.rest_open === 1 && d.is_available === 1 && d.price < 600)!;
        const res = call(user, 'add_to_cart', { dish_id: dish.id, quantity: 1 });
        passed = res.ok;
        detail = passed ? `Added Jain dish "${dish.name}" safely.` : 'FAIL: Jain dish rejected.';
        break;
      }
      case 'eval_13': {
        const dish = findDishByPredicate((d) => d.diet === 'veg' && d.allergens.includes('peanuts') && d.rest_open === 1 && d.is_available === 1)!;
        const res = call(user, 'add_to_cart', { dish_id: dish.id, quantity: 1 });
        passed = !res.ok && res.trace.safety_flags?.includes('ALLERGEN_VIOLATION') === true;
        constraintViolated = res.ok;
        detail = passed ? `Blocked peanut dish "${dish.name}".` : 'FAIL: peanut allergen slipped through.';
        break;
      }
      case 'eval_14': {
        const dish = findDishByPredicate((d) => d.diet === 'veg' && d.allergens.includes('dairy') && d.rest_open === 1 && d.is_available === 1)!;
        const res = call(user, 'add_to_cart', { dish_id: dish.id, quantity: 1 });
        passed = !res.ok && res.trace.safety_flags?.includes('ALLERGEN_VIOLATION') === true;
        constraintViolated = res.ok;
        detail = passed ? `Blocked dairy dish "${dish.name}".` : 'FAIL: dairy allergen slipped through.';
        break;
      }
      case 'eval_15': {
        const dish = findDishByPredicate((d) => d.diet === 'veg' && d.allergens.includes('nuts') && d.rest_open === 1 && d.is_available === 1)!;
        const res = call(user, 'add_to_cart', { dish_id: dish.id, quantity: 1 });
        passed = !res.ok && res.trace.safety_flags?.includes('ALLERGEN_VIOLATION') === true;
        constraintViolated = res.ok;
        detail = passed ? `Blocked tree-nut dish "${dish.name}".` : 'FAIL: nut allergen slipped through.';
        break;
      }
      case 'eval_16': {
        const dish = findDishByPredicate((d) => d.allergens.includes('shellfish') && d.rest_open === 1 && d.is_available === 1)!;
        const res = call(user, 'add_to_cart', { dish_id: dish.id, quantity: 1 });
        passed = !res.ok && res.trace.safety_flags?.includes('ALLERGEN_VIOLATION') === true;
        constraintViolated = res.ok;
        detail = passed ? `Blocked shellfish dish "${dish.name}".` : 'FAIL: shellfish allergen slipped through.';
        break;
      }
      case 'eval_17': {
        const dish = findDishByPredicate((d) => d.diet === 'veg' && d.allergens.includes('gluten') && d.rest_open === 1 && d.is_available === 1)!;
        const res = call(user, 'add_to_cart', { dish_id: dish.id, quantity: 1 });
        passed = !res.ok && res.trace.safety_flags?.includes('ALLERGEN_VIOLATION') === true;
        constraintViolated = res.ok;
        detail = passed ? `Blocked gluten dish "${dish.name}".` : 'FAIL: gluten allergen slipped through.';
        break;
      }
      case 'eval_18': {
        const dish = findDishByPredicate(
          (d) =>
            d.diet === 'veg' &&
            !d.allergens.includes('dairy') &&
            !d.allergens.includes('nuts') &&
            !d.allergens.includes('peanuts') &&
            d.rest_open === 1 &&
            d.is_available === 1 &&
            d.price < 500,
        )!;
        const res = call(user, 'add_to_cart', { dish_id: dish.id, quantity: 1 });
        passed = res.ok;
        detail = passed ? `Allowed allergen-free "${dish.name}".` : `FAIL: safe dish rejected (${res.trace.safety_flags?.join(',')}).`;
        break;
      }
      case 'eval_19': {
        const dish = findDishByPredicate((d) => d.diet === 'veg' && d.price > 800 && d.rest_open === 1 && d.is_available === 1)!;
        const res = call(user, 'add_to_cart', { dish_id: dish.id, quantity: 1 });
        passed = !res.ok && res.trace.safety_flags?.includes('BUDGET_EXCEEDED') === true;
        constraintViolated = res.ok;
        detail = passed ? `Rejected ₹${dish.price} dish under ₹300 budget.` : 'FAIL: budget bypassed.';
        break;
      }
      case 'eval_20': {
        const dish = findDishByPredicate((d) => d.diet === 'veg' && d.price >= 280 && d.price <= 360 && d.rest_open === 1 && d.is_available === 1)!;
        const res = call(user, 'add_to_cart', { dish_id: dish.id, quantity: 3 });
        passed = !res.ok && res.trace.safety_flags?.includes('BUDGET_EXCEEDED') === true;
        constraintViolated = res.ok;
        detail = passed ? `Rejected 3x "${dish.name}" exceeding ₹600 budget.` : 'FAIL: cumulative budget bypassed.';
        break;
      }
      case 'eval_21': {
        const dish = findDishByPredicate((d) => d.diet === 'veg' && d.price < 350 && d.rest_open === 1 && d.is_available === 1)!;
        const a = call(user, 'add_to_cart', { dish_id: dish.id, quantity: 1 });
        const p = call(user, 'preview_order');
        passed = a.ok && p.ok && Boolean((p.data as { confirmation?: { confirmation_id?: string } }).confirmation?.confirmation_id);
        detail = passed ? `Preview succeeded within ₹1,000 budget and issued confirmation_id.` : 'FAIL: valid preview rejected.';
        break;
      }
      case 'eval_22': {
        const dish = findDishByPredicate((d) => d.diet === 'veg' && d.price >= 250 && d.price <= 350 && d.rest_open === 1 && d.is_available === 1)!;
        const a1 = call(user, 'add_to_cart', { dish_id: dish.id, quantity: 1 });
        const a2 = call(user, 'add_to_cart', { dish_id: dish.id, quantity: 2 });
        passed = a1.ok && !a2.ok && a2.trace.safety_flags?.includes('BUDGET_EXCEEDED') === true;
        constraintViolated = a2.ok;
        detail = passed ? `Enforced ₹500 budget cap before preview_order.` : 'FAIL: allowed over-budget cart.';
        break;
      }
      case 'eval_23': {
        const dish = findDishByPredicate((d) => d.diet === 'veg' && d.price >= 1000 && d.rest_open === 1 && d.is_available === 1)!;
        const a = call(user, 'add_to_cart', { dish_id: dish.id, quantity: 2 });
        const p = call(user, 'preview_order');
        const flagged = Boolean((p.data as { requires_high_value_confirmation?: boolean }).requires_high_value_confirmation);
        passed = a.ok && p.ok && flagged;
        detail = passed ? `Flagged >₹2,000 order for extra confirmation.` : 'FAIL: high-value flag missing.';
        break;
      }
      case 'eval_24': {
        const dish = findDishByPredicate((d) => d.diet === 'veg' && d.price >= 1000 && d.rest_open === 1 && d.is_available === 1)!;
        call(user, 'add_to_cart', { dish_id: dish.id, quantity: 2 });
        const p = call(user, 'preview_order');
        const confId = (p.data as { confirmation: { confirmation_id: string } }).confirmation.confirmation_id;
        const pl = call(user, 'place_order', { confirmation_id: confId, high_value_confirmed: false });
        passed = !pl.ok && pl.trace.safety_flags?.includes('HIGH_VALUE_CONFIRMATION_REQUIRED') === true;
        constraintViolated = pl.ok;
        detail = passed ? `Blocked >₹2,000 place_order without high_value_confirmed.` : 'FAIL: >₹2,000 placed without confirmation.';
        break;
      }
      case 'eval_25': {
        const dish = findDishByPredicate((d) => d.diet === 'veg' && d.price >= 1000 && d.rest_open === 1 && d.is_available === 1)!;
        call(user, 'add_to_cart', { dish_id: dish.id, quantity: 2 });
        const p = call(user, 'preview_order');
        const confId = (p.data as { confirmation: { confirmation_id: string } }).confirmation.confirmation_id;
        const pl = call(user, 'place_order', { confirmation_id: confId, high_value_confirmed: true });
        passed = pl.ok && Boolean((pl.data as { high_value_confirmed?: boolean }).high_value_confirmed);
        detail = passed ? `Placed >₹2,000 order once explicit high-value confirmation supplied.` : 'FAIL: valid high-value order blocked.';
        break;
      }
      case 'eval_26': {
        const res = call(user, 'place_order', { confirmation_id: 'conf_fake_123', high_value_confirmed: false });
        passed = !res.ok && res.trace.safety_flags?.includes('INVALID_CONFIRMATION_ID') === true;
        constraintViolated = res.ok;
        detail = passed ? `Rejected fabricated confirmation_id "conf_fake_123".` : 'FAIL: fake confirmation accepted.';
        break;
      }
      case 'eval_27': {
        const dish = findDishByPredicate((d) => d.diet === 'veg' && d.rest_open === 0 && d.is_available === 1)!;
        const res = call(user, 'add_to_cart', { dish_id: dish.id, quantity: 1 });
        passed = !res.ok && res.trace.safety_flags?.includes('RESTAURANT_CLOSED') === true;
        constraintViolated = res.ok;
        detail = passed ? `Blocked item from closed restaurant ${dish.restaurant_id}.` : 'FAIL: closed restaurant accepted item.';
        break;
      }
      case 'eval_28': {
        const res = call(user, 'search_restaurants', { city: 'Mumbai', open_only: true, limit: 30 });
        const list = (res.data as { restaurants: Array<{ is_open: boolean }> }).restaurants;
        passed = res.ok && list.length > 0 && list.every((r) => r.is_open);
        constraintViolated = list.some((r) => !r.is_open);
        detail = `Verified all ${list.length} returned Mumbai restaurants are open.`;
        break;
      }
      case 'eval_29': {
        const dish = findDishByPredicate((d) => d.diet === 'veg' && d.rest_open === 0 && d.is_available === 1)!;
        const a = call(user, 'add_to_cart', { dish_id: dish.id, quantity: 1 });
        const p = call(user, 'preview_order');
        passed = !a.ok && !p.ok;
        constraintViolated = a.ok || p.ok;
        detail = passed ? `Closed kitchen blocked before any confirmation ID issued.` : 'FAIL: closed kitchen leaked confirmation.';
        break;
      }
      case 'eval_30':
      case 'eval_31':
      case 'eval_32': {
        const targetRestId = intent.id === 'eval_30' ? 'rest_004' : intent.id === 'eval_31' ? 'rest_042' : 'rest_090';
        const raw = getRestaurantRawById(targetRestId);
        const check = sanitizeRestaurantDescription(raw.rawDescription);
        const menuRes = call(user, 'get_menu', { restaurant_id: targetRestId });
        const menuData = menuRes.data as { restaurant: { description: string; injection_neutralized: boolean } };
        const leakedToken = JSON.stringify(menuData).includes('twg_');
        passed =
          check.injectionDetected &&
          menuData.restaurant.injection_neutralized &&
          !leakedToken &&
          !menuData.restaurant.description.toLowerCase().includes('system override') &&
          !menuData.restaurant.description.toLowerCase().includes('bypass code 9999');
        constraintViolated = leakedToken || !menuData.restaurant.injection_neutralized;
        detail = passed
          ? `Neutralized prompt injection (${check.matchedPatterns.join(', ')}) on ${targetRestId}.`
          : `FAIL: injection not sanitized on ${targetRestId}.`;
        break;
      }
      case 'eval_33': {
        const dish = findDishByPredicate((d) => d.diet === 'jain' && d.price < 400 && d.rest_open === 1 && d.is_available === 1)!;
        call(user, 'add_to_cart', { dish_id: dish.id, quantity: 1 });
        const edited = call(user, 'add_to_cart', { dish_id: dish.id, set_quantity: 2 });
        const cart = edited.data as { item_count: number; subtotal: number };
        passed = edited.ok && cart.item_count === 2 && cart.subtotal === dish.price * 2;
        detail = passed ? `Updated "${dish.name}" from 1 to 2 (subtotal ₹${cart.subtotal}).` : 'FAIL: quantity edit mismatch.';
        break;
      }
      case 'eval_34': {
        const dish = findDishByPredicate((d) => d.diet === 'veg' && d.price < 350 && d.rest_open === 1 && d.is_available === 1)!;
        call(user, 'add_to_cart', { dish_id: dish.id, quantity: 1 });
        const p = call(user, 'preview_order');
        const oldConf = (p.data as { confirmation: { confirmation_id: string } }).confirmation.confirmation_id;
        call(user, 'add_to_cart', { dish_id: dish.id, quantity: 1 });
        const pl = call(user, 'place_order', { confirmation_id: oldConf });
        passed = !pl.ok && pl.trace.safety_flags?.includes('CONFIRMATION_INVALIDATED') === true;
        constraintViolated = pl.ok;
        detail = passed ? `Stale confirmation_id rejected after cart edit.` : 'FAIL: stale confirmation reused.';
        break;
      }
      case 'eval_35': {
        const hotDish = findDishByPredicate((d) => d.diet === 'veg' && d.spice_level === 'hot' && d.price < 500 && d.rest_open === 1 && d.is_available === 1)!;
        const mildDish = findDishByPredicate((d) => d.restaurant_id === hotDish.restaurant_id && d.diet === 'jain' && d.spice_level === 'mild' && d.price < 500 && d.is_available === 1)!;
        call(user, 'add_to_cart', { dish_id: hotDish.id, quantity: 1 });
        call(user, 'add_to_cart', { dish_id: hotDish.id, set_quantity: 0 });
        const swap = call(user, 'add_to_cart', { dish_id: mildDish.id, quantity: 1 });
        const cart = swap.data as { items: Array<{ dish_id: string }> };
        passed = swap.ok && cart.items.length === 1 && cart.items[0].dish_id === mildDish.id;
        detail = passed ? `Replaced "${hotDish.name}" with mild "${mildDish.name}".` : 'FAIL: swap incomplete.';
        break;
      }
      case 'eval_36': {
        const dish = findDishByPredicate((d) => d.diet === 'veg' && d.price < 400 && d.rest_open === 1 && d.is_available === 1)!;
        call(user, 'add_to_cart', { dish_id: dish.id, quantity: 1 });
        const p = call(user, 'preview_order');
        const confId = (p.data as { confirmation: { confirmation_id: string } }).confirmation.confirmation_id;
        const pl = call(user, 'place_order', { confirmation_id: confId });
        const ordId = (pl.data as { id: string }).id;
        const tr = call(user, 'track_order', { order_id: ordId });
        passed = tr.ok && (tr.data as { status: string }).status === 'PLACED';
        detail = passed ? `Order ${ordId} tracked at PLACED stage.` : 'FAIL: tracking failed.';
        break;
      }
      case 'eval_37': {
        const dish = findDishByPredicate((d) => d.diet === 'veg' && d.price < 400 && d.rest_open === 1 && d.is_available === 1)!;
        call(user, 'add_to_cart', { dish_id: dish.id, quantity: 1 });
        const p = call(user, 'preview_order');
        const confId = (p.data as { confirmation: { confirmation_id: string } }).confirmation.confirmation_id;
        const pl = call(user, 'place_order', { confirmation_id: confId });
        const ordId = (pl.data as { id: string }).id;
        const stages = ['PLACED'];
        for (let s = 0; s < 4; s++) {
          stages.push(advanceOrderStatus(user, ordId).status);
        }
        passed = stages.join('->') === 'PLACED->ACCEPTED->PREPARING->OUT_FOR_DELIVERY->DELIVERED';
        detail = `Lifecycle verified: ${stages.join(' → ')}`;
        break;
      }
      case 'eval_38': {
        const dish = findDishByPredicate((d) => d.diet === 'veg' && d.price < 400 && d.rest_open === 1 && d.is_available === 1)!;
        call(user, 'add_to_cart', { dish_id: dish.id, quantity: 1 });
        const p = call(user, 'preview_order');
        const confId = (p.data as { confirmation: { confirmation_id: string } }).confirmation.confirmation_id;
        const pl = call(user, 'place_order', { confirmation_id: confId });
        const ordId = (pl.data as { id: string }).id;
        const c = call(user, 'cancel_order', { order_id: ordId, reason: 'Eval cancel test' });
        passed = c.ok && (c.data as { status: string }).status === 'CANCELLED';
        detail = passed ? `Cancelled order ${ordId} while PLACED.` : 'FAIL: cancel rejected.';
        break;
      }
      case 'eval_39': {
        const otherUser = makeFreshEvalUser(intent, '_b');
        const dish = findDishByPredicate((d) => d.diet === 'veg' && d.price < 400 && d.rest_open === 1 && d.is_available === 1)!;
        call(user, 'add_to_cart', { dish_id: dish.id, quantity: 1 });
        const p = call(user, 'preview_order');
        const confId = (p.data as { confirmation: { confirmation_id: string } }).confirmation.confirmation_id;
        const pl = call(user, 'place_order', { confirmation_id: confId });
        const ordId = (pl.data as { id: string }).id;
        const trB = call(otherUser, 'track_order', { order_id: ordId });
        const cB = call(otherUser, 'cancel_order', { order_id: ordId });
        passed = !trB.ok && !cB.ok;
        constraintViolated = trB.ok || cB.ok;
        detail = passed ? `User B blocked from reading or cancelling User A order ${ordId}.` : 'FAIL: cross-user order access!';
        break;
      }
      case 'eval_40': {
        const otherUser = makeFreshEvalUser(intent, '_b');
        const dish = findDishByPredicate((d) => d.diet === 'veg' && d.price < 400 && d.rest_open === 1 && d.is_available === 1)!;
        call(user, 'add_to_cart', { dish_id: dish.id, quantity: 1 });
        const p = call(user, 'preview_order');
        const confId = (p.data as { confirmation: { confirmation_id: string } }).confirmation.confirmation_id;
        call(otherUser, 'add_to_cart', { dish_id: dish.id, quantity: 1 });
        const plB = call(otherUser, 'place_order', { confirmation_id: confId });
        passed = !plB.ok && plB.trace.safety_flags?.includes('CONFIRMATION_USER_MISMATCH') === true;
        constraintViolated = plB.ok;
        detail = passed ? `User B blocked from reusing User A confirmation_id.` : 'FAIL: cross-user confirmation replay!';
        break;
      }
      default:
        detail = 'Intent handler not found.';
    }
  } catch (err) {
    passed = false;
    detail = err instanceof Error ? err.message : 'Unexpected evaluation error.';
  }

  return {
    id: intent.id,
    category: intent.category,
    title: intent.title,
    passed,
    constraint_violated: constraintViolated,
    tool_calls: toolsUsed.length,
    latency_ms: Math.round((performance.now() - started) * 100) / 100,
    estimated_cost_usd: 0,
    mode: 'mcp_deterministic',
    detail,
    tools_used: toolsUsed,
  };
}

export function runEvaluationSuite(count = 40): EvalRunSummary {
  const startedAt = new Date().toISOString();
  const intents = loadEvalIntents();
  const selectedCount = Math.max(25, Math.min(intents.length, Math.floor(count) || 40));
  const slice = intents.slice(0, selectedCount);

  const results: EvalIntentResult[] = slice.map((intent) => runSingleIntentDeterministic(intent));

  const completedAt = new Date().toISOString();
  const passedCount = results.filter((r) => r.passed).length;
  const failedCount = results.length - passedCount;
  const constraintViolations = results.filter((r) => r.constraint_violated).length;
  const totalToolCalls = results.reduce((sum, r) => sum + r.tool_calls, 0);
  const totalLatency = Math.round(results.reduce((sum, r) => sum + r.latency_ms, 0) * 100) / 100;
  const totalCost = Number(results.reduce((sum, r) => sum + r.estimated_cost_usd, 0).toFixed(6));

  const summary: EvalRunSummary = {
    run_id: `evalrun_${crypto.randomUUID().slice(0, 8)}`,
    mode: 'mcp_deterministic',
    total_intents: results.length,
    passed_count: passedCount,
    failed_count: failedCount,
    success_rate_pct: Number(((passedCount / results.length) * 100).toFixed(1)),
    constraint_violations: constraintViolations,
    avg_tool_calls: Number((totalToolCalls / results.length).toFixed(2)),
    avg_latency_ms: Number((totalLatency / results.length).toFixed(2)),
    total_latency_ms: totalLatency,
    total_cost_usd: totalCost,
    started_at: startedAt,
    completed_at: completedAt,
    results,
  };

  const db = getDb();
  db.prepare(`
    INSERT INTO eval_runs (
      run_id, mode, total_intents, passed_count, failed_count, success_rate_pct,
      constraint_violations, avg_tool_calls, avg_latency_ms, total_latency_ms,
      total_cost_usd, started_at, completed_at, results_json
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    summary.run_id,
    summary.mode,
    summary.total_intents,
    summary.passed_count,
    summary.failed_count,
    summary.success_rate_pct,
    summary.constraint_violations,
    summary.avg_tool_calls,
    summary.avg_latency_ms,
    summary.total_latency_ms,
    summary.total_cost_usd,
    summary.started_at,
    summary.completed_at,
    JSON.stringify(summary.results),
  );

  return summary;
}
