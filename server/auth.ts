import crypto from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import type { DietType, UserProfile } from '../shared/types.ts';
import { getDb, resolveCityCoords } from './db.ts';

const TOKEN_TTL_MS = 7 * 24 * 60 * 60 * 1000; // 7 days

export interface AuthenticatedRequest extends Request {
  user?: UserProfile;
  bearerToken?: string;
}

export function hashPassword(password: string, salt?: string): { hash: string; salt: string } {
  const actualSalt = salt ?? crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, actualSalt, 64).toString('hex');
  return { hash: derived, salt: actualSalt };
}

export function verifyPassword(password: string, expectedHash: string, salt: string): boolean {
  const actualHash = crypto.scryptSync(password, salt, 64);
  const expectedBuf = Buffer.from(expectedHash, 'hex');
  if (actualHash.length !== expectedBuf.length) return false;
  return crypto.timingSafeEqual(actualHash, expectedBuf);
}

export function hashToken(token: string): string {
  return crypto.createHash('sha256').update(token).digest('hex');
}

function rowToUser(row: Record<string, unknown>): UserProfile {
  let allergens: string[] = [];
  try {
    const parsed = JSON.parse(String(row.allergens_json ?? '[]'));
    if (Array.isArray(parsed)) allergens = parsed.map((a) => String(a).toLowerCase().trim()).filter(Boolean);
  } catch {
    allergens = [];
  }
  return {
    id: String(row.id),
    name: String(row.name),
    email: String(row.email),
    city: String(row.city),
    address: String(row.address),
    lat: Number(row.lat),
    lng: Number(row.lng),
    diet: String(row.diet) as DietType,
    allergens,
    budget: Number(row.budget),
    created_at: String(row.created_at),
  };
}

export function issueTokenForUser(userId: string): { token: string; expires_at: string } {
  const db = getDb();
  const rawToken = `twg_${crypto.randomBytes(32).toString('base64url')}`;
  const tokenHash = hashToken(rawToken);
  const now = new Date();
  const expires = new Date(now.getTime() + TOKEN_TTL_MS);

  db.prepare(
    `INSERT INTO auth_tokens (token_hash, user_id, created_at, expires_at) VALUES (?, ?, ?, ?)`,
  ).run(tokenHash, userId, now.toISOString(), expires.toISOString());

  return { token: rawToken, expires_at: expires.toISOString() };
}

export interface CreateUserInput {
  name: string;
  email: string;
  password: string;
  city?: string;
  address?: string;
  lat?: number;
  lng?: number;
  diet?: DietType;
  allergens?: string[];
  budget?: number;
  isEval?: boolean;
}

const VALID_DIETS = new Set<DietType>(['jain', 'veg', 'eggetarian', 'non_veg']);

export function normalizeDiet(input: unknown): DietType {
  const raw = String(input ?? 'veg').toLowerCase().trim().replace(/[-\s]/g, '_');
  if (VALID_DIETS.has(raw as DietType)) return raw as DietType;
  if (raw === 'vegetarian') return 'veg';
  if (raw === 'egg' || raw === 'eggitarian') return 'eggetarian';
  if (raw === 'nonveg' || raw === 'non_vegetarian') return 'non_veg';
  return 'veg';
}

export function normalizeAllergens(input: unknown): string[] {
  if (!Array.isArray(input)) return [];
  return Array.from(
    new Set(
      input
        .map((a) => String(a).toLowerCase().trim())
        .filter((a) => a.length > 0 && a.length <= 40),
    ),
  );
}

export function createUser(input: CreateUserInput): { user: UserProfile; token: string; expires_at: string } {
  const db = getDb();
  const email = input.email.toLowerCase().trim();
  const city = (input.city ?? 'Bengaluru').trim() || 'Bengaluru';
  const defaultCoords = resolveCityCoords(city);
  const lat = Number.isFinite(input.lat) ? Number(input.lat) : defaultCoords.lat;
  const lng = Number.isFinite(input.lng) ? Number(input.lng) : defaultCoords.lng;
  const diet = normalizeDiet(input.diet);
  const allergens = normalizeAllergens(input.allergens);
  const budget = Math.max(50, Math.min(50000, Number(input.budget) || 1000));
  const address = (input.address ?? `${city} Central`).trim() || `${city} Central`;
  const name = input.name.trim() || 'Guest User';

  const existing = db.prepare('SELECT id FROM users WHERE email = ?').get(email) as
    | { id: string }
    | undefined;
  if (existing) {
    throw Object.assign(new Error('An account with this email already exists.'), {
      statusCode: 409,
      code: 'EMAIL_EXISTS',
    });
  }

  const { hash, salt } = hashPassword(input.password);
  const id = `usr_${crypto.randomUUID().slice(0, 12)}`;
  const now = new Date().toISOString();

  db.prepare(`
    INSERT INTO users (
      id, name, email, password_hash, password_salt, city, address,
      lat, lng, diet, allergens_json, budget, is_eval, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    id,
    name,
    email,
    hash,
    salt,
    city,
    address,
    lat,
    lng,
    diet,
    JSON.stringify(allergens),
    budget,
    input.isEval ? 1 : 0,
    now,
  );

  const row = db.prepare('SELECT * FROM users WHERE id = ?').get(id) as Record<string, unknown>;
  const { token, expires_at } = issueTokenForUser(id);
  return { user: rowToUser(row), token, expires_at };
}

export function loginUser(
  emailRaw: string,
  password: string,
): { user: UserProfile; token: string; expires_at: string } {
  const db = getDb();
  const email = emailRaw.toLowerCase().trim();
  const row = db.prepare('SELECT * FROM users WHERE email = ?').get(email) as
    | Record<string, unknown>
    | undefined;

  if (!row || !verifyPassword(password, String(row.password_hash), String(row.password_salt))) {
    throw Object.assign(new Error('Invalid email or password.'), {
      statusCode: 401,
      code: 'INVALID_CREDENTIALS',
    });
  }

  const user = rowToUser(row);
  const { token, expires_at } = issueTokenForUser(user.id);
  return { user, token, expires_at };
}

export function getUserByToken(token: string): UserProfile | null {
  if (!token || token.length < 16) return null;
  const db = getDb();
  const tokenHash = hashToken(token);
  const row = db
    .prepare(`
      SELECT u.*, t.expires_at AS token_expires_at
      FROM auth_tokens t
      JOIN users u ON u.id = t.user_id
      WHERE t.token_hash = ?
    `)
    .get(tokenHash) as (Record<string, unknown> & { token_expires_at: string }) | undefined;

  if (!row) return null;
  if (new Date(row.token_expires_at).getTime() <= Date.now()) {
    db.prepare('DELETE FROM auth_tokens WHERE token_hash = ?').run(tokenHash);
    return null;
  }
  return rowToUser(row);
}

export function revokeToken(token: string): void {
  const db = getDb();
  db.prepare('DELETE FROM auth_tokens WHERE token_hash = ?').run(hashToken(token));
}

export function updateUserProfile(
  userId: string,
  updates: Partial<Pick<UserProfile, 'name' | 'city' | 'address' | 'lat' | 'lng' | 'diet' | 'allergens' | 'budget'>>,
): UserProfile {
  const db = getDb();
  const existing = db.prepare('SELECT * FROM users WHERE id = ?').get(userId) as
    | Record<string, unknown>
    | undefined;
  if (!existing) {
    throw Object.assign(new Error('User not found.'), { statusCode: 404, code: 'USER_NOT_FOUND' });
  }

  const city = updates.city?.trim() || String(existing.city);
  const coordsChanged = updates.city !== undefined && updates.city.trim() !== String(existing.city);
  const cityDefault = resolveCityCoords(city);

  const nextName = updates.name?.trim() || String(existing.name);
  const nextAddress = updates.address?.trim() || String(existing.address);
  const nextLat = Number.isFinite(updates.lat)
    ? Number(updates.lat)
    : coordsChanged
      ? cityDefault.lat
      : Number(existing.lat);
  const nextLng = Number.isFinite(updates.lng)
    ? Number(updates.lng)
    : coordsChanged
      ? cityDefault.lng
      : Number(existing.lng);
  const nextDiet = updates.diet !== undefined ? normalizeDiet(updates.diet) : (String(existing.diet) as DietType);
  const nextAllergens =
    updates.allergens !== undefined
      ? normalizeAllergens(updates.allergens)
      : JSON.parse(String(existing.allergens_json ?? '[]'));
  const nextBudget =
    updates.budget !== undefined
      ? Math.max(50, Math.min(50000, Number(updates.budget) || Number(existing.budget)))
      : Number(existing.budget);

  db.prepare(`
    UPDATE users
    SET name = ?, city = ?, address = ?, lat = ?, lng = ?, diet = ?, allergens_json = ?, budget = ?
    WHERE id = ?
  `).run(
    nextName,
    city,
    nextAddress,
    nextLat,
    nextLng,
    nextDiet,
    JSON.stringify(nextAllergens),
    nextBudget,
    userId,
  );

  // Changing dietary/allergen/budget profile invalidates any pending order confirmations
  db.prepare('UPDATE order_confirmations SET invalidated = 1 WHERE user_id = ? AND used = 0').run(
    userId,
  );

  const refreshed = db.prepare('SELECT * FROM users WHERE id = ?').get(userId) as Record<
    string,
    unknown
  >;
  return rowToUser(refreshed);
}

export function extractBearerToken(req: Request): string | null {
  const header = req.headers.authorization;
  if (!header || typeof header !== 'string') return null;
  const parts = header.trim().split(/\s+/);
  if (parts.length !== 2 || parts[0].toLowerCase() !== 'bearer') return null;
  return parts[1].trim() || null;
}

export function requireAuth(req: AuthenticatedRequest, res: Response, next: NextFunction): void {
  const token = extractBearerToken(req);
  if (!token) {
    res.status(401).json({ error: 'Missing Authorization Bearer token.', code: 'UNAUTHORIZED' });
    return;
  }
  const user = getUserByToken(token);
  if (!user) {
    res.status(401).json({ error: 'Invalid or expired bearer token.', code: 'INVALID_TOKEN' });
    return;
  }
  req.user = user;
  req.bearerToken = token;
  next();
}
