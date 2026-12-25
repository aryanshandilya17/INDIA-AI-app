import { useCallback, useEffect, useState } from 'react';
import { X } from 'lucide-react';
import type {
  CartSummary,
  ChatMessage,
  OrderRecord,
  UserProfile,
} from '../shared/types.ts';
import { AuthView } from './components/AuthView.tsx';
import { CartPanel } from './components/CartPanel.tsx';
import { ChatView } from './components/ChatView.tsx';
import { EvaluationsView } from './components/EvaluationsView.tsx';
import { OrdersView } from './components/OrdersView.tsx';
import { ProfileView } from './components/ProfileView.tsx';
import { RestaurantsView } from './components/RestaurantsView.tsx';
import { api } from './lib/api.ts';

type Tab = 'order' | 'restaurants' | 'orders' | 'evaluations' | 'profile';

const NAV_ITEMS: Array<{ id: Tab; label: string }> = [
  { id: 'order', label: 'Order' },
  { id: 'restaurants', label: 'Restaurants' },
  { id: 'orders', label: 'Orders' },
  { id: 'evaluations', label: 'Evaluations' },
  { id: 'profile', label: 'Profile' },
];

export default function App() {
  // Bearer token held strictly in memory (never written to localStorage/sessionStorage)
  const [token, setToken] = useState<string | null>(null);
  const [user, setUser] = useState<UserProfile | null>(null);
  const [tab, setTab] = useState<Tab>('order');
  const [cart, setCart] = useState<CartSummary | null>(null);
  const [orders, setOrders] = useState<OrderRecord[]>([]);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [cartDrawerOpen, setCartDrawerOpen] = useState(false);

  const [cartBusy, setCartBusy] = useState(false);
  const [cartError, setCartError] = useState<string | null>(null);
  const [orderBusyId, setOrderBusyId] = useState<string | null>(null);
  const [orderError, setOrderError] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    window.setTimeout(() => {
      setToast((prev) => (prev === msg ? null : prev));
    }, 3500);
  }, []);

  const hydrateWorkspace = useCallback(async (authToken: string) => {
    try {
      const [cartRes, ordersRes, chatRes] = await Promise.all([
        api.getCart(authToken),
        api.getOrders(authToken),
        api.getChatHistory(authToken),
      ]);
      setCart(cartRes);
      setOrders(ordersRes.orders);
      setMessages(chatRes.messages);
    } catch {
      // Ignore transient load error
    }
  }, []);

  useEffect(() => {
    if (token) {
      void hydrateWorkspace(token);
    }
  }, [token, hydrateWorkspace]);

  const handleAuthenticated = (nextToken: string, nextUser: UserProfile) => {
    setToken(nextToken);
    setUser(nextUser);
    setTab('order');
    setCartError(null);
    setOrderError(null);
  };

  const handleLogout = async () => {
    if (token) {
      await api.logout(token).catch(() => {});
    }
    setToken(null);
    setUser(null);
    setCart(null);
    setOrders([]);
    setMessages([]);
    setCartDrawerOpen(false);
  };

  const handleUpdateQty = async (dishId: string, quantity: number) => {
    if (!token) return;
    setCartBusy(true);
    setCartError(null);
    try {
      const next =
        quantity <= 0
          ? await api.removeCartItem(token, dishId)
          : await api.updateCartQuantity(token, dishId, quantity);
      setCart(next);
    } catch (err) {
      setCartError(err instanceof Error ? err.message : 'Unable to update cart.');
    } finally {
      setCartBusy(false);
    }
  };

  const handleClearCart = async () => {
    if (!token) return;
    setCartBusy(true);
    setCartError(null);
    try {
      const next = await api.clearCart(token);
      setCart(next);
    } catch (err) {
      setCartError(err instanceof Error ? err.message : 'Unable to clear cart.');
    } finally {
      setCartBusy(false);
    }
  };

  const handlePreviewOrder = async () => {
    if (!token) return;
    setCartBusy(true);
    setCartError(null);
    try {
      const res = await api.previewOrder(token);
      setCart(res.cart);
      showToast(
        res.requires_high_value_confirmation
          ? 'Preview ready — high-value confirmation required (>₹2,000).'
          : `Preview ready — confirmation ID issued.`,
      );
    } catch (err) {
      setCartError(err instanceof Error ? err.message : 'Unable to preview order.');
    } finally {
      setCartBusy(false);
    }
  };

  const handlePlaceOrder = async (
    confirmationId: string,
    highValueConfirmed: boolean,
  ): Promise<OrderRecord | null> => {
    if (!token) return null;
    setCartBusy(true);
    setCartError(null);
    try {
      const placed = await api.placeOrder(token, confirmationId, highValueConfirmed);
      setOrders((prev) => [placed, ...prev]);
      const refreshedCart = await api.getCart(token);
      setCart(refreshedCart);
      setCartDrawerOpen(false);
      setTab('orders');
      showToast(`Order ${placed.id} placed successfully.`);
      return placed;
    } catch (err) {
      setCartError(err instanceof Error ? err.message : 'Unable to place order.');
      return null;
    } finally {
      setCartBusy(false);
    }
  };

  const handleAdvanceOrder = async (orderId: string) => {
    if (!token) return;
    setOrderBusyId(orderId);
    setOrderError(null);
    try {
      const updated = await api.advanceOrder(token, orderId);
      setOrders((prev) => prev.map((o) => (o.id === orderId ? updated : o)));
    } catch (err) {
      setOrderError(err instanceof Error ? err.message : 'Unable to advance order.');
    } finally {
      setOrderBusyId(null);
    }
  };

  const handleCancelOrder = async (orderId: string) => {
    if (!token) return;
    setOrderBusyId(orderId);
    setOrderError(null);
    try {
      const updated = await api.cancelOrder(token, orderId);
      setOrders((prev) => prev.map((o) => (o.id === orderId ? updated : o)));
      showToast(`Order ${orderId} cancelled.`);
    } catch (err) {
      setOrderError(err instanceof Error ? err.message : 'Unable to cancel order.');
    } finally {
      setOrderBusyId(null);
    }
  };

  const handleClearChat = async () => {
    if (!token) return;
    await api.clearChatHistory(token).catch(() => {});
    setMessages([]);
  };

  if (!token || !user) {
    return <AuthView onAuthenticated={handleAuthenticated} />;
  }

  const cartCount = cart?.item_count ?? 0;

  return (
    <div className="min-h-screen bg-[#F7F7F5] text-[#141413]">
      {/* Strict 3-zone Top Bar Contract */}
      <header className="sticky top-0 z-30 border-b border-[#E6E4DE] bg-white/95 backdrop-blur-sm">
        <div className="mx-auto flex h-16 max-w-[1440px] items-center justify-between gap-8 px-5 sm:px-8">
          <button
            type="button"
            onClick={() => setTab('order')}
            className="font-display text-xl font-bold tracking-tight text-[#141413] whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[#C2410C]"
          >
            Twiggy Genie
          </button>

          <nav className="hidden md:flex items-center gap-6 text-sm font-medium">
            {NAV_ITEMS.map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => setTab(item.id)}
                className={`py-1 transition-colors whitespace-nowrap shrink-0 border-b-2 ${
                  tab === item.id
                    ? 'border-[#C2410C] text-[#141413]'
                    : 'border-transparent text-[#57534E] hover:text-[#141413]'
                }`}
              >
                {item.label}
              </button>
            ))}
          </nav>

          <button
            type="button"
            onClick={() => setCartDrawerOpen(true)}
            className="rounded-lg bg-[#C2410C] px-4 py-2 text-xs font-medium text-white hover:bg-[#9A3412] transition-colors whitespace-nowrap shrink-0 tabular-nums"
          >
            Cart ({cartCount})
          </button>
        </div>

        {/* Mobile nav strip */}
        <nav className="flex md:hidden items-center gap-1 overflow-x-auto border-t border-[#E6E4DE] px-4 py-1.5">
          {NAV_ITEMS.map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => setTab(item.id)}
              className={`rounded-md px-3 py-1.5 text-xs font-medium whitespace-nowrap shrink-0 ${
                tab === item.id
                  ? 'bg-[#FFF7ED] text-[#9A3412]'
                  : 'text-[#57534E]'
              }`}
            >
              {item.label}
            </button>
          ))}
        </nav>
      </header>

      {/* Main Workspace Container */}
      <main className="mx-auto max-w-[1440px] px-5 sm:px-8 py-6">
        {toast && (
          <div className="mb-4 rounded-lg border border-[#BBF7D0] bg-[#F0FDF4] px-4 py-2.5 text-xs font-medium text-[#15803D]">
            {toast}
          </div>
        )}

        {tab === 'order' && (
          <ChatView
            token={token}
            user={user}
            messages={messages}
            cart={cart}
            cartBusy={cartBusy}
            cartError={cartError}
            onMessagesChange={setMessages}
            onClearHistory={handleClearChat}
            onCartUpdated={setCart}
            onOrderUpdated={(order) => {
              setOrders((prev) => {
                const exists = prev.some((o) => o.id === order.id);
                return exists
                  ? prev.map((o) => (o.id === order.id ? order : o))
                  : [order, ...prev];
              });
            }}
            onUpdateQty={handleUpdateQty}
            onClearCart={handleClearCart}
            onPreviewOrder={handlePreviewOrder}
            onPlaceOrder={handlePlaceOrder}
            onBrowseRestaurants={() => setTab('restaurants')}
          />
        )}

        {tab === 'restaurants' && (
          <RestaurantsView
            token={token}
            user={user}
            onCartUpdated={(updated) => {
              setCart(updated);
              showToast(`Cart updated (${updated.item_count} item${updated.item_count === 1 ? '' : 's'}).`);
            }}
            onGoToCart={() => setCartDrawerOpen(true)}
          />
        )}

        {tab === 'orders' && (
          <OrdersView
            orders={orders}
            busyOrderId={orderBusyId}
            error={orderError}
            onAdvanceOrder={handleAdvanceOrder}
            onCancelOrder={handleCancelOrder}
            onBrowseRestaurants={() => setTab('restaurants')}
          />
        )}

        {tab === 'evaluations' && <EvaluationsView token={token} />}

        {tab === 'profile' && (
          <ProfileView
            token={token}
            user={user}
            onProfileUpdated={(updated) => {
              setUser(updated);
              if (token) void api.getCart(token).then(setCart).catch(() => {});
            }}
            onLogout={() => void handleLogout()}
          />
        )}
      </main>

      {/* Slide-over Cart Drawer */}
      {cartDrawerOpen && (
        <div className="fixed inset-0 z-50 flex justify-end bg-black/40">
          <div className="relative flex h-full w-full max-w-md flex-col bg-[#F7F7F5] shadow-xl">
            <div className="flex items-center justify-between border-b border-[#E6E4DE] bg-white px-5 py-3.5">
              <span className="font-display text-base font-semibold text-[#141413]">
                Your Order
              </span>
              <button
                type="button"
                onClick={() => setCartDrawerOpen(false)}
                className="rounded-md p-1.5 text-[#57534E] hover:bg-[#F0EFEA] hover:text-[#141413]"
                aria-label="Close cart drawer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="flex-1 overflow-hidden p-4">
              <CartPanel
                cart={cart}
                busy={cartBusy}
                error={cartError}
                onUpdateQty={handleUpdateQty}
                onClearCart={handleClearCart}
                onPreviewOrder={handlePreviewOrder}
                onPlaceOrder={handlePlaceOrder}
                onBrowseRestaurants={() => {
                  setCartDrawerOpen(false);
                  setTab('restaurants');
                }}
              />
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
