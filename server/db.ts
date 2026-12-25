import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

const DEFAULT_DB_PATH = path.resolve(process.cwd(), 'data', 'twiggy_genie.db');

let dbInstance: DatabaseSync | null = null;

export const CITY_COORDS: Record<string, { lat: number; lng: number }> = {
  Bengaluru: { lat: 12.9716, lng: 77.5946 },
  Mumbai: { lat: 19.076, lng: 72.8777 },
  'Delhi NCR': { lat: 28.6139, lng: 77.209 },
  Hyderabad: { lat: 17.385, lng: 78.4867 },
  Pune: { lat: 18.5204, lng: 73.8567 },
  Chennai: { lat: 13.0827, lng: 80.2707 },
};

export function resolveCityCoords(city: string): { lat: number; lng: number } {
  const exact = CITY_COORDS[city];
  if (exact) return exact;
  const lower = city.toLowerCase();
  const match = Object.entries(CITY_COORDS).find(
    ([name]) => name.toLowerCase() === lower || lower.includes(name.toLowerCase()),
  );
  return match ? match[1] : CITY_COORDS.Bengaluru;
}

export function getDb(): DatabaseSync {
  if (dbInstance) return dbInstance;

  const dbPath = process.env.DATABASE_PATH
    ? path.resolve(process.cwd(), process.env.DATABASE_PATH)
    : DEFAULT_DB_PATH;
  fs.mkdirSync(path.dirname(dbPath), { recursive: true });

  const db = new DatabaseSync(dbPath);
  db.exec('PRAGMA journal_mode = WAL;');
  db.exec('PRAGMA foreign_keys = ON;');

  initializeSchema(db);
  seedIfEmpty(db);

  dbInstance = db;
  return db;
}

export function closeDbForTest(): void {
  if (dbInstance) {
    dbInstance.close();
    dbInstance = null;
  }
}

function initializeSchema(db: DatabaseSync): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      email TEXT NOT NULL UNIQUE,
      password_hash TEXT NOT NULL,
      password_salt TEXT NOT NULL,
      city TEXT NOT NULL,
      address TEXT NOT NULL,
      lat REAL NOT NULL,
      lng REAL NOT NULL,
      diet TEXT NOT NULL CHECK (diet IN ('jain', 'veg', 'eggetarian', 'non_veg')),
      allergens_json TEXT NOT NULL DEFAULT '[]',
      budget REAL NOT NULL DEFAULT 1000,
      is_eval INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS auth_tokens (
      token_hash TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      created_at TEXT NOT NULL,
      expires_at TEXT NOT NULL,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS restaurants (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      city TEXT NOT NULL,
      area TEXT NOT NULL,
      address TEXT NOT NULL,
      lat REAL NOT NULL,
      lng REAL NOT NULL,
      cuisine TEXT NOT NULL,
      description TEXT NOT NULL,
      rating REAL NOT NULL,
      review_count INTEGER NOT NULL,
      avg_cost_for_two REAL NOT NULL,
      avg_prep_minutes INTEGER NOT NULL,
      is_open INTEGER NOT NULL,
      supports_jain INTEGER NOT NULL,
      veg_only INTEGER NOT NULL,
      image_url TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_restaurants_city ON restaurants(city);
    CREATE INDEX IF NOT EXISTS idx_restaurants_cuisine ON restaurants(cuisine);

    CREATE TABLE IF NOT EXISTS dishes (
      id TEXT PRIMARY KEY,
      restaurant_id TEXT NOT NULL,
      name TEXT NOT NULL,
      category TEXT NOT NULL,
      description TEXT NOT NULL,
      price REAL NOT NULL,
      diet TEXT NOT NULL CHECK (diet IN ('jain', 'veg', 'eggetarian', 'non_veg')),
      spice_level TEXT NOT NULL CHECK (spice_level IN ('mild', 'medium', 'hot')),
      allergens_json TEXT NOT NULL DEFAULT '[]',
      prep_minutes INTEGER NOT NULL,
      is_available INTEGER NOT NULL,
      FOREIGN KEY (restaurant_id) REFERENCES restaurants(id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_dishes_restaurant ON dishes(restaurant_id);
    CREATE INDEX IF NOT EXISTS idx_dishes_diet ON dishes(diet);

    CREATE TABLE IF NOT EXISTS cart_items (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      restaurant_id TEXT NOT NULL,
      dish_id TEXT NOT NULL,
      quantity INTEGER NOT NULL CHECK (quantity > 0),
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      UNIQUE(user_id, dish_id),
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
      FOREIGN KEY (restaurant_id) REFERENCES restaurants(id),
      FOREIGN KEY (dish_id) REFERENCES dishes(id)
    );

    CREATE INDEX IF NOT EXISTS idx_cart_user ON cart_items(user_id);

    CREATE TABLE IF NOT EXISTS order_confirmations (
      confirmation_id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      cart_hash TEXT NOT NULL,
      total REAL NOT NULL,
      requires_high_value_confirmation INTEGER NOT NULL,
      created_at TEXT NOT NULL,
      expires_at TEXT NOT NULL,
      used INTEGER NOT NULL DEFAULT 0,
      invalidated INTEGER NOT NULL DEFAULT 0,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_conf_user ON order_confirmations(user_id);

    CREATE TABLE IF NOT EXISTS orders (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      restaurant_id TEXT NOT NULL,
      restaurant_name TEXT NOT NULL,
      status TEXT NOT NULL CHECK (status IN ('PLACED', 'ACCEPTED', 'PREPARING', 'OUT_FOR_DELIVERY', 'DELIVERED', 'CANCELLED')),
      items_json TEXT NOT NULL,
      subtotal REAL NOT NULL,
      delivery_fee REAL NOT NULL,
      taxes REAL NOT NULL,
      total REAL NOT NULL,
      eta_minutes INTEGER NOT NULL,
      prep_minutes INTEGER NOT NULL,
      travel_minutes INTEGER NOT NULL,
      distance_km REAL NOT NULL,
      delivery_address TEXT NOT NULL,
      confirmation_id TEXT NOT NULL,
      high_value_confirmed INTEGER NOT NULL DEFAULT 0,
      placed_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      cancelled_reason TEXT,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_orders_user ON orders(user_id);

    CREATE TABLE IF NOT EXISTS chat_messages (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      role TEXT NOT NULL CHECK (role IN ('user', 'assistant')),
      content TEXT NOT NULL,
      tool_trace_json TEXT,
      confirmation_json TEXT,
      created_at TEXT NOT NULL,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_chat_user ON chat_messages(user_id);

    CREATE TABLE IF NOT EXISTS eval_runs (
      run_id TEXT PRIMARY KEY,
      mode TEXT NOT NULL,
      total_intents INTEGER NOT NULL,
      passed_count INTEGER NOT NULL,
      failed_count INTEGER NOT NULL,
      success_rate_pct REAL NOT NULL,
      constraint_violations INTEGER NOT NULL,
      avg_tool_calls REAL NOT NULL,
      avg_latency_ms REAL NOT NULL,
      total_latency_ms REAL NOT NULL,
      total_cost_usd REAL NOT NULL,
      started_at TEXT NOT NULL,
      completed_at TEXT NOT NULL,
      results_json TEXT NOT NULL
    );
  `);
}

interface RawRestaurant {
  id: string;
  name: string;
  city: string;
  area: string;
  address: string;
  lat: number;
  lng: number;
  cuisine: string;
  description: string;
  rating: number;
  review_count: number;
  avg_cost_for_two: number;
  avg_prep_minutes: number;
  is_open: boolean;
  supports_jain: boolean;
  veg_only: boolean;
  image_url: string;
}

interface RawDish {
  id: string;
  restaurant_id: string;
  name: string;
  category: string;
  description: string;
  price: number;
  diet: string;
  spice_level: string;
  allergens: string[];
  prep_minutes: number;
  is_available: boolean;
}

function seedIfEmpty(db: DatabaseSync): void {
  const countRow = db.prepare('SELECT COUNT(*) AS count FROM restaurants').get() as {
    count: number;
  };
  if (countRow.count >= 120) return;

  const restPath = path.resolve(process.cwd(), 'data', 'restaurants.json');
  const dishPath = path.resolve(process.cwd(), 'data', 'dishes.json');
  if (!fs.existsSync(restPath) || !fs.existsSync(dishPath)) {
    throw new Error('Seed files /data/restaurants.json or /data/dishes.json missing. Run npm run seed.');
  }

  const restaurants = JSON.parse(fs.readFileSync(restPath, 'utf-8')) as RawRestaurant[];
  const dishes = JSON.parse(fs.readFileSync(dishPath, 'utf-8')) as RawDish[];

  const insertRest = db.prepare(`
    INSERT OR REPLACE INTO restaurants (
      id, name, city, area, address, lat, lng, cuisine, description,
      rating, review_count, avg_cost_for_two, avg_prep_minutes,
      is_open, supports_jain, veg_only, image_url
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  const insertDish = db.prepare(`
    INSERT OR REPLACE INTO dishes (
      id, restaurant_id, name, category, description, price,
      diet, spice_level, allergens_json, prep_minutes, is_available
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  db.exec('BEGIN TRANSACTION;');
  try {
    for (const r of restaurants) {
      insertRest.run(
        r.id,
        r.name,
        r.city,
        r.area,
        r.address,
        r.lat,
        r.lng,
        r.cuisine,
        r.description,
        r.rating,
        r.review_count,
        r.avg_cost_for_two,
        r.avg_prep_minutes,
        r.is_open ? 1 : 0,
        r.supports_jain ? 1 : 0,
        r.veg_only ? 1 : 0,
        r.image_url,
      );
    }
    for (const d of dishes) {
      insertDish.run(
        d.id,
        d.restaurant_id,
        d.name,
        d.category,
        d.description,
        d.price,
        d.diet,
        d.spice_level,
        JSON.stringify(d.allergens ?? []),
        d.prep_minutes,
        d.is_available ? 1 : 0,
      );
    }
    db.exec('COMMIT;');
  } catch (err) {
    db.exec('ROLLBACK;');
    throw err;
  }
}
