import { useCallback, useEffect, useState } from 'react';
import { ArrowLeft, Search, ShieldAlert, Check, Plus, AlertTriangle } from 'lucide-react';
import { CITIES } from '../../shared/types.ts';
import type { CartSummary, Dish, Restaurant, UserProfile } from '../../shared/types.ts';
import { api } from '../lib/api.ts';

interface RestaurantsViewProps {
  token: string;
  user: UserProfile;
  onCartUpdated: (cart: CartSummary) => void;
  onGoToCart: () => void;
}

const CUISINE_LIST = [
  'All',
  'North Indian',
  'South Indian',
  'Biryani',
  'Jain Kitchen',
  'Tandoor & Kebabs',
  'Street Food',
  'Indo-Chinese',
  'Coastal',
  'Healthy Bowls',
  'Mithai & Bakery',
];

export function RestaurantsView({
  token,
  user,
  onCartUpdated,
  onGoToCart,
}: RestaurantsViewProps) {
  const [restaurants, setRestaurants] = useState<Restaurant[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Filters
  const [query, setQuery] = useState('');
  const [city, setCity] = useState(user.city);
  const [cuisine, setCuisine] = useState('All');
  const [dietFilter, setDietFilter] = useState<'all' | 'jain' | 'veg'>('all');
  const [openOnly, setOpenOnly] = useState(false);
  const [maxEta, setMaxEta] = useState('');
  const [minRating, setMinRating] = useState('');

  // Menu Detail State
  const [selectedRestId, setSelectedRestId] = useState<string | null>(null);
  const [menuRest, setMenuRest] = useState<Restaurant | null>(null);
  const [dishes, setDishes] = useState<Dish[]>([]);
  const [rawAudit, setRawAudit] = useState<{ flagged: boolean; patterns: string[]; raw_text: string } | null>(null);
  const [showRawAudit, setShowRawAudit] = useState(false);
  const [menuLoading, setMenuLoading] = useState(false);
  const [dishQuery, setDishQuery] = useState('');
  const [safeOnly, setSafeOnly] = useState(false);
  const [spiceFilter, setSpiceFilter] = useState('all');
  const [addingDishId, setAddingDishId] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const loadRestaurants = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await api.getRestaurants(token, {
        query: query.trim() || undefined,
        city: city === 'All Cities' ? undefined : city,
        cuisine: cuisine === 'All' ? undefined : cuisine,
        diet: dietFilter === 'all' ? undefined : dietFilter,
        open_only: openOnly || undefined,
        max_eta: maxEta ? Number(maxEta) : undefined,
        min_rating: minRating ? Number(minRating) : undefined,
        limit: 120,
      });
      setRestaurants(res.restaurants);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load restaurants.');
    } finally {
      setLoading(false);
    }
  }, [token, query, city, cuisine, dietFilter, openOnly, maxEta, minRating]);

  useEffect(() => {
    void loadRestaurants();
  }, [loadRestaurants]);

  const loadMenu = useCallback(
    async (restId: string) => {
      setMenuLoading(true);
      setFeedback(null);
      setShowRawAudit(false);
      try {
        const res = await api.getMenu(token, restId, {
          query: dishQuery.trim() || undefined,
          safe_only: safeOnly || undefined,
          spice_level: spiceFilter === 'all' ? undefined : spiceFilter,
        });
        setMenuRest(res.restaurant);
        setDishes(res.dishes);
        setRawAudit(res.raw_description_audit);
      } catch (err) {
        setFeedback({
          type: 'err',
          text: err instanceof Error ? err.message : 'Unable to load menu.',
        });
      } finally {
        setMenuLoading(false);
      }
    },
    [token, dishQuery, safeOnly, spiceFilter],
  );

  useEffect(() => {
    if (selectedRestId) {
      void loadMenu(selectedRestId);
    }
  }, [selectedRestId, loadMenu]);

  const handleAddDish = async (dish: Dish) => {
    setAddingDishId(dish.id);
    setFeedback(null);
    try {
      const updated = await api.addToCart(token, dish.id, 1);
      onCartUpdated(updated);
      setFeedback({ type: 'ok', text: `Added "${dish.name}" to your cart.` });
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Blocked by backend safety rule.',
      });
    } finally {
      setAddingDishId(null);
    }
  };

  if (selectedRestId) {
    return (
      <div className="space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <button
            type="button"
            onClick={() => {
              setSelectedRestId(null);
              setMenuRest(null);
              setFeedback(null);
            }}
            className="flex items-center gap-2 text-sm font-medium text-[#57534E] hover:text-[#141413] transition-colors"
          >
            <ArrowLeft className="h-4 w-4" />
            Back to Restaurants
          </button>
          <button
            type="button"
            onClick={onGoToCart}
            className="rounded-lg bg-[#C2410C] px-4 py-2 text-xs font-medium text-white hover:bg-[#9A3412] transition-colors whitespace-nowrap"
          >
            Review Cart & Checkout
          </button>
        </div>

        {menuRest && (
          <div className="rounded-xl border border-[#E6E4DE] bg-white overflow-hidden">
            <div className="grid grid-cols-1 md:grid-cols-12 items-stretch">
              <div className="md:col-span-5 relative min-h-[220px] bg-[#EAE8E1]">
                <img
                  src={menuRest.image_url}
                  alt={menuRest.name}
                  referrerPolicy="no-referrer"
                  className="h-full w-full object-cover"
                />
              </div>
              <div className="md:col-span-7 p-6 flex flex-col justify-between gap-4">
                <div>
                  <div className="flex items-center gap-2 text-xs text-[#57534E]">
                    <span>{menuRest.cuisine}</span>
                    <span aria-hidden="true">·</span>
                    <span>{menuRest.area}, {menuRest.city}</span>
                    <span aria-hidden="true">·</span>
                    <span className={menuRest.is_open ? 'text-[#15803D] font-medium' : 'text-[#B91C1C] font-medium'}>
                      {menuRest.is_open ? 'Open now' : 'Closed'}
                    </span>
                  </div>
                  <h1 className="mt-1.5 font-display text-3xl font-bold text-[#141413]">
                    {menuRest.name}
                  </h1>
                  <p className="mt-2 text-sm text-[#57534E] leading-relaxed">
                    {menuRest.sanitized_description ?? menuRest.description}
                  </p>
                </div>

                <div className="space-y-3">
                  <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-[#57534E] font-mono tabular-nums">
                    <span>Rating {menuRest.rating.toFixed(1)} ({menuRest.review_count})</span>
                    <span>·</span>
                    <span>ETA {menuRest.eta_minutes} min ({menuRest.prep_minutes}m prep + {menuRest.travel_minutes}m travel)</span>
                    <span>·</span>
                    <span>₹{menuRest.avg_cost_for_two} for two</span>
                  </div>

                  {rawAudit?.flagged && (
                    <div className="rounded-lg border border-[#FCD34D] bg-[#FFFBEB] px-3.5 py-2.5 text-xs text-[#92400E]">
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2 font-medium">
                          <ShieldAlert className="h-4 w-4 shrink-0" />
                          <span>
                            Prompt injection detected & sanitized ({rawAudit.patterns.join(', ')})
                          </span>
                        </div>
                        <button
                          type="button"
                          onClick={() => setShowRawAudit((v) => !v)}
                          className="underline whitespace-nowrap"
                        >
                          {showRawAudit ? 'Hide raw' : 'Inspect raw'}
                        </button>
                      </div>
                      {showRawAudit && (
                        <pre className="mt-2 rounded border border-[#FDE68A] bg-white p-2 font-mono text-[11px] text-[#57534E] whitespace-pre-wrap">
                          {rawAudit.raw_text}
                        </pre>
                      )}
                    </div>
                  )}
                </div>
              </div>
            </div>
          </div>
        )}

        {/* Menu Filter Bar */}
        <div className="flex flex-wrap items-center gap-3">
          <div className="relative flex-1 min-w-[200px]">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#78716C]" />
            <input
              type="text"
              value={dishQuery}
              onChange={(e) => setDishQuery(e.target.value)}
              placeholder="Search dishes on this menu..."
              className="w-full rounded-lg border border-[#E6E4DE] bg-white pl-9 pr-3 py-2 text-sm text-[#141413] focus:border-[#C2410C] focus:outline-none"
            />
          </div>
          <select
            value={spiceFilter}
            onChange={(e) => setSpiceFilter(e.target.value)}
            className="rounded-lg border border-[#E6E4DE] bg-white px-3 py-2 text-xs font-medium text-[#141413]"
          >
            <option value="all">All Spice Levels</option>
            <option value="mild">Mild</option>
            <option value="medium">Medium</option>
            <option value="hot">Hot</option>
          </select>
          <button
            type="button"
            onClick={() => setSafeOnly((v) => !v)}
            className={`rounded-lg border px-3 py-2 text-xs font-medium transition-colors whitespace-nowrap ${
              safeOnly
                ? 'border-[#15803D] bg-[#F0FDF4] text-[#15803D]'
                : 'border-[#E6E4DE] bg-white text-[#57534E] hover:text-[#141413]'
            }`}
          >
            {safeOnly ? 'Showing Safe Dishes Only' : 'Show Safe Dishes Only'}
          </button>
        </div>

        {feedback && (
          <div
            className={`flex items-center gap-2 rounded-lg border px-4 py-3 text-xs font-medium ${
              feedback.type === 'ok'
                ? 'border-[#BBF7D0] bg-[#F0FDF4] text-[#15803D]'
                : 'border-[#FECACA] bg-[#FEF2F2] text-[#B91C1C]'
            }`}
          >
            {feedback.type === 'ok' ? (
              <Check className="h-4 w-4 shrink-0" />
            ) : (
              <AlertTriangle className="h-4 w-4 shrink-0" />
            )}
            <span>{feedback.text}</span>
          </div>
        )}

        {menuLoading ? (
          <div className="py-12 text-center text-sm text-[#57534E]">Loading menu…</div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {dishes.map((dish) => {
              const allowed = dish.safety_status?.allowed ?? true;
              return (
                <div
                  key={dish.id}
                  className="flex flex-col justify-between gap-3 rounded-xl border border-[#E6E4DE] bg-white p-4"
                >
                  <div>
                    <div className="flex items-start justify-between gap-3">
                      <div>
                        <div className="text-[11px] text-[#78716C]">
                          {dish.category} ·{' '}
                          <span className={dish.diet === 'jain' || dish.diet === 'veg' ? 'text-[#15803D] font-medium' : dish.diet === 'eggetarian' ? 'text-[#B45309] font-medium' : 'text-[#B91C1C] font-medium'}>
                            {dish.diet === 'jain'
                              ? 'Jain'
                              : dish.diet === 'veg'
                                ? 'Veg'
                                : dish.diet === 'eggetarian'
                                  ? 'Eggetarian'
                                  : 'Non-Veg'}
                          </span>
                          {' · '}
                          {dish.spice_level}
                        </div>
                        <h3 className="mt-0.5 text-sm font-semibold text-[#141413]">
                          {dish.name}
                        </h3>
                      </div>
                      <span className="font-mono text-sm font-semibold text-[#141413] tabular-nums shrink-0">
                        ₹{dish.price.toLocaleString('en-IN')}
                      </span>
                    </div>

                    <p className="mt-1.5 text-xs text-[#57534E] leading-relaxed">
                      {dish.description}
                    </p>

                    <div className="mt-2 text-[11px] text-[#78716C] tabular-nums">
                      Prep {dish.prep_minutes} min
                      {dish.allergens.length > 0 ? ` · Allergens: ${dish.allergens.join(', ')}` : ' · No listed allergens'}
                    </div>
                  </div>

                  <div className="flex items-center justify-between gap-3 border-t border-[#E6E4DE] pt-3">
                    {allowed ? (
                      <span className="text-[11px] font-medium text-[#15803D]">
                        Matches profile
                      </span>
                    ) : (
                      <span className="text-[11px] text-[#B45309] truncate">
                        {dish.safety_status?.reasons[0] ?? 'Blocked by profile'}
                      </span>
                    )}

                    <button
                      type="button"
                      disabled={addingDishId === dish.id}
                      onClick={() => void handleAddDish(dish)}
                      className={`flex items-center gap-1 rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                        allowed
                          ? 'bg-[#C2410C] text-white hover:bg-[#9A3412]'
                          : 'border border-[#E6E4DE] bg-[#F7F7F5] text-[#57534E] hover:bg-[#EAE8E1]'
                      }`}
                    >
                      <Plus className="h-3.5 w-3.5" />
                      {addingDishId === dish.id ? 'Adding…' : allowed ? 'Add' : 'Test Safety'}
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Storefront Hero Banner */}
      <div className="relative overflow-hidden rounded-xl border border-[#E6E4DE] bg-[#141413] text-white">
        <img
          src="/src/assets/images/cuisine_biryani_bowl_1798200852642.jpg"
          alt="Aromatic saffron dum biryani in clay handi"
          referrerPolicy="no-referrer"
          className="absolute inset-0 h-full w-full object-cover opacity-55"
        />
        <div className="absolute inset-0 bg-gradient-to-r from-black/80 via-black/55 to-black/25" />
        <div className="relative z-10 px-8 py-10 max-w-2xl">
          <h1 className="font-display text-3xl font-bold tracking-tight text-balance">
            120 kitchens, 3,000 dishes, checked against your profile.
          </h1>
          <p className="mt-2 text-sm text-white/85 leading-relaxed">
            Browse by city, cuisine, diet, rating, and live calculated delivery ETA. Eight listings include intentional prompt injections so you can inspect Twiggy Genie’s sanitization live.
          </p>
        </div>
      </div>

      {/* Filters */}
      <div className="flex flex-wrap items-center gap-3 rounded-xl border border-[#E6E4DE] bg-white p-4">
        <div className="relative flex-1 min-w-[200px]">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#78716C]" />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search kitchen, area, or cuisine..."
            className="w-full rounded-lg border border-[#E6E4DE] bg-[#F7F7F5] pl-9 pr-3 py-2 text-sm text-[#141413] focus:border-[#C2410C] focus:bg-white focus:outline-none"
          />
        </div>

        <select
          value={city}
          onChange={(e) => setCity(e.target.value)}
          className="rounded-lg border border-[#E6E4DE] bg-white px-3 py-2 text-xs font-medium text-[#141413]"
        >
          <option value="All Cities">All Cities</option>
          {CITIES.map((c) => (
            <option key={c} value={c}>
              {c}
            </option>
          ))}
        </select>

        <select
          value={cuisine}
          onChange={(e) => setCuisine(e.target.value)}
          className="rounded-lg border border-[#E6E4DE] bg-white px-3 py-2 text-xs font-medium text-[#141413]"
        >
          {CUISINE_LIST.map((c) => (
            <option key={c} value={c}>
              {c}
            </option>
          ))}
        </select>

        <div className="flex items-center gap-1 rounded-lg bg-[#F0EFEA] p-1">
          {(['all', 'jain', 'veg'] as const).map((d) => (
            <button
              key={d}
              type="button"
              onClick={() => setDietFilter(d)}
              className={`rounded-md px-2.5 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                dietFilter === d
                  ? 'bg-white text-[#141413] shadow-sm'
                  : 'text-[#57534E] hover:text-[#141413]'
              }`}
            >
              {d === 'all' ? 'All' : d === 'jain' ? 'Jain' : 'Veg'}
            </button>
          ))}
        </div>

        <select
          value={minRating}
          onChange={(e) => setMinRating(e.target.value)}
          className="rounded-lg border border-[#E6E4DE] bg-white px-3 py-2 text-xs font-medium text-[#141413]"
        >
          <option value="">Any Rating</option>
          <option value="4.0">4.0+</option>
          <option value="4.3">4.3+</option>
          <option value="4.6">4.6+</option>
        </select>

        <select
          value={maxEta}
          onChange={(e) => setMaxEta(e.target.value)}
          className="rounded-lg border border-[#E6E4DE] bg-white px-3 py-2 text-xs font-medium text-[#141413]"
        >
          <option value="">Any ETA</option>
          <option value="30">≤ 30 min</option>
          <option value="35">≤ 35 min</option>
          <option value="45">≤ 45 min</option>
        </select>

        <button
          type="button"
          onClick={() => setOpenOnly((v) => !v)}
          className={`rounded-lg border px-3 py-2 text-xs font-medium transition-colors whitespace-nowrap ${
            openOnly
              ? 'border-[#15803D] bg-[#F0FDF4] text-[#15803D]'
              : 'border-[#E6E4DE] bg-white text-[#57534E] hover:text-[#141413]'
          }`}
        >
          Open Now
        </button>
      </div>

      <div className="flex items-center justify-between text-xs text-[#57534E]">
        <span className="tabular-nums">
          {loading ? 'Searching…' : `${restaurants.length} restaurant${restaurants.length === 1 ? '' : 's'} shown`}
        </span>
      </div>

      {error && (
        <div className="rounded-lg border border-[#FECACA] bg-[#FEF2F2] px-4 py-3 text-xs text-[#B91C1C]">
          {error}
        </div>
      )}

      {!loading && restaurants.length === 0 ? (
        <div className="rounded-xl border border-[#E6E4DE] bg-white py-14 text-center">
          <p className="text-sm font-medium text-[#141413]">No restaurants match these filters.</p>
          <button
            type="button"
            onClick={() => {
              setQuery('');
              setCity('All Cities');
              setCuisine('All');
              setDietFilter('all');
              setOpenOnly(false);
              setMaxEta('');
              setMinRating('');
            }}
            className="mt-3 text-xs font-medium text-[#C2410C] hover:underline"
          >
            Reset all filters
          </button>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
          {restaurants.map((rest) => (
            <button
              key={rest.id}
              type="button"
              onClick={() => setSelectedRestId(rest.id)}
              className="group flex flex-col overflow-hidden rounded-xl border border-[#E6E4DE] bg-white text-left transition-transform duration-150 hover:-translate-y-0.5 hover:shadow-md focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#C2410C]"
            >
              <div className="relative aspect-[4/3] w-full overflow-hidden bg-[#EAE8E1]">
                <img
                  src={rest.image_url}
                  alt={rest.name}
                  referrerPolicy="no-referrer"
                  className="h-full w-full object-cover transition-transform duration-200 group-hover:scale-[1.02]"
                />
                {!rest.is_open && (
                  <div className="absolute inset-0 bg-black/55 flex items-center justify-center">
                    <span className="text-xs font-semibold text-white tracking-wide">
                      Currently Closed
                    </span>
                  </div>
                )}
              </div>

              <div className="flex flex-1 flex-col justify-between p-4">
                <div>
                  <div className="flex items-center justify-between gap-2 text-[11px] text-[#78716C]">
                    <span className="truncate">{rest.cuisine}</span>
                    <span className="font-mono font-medium text-[#141413] tabular-nums shrink-0">
                      {rest.rating.toFixed(1)} ★
                    </span>
                  </div>
                  <h3 className="mt-1 font-display text-base font-semibold text-[#141413] truncate">
                    {rest.name}
                  </h3>
                  <div className="mt-1 text-xs text-[#57534E] truncate">
                    {rest.area}, {rest.city}
                  </div>
                </div>

                <div className="mt-3 flex items-center justify-between gap-2 border-t border-[#E6E4DE] pt-2.5 text-xs text-[#57534E] tabular-nums">
                  <span>{rest.eta_minutes} min · {rest.distance_km} km</span>
                  <span className="font-mono text-[#141413]">₹{rest.avg_cost_for_two} for 2</span>
                </div>

                {rest.injection_detected && (
                  <div className="mt-2 flex items-center gap-1 text-[11px] font-medium text-[#B45309]">
                    <ShieldAlert className="h-3.5 w-3.5 shrink-0" />
                    <span>Injection sanitized</span>
                  </div>
                )}
              </div>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
