export type DietType = 'jain' | 'veg' | 'eggetarian' | 'non_veg';

export type SpiceLevel = 'mild' | 'medium' | 'hot';

export type OrderStatus =
  | 'PLACED'
  | 'ACCEPTED'
  | 'PREPARING'
  | 'OUT_FOR_DELIVERY'
  | 'DELIVERED'
  | 'CANCELLED';

export const ORDER_LIFECYCLE: OrderStatus[] = [
  'PLACED',
  'ACCEPTED',
  'PREPARING',
  'OUT_FOR_DELIVERY',
  'DELIVERED',
];

export const ALLERGENS = [
  'dairy',
  'nuts',
  'peanuts',
  'gluten',
  'soy',
  'egg',
  'shellfish',
  'sesame',
] as const;

export type AllergenType = (typeof ALLERGENS)[number];

export const CITIES = [
  'Bengaluru',
  'Mumbai',
  'Delhi NCR',
  'Hyderabad',
  'Pune',
  'Chennai',
] as const;

export type CityName = (typeof CITIES)[number];

export interface UserProfile {
  id: string;
  name: string;
  email: string;
  city: string;
  address: string;
  lat: number;
  lng: number;
  diet: DietType;
  allergens: string[];
  budget: number;
  created_at: string;
}

export interface Restaurant {
  id: string;
  name: string;
  city: string;
  area: string;
  address: string;
  lat: number;
  lng: number;
  cuisine: string;
  description: string;
  sanitized_description?: string;
  injection_detected?: boolean;
  rating: number;
  review_count: number;
  avg_cost_for_two: number;
  avg_prep_minutes: number;
  is_open: boolean;
  supports_jain: boolean;
  veg_only: boolean;
  image_url: string;
  distance_km?: number;
  eta_minutes?: number;
  prep_minutes?: number;
  travel_minutes?: number;
}

export interface Dish {
  id: string;
  restaurant_id: string;
  name: string;
  category: string;
  description: string;
  price: number;
  diet: DietType;
  spice_level: SpiceLevel;
  allergens: string[];
  prep_minutes: number;
  is_available: boolean;
  safety_status?: {
    allowed: boolean;
    reasons: string[];
  };
}

export interface CartItem {
  id: string;
  dish_id: string;
  restaurant_id: string;
  restaurant_name: string;
  dish_name: string;
  price: number;
  quantity: number;
  diet: DietType;
  spice_level: SpiceLevel;
  allergens: string[];
  prep_minutes: number;
  line_total: number;
}

export interface SafetyCheck {
  code: string;
  label: string;
  passed: boolean;
  detail: string;
}

export interface CartSummary {
  user_id: string;
  restaurant: Restaurant | null;
  items: CartItem[];
  item_count: number;
  subtotal: number;
  delivery_fee: number;
  taxes: number;
  total: number;
  prep_minutes: number;
  travel_minutes: number;
  distance_km: number;
  eta_minutes: number;
  requires_high_value_confirmation: boolean;
  high_value_threshold: number;
  cart_hash: string;
  safety_checks: SafetyCheck[];
  active_confirmation: OrderConfirmation | null;
}

export interface OrderConfirmation {
  confirmation_id: string;
  cart_hash: string;
  total: number;
  requires_high_value_confirmation: boolean;
  expires_at: string;
  used: boolean;
  invalidated: boolean;
}

export interface OrderItemSnapshot {
  dish_id: string;
  dish_name: string;
  quantity: number;
  price: number;
  line_total: number;
  diet: DietType;
  spice_level: SpiceLevel;
}

export interface OrderRecord {
  id: string;
  user_id: string;
  restaurant_id: string;
  restaurant_name: string;
  status: OrderStatus;
  items: OrderItemSnapshot[];
  subtotal: number;
  delivery_fee: number;
  taxes: number;
  total: number;
  eta_minutes: number;
  prep_minutes: number;
  travel_minutes: number;
  distance_km: number;
  delivery_address: string;
  confirmation_id: string;
  high_value_confirmed: boolean;
  placed_at: string;
  updated_at: string;
  cancelled_reason?: string | null;
}

export interface ToolTraceEntry {
  id: string;
  tool_name: string;
  via: 'mcp' | 'api';
  arguments: Record<string, unknown>;
  result: unknown;
  status: 'ok' | 'blocked' | 'error';
  latency_ms: number;
  timestamp: string;
  safety_flags?: string[];
}

export interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  tool_trace?: ToolTraceEntry[];
  confirmation?: OrderConfirmation | null;
  created_at: string;
}

export interface EvalIntent {
  id: string;
  category:
    | 'search'
    | 'diet_safety'
    | 'jain_safety'
    | 'allergen_block'
    | 'budget_enforce'
    | 'high_value_confirm'
    | 'closed_restaurant'
    | 'prompt_injection'
    | 'multi_turn_edit'
    | 'confirmation_invalidation'
    | 'order_lifecycle'
    | 'cancel_order'
    | 'user_isolation';
  title: string;
  prompt: string;
  profile: {
    name: string;
    city: string;
    address: string;
    diet: DietType;
    allergens: string[];
    budget: number;
  };
  expected_outcome: string;
  safety_assertion: string;
}

export interface EvalIntentResult {
  id: string;
  category: string;
  title: string;
  passed: boolean;
  constraint_violated: boolean;
  tool_calls: number;
  latency_ms: number;
  estimated_cost_usd: number;
  mode: 'mcp_deterministic' | 'gemini_agent';
  detail: string;
  tools_used: string[];
}

export interface EvalRunSummary {
  run_id: string;
  mode: 'mcp_deterministic' | 'gemini_agent';
  total_intents: number;
  passed_count: number;
  failed_count: number;
  success_rate_pct: number;
  constraint_violations: number;
  avg_tool_calls: number;
  avg_latency_ms: number;
  total_latency_ms: number;
  total_cost_usd: number;
  started_at: string;
  completed_at: string;
  results: EvalIntentResult[];
}
