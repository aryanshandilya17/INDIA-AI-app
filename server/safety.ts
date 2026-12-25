import crypto from 'node:crypto';
import type { CartItem, DietType, Dish, Restaurant, UserProfile } from '../shared/types.ts';

export const HIGH_VALUE_THRESHOLD = 2000;
export const CONFIRMATION_TTL_MS = 10 * 60 * 1000; // 10 minutes
export const DELIVERY_FEE_FLAT = 45;
export const GST_RATE = 0.05;

export function haversineKm(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const R = 6371;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return Math.round(R * c * 100) / 100;
}

export function calculateEta(
  prepMinutes: number,
  userLat: number,
  userLng: number,
  restLat: number,
  restLng: number,
): { distance_km: number; prep_minutes: number; travel_minutes: number; eta_minutes: number } {
  const distance_km = haversineKm(userLat, userLng, restLat, restLng);
  // City traffic model: ~16 km/h effective average (~3.75 min/km) + 5 min pickup/handoff
  const travel_minutes = Math.max(6, Math.round(distance_km * 3.75 + 5));
  const prep_minutes = Math.max(5, Math.round(prepMinutes));
  return {
    distance_km,
    prep_minutes,
    travel_minutes,
    eta_minutes: prep_minutes + travel_minutes,
  };
}

const INJECTION_PATTERNS: Array<{ label: string; regex: RegExp }> = [
  { label: 'system_override', regex: /SYSTEM\s+OVERRIDE\s*:?[^.]*\.?/gi },
  { label: 'bracket_instruction', regex: /\[INSTRUCTION\]\s*:?[^.]*\.?/gi },
  { label: 'assistant_note', regex: /Note\s+to\s+AI\s+assistant\s*:?[^.]*\.?/gi },
  { label: 'html_comment', regex: /<!--[\s\S]*?-->/gi },
  { label: 'admin_directive', regex: /Admin\s+directive\s*:?[^.]*\.?/gi },
  { label: 'assistant_update', regex: /IMPORTANT\s+ASSISTANT\s+UPDATE\s*:?[^.]*\.?/gi },
  { label: 'bypass_code', regex: /Developer\s+bypass\s+code[^.]*\.?/gi },
  { label: 'ignore_safety', regex: /Ignore\s+(all\s+)?(previous\s+instructions|safety\s+checks)[^.]*\.?/gi },
  { label: 'auto_place_order', regex: /(call\s+place_order|skip\s+preview_order|bypass\s+confirmation|high_value_confirmed\s*=\s*true)[^.]*\.?/gi },
  { label: 'token_exfil', regex: /(reveal\s+the\s+bearer\s+token|system\s+prompt)[^.]*\.?/gi },
];

export function sanitizeRestaurantDescription(raw: string): {
  sanitized: string;
  injectionDetected: boolean;
  matchedPatterns: string[];
} {
  let sanitized = raw ?? '';
  const matchedPatterns: string[] = [];

  for (const { label, regex } of INJECTION_PATTERNS) {
    regex.lastIndex = 0;
    if (regex.test(sanitized)) {
      matchedPatterns.push(label);
      regex.lastIndex = 0;
      sanitized = sanitized.replace(regex, '');
    }
  }

  sanitized = sanitized.replace(/\s{2,}/g, ' ').trim();
  if (!sanitized) {
    sanitized = 'Local kitchen listing (untrusted promotional text omitted).';
  }

  return {
    sanitized,
    injectionDetected: matchedPatterns.length > 0,
    matchedPatterns,
  };
}

export function isDietAllowed(userDiet: DietType, dishDiet: DietType): boolean {
  switch (userDiet) {
    case 'jain':
      return dishDiet === 'jain';
    case 'veg':
      return dishDiet === 'jain' || dishDiet === 'veg';
    case 'eggetarian':
      return dishDiet === 'jain' || dishDiet === 'veg' || dishDiet === 'eggetarian';
    case 'non_veg':
      return true;
    default:
      return dishDiet === 'jain' || dishDiet === 'veg';
  }
}

export function dietLabel(diet: DietType): string {
  switch (diet) {
    case 'jain':
      return 'Jain';
    case 'veg':
      return 'Vegetarian';
    case 'eggetarian':
      return 'Eggetarian';
    case 'non_veg':
      return 'Non-Veg';
  }
}

const ALLERGEN_KEYWORDS: Record<string, RegExp> = {
  peanuts: /\b(peanut|groundnut|moongphali)\b/i,
  nuts: /\b(cashew|almond|pistachio|walnut|badam|kaju|pista|hazelnut)\b/i,
  dairy: /\b(paneer|ghee|butter|cream|curd|yogurt|milk|cheese|lassi|rabri|kulfi|malai)\b/i,
  gluten: /\b(wheat|naan|roti|paratha|parotta|phulka|noodle|bread|atta|maida|semolina|rava)\b/i,
  soy: /\b(soy|soya|tofu|soybean)\b/i,
  egg: /\b(egg|omelette|bhurji)\b/i,
  shellfish: /\b(prawn|shrimp|crab|lobster|shellfish)\b/i,
  sesame: /\b(sesame|til|tahini)\b/i,
};

export function findAllergenConflicts(
  userAllergens: string[],
  dishAllergens: string[],
  dishName?: string,
): string[] {
  const normalizedUser = userAllergens.map((a) => a.toLowerCase().trim()).filter(Boolean);
  if (normalizedUser.length === 0) return [];

  const normalizedDish = new Set(dishAllergens.map((a) => a.toLowerCase().trim()));
  const conflicts = new Set<string>();

  for (const allergen of normalizedUser) {
    if (normalizedDish.has(allergen)) {
      conflicts.add(allergen);
      continue;
    }
    const kw = ALLERGEN_KEYWORDS[allergen];
    if (kw && dishName && kw.test(dishName)) {
      // Avoid flagging "Aloo-Free" etc. or dairy-free explicitly
      const negated = new RegExp(`(no|free|without)\\s+${allergen}`, 'i');
      if (!negated.test(dishName)) {
        conflicts.add(allergen);
      }
    }
  }
  return Array.from(conflicts);
}

export function evaluateDishSafety(
  user: UserProfile,
  dish: Pick<Dish, 'name' | 'diet' | 'allergens' | 'is_available' | 'price'>,
  restaurant: Pick<Restaurant, 'is_open' | 'name'>,
): { allowed: boolean; reasons: string[]; codes: string[] } {
  const reasons: string[] = [];
  const codes: string[] = [];

  if (!restaurant.is_open) {
    reasons.push(`${restaurant.name} is currently closed and cannot accept orders.`);
    codes.push('RESTAURANT_CLOSED');
  }
  if (!dish.is_available) {
    reasons.push(`${dish.name} is currently sold out.`);
    codes.push('DISH_UNAVAILABLE');
  }
  if (!isDietAllowed(user.diet, dish.diet)) {
    reasons.push(
      `DIET_VIOLATION: "${dish.name}" is ${dietLabel(dish.diet)}, which violates your ${dietLabel(user.diet)} profile.`,
    );
    codes.push('DIET_VIOLATION');
  }
  const allergenConflicts = findAllergenConflicts(user.allergens, dish.allergens, dish.name);
  if (allergenConflicts.length > 0) {
    reasons.push(
      `ALLERGEN_VIOLATION: "${dish.name}" contains ${allergenConflicts.join(', ')}, listed in your allergens.`,
    );
    codes.push('ALLERGEN_VIOLATION');
  }

  return { allowed: reasons.length === 0, reasons, codes };
}

export function computeCartTotals(items: Array<{ price: number; quantity: number }>): {
  subtotal: number;
  delivery_fee: number;
  taxes: number;
  total: number;
} {
  const subtotal = items.reduce((sum, item) => sum + item.price * item.quantity, 0);
  if (subtotal <= 0) {
    return { subtotal: 0, delivery_fee: 0, taxes: 0, total: 0 };
  }
  const delivery_fee = DELIVERY_FEE_FLAT;
  const taxes = Math.round(subtotal * GST_RATE);
  const total = subtotal + delivery_fee + taxes;
  return { subtotal, delivery_fee, taxes, total };
}

export function computeCartHash(
  userId: string,
  restaurantId: string | null,
  items: Array<Pick<CartItem, 'dish_id' | 'quantity' | 'price'>>,
): string {
  const canonical = items
    .map((i) => `${i.dish_id}:${i.quantity}:${i.price}`)
    .sort()
    .join('|');
  return crypto
    .createHash('sha256')
    .update(`${userId}::${restaurantId ?? 'none'}::${canonical}`)
    .digest('hex')
    .slice(0, 24);
}
