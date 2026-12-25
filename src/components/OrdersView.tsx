import { useState } from 'react';
import { Clock, Check, AlertTriangle } from 'lucide-react';
import { ORDER_LIFECYCLE } from '../../shared/types.ts';
import type { OrderRecord } from '../../shared/types.ts';

interface OrdersViewProps {
  orders: OrderRecord[];
  busyOrderId: string | null;
  error: string | null;
  onAdvanceOrder: (orderId: string) => Promise<void>;
  onCancelOrder: (orderId: string) => Promise<void>;
  onBrowseRestaurants: () => void;
}

const STAGE_LABELS: Record<string, string> = {
  PLACED: 'Placed',
  ACCEPTED: 'Accepted',
  PREPARING: 'Preparing',
  OUT_FOR_DELIVERY: 'Out for delivery',
  DELIVERED: 'Delivered',
  CANCELLED: 'Cancelled',
};

export function OrdersView({
  orders,
  busyOrderId,
  error,
  onAdvanceOrder,
  onCancelOrder,
  onBrowseRestaurants,
}: OrdersViewProps) {
  const [confirmCancelId, setConfirmCancelId] = useState<string | null>(null);

  return (
    <div className="space-y-6">
      <div>
        <h1 className="font-display text-3xl font-bold text-[#141413]">
          Order Tracking
        </h1>
        <p className="mt-1 text-sm text-[#57534E]">
          Every order follows the strict lifecycle: PLACED → ACCEPTED → PREPARING → OUT_FOR_DELIVERY → DELIVERED.
        </p>
      </div>

      {error && (
        <div className="rounded-lg border border-[#FECACA] bg-[#FEF2F2] px-4 py-3 text-xs text-[#B91C1C]">
          {error}
        </div>
      )}

      {orders.length === 0 ? (
        <div className="rounded-xl border border-[#E6E4DE] bg-white py-14 text-center">
          <p className="text-sm font-medium text-[#141413]">No orders placed yet</p>
          <p className="mt-1 text-xs text-[#57534E]">
            Preview and explicitly confirm an order in Chat or the Live Cart to track it here.
          </p>
          <button
            type="button"
            onClick={onBrowseRestaurants}
            className="mt-4 rounded-lg bg-[#C2410C] px-4 py-2 text-xs font-medium text-white hover:bg-[#9A3412] transition-colors"
          >
            Browse Restaurants
          </button>
        </div>
      ) : (
        <div className="space-y-4">
          {orders.map((order) => {
            const stageIdx = ORDER_LIFECYCLE.indexOf(order.status);
            const isCancelled = order.status === 'CANCELLED';
            const canCancel = order.status === 'PLACED' || order.status === 'ACCEPTED';
            const canAdvance = !isCancelled && stageIdx >= 0 && stageIdx < ORDER_LIFECYCLE.length - 1;
            const isBusy = busyOrderId === order.id;

            return (
              <div
                key={order.id}
                className="rounded-xl border border-[#E6E4DE] bg-white p-5 space-y-5"
              >
                <div className="flex flex-wrap items-start justify-between gap-4">
                  <div>
                    <div className="flex items-center gap-2 text-xs text-[#78716C]">
                      <span className="font-mono font-medium text-[#141413]">{order.id}</span>
                      <span aria-hidden="true">·</span>
                      <span>{new Date(order.placed_at).toLocaleString('en-IN')}</span>
                      <span aria-hidden="true">·</span>
                      <span
                        className={`font-medium ${
                          isCancelled
                            ? 'text-[#B91C1C]'
                            : order.status === 'DELIVERED'
                              ? 'text-[#15803D]'
                              : 'text-[#C2410C]'
                        }`}
                      >
                        {STAGE_LABELS[order.status] ?? order.status}
                      </span>
                    </div>
                    <h2 className="mt-1 font-display text-xl font-semibold text-[#141413]">
                      {order.restaurant_name}
                    </h2>
                    <div className="mt-1 flex items-center gap-1.5 text-xs text-[#57534E] tabular-nums">
                      <Clock className="h-3.5 w-3.5" />
                      <span>
                        ETA {order.eta_minutes} min ({order.prep_minutes}m prep + {order.travel_minutes}m travel · {order.distance_km} km) · {order.delivery_address}
                      </span>
                    </div>
                  </div>

                  <div className="text-right">
                    <div className="font-mono text-lg font-semibold text-[#141413] tabular-nums">
                      ₹{order.total.toLocaleString('en-IN')}
                    </div>
                    <div className="font-mono text-[11px] text-[#78716C]">
                      conf: {order.confirmation_id}
                    </div>
                    {order.high_value_confirmed && (
                      <div className="mt-0.5 text-[11px] font-medium text-[#15803D]">
                        High-value confirmed
                      </div>
                    )}
                  </div>
                </div>

                {/* 5-Stage Lifecycle Stepper */}
                {isCancelled ? (
                  <div className="flex items-center gap-2 rounded-lg border border-[#FECACA] bg-[#FEF2F2] px-3.5 py-2.5 text-xs text-[#B91C1C]">
                    <AlertTriangle className="h-4 w-4 shrink-0" />
                    <span>Order cancelled: {order.cancelled_reason || 'Cancelled by user'}</span>
                  </div>
                ) : (
                  <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
                    {ORDER_LIFECYCLE.map((stage, idx) => {
                      const done = idx < stageIdx;
                      const current = idx === stageIdx;
                      return (
                        <div key={stage} className="space-y-1.5">
                          <div
                            className={`h-1.5 w-full rounded-full ${
                              done || current ? 'bg-[#C2410C]' : 'bg-[#EAE8E1]'
                            }`}
                          />
                          <div className="flex items-center gap-1 text-[11px]">
                            {done && <Check className="h-3 w-3 text-[#15803D] shrink-0" />}
                            <span
                              className={
                                current
                                  ? 'font-semibold text-[#141413]'
                                  : done
                                    ? 'text-[#57534E]'
                                    : 'text-[#78716C]'
                              }
                            >
                              {STAGE_LABELS[stage]}
                            </span>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}

                {/* Items */}
                <div className="divide-y divide-[#E6E4DE] border-t border-[#E6E4DE] pt-2 text-xs">
                  {order.items.map((item) => (
                    <div key={item.dish_id} className="flex items-center justify-between py-2">
                      <span className="text-[#141413]">
                        {item.quantity}x {item.dish_name}
                      </span>
                      <span className="font-mono text-[#57534E] tabular-nums">
                        ₹{item.line_total.toLocaleString('en-IN')}
                      </span>
                    </div>
                  ))}
                  <div className="flex items-center justify-between pt-2 text-[#57534E]">
                    <span>Delivery ₹{order.delivery_fee} · GST ₹{order.taxes}</span>
                    <span className="font-mono font-semibold text-[#141413] tabular-nums">
                      Total ₹{order.total.toLocaleString('en-IN')}
                    </span>
                  </div>
                </div>

                {/* Actions */}
                {(canAdvance || canCancel) && (
                  <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[#E6E4DE] pt-3">
                    <div className="flex items-center gap-2">
                      {canAdvance && (
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => void onAdvanceOrder(order.id)}
                          className="rounded-md border border-[#E6E4DE] bg-white px-3 py-1.5 text-xs font-medium text-[#141413] hover:bg-[#F7F7F5] transition-colors disabled:opacity-50 whitespace-nowrap"
                        >
                          {isBusy ? 'Updating…' : `Advance to ${STAGE_LABELS[ORDER_LIFECYCLE[stageIdx + 1]]}`}
                        </button>
                      )}
                    </div>

                    {canCancel && (
                      confirmCancelId === order.id ? (
                        <div className="flex items-center gap-2">
                          <span className="text-xs text-[#B91C1C]">Cancel this order?</span>
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => {
                              setConfirmCancelId(null);
                              void onCancelOrder(order.id);
                            }}
                            className="rounded-md bg-[#B91C1C] px-3 py-1.5 text-xs font-medium text-white hover:bg-[#991B1B] whitespace-nowrap"
                          >
                            Yes, Cancel
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmCancelId(null)}
                            className="rounded-md border border-[#E6E4DE] bg-white px-3 py-1.5 text-xs text-[#57534E] whitespace-nowrap"
                          >
                            Keep
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => setConfirmCancelId(order.id)}
                          className="text-xs font-medium text-[#B91C1C] hover:underline disabled:opacity-50 whitespace-nowrap"
                        >
                          Cancel Order
                        </button>
                      )
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
