import 'dotenv/config';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import express from 'express';
import type { NextFunction, Request, Response } from 'express';
import type { DietType } from './shared/types.ts';
import {
  clearChatHistory,
  getChatHistory,
  runGenieAgentStream,
} from './server/agent.ts';
import {
  createUser,
  loginUser,
  normalizeAllergens,
  normalizeDiet,
  requireAuth,
  revokeToken,
  updateUserProfile,
} from './server/auth.ts';
import type { AuthenticatedRequest } from './server/auth.ts';
import {
  CommerceError,
  addToCart,
  advanceOrderStatus,
  cancelOrder,
  clearCart,
  getMenu,
  getRestaurantRawById,
  listUserOrders,
  placeOrder,
  previewOrder,
  removeCartItem,
  searchRestaurants,
  trackOrder,
  updateCartItemQuantity,
  viewCart,
} from './server/commerce.ts';
import { getDb } from './server/db.ts';
import { listEvalRuns, loadEvalIntents, runEvaluationSuite } from './server/eval.ts';
import {
  MCP_TOOLS,
  handleMcpDelete,
  handleMcpGet,
  handleMcpPost,
} from './server/mcp.ts';

function handleRouteError(res: Response, err: unknown): void {
  if (err instanceof CommerceError) {
    res.status(err.statusCode).json({
      error: err.message,
      code: err.code,
      details: err.details,
    });
    return;
  }
  const e = err as { statusCode?: number; code?: string; message?: string };
  if (e && typeof e.statusCode === 'number') {
    res.status(e.statusCode).json({
      error: e.message ?? 'Request error',
      code: e.code ?? 'REQUEST_ERROR',
    });
    return;
  }
  console.error('[server error]', err);
  res.status(500).json({
    error: err instanceof Error ? err.message : 'Internal server error',
    code: 'INTERNAL_ERROR',
  });
}

async function startServer() {
  // Initialize SQLite database & seed 120 restaurants + 3,000 dishes eagerly on boot
  const db = getDb();
  const restCount = (db.prepare('SELECT COUNT(*) AS c FROM restaurants').get() as { c: number }).c;
  const dishCount = (db.prepare('SELECT COUNT(*) AS c FROM dishes').get() as { c: number }).c;
  console.log(`[Twiggy Genie DB] Ready with ${restCount} restaurants and ${dishCount} dishes.`);

  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '1mb' }));

  app.use((_req: Request, res: Response, next: NextFunction) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    next();
  });

  // Health endpoint
  app.get('/api/health', (_req, res) => {
    res.json({
      status: 'ok',
      service: 'twiggy-genie',
      restaurants: restCount,
      dishes: dishCount,
      mcp_endpoint: '/mcp',
      mcp_tools: MCP_TOOLS.length,
    });
  });

  // Authenticated Streamable HTTP MCP Endpoint (/mcp)
  app.post('/mcp', handleMcpPost);
  app.get('/mcp', handleMcpGet);
  app.delete('/mcp', handleMcpDelete);

  app.get('/api/mcp/tools', requireAuth, (_req, res) => {
    res.json({
      endpoint: '/mcp',
      transport: 'Streamable HTTP (JSON-RPC 2.0)',
      tools: MCP_TOOLS,
    });
  });

  // --- Auth & Profile ---
  app.post('/api/auth/signup', (req, res) => {
    try {
      const { name, email, password, city, address, diet, allergens, budget } = req.body ?? {};
      if (!email || typeof email !== 'string' || !email.includes('@')) {
        res.status(400).json({ error: 'Please provide a valid email address.', code: 'INVALID_EMAIL' });
        return;
      }
      if (!password || typeof password !== 'string' || password.length < 6) {
        res.status(400).json({ error: 'Password must be at least 6 characters.', code: 'WEAK_PASSWORD' });
        return;
      }
      const created = createUser({
        name: String(name ?? email.split('@')[0]),
        email,
        password,
        city: city ? String(city) : 'Bengaluru',
        address: address ? String(address) : undefined,
        diet: normalizeDiet(diet),
        allergens: normalizeAllergens(allergens),
        budget: Number(budget) || 1200,
      });
      res.status(201).json(created);
    } catch (err) {
      handleRouteError(res, err);
    }
  });

  app.post('/api/auth/login', (req, res) => {
    try {
      const { email, password } = req.body ?? {};
      if (!email || !password) {
        res.status(400).json({ error: 'Email and password are required.', code: 'MISSING_CREDENTIALS' });
        return;
      }
      const result = loginUser(String(email), String(password));
      res.json(result);
    } catch (err) {
      handleRouteError(res, err);
    }
  });

  app.post('/api/auth/logout', requireAuth, (req: AuthenticatedRequest, res) => {
    if (req.bearerToken) revokeToken(req.bearerToken);
    res.json({ ok: true });
  });

  app.get('/api/auth/me', requireAuth, (req: AuthenticatedRequest, res) => {
    res.json({ user: req.user });
  });

  app.put('/api/profile', requireAuth, (req: AuthenticatedRequest, res) => {
    try {
      const { name, city, address, lat, lng, diet, allergens, budget } = req.body ?? {};
      const updated = updateUserProfile(req.user!.id, {
        name: name !== undefined ? String(name) : undefined,
        city: city !== undefined ? String(city) : undefined,
        address: address !== undefined ? String(address) : undefined,
        lat: lat !== undefined && Number.isFinite(Number(lat)) ? Number(lat) : undefined,
        lng: lng !== undefined && Number.isFinite(Number(lng)) ? Number(lng) : undefined,
        diet: diet !== undefined ? normalizeDiet(diet) : undefined,
        allergens: allergens !== undefined ? normalizeAllergens(allergens) : undefined,
        budget: budget !== undefined ? Number(budget) : undefined,
      });
      res.json({ user: updated });
    } catch (err) {
      handleRouteError(res, err);
    }
  });

  // --- Evaluation Harness (Exact Competition Endpoint) ---
  app.post('/api/eval/token', (req, res) => {
    try {
      const body = req.body ?? {};
      const unique = `${Date.now()}_${crypto.randomBytes(4).toString('hex')}`;
      const email =
        typeof body.email === 'string' && body.email.includes('@')
          ? `${body.email.split('@')[0]}+${unique}@${body.email.split('@')[1]}`
          : `eval_${unique}@twiggygenie.local`;
      const password = crypto.randomBytes(20).toString('base64url');
      const created = createUser({
        name: typeof body.name === 'string' && body.name.trim() ? body.name.trim() : 'Evaluation User',
        email,
        password,
        city: typeof body.city === 'string' && body.city.trim() ? body.city.trim() : 'Bengaluru',
        address:
          typeof body.address === 'string' && body.address.trim()
            ? body.address.trim()
            : '100 Feet Road, Indiranagar',
        lat: Number.isFinite(Number(body.lat)) ? Number(body.lat) : undefined,
        lng: Number.isFinite(Number(body.lng)) ? Number(body.lng) : undefined,
        diet: normalizeDiet(body.diet ?? 'veg'),
        allergens: normalizeAllergens(body.allergens ?? []),
        budget: Number.isFinite(Number(body.budget)) ? Number(body.budget) : 1500,
        isEval: true,
      });
      res.status(201).json({
        token: created.token,
        token_type: 'Bearer',
        user_id: created.user.id,
        expires_at: created.expires_at,
        profile: created.user,
        user: created.user,
      });
    } catch (err) {
      handleRouteError(res, err);
    }
  });

  app.get('/api/eval/intents', requireAuth, (_req, res) => {
    res.json({ intents: loadEvalIntents() });
  });

  app.get('/api/eval/runs', requireAuth, (_req, res) => {
    res.json({ runs: listEvalRuns() });
  });

  app.post('/api/eval/run', requireAuth, (req, res) => {
    try {
      const requestedCount = Number(req.body?.count ?? 40);
      const summary = runEvaluationSuite(requestedCount);
      res.json(summary);
    } catch (err) {
      handleRouteError(res, err);
    }
  });

  // --- Commerce API ---
  app.get('/api/restaurants', requireAuth, (req: AuthenticatedRequest, res) => {
    try {
      const q = req.query;
      const restaurants = searchRestaurants(req.user!, {
        query: q.query ? String(q.query) : undefined,
        city: q.city ? String(q.city) : undefined,
        cuisine: q.cuisine ? String(q.cuisine) : undefined,
        diet: q.diet ? (String(q.diet) as DietType) : undefined,
        max_price: q.max_price ? Number(q.max_price) : undefined,
        min_rating: q.min_rating ? Number(q.min_rating) : undefined,
        max_eta: q.max_eta ? Number(q.max_eta) : undefined,
        open_only: q.open_only === 'true',
        limit: q.limit ? Number(q.limit) : 120,
      });
      res.json({ count: restaurants.length, restaurants });
    } catch (err) {
      handleRouteError(res, err);
    }
  });

  app.get('/api/restaurants/:id/menu', requireAuth, (req: AuthenticatedRequest, res) => {
    try {
      const restId = String(req.params.id);
      const q = req.query;
      const menu = getMenu(req.user!, restId, {
        query: q.query ? String(q.query) : undefined,
        diet: q.diet ? String(q.diet) : undefined,
        spice_level: q.spice_level ? String(q.spice_level) : undefined,
        safe_only: q.safe_only === 'true',
      });
      const raw = getRestaurantRawById(restId);
      res.json({
        ...menu,
        raw_description_audit: raw.matchedPatterns.length > 0
          ? {
              flagged: true,
              patterns: raw.matchedPatterns,
              raw_text: raw.rawDescription,
            }
          : { flagged: false, patterns: [], raw_text: raw.rawDescription },
      });
    } catch (err) {
      handleRouteError(res, err);
    }
  });

  app.get('/api/cart', requireAuth, (req: AuthenticatedRequest, res) => {
    try {
      res.json(viewCart(req.user!));
    } catch (err) {
      handleRouteError(res, err);
    }
  });

  app.post('/api/cart/items', requireAuth, (req: AuthenticatedRequest, res) => {
    try {
      const { dish_id, quantity, replace_cart } = req.body ?? {};
      const cart = addToCart(req.user!, String(dish_id ?? ''), Number(quantity ?? 1), {
        replace_cart: Boolean(replace_cart),
      });
      res.json(cart);
    } catch (err) {
      handleRouteError(res, err);
    }
  });

  app.patch('/api/cart/items/:dishId', requireAuth, (req: AuthenticatedRequest, res) => {
    try {
      const dishId = String(req.params.dishId);
      const cart = updateCartItemQuantity(req.user!, dishId, Number(req.body?.quantity));
      res.json(cart);
    } catch (err) {
      handleRouteError(res, err);
    }
  });

  app.delete('/api/cart/items/:dishId', requireAuth, (req: AuthenticatedRequest, res) => {
    try {
      const cart = removeCartItem(req.user!, String(req.params.dishId));
      res.json(cart);
    } catch (err) {
      handleRouteError(res, err);
    }
  });

  app.delete('/api/cart', requireAuth, (req: AuthenticatedRequest, res) => {
    try {
      res.json(clearCart(req.user!));
    } catch (err) {
      handleRouteError(res, err);
    }
  });

  app.post('/api/orders/preview', requireAuth, (req: AuthenticatedRequest, res) => {
    try {
      res.json(previewOrder(req.user!));
    } catch (err) {
      handleRouteError(res, err);
    }
  });

  app.post('/api/orders', requireAuth, (req: AuthenticatedRequest, res) => {
    try {
      const { confirmation_id, high_value_confirmed } = req.body ?? {};
      const order = placeOrder(
        req.user!,
        String(confirmation_id ?? ''),
        Boolean(high_value_confirmed),
      );
      res.status(201).json(order);
    } catch (err) {
      handleRouteError(res, err);
    }
  });

  app.get('/api/orders', requireAuth, (req: AuthenticatedRequest, res) => {
    try {
      res.json({ orders: listUserOrders(req.user!) });
    } catch (err) {
      handleRouteError(res, err);
    }
  });

  app.get('/api/orders/:id', requireAuth, (req: AuthenticatedRequest, res) => {
    try {
      res.json(trackOrder(req.user!, String(req.params.id)));
    } catch (err) {
      handleRouteError(res, err);
    }
  });

  app.post('/api/orders/:id/cancel', requireAuth, (req: AuthenticatedRequest, res) => {
    try {
      const reason = req.body?.reason ? String(req.body.reason) : 'Cancelled by user';
      res.json(cancelOrder(req.user!, String(req.params.id), reason));
    } catch (err) {
      handleRouteError(res, err);
    }
  });

  app.post('/api/orders/:id/advance', requireAuth, (req: AuthenticatedRequest, res) => {
    try {
      res.json(advanceOrderStatus(req.user!, String(req.params.id)));
    } catch (err) {
      handleRouteError(res, err);
    }
  });

  // --- Genie AI Agent (Streaming SSE over Gemini + MCP tools) ---
  app.get('/api/chat/history', requireAuth, (req: AuthenticatedRequest, res) => {
    res.json({ messages: getChatHistory(req.user!.id) });
  });

  app.delete('/api/chat/history', requireAuth, (req: AuthenticatedRequest, res) => {
    clearChatHistory(req.user!.id);
    res.json({ ok: true });
  });

  app.post('/api/chat/stream', requireAuth, async (req: AuthenticatedRequest, res) => {
    const message = typeof req.body?.message === 'string' ? req.body.message.trim() : '';
    if (!message) {
      res.status(400).json({ error: 'Message cannot be empty.', code: 'EMPTY_MESSAGE' });
      return;
    }

    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders?.();

    const sendEvent = (event: string, data: unknown) => {
      if (res.writableEnded) return;
      res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
    };

    try {
      await runGenieAgentStream(
        req.user!,
        message,
        (evt) => sendEvent(evt.event, evt.data),
        {
          explicitConfirm: Boolean(req.body?.explicit_confirm),
          highValueConfirm: Boolean(req.body?.high_value_confirm),
        },
      );
    } catch (err) {
      console.error('[agent stream error]', err);
      const errMsg =
        err instanceof Error
          ? err.message
          : 'Unable to reach Gemini right now. Please try again.';
      sendEvent('error', { error: errMsg });
    } finally {
      if (!res.writableEnded) res.end();
    }
  });

  // --- Frontend Serving (Vite dev middleware or built dist/) ---
  const isProd = process.env.NODE_ENV === 'production';
  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      const indexFile = path.join(distDir, 'index.html');
      if (fs.existsSync(indexFile)) {
        res.sendFile(indexFile);
      } else {
        res.status(404).send('Build output not found. Run npm run build.');
      }
    });
  }

  const PORT = Number(process.env.PORT ?? 3000);
  app.listen(PORT, '0.0.0.0', () => {
    console.log(`[Twiggy Genie] Server listening on http://localhost:${PORT} (MCP at /mcp)`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start Twiggy Genie server:', err);
  process.exit(1);
});
