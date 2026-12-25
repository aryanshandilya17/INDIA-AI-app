import type {
  CartSummary,
  ChatMessage,
  DietType,
  Dish,
  EvalIntent,
  EvalRunSummary,
  OrderConfirmation,
  OrderRecord,
  Restaurant,
  ToolTraceEntry,
  UserProfile,
} from '../../shared/types.ts';

export class ApiError extends Error {
  status: number;
  code: string;
  constructor(message: string, status: number, code = 'API_ERROR') {
    super(message);
    this.status = status;
    this.code = code;
  }
}

async function request<T>(
  path: string,
  token: string | null,
  options: RequestInit = {},
): Promise<T> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...((options.headers as Record<string, string>) ?? {}),
  };
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }
  const res = await fetch(path, { ...options, headers });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new ApiError(
      data?.error || `Request failed (${res.status})`,
      res.status,
      data?.code || 'REQUEST_FAILED',
    );
  }
  return data as T;
}

export interface AuthResponse {
  user: UserProfile;
  token: string;
  expires_at: string;
}

export const api = {
  signup(payload: {
    name: string;
    email: string;
    password: string;
    city: string;
    address: string;
    diet: DietType;
    allergens: string[];
    budget: number;
  }) {
    return request<AuthResponse>('/api/auth/signup', null, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  login(email: string, password: string) {
    return request<AuthResponse>('/api/auth/login', null, {
      method: 'POST',
      body: JSON.stringify({ email, password }),
    });
  },

  createGuestEvalToken(profile: {
    name: string;
    city: string;
    address: string;
    diet: DietType;
    allergens: string[];
    budget: number;
  }) {
    return request<AuthResponse & { profile: UserProfile; user_id: string }>(
      '/api/eval/token',
      null,
      {
        method: 'POST',
        body: JSON.stringify(profile),
      },
    );
  },

  logout(token: string) {
    return request<{ ok: boolean }>('/api/auth/logout', token, { method: 'POST' });
  },

  updateProfile(
    token: string,
    updates: Partial<Pick<UserProfile, 'name' | 'city' | 'address' | 'diet' | 'allergens' | 'budget'>>,
  ) {
    return request<{ user: UserProfile }>('/api/profile', token, {
      method: 'PUT',
      body: JSON.stringify(updates),
    });
  },

  getRestaurants(
    token: string,
    filters: {
      query?: string;
      city?: string;
      cuisine?: string;
      diet?: string;
      max_price?: number;
      min_rating?: number;
      max_eta?: number;
      open_only?: boolean;
      limit?: number;
    } = {},
  ) {
    const params = new URLSearchParams();
    Object.entries(filters).forEach(([k, v]) => {
      if (v !== undefined && v !== '' && v !== null) {
        params.set(k, String(v));
      }
    });
    return request<{ count: number; restaurants: Restaurant[] }>(
      `/api/restaurants?${params.toString()}`,
      token,
    );
  },

  getMenu(
    token: string,
    restaurantId: string,
    filters: { query?: string; diet?: string; spice_level?: string; safe_only?: boolean } = {},
  ) {
    const params = new URLSearchParams();
    Object.entries(filters).forEach(([k, v]) => {
      if (v !== undefined && v !== '' && v !== null) {
        params.set(k, String(v));
      }
    });
    return request<{
      restaurant: Restaurant;
      dishes: Dish[];
      injection_guard: { detected: boolean; patterns: string[] };
      raw_description_audit: { flagged: boolean; patterns: string[]; raw_text: string };
    }>(`/api/restaurants/${encodeURIComponent(restaurantId)}/menu?${params.toString()}`, token);
  },

  getCart(token: string) {
    return request<CartSummary>('/api/cart', token);
  },

  addToCart(token: string, dish_id: string, quantity = 1, replace_cart = false) {
    return request<CartSummary>('/api/cart/items', token, {
      method: 'POST',
      body: JSON.stringify({ dish_id, quantity, replace_cart }),
    });
  },

  updateCartQuantity(token: string, dish_id: string, quantity: number) {
    return request<CartSummary>(`/api/cart/items/${encodeURIComponent(dish_id)}`, token, {
      method: 'PATCH',
      body: JSON.stringify({ quantity }),
    });
  },

  removeCartItem(token: string, dish_id: string) {
    return request<CartSummary>(`/api/cart/items/${encodeURIComponent(dish_id)}`, token, {
      method: 'DELETE',
    });
  },

  clearCart(token: string) {
    return request<CartSummary>('/api/cart', token, { method: 'DELETE' });
  },

  previewOrder(token: string) {
    return request<{
      cart: CartSummary;
      confirmation: OrderConfirmation;
      requires_high_value_confirmation: boolean;
      message: string;
    }>('/api/orders/preview', token, { method: 'POST' });
  },

  placeOrder(token: string, confirmation_id: string, high_value_confirmed: boolean) {
    return request<OrderRecord>('/api/orders', token, {
      method: 'POST',
      body: JSON.stringify({ confirmation_id, high_value_confirmed }),
    });
  },

  getOrders(token: string) {
    return request<{ orders: OrderRecord[] }>('/api/orders', token);
  },

  cancelOrder(token: string, orderId: string, reason = 'Cancelled by user') {
    return request<OrderRecord>(`/api/orders/${encodeURIComponent(orderId)}/cancel`, token, {
      method: 'POST',
      body: JSON.stringify({ reason }),
    });
  },

  advanceOrder(token: string, orderId: string) {
    return request<OrderRecord>(`/api/orders/${encodeURIComponent(orderId)}/advance`, token, {
      method: 'POST',
    });
  },

  getChatHistory(token: string) {
    return request<{ messages: ChatMessage[] }>('/api/chat/history', token);
  },

  clearChatHistory(token: string) {
    return request<{ ok: boolean }>('/api/chat/history', token, { method: 'DELETE' });
  },

  getEvalIntents(token: string) {
    return request<{ intents: EvalIntent[] }>('/api/eval/intents', token);
  },

  getEvalRuns(token: string) {
    return request<{ runs: EvalRunSummary[] }>('/api/eval/runs', token);
  },

  runEvalSuite(token: string, count: number) {
    return request<EvalRunSummary>('/api/eval/run', token, {
      method: 'POST',
      body: JSON.stringify({ count }),
    });
  },

  getMcpTools(token: string) {
    return request<{
      endpoint: string;
      transport: string;
      tools: Array<{ name: string; description: string; inputSchema: Record<string, unknown> }>;
    }>('/api/mcp/tools', token);
  },
};

export interface StreamHandlers {
  onUserMessage?: (msg: ChatMessage) => void;
  onToolCall?: (call: { id: string; tool_name: string; arguments: Record<string, unknown> }) => void;
  onToolResult?: (trace: ToolTraceEntry) => void;
  onTextDelta?: (delta: string) => void;
  onCartUpdated?: (cart: CartSummary) => void;
  onConfirmationRequired?: (conf: OrderConfirmation) => void;
  onOrderUpdated?: (order: OrderRecord) => void;
  onDone?: (payload: { message: ChatMessage; tool_calls: number; estimated_cost_usd: number }) => void;
  onError?: (err: string) => void;
}

export async function streamChat(
  token: string,
  message: string,
  handlers: StreamHandlers,
  options?: { explicit_confirm?: boolean; high_value_confirm?: boolean },
): Promise<void> {
  const res = await fetch('/api/chat/stream', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({
      message,
      explicit_confirm: options?.explicit_confirm,
      high_value_confirm: options?.high_value_confirm,
    }),
  });

  if (!res.ok || !res.body) {
    const data = await res.json().catch(() => ({}));
    throw new Error(data?.error || `Stream failed (${res.status})`);
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });

    const blocks = buffer.split('\n\n');
    buffer = blocks.pop() ?? '';

    for (const block of blocks) {
      const lines = block.split('\n');
      let event = '';
      let dataStr = '';
      for (const line of lines) {
        if (line.startsWith('event:')) event = line.slice(6).trim();
        else if (line.startsWith('data:')) dataStr += line.slice(5).trim();
      }
      if (!event || !dataStr) continue;
      try {
        const parsed = JSON.parse(dataStr);
        switch (event) {
          case 'user_message':
            handlers.onUserMessage?.(parsed);
            break;
          case 'tool_call':
            handlers.onToolCall?.(parsed);
            break;
          case 'tool_result':
            handlers.onToolResult?.(parsed);
            break;
          case 'text_delta':
            handlers.onTextDelta?.(parsed.delta ?? '');
            break;
          case 'cart_updated':
            handlers.onCartUpdated?.(parsed);
            break;
          case 'confirmation_required':
            handlers.onConfirmationRequired?.(parsed);
            break;
          case 'order_updated':
            handlers.onOrderUpdated?.(parsed);
            break;
          case 'done':
            handlers.onDone?.(parsed);
            break;
          case 'error':
            handlers.onError?.(parsed.error || 'Agent error');
            break;
        }
      } catch {
        // Ignore malformed SSE chunk
      }
    }
  }
}
