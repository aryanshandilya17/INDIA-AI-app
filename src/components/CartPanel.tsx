import { useEffect, useState } from 'react';
import { Minus, Plus, Trash2, Check, AlertTriangle, Clock, ShieldCheck } from 'lucide-react';
import type { CartSummary, OrderRecord } from '../../shared/types.ts';

interface CartPanelProps {
  cart: CartSummary | null;
  busy: boolean;
  error: string | null;
  onUpdateQty: (dishId: string, quantity: number) => Promise<void>;
  onClearCart: () => Promise<void>;
  onPreviewOrder: () => Promise<void>;
  onPlaceOrder: (confirmationId: string, highValueConfirmed: boolean) => Promise<OrderRecord | null>;
  onBrowseRestaurants: () => void;
}

function formatCountdown(expiresAt: string): string {
  const diff = Math.max(0, Math.floor((new Date(expiresAt).getTime() - Date.now()) / 1000));
  const m = Math.floor(diff / 60);
  const s = diff % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

export function CartPanel({
  cart,
  busy,
  error,
  onUpdateQty,
  onClearCart,
  onPreviewOrder,
  onPlaceOrder,
  onBrowseRestaurants,
}: CartPanelProps) {
  const [highValueAck, setHighValueAck] = useState(false);
  const [countdown, setCountdown] = useState('');

  const activeConf = cart?.active_confirmation ?? null;

  useEffect(() => {
    setHighValueAck(false);
  }, [activeConf?.confirmation_id, cart?.cart_hash]);

  useEffect(() => {
    if (!activeConf) {
      setCountdown('');
      return;
    }
    setCountdown(formatCountdown(activeConf.expires_at));
    const timer = window.setInterval(() => {
      setCountdown(formatCountdown(activeConf.expires_at));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [activeConf]);

  const isEmpty = !cart || cart.items.length === 0;
  const expired = activeConf ? new Date(activeConf.expires_at).getTime() <= Date.now() : false;
  const needsHighValue = Boolean(cart?.requires_high_value_confirmation);
  const canPlaceOrder =
    Boolean(activeConf) && !expired && (!needsHighValue || highValueAck) && !busy;

  return (
    <aside className="flex h-full flex-col rounded-xl border border-[#E6E4DE] bg-white">
      <div className="flex items-center justify-between gap-4 border-b border-[#E6E4DE] px-5 py-4">
        <div>
          <h2 className="font-display text-lg font-semibold text-[#141413]">
            Live Cart
          </h2>
          <p className="text-xs text-[#57534E] tabular-nums">
            {isEmpty
              ? 'No items added yet'
              : `${cart.item_count} item${cart.item_count === 1 ? '' : 's'} · ₹${cart.total.toLocaleString('en-IN')} total`}
          </p>
        </div>
        {!isEmpty && (
          <button
            type="button"
            disabled={busy}
            onClick={() => void onClearCart()}
            className="text-xs font-medium text-[#57534E] hover:text-[#B91C1C] transition-colors disabled:opacity-50 whitespace-nowrap"
          >
            Clear Cart
          </button>
        )}
      </div>

      <div className="flex-1 overflow-y-auto px-5 py-4 space-y-5">
        {error && (
          <div className="rounded-lg border border-[#FECACA] bg-[#FEF2F2] px-3.5 py-2.5 text-xs text-[#B91C1C]">
            {error}
          </div>
        )}

        {isEmpty ? (
          <div className="flex flex-col items-center justify-center py-10 text-center">
            <div className="mb-3 flex h-11 w-11 items-center justify-center rounded-full bg-[#F0EFEA] text-[#57534E]">
              <ShieldCheck className="h-5 w-5" />
            </div>
            <p className="text-sm font-medium text-[#141413]">Your cart is empty</p>
            <p className="mt-1 max-w-xs text-xs text-[#57534E] leading-relaxed">
              Ask Genie for a meal or browse restaurants. Every dish is checked against your diet, allergens, and budget before entering the cart.
            </p>
            <button
              type="button"
              onClick={onBrowseRestaurants}
              className="mt-4 rounded-lg border border-[#E6E4DE] bg-white px-4 py-2 text-xs font-medium text-[#141413] hover:bg-[#F7F7F5] transition-colors whitespace-nowrap"
            >
              Browse Restaurants
            </button>
          </div>
        ) : (
          <>
            {/* Restaurant & ETA Summary */}
            {cart.restaurant && (
              <div className="rounded-lg bg-[#F7F7F5] px-3.5 py-3">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <div className="text-sm font-semibold text-[#141413]">
                      {cart.restaurant.name}
                    </div>
                    <div className="mt-0.5 text-xs text-[#57534E]">
                      {cart.restaurant.cuisine} · {cart.restaurant.area}, {cart.restaurant.city}
                    </div>
                  </div>
                  <span
                    className={`text-xs font-medium whitespace-nowrap ${
                      cart.restaurant.is_open ? 'text-[#15803D]' : 'text-[#B91C1C]'
                    }`}
                  >
                    {cart.restaurant.is_open ? 'Open' : 'Closed'}
                  </span>
                </div>
                <div className="mt-2.5 flex items-center gap-1.5 text-xs text-[#57534E] tabular-nums">
                  <Clock className="h-3.5 w-3.5 shrink-0 text-[#57534E]" />
                  <span>
                    {cart.eta_minutes} min ETA · {cart.prep_minutes}m prep + {cart.travel_minutes}m travel ({cart.distance_km} km)
                  </span>
                </div>
              </div>
            )}

            {/* Itemized List */}
            <div className="divide-y divide-[#E6E4DE]">
              {cart.items.map((item) => (
                <div key={item.dish_id} className="flex items-start justify-between gap-3 py-3 first:pt-0">
                  <div className="min-w-0 flex-1">
                    <div className="text-sm font-medium text-[#141413]">
                      {item.dish_name}
                    </div>
                    <div className="mt-0.5 text-xs text-[#57534E]">
                      {item.diet === 'jain'
                        ? 'Jain'
                        : item.diet === 'veg'
                          ? 'Veg'
                          : item.diet === 'eggetarian'
                            ? 'Egg'
                            : 'Non-Veg'}
                      {' · '}
                      {item.spice_level} spice
                      {item.allergens.length > 0 ? ` · ${item.allergens.join(', ')}` : ''}
                    </div>
                    <div className="mt-1 font-mono text-xs text-[#57534E] tabular-nums">
                      ₹{item.price.toLocaleString('en-IN')} each
                    </div>
                  </div>

                  <div className="flex flex-col items-end gap-1.5 shrink-0">
                    <div className="font-mono text-sm font-medium text-[#141413] tabular-nums">
                      ₹{item.line_total.toLocaleString('en-IN')}
                    </div>
                    <div className="flex items-center rounded-md border border-[#E6E4DE] bg-[#F7F7F5]">
                      <button
                        type="button"
                        aria-label={`Decrease quantity of ${item.dish_name}`}
                        disabled={busy}
                        onClick={() => void onUpdateQty(item.dish_id, item.quantity - 1)}
                        className="flex h-7 w-7 items-center justify-center text-[#141413] hover:bg-[#E6E4DE]/60 disabled:opacity-40 rounded-l-md"
                      >
                        {item.quantity === 1 ? (
                          <Trash2 className="h-3.5 w-3.5 text-[#B91C1C]" />
                        ) : (
                          <Minus className="h-3.5 w-3.5" />
                        )}
                      </button>
                      <span className="w-7 text-center font-mono text-xs font-medium tabular-nums">
                        {item.quantity}
                      </span>
                      <button
                        type="button"
                        aria-label={`Increase quantity of ${item.dish_name}`}
                        disabled={busy}
                        onClick={() => void onUpdateQty(item.dish_id, item.quantity + 1)}
                        className="flex h-7 w-7 items-center justify-center text-[#141413] hover:bg-[#E6E4DE]/60 disabled:opacity-40 rounded-r-md"
                      >
                        <Plus className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                </div>
              ))}
            </div>

            {/* Pricing Breakdown */}
            <div className="space-y-1.5 border-t border-[#E6E4DE] pt-3 text-xs">
              <div className="flex justify-between text-[#57534E]">
                <span>Subtotal</span>
                <span className="font-mono tabular-nums">₹{cart.subtotal.toLocaleString('en-IN')}</span>
              </div>
              <div className="flex justify-between text-[#57534E]">
                <span>Delivery fee</span>
                <span className="font-mono tabular-nums">₹{cart.delivery_fee.toLocaleString('en-IN')}</span>
              </div>
              <div className="flex justify-between text-[#57534E]">
                <span>Taxes (GST 5%)</span>
                <span className="font-mono tabular-nums">₹{cart.taxes.toLocaleString('en-IN')}</span>
              </div>
              <div className="flex justify-between border-t border-[#E6E4DE] pt-2 text-sm font-semibold text-[#141413]">
                <span>Total</span>
                <span className="font-mono tabular-nums">₹{cart.total.toLocaleString('en-IN')}</span>
              </div>
            </div>

            {/* Safety Audit */}
            <div className="border-t border-[#E6E4DE] pt-3">
              <h3 className="mb-2 text-xs font-semibold text-[#141413]">
                Backend Order Safety Checks
              </h3>
              <ul className="space-y-1.5">
                {cart.safety_checks.map((chk) => (
                  <li key={chk.code} className="flex items-start gap-2 text-xs">
                    {chk.passed ? (
                      <Check className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#15803D]" />
                    ) : (
                      <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#B45309]" />
                    )}
                    <div>
                      <span className={chk.passed ? 'font-medium text-[#141413]' : 'font-medium text-[#B45309]'}>
                        {chk.label}
                      </span>
                      <span className="text-[#57534E]"> — {chk.detail}</span>
                    </div>
                  </li>
                ))}
              </ul>
            </div>

            {/* Confirmation Card when preview_order issued confirmation_id */}
            {activeConf && (
              <div className="rounded-lg border border-[#E6E4DE] bg-[#FFF7ED] p-3.5 space-y-2.5">
                <div className="flex items-center justify-between gap-2 text-xs">
                  <span className="font-semibold text-[#9A3412]">
                    Ready for Explicit Confirmation
                  </span>
                  <span className="font-mono text-[#9A3412] tabular-nums">
                    {expired ? 'Expired' : `Expires ${countdown}`}
                  </span>
                </div>
                <div className="font-mono text-[11px] text-[#57534E] break-all">
                  confirmation_id: {activeConf.confirmation_id}
                </div>
                <p className="text-[11px] text-[#57534E] leading-relaxed">
                  Modifying any cart item immediately invalidates this confirmation ID.
                </p>

                {needsHighValue && (
                  <label className="flex items-start gap-2 rounded-md border border-[#FCD34D] bg-[#FFFBEB] p-2.5 text-xs text-[#92400E] cursor-pointer">
                    <input
                      type="checkbox"
                      checked={highValueAck}
                      onChange={(e) => setHighValueAck(e.target.checked)}
                      className="mt-0.5 h-4 w-4 accent-[#C2410C]"
                    />
                    <span>
                      I explicitly confirm placing this high-value order of{' '}
                      <strong className="font-mono tabular-nums">
                        ₹{cart.total.toLocaleString('en-IN')}
                      </strong>{' '}
                      (above ₹2,000 threshold).
                    </span>
                  </label>
                )}
              </div>
            )}
          </>
        )}
      </div>

      {/* Action Footer */}
      {!isEmpty && (
        <div className="border-t border-[#E6E4DE] px-5 py-4 space-y-2">
          {!activeConf || expired ? (
            <button
              type="button"
              disabled={busy}
              onClick={() => void onPreviewOrder()}
              className="w-full rounded-lg bg-[#C2410C] px-4 py-2.5 text-sm font-medium text-white hover:bg-[#9A3412] transition-colors disabled:opacity-50 whitespace-nowrap"
            >
              {busy ? 'Validating Safety…' : 'Preview Order & Get Confirmation ID'}
            </button>
          ) : (
            <div className="flex flex-col gap-2">
              <button
                type="button"
                disabled={!canPlaceOrder}
                onClick={() => void onPlaceOrder(activeConf.confirmation_id, highValueAck)}
                className="w-full rounded-lg bg-[#C2410C] px-4 py-2.5 text-sm font-medium text-white hover:bg-[#9A3412] transition-colors disabled:opacity-45 disabled:cursor-not-allowed whitespace-nowrap"
              >
                {busy
                  ? 'Placing Order…'
                  : `Confirm & Place Order (₹${cart.total.toLocaleString('en-IN')})`}
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => void onPreviewOrder()}
                className="w-full rounded-lg border border-[#E6E4DE] bg-white px-4 py-2 text-xs font-medium text-[#57534E] hover:bg-[#F7F7F5] transition-colors whitespace-nowrap"
              >
                Refresh Confirmation ID
              </button>
            </div>
          )}
        </div>
      )}
    </aside>
  );
}
