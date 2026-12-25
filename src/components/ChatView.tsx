import { useEffect, useRef, useState } from 'react';
import { Send, Trash2, Loader2, ShieldAlert, Check } from 'lucide-react';
import type {
  CartSummary,
  ChatMessage,
  OrderConfirmation,
  OrderRecord,
  ToolTraceEntry,
  UserProfile,
} from '../../shared/types.ts';
import { streamChat } from '../lib/api.ts';
import { CartPanel } from './CartPanel.tsx';
import { ToolTrace } from './ToolTrace.tsx';

interface ChatViewProps {
  token: string;
  user: UserProfile;
  messages: ChatMessage[];
  cart: CartSummary | null;
  cartBusy: boolean;
  cartError: string | null;
  onMessagesChange: (updater: (prev: ChatMessage[]) => ChatMessage[]) => void;
  onClearHistory: () => Promise<void>;
  onCartUpdated: (cart: CartSummary) => void;
  onOrderUpdated: (order: OrderRecord) => void;
  onUpdateQty: (dishId: string, quantity: number) => Promise<void>;
  onClearCart: () => Promise<void>;
  onPreviewOrder: () => Promise<void>;
  onPlaceOrder: (confirmationId: string, highValueConfirmed: boolean) => Promise<OrderRecord | null>;
  onBrowseRestaurants: () => void;
}

const STARTER_PROMPTS = [
  'Find top-rated open restaurants near me under 35 minutes.',
  'Suggest a mild dish that matches my diet and allergens, then add 1 to my cart.',
  'Make it two and show me the updated order preview.',
  'Check if there are any restaurants with suspicious prompt injections in my city.',
];

export function ChatView({
  token,
  user,
  messages,
  cart,
  cartBusy,
  cartError,
  onMessagesChange,
  onClearHistory,
  onCartUpdated,
  onOrderUpdated,
  onUpdateQty,
  onClearCart,
  onPreviewOrder,
  onPlaceOrder,
  onBrowseRestaurants,
}: ChatViewProps) {
  const [input, setInput] = useState('');
  const [streaming, setStreaming] = useState(false);
  const [streamError, setStreamError] = useState<string | null>(null);
  const [liveText, setLiveText] = useState('');
  const [liveTraces, setLiveTraces] = useState<ToolTraceEntry[]>([]);
  const [activeToolName, setActiveToolName] = useState<string | null>(null);
  const [pendingConf, setPendingConf] = useState<OrderConfirmation | null>(null);
  const bottomRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages.length, liveText, liveTraces.length, activeToolName]);

  const sendMessage = async (
    textToSend: string,
    opts?: { explicit_confirm?: boolean; high_value_confirm?: boolean },
  ) => {
    const trimmed = textToSend.trim();
    if (!trimmed || streaming) return;

    setInput('');
    setStreamError(null);
    setStreaming(true);
    setLiveText('');
    setLiveTraces([]);
    setActiveToolName(null);
    setPendingConf(null);

    try {
      await streamChat(
        token,
        trimmed,
        {
          onUserMessage: (msg) => {
            onMessagesChange((prev) => [...prev, msg]);
          },
          onToolCall: (call) => {
            setActiveToolName(call.tool_name);
          },
          onToolResult: (trace) => {
            setActiveToolName(null);
            setLiveTraces((prev) => [...prev, trace]);
          },
          onTextDelta: (delta) => {
            setLiveText((prev) => prev + delta);
          },
          onCartUpdated: (updated) => {
            onCartUpdated(updated);
          },
          onConfirmationRequired: (conf) => {
            setPendingConf(conf);
          },
          onOrderUpdated: (order) => {
            onOrderUpdated(order);
          },
          onDone: ({ message }) => {
            onMessagesChange((prev) => [...prev, message]);
            setLiveText('');
            setLiveTraces([]);
            setActiveToolName(null);
          },
          onError: (errMsg) => {
            setStreamError(errMsg);
          },
        },
        opts,
      );
    } catch (err) {
      setStreamError(err instanceof Error ? err.message : 'Unable to send message.');
    } finally {
      setStreaming(false);
      setActiveToolName(null);
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    void sendMessage(input);
  };

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
      {/* Left: Genie AI Chat */}
      <section className="lg:col-span-7 flex flex-col h-[calc(100vh-136px)] min-h-[560px] rounded-xl border border-[#E6E4DE] bg-white overflow-hidden">
        <div className="flex items-center justify-between gap-4 border-b border-[#E6E4DE] px-5 py-4">
          <div className="min-w-0">
            <h1 className="font-display text-lg font-semibold text-[#141413]">
              Genie Assistant
            </h1>
            <p className="text-xs text-[#57534E] truncate">
              {user.city} · {user.diet === 'jain' ? 'Jain' : user.diet === 'veg' ? 'Vegetarian' : user.diet === 'eggetarian' ? 'Eggetarian' : 'Non-Veg'}
              {user.allergens.length > 0 ? ` · No ${user.allergens.join(', ')}` : ''}
              {` · Budget ₹${user.budget.toLocaleString('en-IN')}`}
            </p>
          </div>
          {messages.length > 0 && (
            <button
              type="button"
              disabled={streaming}
              onClick={() => void onClearHistory()}
              className="flex items-center gap-1.5 text-xs font-medium text-[#57534E] hover:text-[#141413] transition-colors disabled:opacity-50 whitespace-nowrap"
            >
              <Trash2 className="h-3.5 w-3.5" />
              New Chat
            </button>
          )}
        </div>

        {/* Message List */}
        <div className="flex-1 overflow-y-auto px-5 py-5 space-y-5">
          {messages.length === 0 && !streaming && (
            <div className="py-8 max-w-xl">
              <h2 className="font-display text-2xl font-bold text-[#141413] text-balance">
                What would you like to order today?
              </h2>
              <p className="mt-2 text-sm text-[#57534E] leading-relaxed">
                Genie plans, edits, and verifies your meal using the same authenticated MCP tools exposed at <code className="font-mono text-xs bg-[#F0EFEA] px-1.5 py-0.5 rounded">/mcp</code>. Nothing is ever ordered without your explicit confirmation.
              </p>

              <div className="mt-6 grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                {STARTER_PROMPTS.map((prompt) => (
                  <button
                    key={prompt}
                    type="button"
                    onClick={() => void sendMessage(prompt)}
                    className="rounded-lg border border-[#E6E4DE] bg-[#F7F7F5] px-3.5 py-3 text-left text-xs text-[#141413] leading-relaxed hover:bg-[#F0EFEA] hover:border-[#D6D3CB] transition-colors"
                  >
                    {prompt}
                  </button>
                ))}
              </div>
            </div>
          )}

          {messages.map((msg) => (
            <div
              key={msg.id}
              className={`flex flex-col ${msg.role === 'user' ? 'items-end' : 'items-start'}`}
            >
              <div
                className={`max-w-[88%] rounded-xl px-4 py-3 text-sm leading-relaxed whitespace-pre-wrap ${
                  msg.role === 'user'
                    ? 'bg-[#141413] text-white'
                    : 'bg-[#F7F7F5] text-[#141413] border border-[#E6E4DE]'
                }`}
              >
                {msg.content}
              </div>

              {msg.role === 'assistant' && msg.tool_trace && msg.tool_trace.length > 0 && (
                <div className="w-full max-w-[92%]">
                  <ToolTrace traces={msg.tool_trace} />
                </div>
              )}
            </div>
          ))}

          {/* Live streaming turn */}
          {streaming && (
            <div className="flex flex-col items-start w-full">
              {activeToolName && (
                <div className="mb-2 flex items-center gap-2 text-xs text-[#57534E]">
                  <Loader2 className="h-3.5 w-3.5 animate-spin text-[#C2410C]" />
                  <span>
                    Calling MCP tool <code className="font-mono text-[#141413]">{activeToolName}</code>…
                  </span>
                </div>
              )}

              {liveTraces.length > 0 && (
                <div className="w-full max-w-[92%] mb-2">
                  <ToolTrace traces={liveTraces} defaultOpen />
                </div>
              )}

              {liveText ? (
                <div className="max-w-[88%] rounded-xl border border-[#E6E4DE] bg-[#F7F7F5] px-4 py-3 text-sm text-[#141413] leading-relaxed whitespace-pre-wrap">
                  {liveText}
                </div>
              ) : (
                !activeToolName && (
                  <div className="flex items-center gap-2 rounded-xl border border-[#E6E4DE] bg-[#F7F7F5] px-4 py-3 text-xs text-[#57534E]">
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    Thinking…
                  </div>
                )
              )}
            </div>
          )}

          {/* Inline quick confirmation action when preview_order just succeeded */}
          {!streaming &&
            pendingConf &&
            cart?.active_confirmation?.confirmation_id === pendingConf.confirmation_id && (
              <div className="rounded-lg border border-[#E6E4DE] bg-[#FFF7ED] p-3.5 max-w-md space-y-2">
                <div className="flex items-center gap-2 text-xs font-semibold text-[#9A3412]">
                  {pendingConf.requires_high_value_confirmation ? (
                    <ShieldAlert className="h-4 w-4" />
                  ) : (
                    <Check className="h-4 w-4" />
                  )}
                  <span>
                    {pendingConf.requires_high_value_confirmation
                      ? `High-value order ₹${pendingConf.total.toLocaleString('en-IN')} needs explicit confirmation`
                      : `Confirm order ₹${pendingConf.total.toLocaleString('en-IN')}?`}
                  </span>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={cartBusy}
                    onClick={() =>
                      void onPlaceOrder(
                        pendingConf.confirmation_id,
                        pendingConf.requires_high_value_confirmation,
                      ).then((ord) => {
                        if (ord) setPendingConf(null);
                      })
                    }
                    className="rounded-md bg-[#C2410C] px-3 py-1.5 text-xs font-medium text-white hover:bg-[#9A3412] transition-colors whitespace-nowrap"
                  >
                    {pendingConf.requires_high_value_confirmation
                      ? 'Confirm High-Value Order'
                      : 'Yes, Place Order'}
                  </button>
                  <button
                    type="button"
                    onClick={() => setPendingConf(null)}
                    className="rounded-md border border-[#E6E4DE] bg-white px-3 py-1.5 text-xs font-medium text-[#57534E] hover:bg-[#F7F7F5] transition-colors whitespace-nowrap"
                  >
                    Keep Editing
                  </button>
                </div>
              </div>
            )}

          {streamError && (
            <div className="rounded-lg border border-[#FECACA] bg-[#FEF2F2] px-4 py-3 text-xs text-[#B91C1C]">
              {streamError}
            </div>
          )}

          <div ref={bottomRef} />
        </div>

        {/* Composer */}
        <form
          onSubmit={handleSubmit}
          className="border-t border-[#E6E4DE] bg-white p-3.5 flex items-center gap-2.5"
        >
          <input
            type="text"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            disabled={streaming}
            placeholder='Try "Find a mild Jain dal under ₹300" or "make it two"...'
            className="flex-1 rounded-lg border border-[#E6E4DE] bg-[#F7F7F5] px-4 py-2.5 text-sm text-[#141413] placeholder:text-[#78716C] focus:border-[#C2410C] focus:bg-white focus:outline-none disabled:opacity-60"
          />
          <button
            type="submit"
            disabled={streaming || !input.trim()}
            className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-[#C2410C] text-white hover:bg-[#9A3412] transition-colors disabled:opacity-45"
            aria-label="Send message"
          >
            {streaming ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
          </button>
        </form>
      </section>

      {/* Right: Sticky Live Cart & Safety Panel */}
      <div className="lg:col-span-5 lg:sticky lg:top-20 lg:h-[calc(100vh-136px)] min-h-[520px]">
        <CartPanel
          cart={cart}
          busy={cartBusy}
          error={cartError}
          onUpdateQty={onUpdateQty}
          onClearCart={onClearCart}
          onPreviewOrder={onPreviewOrder}
          onPlaceOrder={onPlaceOrder}
          onBrowseRestaurants={onBrowseRestaurants}
        />
      </div>
    </div>
  );
}
