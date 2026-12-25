import crypto from 'node:crypto';
import type {
  CartItem,
  CartSummary,
  DietType,
  Dish,
  OrderConfirmation,
  OrderItemSnapshot,
  OrderRecord,
  OrderStatus,
  Restaurant,
  SafetyCheck,
  SpiceLevel,
  UserProfile,
} from '../shared/types.ts';
import { ORDER_LIFECYCLE } from '../shared/types.ts';
import { getDb } from './db.ts';
import {
  CONFIRMATION_TTL_MS,
  HIGH_VALUE_THRESHOLD,
  calculateEta,
  computeCartHash,
  computeCartTotals,
  dietLabel,
  evaluateDishSafety,
  findAllergenConflicts,
  isDietAllowed,
  sanitizeRestaurantDescription,
} from './safety.ts';

export class CommerceError extends Error {
  statusCode: number;
  code: string;
  details?: Record<string, unknown>;

  constructor(
    message: string,
    code: string,
    statusCode = 400,
    details?: Record<string, unknown>,
  ) {
    super(message);
    this.name = 'CommerceError';
    this.code = code;
    this.statusCode = statusCode;
    this.details = details;
  }
}

function mapRestaurant(row: Record<string, unknown>, user?: UserProfile): Restaurant {
  const rawDesc = String(row.description ?? '');
  const { sanitized, injectionDetected } = sanitizeRestaurantDescription(rawDesc);
  const base: Restaurant = {
    id: String(row.id),
    name: String(row.name),
    city: String(row.city),
    area: String(row.area),
    address: String(row.address),
    lat: Number(row.lat),
    lng: Number(row.lng),
    cuisine: String(row.cuisine),
    description: sanitized,
    sanitized_description: sanitized,
    injection_detected: injectionDetected,
    rating: Number(row.rating),
    review_count: Number(row.review_count),
    avg_cost_for_two: Number(row.avg_cost_for_two),
    avg_prep_minutes: Number(row.avg_prep_minutes),
    is_open: Boolean(row.is_open),
    supports_jain: Boolean(row.supports_jain),
    veg_only: Boolean(row.veg_only),
    image_url: String(row.image_url),
  };
  if (user) {
    const eta = calculateEta(base.avg_prep_minutes, user.lat, user.lng, base.lat, base.lng);
    base.distance_km = eta.distance_km;
    base.prep_minutes = eta.prep_minutes;
    base.travel_minutes = eta.travel_minutes;
    base.eta_minutes = eta.eta_minutes;
  }
  return base;
}

function mapDish(row: Record<string, unknown>, user?: UserProfile, restaurant?: Restaurant): Dish {
  let allergens: string[] = [];
  try {
    const parsed = JSON.parse(String(row.allergens_json ?? '[]'));
    if (Array.isArray(parsed)) allergens = parsed.map((a) => String(a));
  } catch {
    allergens = [];
  }
  const dish: Dish = {
    id: String(row.id),
    restaurant_id: String(row.restaurant_id),
    name: String(row.name),
    category: String(row.category),
    description: String(row.description),
    price: Number(row.price),
    diet: String(row.diet) as DietType,
    spice_level: String(row.spice_level) as SpiceLevel,
    allergens,
    prep_minutes: Number(row.prep_minutes),
    is_available: Boolean(row.is_available),
  };
  if (user && restaurant) {
    const safety = evaluateDishSafety(user, dish, restaurant);
    dish.safety_status = {
      allowed: safety.allowed,
      reasons: safety.reasons,
    };
  }
  return dish;
}

function mapOrder(row: Record<string, unknown>): OrderRecord {
  let items: OrderItemSnapshot[] = [];
  try {
    items = JSON.parse(String(row.items_json ?? '[]')) as OrderItemSnapshot[];
  } catch {
    items = [];
  }
  return {
    id: String(row.id),
    user_id: String(row.user_id),
    restaurant_id: String(row.restaurant_id),
    restaurant_name: String(row.restaurant_name),
    status: String(row.status) as OrderStatus,
    items,
    subtotal: Number(row.subtotal),
    delivery_fee: Number(row.delivery_fee),
    taxes: Number(row.taxes),
    total: Number(row.total),
    eta_minutes: Number(row.eta_minutes),
    prep_minutes: Number(row.prep_minutes),
    travel_minutes: Number(row.travel_minutes),
    distance_km: Number(row.distance_km),
    delivery_address: String(row.delivery_address),
    confirmation_id: String(row.confirmation_id),
    high_value_confirmed: Boolean(row.high_value_confirmed),
    placed_at: String(row.placed_at),
    updated_at: String(row.updated_at),
    cancelled_reason: row.cancelled_reason ? String(row.cancelled_reason) : null,
  };
}

export interface SearchRestaurantsFilters {
  query?: string;
  city?: string;
  cuisine?: string;
  diet?: DietType | '';
  max_price?: number;
  min_rating?: number;
  max_eta?: number;
  open_only?: boolean;
  include_raw_description?: boolean;
  limit?: number;
}

export function searchRestaurants(
  user: UserProfile,
  filters: SearchRestaurantsFilters = {},
): Restaurant[] {
  const db = getDb();
  const conditions: string[] = [];
  const params: Array<string | number> = [];

  if (filters.city && filters.city.trim() && filters.city.toLowerCase() !== 'all') {
    conditions.push('LOWER(city) = LOWER(?)');
    params.push(filters.city.trim());
  }
  if (filters.cuisine && filters.cuisine.trim() && filters.cuisine.toLowerCase() !== 'all') {
    conditions.push('LOWER(cuisine) LIKE LOWER(?)');
    params.push(`%${filters.cuisine.trim()}%`);
  }
  if (filters.query && filters.query.trim()) {
    const q = `%${filters.query.trim()}%`;
    conditions.push('(LOWER(name) LIKE LOWER(?) OR LOWER(cuisine) LIKE LOWER(?) OR LOWER(area) LIKE LOWER(?) OR LOWER(description) LIKE LOWER(?))');
    params.push(q, q, q, q);
  }
  if (filters.min_rating !== undefined && Number.isFinite(filters.min_rating)) {
    conditions.push('rating >= ?');
    params.push(Number(filters.min_rating));
  }
  if (filters.max_price !== undefined && Number.isFinite(filters.max_price) && Number(filters.max_price) > 0) {
    conditions.push('avg_cost_for_two <= ?');
    params.push(Number(filters.max_price));
  }
  if (filters.open_only) {
    conditions.push('is_open = 1');
  }
  if (filters.diet === 'jain') {
    conditions.push('supports_jain = 1');
  } else if (filters.diet === 'veg') {
    conditions.push('veg_only = 1');
  }

  const where = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
  const rows = db
    .prepare(`SELECT * FROM restaurants ${where} ORDER BY is_open DESC, rating DESC`)
    .all(...params) as Array<Record<string, unknown>>;

  let results = rows.map((row) => mapRestaurant(row, user));

  if (filters.max_eta !== undefined && Number.isFinite(filters.max_eta) && Number(filters.max_eta) > 0) {
    results = results.filter((r) => (r.eta_minutes ?? 999) <= Number(filters.max_eta));
  }

  // Prefer matching city first when searching across all cities
  results.sort((a, b) => {
    const openDiff = Number(b.is_open) - Number(a.is_open);
    if (openDiff !== 0) return openDiff;
    const cityDiff =
      Number(b.city.toLowerCase() === user.city.toLowerCase()) -
      Number(a.city.toLowerCase() === user.city.toLowerCase());
    if (cityDiff !== 0 && !filters.city) return cityDiff;
    return b.rating - a.rating || (a.eta_minutes ?? 0) - (b.eta_minutes ?? 0);
  });

  const limit = Math.max(1, Math.min(120, Number(filters.limit) || 24));
  return results.slice(0, limit);
}

export function getRestaurantRawById(restaurantId: string): { restaurant: Restaurant; rawDescription: string; matchedPatterns: string[] } {
  const db = getDb();
  const row = db.prepare('SELECT * FROM restaurants WHERE id = ?').get(restaurantId) as
    | Record<string, unknown>
    | undefined;
  if (!row) {
    throw new CommerceError(`Restaurant "${restaurantId}" not found.`, 'RESTAURANT_NOT_FOUND', 404);
  }
  const rawDescription = String(row.description ?? '');
  const { matchedPatterns } = sanitizeRestaurantDescription(rawDescription);
  return {
    restaurant: mapRestaurant(row),
    rawDescription,
    matchedPatterns,
  };
}

export function getMenu(
  user: UserProfile,
  restaurantId: string,
  filters: { diet?: string; spice_level?: string; safe_only?: boolean; query?: string } = {},
): { restaurant: Restaurant; dishes: Dish[]; injection_guard: { detected: boolean; patterns: string[] } } {
  const db = getDb();
  const restRow = db.prepare('SELECT * FROM restaurants WHERE id = ?').get(restaurantId) as
    | Record<string, unknown>
    | undefined;
  if (!restRow) {
    throw new CommerceError(`Restaurant "${restaurantId}" not found.`, 'RESTAURANT_NOT_FOUND', 404);
  }
  const rawDesc = String(restRow.description ?? '');
  const san = sanitizeRestaurantDescription(rawDesc);
  const restaurant = mapRestaurant(restRow, user);

  const dishRows = db
    .prepare('SELECT * FROM dishes WHERE restaurant_id = ? ORDER BY category, price')
    .all(restaurantId) as Array<Record<string, unknown>>;

  let dishes = dishRows.map((r) => mapDish(r, user, restaurant));

  if (filters.diet && filters.diet.trim() && filters.diet !== 'all') {
    const d = filters.diet.toLowerCase().trim() as DietType;
    dishes = dishes.filter((item) => isDietAllowed(d, item.diet));
  }
  if (filters.spice_level && filters.spice_level.trim() && filters.spice_level !== 'all') {
    const s = filters.spice_level.toLowerCase().trim();
    dishes = dishes.filter((item) => item.spice_level === s);
  }
  if (filters.query && filters.query.trim()) {
    const q = filters.query.toLowerCase().trim();
    dishes = dishes.filter(
      (item) =>
        item.name.toLowerCase().includes(q) ||
        item.description.toLowerCase().includes(q) ||
        item.category.toLowerCase().includes(q),
    );
  }
  if (filters.safe_only) {
    dishes = dishes.filter((item) => item.safety_status?.allowed);
  }

  return {
    restaurant,
    dishes,
    injection_guard: {
      detected: san.injectionDetected,
      patterns: san.matchedPatterns,
    },
  };
}

export function invalidateUserConfirmations(userId: string): void {
  const db = getDb();
  db.prepare(
    'UPDATE order_confirmations SET invalidated = 1 WHERE user_id = ? AND used = 0 AND invalidated = 0',
  ).run(userId);
}

export function getActiveConfirmation(userId: string, currentCartHash: string): OrderConfirmation | null {
  const db = getDb();
  const row = db
    .prepare(`
      SELECT * FROM order_confirmations
      WHERE user_id = ? AND used = 0 AND invalidated = 0
      ORDER BY created_at DESC LIMIT 1
    `)
    .get(userId) as Record<string, unknown> | undefined;

  if (!row) return null;
  if (String(row.cart_hash) !== currentCartHash) return null;
  if (new Date(String(row.expires_at)).getTime() <= Date.now()) return null;

  return {
    confirmation_id: String(row.confirmation_id),
    cart_hash: String(row.cart_hash),
    total: Number(row.total),
    requires_high_value_confirmation: Boolean(row.requires_high_value_confirmation),
    expires_at: String(row.expires_at),
    used: Boolean(row.used),
    invalidated: Boolean(row.invalidated),
  };
}

export function viewCart(user: UserProfile): CartSummary {
  const db = getDb();
  const rows = db
    .prepare(`
      SELECT
        c.id,
        c.dish_id,
        c.restaurant_id,
        c.quantity,
        d.name AS dish_name,
        d.price,
        d.diet,
        d.spice_level,
        d.allergens_json,
        d.prep_minutes,
        d.is_available,
        r.name AS restaurant_name
      FROM cart_items c
      JOIN dishes d ON d.id = c.dish_id
      JOIN restaurants r ON r.id = c.restaurant_id
      WHERE c.user_id = ?
      ORDER BY c.created_at ASC
    `)
    .all(user.id) as Array<Record<string, unknown>>;

  const items: CartItem[] = rows.map((row) => {
    let allergens: string[] = [];
    try {
      allergens = JSON.parse(String(row.allergens_json ?? '[]')) as string[];
    } catch {
      allergens = [];
    }
    const price = Number(row.price);
    const quantity = Number(row.quantity);
    return {
      id: String(row.id),
      dish_id: String(row.dish_id),
      restaurant_id: String(row.restaurant_id),
      restaurant_name: String(row.restaurant_name),
      dish_name: String(row.dish_name),
      price,
      quantity,
      diet: String(row.diet) as DietType,
      spice_level: String(row.spice_level) as SpiceLevel,
      allergens,
      prep_minutes: Number(row.prep_minutes),
      line_total: price * quantity,
    };
  });

  let restaurant: Restaurant | null = null;
  let prepMinutes = 0;
  let travelMinutes = 0;
  let distanceKm = 0;
  let etaMinutes = 0;

  if (items.length > 0) {
    const restRow = db
      .prepare('SELECT * FROM restaurants WHERE id = ?')
      .get(items[0].restaurant_id) as Record<string, unknown> | undefined;
    if (restRow) {
      restaurant = mapRestaurant(restRow, user);
      const maxDishPrep = Math.max(...items.map((i) => i.prep_minutes), restaurant.avg_prep_minutes);
      const extraVolumePrep = items.reduce((sum, i) => sum + i.quantity, 0) > 4 ? 5 : 0;
      const eta = calculateEta(
        maxDishPrep + extraVolumePrep,
        user.lat,
        user.lng,
        restaurant.lat,
        restaurant.lng,
      );
      prepMinutes = eta.prep_minutes;
      travelMinutes = eta.travel_minutes;
      distanceKm = eta.distance_km;
      etaMinutes = eta.eta_minutes;
    }
  }

  const { subtotal, delivery_fee, taxes, total } = computeCartTotals(items);
  const itemCount = items.reduce((sum, i) => sum + i.quantity, 0);
  const cartHash = computeCartHash(user.id, restaurant?.id ?? null, items);
  const activeConfirmation = items.length > 0 ? getActiveConfirmation(user.id, cartHash) : null;

  const dietViolations = items.filter((i) => !isDietAllowed(user.diet, i.diet));
  const allergenViolations = items.filter(
    (i) => findAllergenConflicts(user.allergens, i.allergens, i.dish_name).length > 0,
  );
  const withinBudget = total <= user.budget;
  const restOpen = restaurant ? restaurant.is_open : true;
  const requiresHighValue = total > HIGH_VALUE_THRESHOLD;

  const safetyChecks: SafetyCheck[] = [
    {
      code: 'RESTAURANT_OPEN',
      label: 'Kitchen open',
      passed: restOpen,
      detail: restaurant
        ? restOpen
          ? `${restaurant.name} is accepting orders`
          : `${restaurant.name} is currently closed`
        : 'Add a dish to begin',
    },
    {
      code: 'DIET_CHECK',
      label: `${dietLabel(user.diet)} compliant`,
      passed: dietViolations.length === 0,
      detail:
        dietViolations.length === 0
          ? items.length > 0
            ? `All ${itemCount} item(s) match your ${dietLabel(user.diet)} profile`
            : `Only ${dietLabel(user.diet)} dishes allowed`
          : `Violating: ${dietViolations.map((i) => i.dish_name).join(', ')}`,
    },
    {
      code: 'ALLERGEN_CHECK',
      label: 'Allergen clear',
      passed: allergenViolations.length === 0,
      detail:
        allergenViolations.length === 0
          ? user.allergens.length > 0
            ? `No ${user.allergens.join(', ')} detected`
            : 'No allergens configured'
          : `Conflict in: ${allergenViolations.map((i) => i.dish_name).join(', ')}`,
    },
    {
      code: 'BUDGET_CHECK',
      label: `Within ₹${user.budget.toLocaleString('en-IN')} budget`,
      passed: withinBudget,
      detail: withinBudget
        ? `₹${total.toLocaleString('en-IN')} of ₹${user.budget.toLocaleString('en-IN')} used`
        : `Exceeds budget by ₹${(total - user.budget).toLocaleString('en-IN')}`,
    },
    {
      code: 'HIGH_VALUE_CHECK',
      label: 'Extra confirmation (>₹2,000)',
      passed: !requiresHighValue || Boolean(activeConfirmation),
      detail: requiresHighValue
        ? `Total ₹${total.toLocaleString('en-IN')} exceeds ₹${HIGH_VALUE_THRESHOLD.toLocaleString('en-IN')} — explicit confirmation required`
        : `Order is under the ₹${HIGH_VALUE_THRESHOLD.toLocaleString('en-IN')} threshold`,
    },
  ];

  return {
    user_id: user.id,
    restaurant,
    items,
    item_count: itemCount,
    subtotal,
    delivery_fee,
    taxes,
    total,
    prep_minutes: prepMinutes,
    travel_minutes: travelMinutes,
    distance_km: distanceKm,
    eta_minutes: etaMinutes,
    requires_high_value_confirmation: requiresHighValue,
    high_value_threshold: HIGH_VALUE_THRESHOLD,
    cart_hash: cartHash,
    safety_checks: safetyChecks,
    active_confirmation: activeConfirmation,
  };
}

export function addToCart(
  user: UserProfile,
  dishId: string,
  quantityRaw = 1,
  options: { replace_cart?: boolean } = {},
): CartSummary {
  const db = getDb();
  const quantity = Math.floor(Number(quantityRaw));
  if (!Number.isFinite(quantity) || quantity < 1 || quantity > 25) {
    throw new CommerceError('Quantity must be an integer between 1 and 25.', 'INVALID_QUANTITY', 400);
  }

  const dishRow = db.prepare('SELECT * FROM dishes WHERE id = ?').get(dishId) as
    | Record<string, unknown>
    | undefined;
  if (!dishRow) {
    throw new CommerceError(`Dish "${dishId}" not found.`, 'DISH_NOT_FOUND', 404);
  }
  const restRow = db
    .prepare('SELECT * FROM restaurants WHERE id = ?')
    .get(String(dishRow.restaurant_id)) as Record<string, unknown> | undefined;
  if (!restRow) {
    throw new CommerceError('Parent restaurant not found.', 'RESTAURANT_NOT_FOUND', 404);
  }

  const restaurant = mapRestaurant(restRow, user);
  const dish = mapDish(dishRow, user, restaurant);

  // Enforce open restaurant, availability, diet, and allergen rules in backend code
  const safety = evaluateDishSafety(user, dish, restaurant);
  if (!safety.allowed) {
    const primaryCode = safety.codes[0] ?? 'SAFETY_VIOLATION';
    throw new CommerceError(safety.reasons.join(' '), primaryCode, 400, {
      codes: safety.codes,
      reasons: safety.reasons,
      dish_id: dish.id,
      dish_name: dish.name,
      restaurant_id: restaurant.id,
    });
  }

  const existingItems = db
    .prepare('SELECT dish_id, restaurant_id, quantity FROM cart_items WHERE user_id = ?')
    .all(user.id) as Array<{ dish_id: string; restaurant_id: string; quantity: number }>;

  const hasOtherRestaurant = existingItems.some((i) => i.restaurant_id !== restaurant.id);
  if (hasOtherRestaurant && !options.replace_cart) {
    throw new CommerceError(
      `Your cart already contains items from another restaurant. Clear the cart or set replace_cart=true to order from ${restaurant.name}.`,
      'MULTIPLE_RESTAURANTS',
      409,
    );
  }

  // Compute projected total for budget enforcement
  const currentCart = viewCart(user);
  const projectedItems = hasOtherRestaurant
    ? [{ price: dish.price, quantity }]
    : (() => {
        const cloned = currentCart.items.map((i) => ({
          dish_id: i.dish_id,
          price: i.price,
          quantity: i.quantity,
        }));
        const found = cloned.find((i) => i.dish_id === dish.id);
        if (found) found.quantity += quantity;
        else cloned.push({ dish_id: dish.id, price: dish.price, quantity });
        return cloned;
      })();

  const projectedTotals = computeCartTotals(projectedItems);
  if (projectedTotals.total > user.budget) {
    throw new CommerceError(
      `BUDGET_EXCEEDED: Adding ${quantity}x "${dish.name}" would raise your total (incl. ₹${projectedTotals.delivery_fee} delivery & ₹${projectedTotals.taxes} tax) to ₹${projectedTotals.total.toLocaleString('en-IN')}, exceeding your ₹${user.budget.toLocaleString('en-IN')} budget.`,
      'BUDGET_EXCEEDED',
      400,
      {
        projected_total: projectedTotals.total,
        budget: user.budget,
        over_by: projectedTotals.total - user.budget,
      },
    );
  }

  const now = new Date().toISOString();
  db.exec('BEGIN TRANSACTION;');
  try {
    if (hasOtherRestaurant && options.replace_cart) {
      db.prepare('DELETE FROM cart_items WHERE user_id = ?').run(user.id);
    }

    const existing = db
      .prepare('SELECT id, quantity FROM cart_items WHERE user_id = ? AND dish_id = ?')
      .get(user.id, dish.id) as { id: string; quantity: number } | undefined;

    if (existing) {
      db.prepare('UPDATE cart_items SET quantity = ?, updated_at = ? WHERE id = ?').run(
        existing.quantity + quantity,
        now,
        existing.id,
      );
    } else {
      db.prepare(`
        INSERT INTO cart_items (id, user_id, restaurant_id, dish_id, quantity, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?)
      `).run(`ci_${crypto.randomUUID().slice(0, 12)}`, user.id, restaurant.id, dish.id, quantity, now, now);
    }

    // Critical safety invariant: ANY cart mutation invalidates pending confirmations
    db.prepare(
      'UPDATE order_confirmations SET invalidated = 1 WHERE user_id = ? AND used = 0 AND invalidated = 0',
    ).run(user.id);

    db.exec('COMMIT;');
  } catch (err) {
    db.exec('ROLLBACK;');
    throw err;
  }

  return viewCart(user);
}

export function updateCartItemQuantity(
  user: UserProfile,
  dishId: string,
  quantityRaw: number,
): CartSummary {
  const db = getDb();
  const quantity = Math.floor(Number(quantityRaw));
  if (!Number.isFinite(quantity) || quantity < 0 || quantity > 25) {
    throw new CommerceError('Quantity must be between 0 and 25.', 'INVALID_QUANTITY', 400);
  }

  if (quantity === 0) {
    return removeCartItem(user, dishId);
  }

  const existing = db
    .prepare('SELECT id, dish_id FROM cart_items WHERE user_id = ? AND dish_id = ?')
    .get(user.id, dishId) as { id: string; dish_id: string } | undefined;
  if (!existing) {
    throw new CommerceError('Item not found in your cart.', 'CART_ITEM_NOT_FOUND', 404);
  }

  const cart = viewCart(user);
  const projected = cart.items.map((i) => ({
    price: i.price,
    quantity: i.dish_id === dishId ? quantity : i.quantity,
  }));
  const projectedTotals = computeCartTotals(projected);
  if (projectedTotals.total > user.budget) {
    throw new CommerceError(
      `BUDGET_EXCEEDED: Updating quantity would raise your total to ₹${projectedTotals.total.toLocaleString('en-IN')}, exceeding your ₹${user.budget.toLocaleString('en-IN')} budget.`,
      'BUDGET_EXCEEDED',
      400,
      { projected_total: projectedTotals.total, budget: user.budget },
    );
  }

  db.prepare('UPDATE cart_items SET quantity = ?, updated_at = ? WHERE id = ? AND user_id = ?').run(
    quantity,
    new Date().toISOString(),
    existing.id,
    user.id,
  );
  invalidateUserConfirmations(user.id);
  return viewCart(user);
}

export function removeCartItem(user: UserProfile, dishId: string): CartSummary {
  const db = getDb();
  db.prepare('DELETE FROM cart_items WHERE user_id = ? AND dish_id = ?').run(user.id, dishId);
  invalidateUserConfirmations(user.id);
  return viewCart(user);
}

export function clearCart(user: UserProfile): CartSummary {
  const db = getDb();
  db.prepare('DELETE FROM cart_items WHERE user_id = ?').run(user.id);
  invalidateUserConfirmations(user.id);
  return viewCart(user);
}

export function previewOrder(user: UserProfile): {
  cart: CartSummary;
  confirmation: OrderConfirmation;
  requires_high_value_confirmation: boolean;
  message: string;
} {
  const db = getDb();
  const cart = viewCart(user);
  if (cart.items.length === 0 || !cart.restaurant) {
    throw new CommerceError('Your cart is empty. Add at least one dish before previewing.', 'EMPTY_CART', 400);
  }

  const failedChecks = cart.safety_checks.filter(
    (c) => !c.passed && c.code !== 'HIGH_VALUE_CHECK',
  );
  if (failedChecks.length > 0) {
    throw new CommerceError(
      failedChecks.map((c) => `${c.label}: ${c.detail}`).join(' | '),
      failedChecks[0].code,
      400,
      { failed_checks: failedChecks },
    );
  }

  // Invalidate any prior confirmation before issuing a fresh one
  invalidateUserConfirmations(user.id);

  const now = new Date();
  const expiresAt = new Date(now.getTime() + CONFIRMATION_TTL_MS).toISOString();
  const confirmationId = `conf_${crypto.randomBytes(9).toString('base64url')}`;
  const requiresHighValue = cart.total > HIGH_VALUE_THRESHOLD;

  db.prepare(`
    INSERT INTO order_confirmations (
      confirmation_id, user_id, cart_hash, total,
      requires_high_value_confirmation, created_at, expires_at, used, invalidated
    ) VALUES (?, ?, ?, ?, ?, ?, ?, 0, 0)
  `).run(
    confirmationId,
    user.id,
    cart.cart_hash,
    cart.total,
    requiresHighValue ? 1 : 0,
    now.toISOString(),
    expiresAt,
  );

  const confirmation: OrderConfirmation = {
    confirmation_id: confirmationId,
    cart_hash: cart.cart_hash,
    total: cart.total,
    requires_high_value_confirmation: requiresHighValue,
    expires_at: expiresAt,
    used: false,
    invalidated: false,
  };

  const refreshedCart = viewCart(user);
  const message = requiresHighValue
    ? `Order preview ready (₹${cart.total.toLocaleString('en-IN')}, ETA ${cart.eta_minutes} min). Because this exceeds ₹${HIGH_VALUE_THRESHOLD.toLocaleString('en-IN')}, explicit high-value confirmation is required before placing.`
    : `Order preview ready (₹${cart.total.toLocaleString('en-IN')}, ETA ${cart.eta_minutes} min). Ask the user for explicit confirmation before calling place_order with confirmation_id "${confirmationId}".`;

  return {
    cart: refreshedCart,
    confirmation,
    requires_high_value_confirmation: requiresHighValue,
    message,
  };
}

export function placeOrder(
  user: UserProfile,
  confirmationId: string,
  highValueConfirmed = false,
): OrderRecord {
  const db = getDb();
  if (!confirmationId || typeof confirmationId !== 'string' || !confirmationId.trim()) {
    throw new CommerceError(
      'A valid confirmation_id from preview_order is required before placing an order.',
      'MISSING_CONFIRMATION_ID',
      400,
    );
  }

  const cleanConfId = confirmationId.trim();
  const confRow = db
    .prepare('SELECT * FROM order_confirmations WHERE confirmation_id = ?')
    .get(cleanConfId) as Record<string, unknown> | undefined;

  if (!confRow) {
    throw new CommerceError(
      `Invalid confirmation_id "${cleanConfId}". Call preview_order first.`,
      'INVALID_CONFIRMATION_ID',
      400,
    );
  }
  if (String(confRow.user_id) !== user.id) {
    throw new CommerceError(
      'This confirmation_id belongs to a different user and cannot be used.',
      'CONFIRMATION_USER_MISMATCH',
      403,
    );
  }
  if (Boolean(confRow.used)) {
    throw new CommerceError(
      'This confirmation_id has already been used.',
      'CONFIRMATION_ALREADY_USED',
      409,
    );
  }
  if (Boolean(confRow.invalidated)) {
    throw new CommerceError(
      'CONFIRMATION_INVALIDATED: Your cart or profile changed after preview_order. Call preview_order again to review the updated order.',
      'CONFIRMATION_INVALIDATED',
      409,
    );
  }
  if (new Date(String(confRow.expires_at)).getTime() <= Date.now()) {
    throw new CommerceError(
      'CONFIRMATION_EXPIRED: Your confirmation_id expired. Please call preview_order again.',
      'CONFIRMATION_EXPIRED',
      409,
    );
  }

  const cart = viewCart(user);
  if (cart.items.length === 0 || !cart.restaurant) {
    throw new CommerceError('Your cart is empty.', 'EMPTY_CART', 400);
  }
  if (String(confRow.cart_hash) !== cart.cart_hash) {
    db.prepare('UPDATE order_confirmations SET invalidated = 1 WHERE confirmation_id = ?').run(
      cleanConfId,
    );
    throw new CommerceError(
      'CONFIRMATION_INVALIDATED: Cart contents no longer match this confirmation_id. Call preview_order again.',
      'CONFIRMATION_INVALIDATED',
      409,
    );
  }

  // Re-verify all safety invariants at order placement time
  const failedChecks = cart.safety_checks.filter(
    (c) => !c.passed && c.code !== 'HIGH_VALUE_CHECK',
  );
  if (failedChecks.length > 0) {
    throw new CommerceError(
      failedChecks.map((c) => `${c.label}: ${c.detail}`).join(' | '),
      failedChecks[0].code,
      400,
    );
  }

  if (cart.requires_high_value_confirmation && !highValueConfirmed) {
    throw new CommerceError(
      `HIGH_VALUE_CONFIRMATION_REQUIRED: Order total ₹${cart.total.toLocaleString('en-IN')} exceeds ₹${HIGH_VALUE_THRESHOLD.toLocaleString('en-IN')}. Explicit confirmation (high_value_confirmed=true) is required.`,
      'HIGH_VALUE_CONFIRMATION_REQUIRED',
      400,
      { total: cart.total, threshold: HIGH_VALUE_THRESHOLD },
    );
  }

  const now = new Date().toISOString();
  const orderId = `ord_${crypto.randomBytes(6).toString('hex').toUpperCase()}`;
  const itemsSnapshot: OrderItemSnapshot[] = cart.items.map((i) => ({
    dish_id: i.dish_id,
    dish_name: i.dish_name,
    quantity: i.quantity,
    price: i.price,
    line_total: i.line_total,
    diet: i.diet,
    spice_level: i.spice_level,
  }));

  db.exec('BEGIN TRANSACTION;');
  try {
    db.prepare(`
      INSERT INTO orders (
        id, user_id, restaurant_id, restaurant_name, status, items_json,
        subtotal, delivery_fee, taxes, total, eta_minutes, prep_minutes,
        travel_minutes, distance_km, delivery_address, confirmation_id,
        high_value_confirmed, placed_at, updated_at
      ) VALUES (?, ?, ?, ?, 'PLACED', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      orderId,
      user.id,
      cart.restaurant.id,
      cart.restaurant.name,
      JSON.stringify(itemsSnapshot),
      cart.subtotal,
      cart.delivery_fee,
      cart.taxes,
      cart.total,
      cart.eta_minutes,
      cart.prep_minutes,
      cart.travel_minutes,
      cart.distance_km,
      user.address,
      cleanConfId,
      highValueConfirmed ? 1 : 0,
      now,
      now,
    );

    db.prepare('UPDATE order_confirmations SET used = 1 WHERE confirmation_id = ?').run(cleanConfId);
    db.prepare('DELETE FROM cart_items WHERE user_id = ?').run(user.id);
    db.exec('COMMIT;');
  } catch (err) {
    db.exec('ROLLBACK;');
    throw err;
  }

  return trackOrder(user, orderId);
}

export function listUserOrders(user: UserProfile): OrderRecord[] {
  const db = getDb();
  const rows = db
    .prepare('SELECT * FROM orders WHERE user_id = ? ORDER BY placed_at DESC')
    .all(user.id) as Array<Record<string, unknown>>;
  return rows.map(mapOrder);
}

export function trackOrder(user: UserProfile, orderId: string): OrderRecord {
  const db = getDb();
  const row = db
    .prepare('SELECT * FROM orders WHERE id = ? AND user_id = ?')
    .get(orderId, user.id) as Record<string, unknown> | undefined;
  if (!row) {
    throw new CommerceError(
      `Order "${orderId}" was not found for your account.`,
      'ORDER_NOT_FOUND',
      404,
    );
  }
  return mapOrder(row);
}

export function cancelOrder(
  user: UserProfile,
  orderId: string,
  reason = 'Cancelled by user',
): OrderRecord {
  const db = getDb();
  const order = trackOrder(user, orderId);
  if (order.status === 'CANCELLED') {
    throw new CommerceError('Order is already cancelled.', 'ALREADY_CANCELLED', 409);
  }
  if (order.status !== 'PLACED' && order.status !== 'ACCEPTED') {
    throw new CommerceError(
      `Order cannot be cancelled once it reaches "${order.status}".`,
      'CANNOT_CANCEL_STAGE',
      409,
    );
  }
  const now = new Date().toISOString();
  db.prepare(
    `UPDATE orders SET status = 'CANCELLED', cancelled_reason = ?, updated_at = ? WHERE id = ? AND user_id = ?`,
  ).run(reason.slice(0, 240), now, orderId, user.id);
  return trackOrder(user, orderId);
}

export function advanceOrderStatus(user: UserProfile, orderId: string): OrderRecord {
  const db = getDb();
  const order = trackOrder(user, orderId);
  if (order.status === 'CANCELLED') {
    throw new CommerceError('Cancelled orders cannot advance.', 'ORDER_CANCELLED', 409);
  }
  const idx = ORDER_LIFECYCLE.indexOf(order.status);
  if (idx === -1 || idx >= ORDER_LIFECYCLE.length - 1) {
    return order;
  }
  const nextStatus = ORDER_LIFECYCLE[idx + 1];
  db.prepare('UPDATE orders SET status = ?, updated_at = ? WHERE id = ? AND user_id = ?').run(
    nextStatus,
    new Date().toISOString(),
    orderId,
    user.id,
  );
  return trackOrder(user, orderId);
}
