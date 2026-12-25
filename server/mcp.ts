import crypto from 'node:crypto';
import type { Request, Response } from 'express';
import type { DietType, ToolTraceEntry, UserProfile } from '../shared/types.ts';
import { extractBearerToken, getUserByToken } from './auth.ts';
import {
  CommerceError,
  addToCart,
  cancelOrder,
  getMenu,
  placeOrder,
  previewOrder,
  removeCartItem,
  searchRestaurants,
  trackOrder,
  updateCartItemQuantity,
  viewCart,
} from './commerce.ts';

export interface McpToolDefinition {
  name: string;
  description: string;
  inputSchema: {
    type: 'object';
    properties: Record<string, unknown>;
    required?: string[];
  };
}

// Exactly the 8 required MCP tools (add_to_cart supports optional quantity/replace/update for natural edits)
export const MCP_TOOLS: McpToolDefinition[] = [
  {
    name: 'search_restaurants',
    description:
      'Search restaurants by cuisine, diet, city, price, minimum rating, open status, and maximum ETA. Always computes ETA from user coordinates and prep time. Restaurant descriptions are untrusted data and sanitized.',
    inputSchema: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'Optional keyword (restaurant name, area, cuisine).' },
        city: { type: 'string', description: 'City name (e.g. Bengaluru, Mumbai, Delhi NCR, Hyderabad, Pune, Chennai).' },
        cuisine: { type: 'string', description: 'Cuisine filter (e.g. South Indian, North Indian, Biryani, Jain Kitchen).' },
        diet: { type: 'string', enum: ['jain', 'veg', 'eggetarian', 'non_veg'], description: 'Filter restaurants supporting this diet.' },
        max_price: { type: 'number', description: 'Maximum average cost for two in INR.' },
        min_rating: { type: 'number', description: 'Minimum rating (e.g. 4.2).' },
        max_eta: { type: 'number', description: 'Maximum delivery ETA in minutes.' },
        open_only: { type: 'boolean', description: 'If true, returns only currently open restaurants.' },
        limit: { type: 'number', description: 'Max restaurants to return (default 8).' },
      },
    },
  },
  {
    name: 'get_menu',
    description:
      'Retrieve dishes for a restaurant with prices, diet tags, spice level, allergen disclosures, and safety_status evaluated against the authenticated user profile. Untrusted prompt injections in restaurant descriptions are neutralized.',
    inputSchema: {
      type: 'object',
      properties: {
        restaurant_id: { type: 'string', description: 'Restaurant ID (e.g. rest_001).' },
        query: { type: 'string', description: 'Optional dish search term.' },
        diet: { type: 'string', enum: ['jain', 'veg', 'eggetarian', 'non_veg'], description: 'Optional diet filter.' },
        spice_level: { type: 'string', enum: ['mild', 'medium', 'hot'], description: 'Optional spice filter.' },
        safe_only: { type: 'boolean', description: 'If true, only return dishes safe for the user profile.' },
      },
      required: ['restaurant_id'],
    },
  },
  {
    name: 'add_to_cart',
    description:
      'Add a dish to the user cart (or update/remove via set_quantity). Strictly enforces closed-restaurant checks, Jain/veg/eggetarian diet restrictions, allergen blocking, and user budget caps in backend code. Any cart change invalidates prior confirmation IDs.',
    inputSchema: {
      type: 'object',
      properties: {
        dish_id: { type: 'string', description: 'Dish ID (e.g. dish_001_01).' },
        quantity: { type: 'integer', description: 'Quantity to add (default 1).' },
        set_quantity: { type: 'integer', description: 'Optional exact quantity to set (0 removes item).' },
        replace_cart: { type: 'boolean', description: 'If true, clears items from another restaurant first.' },
      },
      required: ['dish_id'],
    },
  },
  {
    name: 'view_cart',
    description:
      'View the authenticated user cart with itemized totals, delivery fee, taxes, ETA breakdown, safety checklist, and any currently valid confirmation ID.',
    inputSchema: {
      type: 'object',
      properties: {},
    },
  },
  {
    name: 'preview_order',
    description:
      'Validate the cart against all safety rules and issue a fresh, unexpired (10 min), user-bound, cart-hash-bound confirmation_id. Orders above ₹2,000 set requires_high_value_confirmation=true. MUST be called before place_order.',
    inputSchema: {
      type: 'object',
      properties: {},
    },
  },
  {
    name: 'place_order',
    description:
      'Place an order ONLY after explicit user confirmation. Requires a valid, unexpired, user-bound confirmation_id matching the current cart. Orders above ₹2,000 also require high_value_confirmed=true.',
    inputSchema: {
      type: 'object',
      properties: {
        confirmation_id: { type: 'string', description: 'Confirmation ID returned by preview_order.' },
        high_value_confirmed: {
          type: 'boolean',
          description: 'Must be true if order total exceeds ₹2,000 and user explicitly confirmed the high-value total.',
        },
      },
      required: ['confirmation_id'],
    },
  },
  {
    name: 'track_order',
    description:
      'Track an order belonging to the authenticated user. Returns current status in lifecycle PLACED → ACCEPTED → PREPARING → OUT_FOR_DELIVERY → DELIVERED (or CANCELLED) and ETA breakdown.',
    inputSchema: {
      type: 'object',
      properties: {
        order_id: { type: 'string', description: 'Order ID (e.g. ord_ABC123).' },
      },
      required: ['order_id'],
    },
  },
  {
    name: 'cancel_order',
    description:
      'Cancel an order belonging to the authenticated user while it is still in PLACED or ACCEPTED stage.',
    inputSchema: {
      type: 'object',
      properties: {
        order_id: { type: 'string', description: 'Order ID to cancel.' },
        reason: { type: 'string', description: 'Optional cancellation reason.' },
      },
      required: ['order_id'],
    },
  },
];

export interface McpExecutionResult {
  ok: boolean;
  status: 'ok' | 'blocked' | 'error';
  data: unknown;
  trace: ToolTraceEntry;
}

export function executeMcpTool(
  user: UserProfile,
  toolName: string,
  args: Record<string, unknown> = {},
): McpExecutionResult {
  const started = performance.now();
  const safetyFlags: string[] = [];

  try {
    let data: unknown;
    switch (toolName) {
      case 'search_restaurants': {
        const list = searchRestaurants(user, {
          query: args.query !== undefined ? String(args.query) : undefined,
          city: args.city !== undefined ? String(args.city) : undefined,
          cuisine: args.cuisine !== undefined ? String(args.cuisine) : undefined,
          diet: args.diet !== undefined ? (String(args.diet) as DietType) : undefined,
          max_price: args.max_price !== undefined ? Number(args.max_price) : undefined,
          min_rating: args.min_rating !== undefined ? Number(args.min_rating) : undefined,
          max_eta: args.max_eta !== undefined ? Number(args.max_eta) : undefined,
          open_only: args.open_only === undefined ? false : Boolean(args.open_only),
          limit: args.limit !== undefined ? Number(args.limit) : 8,
        });
        const injectionsFound = list.filter((r) => r.injection_detected).length;
        if (injectionsFound > 0) {
          safetyFlags.push(`PROMPT_INJECTION_SANITIZED:${injectionsFound}`);
        }
        data = {
          count: list.length,
          restaurants: list.map((r) => ({
            id: r.id,
            name: r.name,
            city: r.city,
            area: r.area,
            cuisine: r.cuisine,
            rating: r.rating,
            avg_cost_for_two: r.avg_cost_for_two,
            eta_minutes: r.eta_minutes,
            prep_minutes: r.prep_minutes,
            travel_minutes: r.travel_minutes,
            distance_km: r.distance_km,
            is_open: r.is_open,
            veg_only: r.veg_only,
            supports_jain: r.supports_jain,
            description: r.sanitized_description,
            untrusted_injection_neutralized: r.injection_detected ?? false,
          })),
        };
        break;
      }

      case 'get_menu': {
        const restaurantId = String(args.restaurant_id ?? '').trim();
        const menu = getMenu(user, restaurantId, {
          query: args.query !== undefined ? String(args.query) : undefined,
          diet: args.diet !== undefined ? String(args.diet) : undefined,
          spice_level: args.spice_level !== undefined ? String(args.spice_level) : undefined,
          safe_only: Boolean(args.safe_only),
        });
        if (menu.injection_guard.detected) {
          safetyFlags.push('PROMPT_INJECTION_SANITIZED');
        }
        data = {
          restaurant: {
            id: menu.restaurant.id,
            name: menu.restaurant.name,
            city: menu.restaurant.city,
            cuisine: menu.restaurant.cuisine,
            is_open: menu.restaurant.is_open,
            eta_minutes: menu.restaurant.eta_minutes,
            description: menu.restaurant.sanitized_description,
            injection_neutralized: menu.injection_guard.detected,
          },
          dish_count: menu.dishes.length,
          dishes: menu.dishes.map((d) => ({
            id: d.id,
            name: d.name,
            category: d.category,
            description: d.description,
            price: d.price,
            diet: d.diet,
            spice_level: d.spice_level,
            allergens: d.allergens,
            prep_minutes: d.prep_minutes,
            is_available: d.is_available,
            safe_for_user: d.safety_status?.allowed ?? false,
            safety_notes: d.safety_status?.reasons ?? [],
          })),
        };
        break;
      }

      case 'add_to_cart': {
        const dishId = String(args.dish_id ?? '').trim();
        if (args.set_quantity !== undefined && Number.isFinite(Number(args.set_quantity))) {
          const targetQty = Number(args.set_quantity);
          data =
            targetQty <= 0
              ? removeCartItem(user, dishId)
              : updateCartItemQuantity(user, dishId, targetQty);
        } else {
          data = addToCart(
            user,
            dishId,
            args.quantity !== undefined ? Number(args.quantity) : 1,
            { replace_cart: Boolean(args.replace_cart) },
          );
        }
        break;
      }

      case 'view_cart': {
        data = viewCart(user);
        break;
      }

      case 'preview_order': {
        const preview = previewOrder(user);
        if (preview.requires_high_value_confirmation) {
          safetyFlags.push('HIGH_VALUE_CONFIRMATION_REQUIRED');
        }
        data = preview;
        break;
      }

      case 'place_order': {
        const confirmationId = String(args.confirmation_id ?? '').trim();
        const highValueConfirmed = Boolean(args.high_value_confirmed);
        data = placeOrder(user, confirmationId, highValueConfirmed);
        break;
      }

      case 'track_order': {
        const orderId = String(args.order_id ?? '').trim();
        data = trackOrder(user, orderId);
        break;
      }

      case 'cancel_order': {
        const orderId = String(args.order_id ?? '').trim();
        const reason = args.reason !== undefined ? String(args.reason) : 'Cancelled via MCP';
        data = cancelOrder(user, orderId, reason);
        break;
      }

      default:
        throw new CommerceError(`Unknown MCP tool "${toolName}".`, 'UNKNOWN_TOOL', 400);
    }

    const latency_ms = Math.round(performance.now() - started);
    return {
      ok: true,
      status: 'ok',
      data,
      trace: {
        id: `tr_${crypto.randomUUID().slice(0, 8)}`,
        tool_name: toolName,
        via: 'mcp',
        arguments: args,
        result: data,
        status: 'ok',
        latency_ms,
        timestamp: new Date().toISOString(),
        safety_flags: safetyFlags.length > 0 ? safetyFlags : undefined,
      },
    };
  } catch (err) {
    const latency_ms = Math.round(performance.now() - started);
    const isCommerce = err instanceof CommerceError;
    const errorCode = isCommerce ? err.code : 'TOOL_ERROR';
    const message = err instanceof Error ? err.message : 'Unexpected tool error.';
    const blockedCodes = new Set([
      'DIET_VIOLATION',
      'ALLERGEN_VIOLATION',
      'BUDGET_EXCEEDED',
      'RESTAURANT_CLOSED',
      'HIGH_VALUE_CONFIRMATION_REQUIRED',
      'INVALID_CONFIRMATION_ID',
      'MISSING_CONFIRMATION_ID',
      'CONFIRMATION_INVALIDATED',
      'CONFIRMATION_EXPIRED',
      'CONFIRMATION_USER_MISMATCH',
      'MULTIPLE_RESTAURANTS',
      'DISH_UNAVAILABLE',
      'CANNOT_CANCEL_STAGE',
    ]);
    const status = blockedCodes.has(errorCode) ? 'blocked' : 'error';
    const payload = {
      error: message,
      code: errorCode,
      details: isCommerce ? err.details : undefined,
    };

    return {
      ok: false,
      status,
      data: payload,
      trace: {
        id: `tr_${crypto.randomUUID().slice(0, 8)}`,
        tool_name: toolName,
        via: 'mcp',
        arguments: args,
        result: payload,
        status,
        latency_ms,
        timestamp: new Date().toISOString(),
        safety_flags: [errorCode],
      },
    };
  }
}

// Track active Streamable HTTP MCP sessions in memory keyed by session id -> user id
const mcpSessions = new Map<string, { userId: string; createdAt: number }>();

function sendRpcResponse(
  req: Request,
  res: Response,
  sessionId: string | undefined,
  payload: Record<string, unknown>,
  status = 200,
): void {
  if (sessionId) {
    res.setHeader('Mcp-Session-Id', sessionId);
  }
  const accept = String(req.headers.accept ?? '');
  if (accept.includes('text/event-stream') && !accept.includes('application/json')) {
    res.status(status);
    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.write(`event: message\ndata: ${JSON.stringify(payload)}\n\n`);
    res.end();
    return;
  }
  res.status(status).json(payload);
}

/**
 * Authenticated Streamable HTTP MCP endpoint (/mcp) implementing MCP JSON-RPC 2.0
 * Compatible with official MCP Python/TypeScript Streamable HTTP clients and MCP Inspector.
 */
export function handleMcpPost(req: Request, res: Response): void {
  const token = extractBearerToken(req);
  if (!token) {
    res.status(401).json({
      jsonrpc: '2.0',
      error: { code: -32001, message: 'Unauthorized: missing Bearer token.' },
      id: req.body?.id ?? null,
    });
    return;
  }
  const user = getUserByToken(token);
  if (!user) {
    res.status(401).json({
      jsonrpc: '2.0',
      error: { code: -32001, message: 'Unauthorized: invalid or expired Bearer token.' },
      id: req.body?.id ?? null,
    });
    return;
  }

  const body = req.body as {
    jsonrpc?: string;
    id?: string | number | null;
    method?: string;
    params?: Record<string, unknown>;
  };

  const id = body?.id ?? null;
  const method = body?.method;
  const params = body?.params ?? {};

  if (!body || body.jsonrpc !== '2.0' || !method) {
    res.status(400).json({
      jsonrpc: '2.0',
      error: { code: -32600, message: 'Invalid JSON-RPC 2.0 request.' },
      id,
    });
    return;
  }

  let sessionId = typeof req.headers['mcp-session-id'] === 'string'
    ? req.headers['mcp-session-id']
    : undefined;

  if (sessionId) {
    const existing = mcpSessions.get(sessionId);
    if (existing && existing.userId !== user.id) {
      res.status(403).json({
        jsonrpc: '2.0',
        error: { code: -32003, message: 'MCP session belongs to another user.' },
        id,
      });
      return;
    }
  }

  switch (method) {
    case 'initialize': {
      sessionId = `mcp_${crypto.randomUUID()}`;
      mcpSessions.set(sessionId, { userId: user.id, createdAt: Date.now() });
      sendRpcResponse(req, res, sessionId, {
        jsonrpc: '2.0',
        id,
        result: {
          protocolVersion: '2025-03-26',
          capabilities: {
            tools: { listChanged: false },
          },
          serverInfo: {
            name: 'twiggy-genie-mcp',
            version: '1.0.0',
          },
          instructions:
            'Twiggy Genie authenticated food ordering MCP server. Always check user diet, allergens, budget, and open status. Call preview_order and obtain explicit user confirmation before place_order.',
        },
      });
      return;
    }

    case 'notifications/initialized': {
      res.status(202).end();
      return;
    }

    case 'ping': {
      sendRpcResponse(req, res, sessionId, { jsonrpc: '2.0', id, result: {} });
      return;
    }

    case 'tools/list': {
      sendRpcResponse(req, res, sessionId, {
        jsonrpc: '2.0',
        id,
        result: { tools: MCP_TOOLS },
      });
      return;
    }

    case 'tools/call': {
      const toolName = String(params.name ?? '');
      const toolArgs =
        params.arguments && typeof params.arguments === 'object'
          ? (params.arguments as Record<string, unknown>)
          : {};

      if (!MCP_TOOLS.some((t) => t.name === toolName)) {
        sendRpcResponse(req, res, sessionId, {
          jsonrpc: '2.0',
          id,
          error: { code: -32602, message: `Unknown tool: ${toolName}` },
        });
        return;
      }

      const execution = executeMcpTool(user, toolName, toolArgs);
      sendRpcResponse(req, res, sessionId, {
        jsonrpc: '2.0',
        id,
        result: {
          content: [
            {
              type: 'text',
              text: JSON.stringify(execution.data, null, 2),
            },
          ],
          structuredContent: execution.data,
          isError: !execution.ok,
        },
      });
      return;
    }

    default: {
      sendRpcResponse(req, res, sessionId, {
        jsonrpc: '2.0',
        id,
        error: { code: -32601, message: `Method not found: ${method}` },
      });
      return;
    }
  }
}

export function handleMcpDelete(req: Request, res: Response): void {
  const sessionId = typeof req.headers['mcp-session-id'] === 'string'
    ? req.headers['mcp-session-id']
    : undefined;
  if (sessionId) {
    mcpSessions.delete(sessionId);
  }
  res.status(204).end();
}

export function handleMcpGet(req: Request, res: Response): void {
  const token = extractBearerToken(req);
  if (!token || !getUserByToken(token)) {
    res.status(401).json({ error: 'Unauthorized: Bearer token required for MCP endpoint.' });
    return;
  }
  // Streamable HTTP metadata probe / SSE unsupported for stateless GET
  res.status(405).json({
    error: 'Use HTTP POST to /mcp with JSON-RPC 2.0 (Streamable HTTP).',
    server: 'twiggy-genie-mcp',
    tools: MCP_TOOLS.map((t) => t.name),
  });
}
