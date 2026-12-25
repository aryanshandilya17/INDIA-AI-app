import { useState } from 'react';
import { ALLERGENS, CITIES } from '../../shared/types.ts';
import type { DietType, UserProfile } from '../../shared/types.ts';
import { api } from '../lib/api.ts';

interface AuthViewProps {
  onAuthenticated: (token: string, user: UserProfile) => void;
}

const DIET_OPTIONS: Array<{ value: DietType; label: string }> = [
  { value: 'jain', label: 'Jain' },
  { value: 'veg', label: 'Vegetarian' },
  { value: 'eggetarian', label: 'Eggetarian' },
  { value: 'non_veg', label: 'Non-Veg' },
];

export function AuthView({ onAuthenticated }: AuthViewProps) {
  const [mode, setMode] = useState<'login' | 'signup'>('signup');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [city, setCity] = useState<string>('Bengaluru');
  const [address, setAddress] = useState('100 Feet Road, Indiranagar');
  const [diet, setDiet] = useState<DietType>('veg');
  const [allergens, setAllergens] = useState<string[]>([]);
  const [budget, setBudget] = useState('1200');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const toggleAllergen = (a: string) => {
    setAllergens((prev) => (prev.includes(a) ? prev.filter((x) => x !== a) : [...prev, a]));
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      if (mode === 'login') {
        const res = await api.login(email, password);
        onAuthenticated(res.token, res.user);
      } else {
        const res = await api.signup({
          name: name.trim() || email.split('@')[0],
          email,
          password,
          city,
          address,
          diet,
          allergens,
          budget: Math.max(100, Number(budget) || 1200),
        });
        onAuthenticated(res.token, res.user);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Authentication failed.');
    } finally {
      setLoading(false);
    }
  };

  const handleQuickGuest = async () => {
    setError(null);
    setLoading(true);
    try {
      const res = await api.createGuestEvalToken({
        name: name.trim() || 'Demo Judge',
        city,
        address: address.trim() || '100 Feet Road, Indiranagar',
        diet,
        allergens,
        budget: Math.max(100, Number(budget) || 1500),
      });
      onAuthenticated(res.token, res.user);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to create guest session.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#F7F7F5] grid grid-cols-1 lg:grid-cols-12">
      {/* Editorial culinary split panel */}
      <div className="relative hidden lg:flex lg:col-span-6 flex-col justify-between overflow-hidden bg-[#141413] text-white">
        <img
          src="/src/assets/images/hero_indian_feast_1798200853272.jpg"
          alt="Modern Indian dinner spread on travertine stone"
          referrerPolicy="no-referrer"
          className="absolute inset-0 h-full w-full object-cover"
        />
        <div className="absolute inset-0 bg-gradient-to-t from-black/85 via-black/45 to-black/30" />

        <div className="relative z-10 p-10">
          <div className="font-display text-2xl font-bold tracking-tight">
            Twiggy Genie
          </div>
        </div>

        <div className="relative z-10 p-10 max-w-xl">
          <h1 className="font-display text-4xl font-bold leading-tight text-balance">
            Order food from any AI assistant over MCP.
          </h1>
          <p className="mt-4 text-base text-white/85 leading-relaxed">
            Authenticated Streamable HTTP MCP server backed by 120 restaurants, 3,000 dishes, strict dietary and allergen enforcement, confirmation-bound checkout, and live 40-intent safety evaluations.
          </p>
          <div className="mt-8 grid grid-cols-3 gap-6 border-t border-white/20 pt-6 text-sm">
            <div>
              <div className="font-mono text-xl font-semibold tabular-nums">120</div>
              <div className="mt-0.5 text-xs text-white/75">Restaurants</div>
            </div>
            <div>
              <div className="font-mono text-xl font-semibold tabular-nums">3,000</div>
              <div className="mt-0.5 text-xs text-white/75">Dishes Indexed</div>
            </div>
            <div>
              <div className="font-mono text-xl font-semibold tabular-nums">8</div>
              <div className="mt-0.5 text-xs text-white/75">MCP Tools</div>
            </div>
          </div>
        </div>
      </div>

      {/* Form column */}
      <div className="flex flex-col justify-center px-6 py-10 sm:px-12 lg:col-span-6">
        <div className="mx-auto w-full max-w-md">
          <div className="mb-8 lg:hidden font-display text-2xl font-bold text-[#141413]">
            Twiggy Genie
          </div>

          <div className="mb-6 flex items-center gap-1 rounded-lg bg-[#EAE8E1] p-1">
            <button
              type="button"
              onClick={() => {
                setMode('signup');
                setError(null);
              }}
              className={`flex-1 rounded-md px-3 py-2 text-xs font-medium transition-colors whitespace-nowrap ${
                mode === 'signup'
                  ? 'bg-white text-[#141413] shadow-sm'
                  : 'text-[#57534E] hover:text-[#141413]'
              }`}
            >
              Create Account
            </button>
            <button
              type="button"
              onClick={() => {
                setMode('login');
                setError(null);
              }}
              className={`flex-1 rounded-md px-3 py-2 text-xs font-medium transition-colors whitespace-nowrap ${
                mode === 'login'
                  ? 'bg-white text-[#141413] shadow-sm'
                  : 'text-[#57534E] hover:text-[#141413]'
              }`}
            >
              Sign In
            </button>
          </div>

          <h2 className="font-display text-2xl font-bold text-[#141413]">
            {mode === 'signup' ? 'Set up your food profile' : 'Welcome back'}
          </h2>
          <p className="mt-1 text-sm text-[#57534E]">
            {mode === 'signup'
              ? 'Your diet, allergens, and budget are strictly enforced on every cart and MCP call.'
              : 'Sign in with your account to access your carts, orders, and Genie chat.'}
          </p>

          {error && (
            <div className="mt-4 rounded-lg border border-[#FECACA] bg-[#FEF2F2] px-3.5 py-2.5 text-xs text-[#B91C1C]">
              {error}
            </div>
          )}

          <form onSubmit={handleSubmit} className="mt-6 space-y-4">
            {mode === 'signup' && (
              <div>
                <label className="block text-xs font-medium text-[#141413] mb-1">
                  Full Name
                </label>
                <input
                  type="text"
                  required
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="Aarav Sharma"
                  className="w-full rounded-lg border border-[#E6E4DE] bg-white px-3.5 py-2.5 text-sm text-[#141413] focus:border-[#C2410C] focus:outline-none"
                />
              </div>
            )}

            <div>
              <label className="block text-xs font-medium text-[#141413] mb-1">
                Email Address
              </label>
              <input
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="you@example.com"
                className="w-full rounded-lg border border-[#E6E4DE] bg-white px-3.5 py-2.5 text-sm text-[#141413] focus:border-[#C2410C] focus:outline-none"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-[#141413] mb-1">
                Password
              </label>
              <input
                type="password"
                required
                minLength={6}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Minimum 6 characters"
                className="w-full rounded-lg border border-[#E6E4DE] bg-white px-3.5 py-2.5 text-sm text-[#141413] focus:border-[#C2410C] focus:outline-none"
              />
            </div>

            {mode === 'signup' && (
              <>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-medium text-[#141413] mb-1">
                      City
                    </label>
                    <select
                      value={city}
                      onChange={(e) => setCity(e.target.value)}
                      className="w-full rounded-lg border border-[#E6E4DE] bg-white px-3 py-2.5 text-sm text-[#141413] focus:border-[#C2410C] focus:outline-none"
                    >
                      {CITIES.map((c) => (
                        <option key={c} value={c}>
                          {c}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-[#141413] mb-1">
                      Budget Cap (₹)
                    </label>
                    <input
                      type="number"
                      min={100}
                      max={50000}
                      value={budget}
                      onChange={(e) => setBudget(e.target.value)}
                      className="w-full rounded-lg border border-[#E6E4DE] bg-white px-3.5 py-2.5 font-mono text-sm text-[#141413] tabular-nums focus:border-[#C2410C] focus:outline-none"
                    />
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-medium text-[#141413] mb-1">
                    Delivery Address
                  </label>
                  <input
                    type="text"
                    required
                    value={address}
                    onChange={(e) => setAddress(e.target.value)}
                    placeholder="Street, area, landmark"
                    className="w-full rounded-lg border border-[#E6E4DE] bg-white px-3.5 py-2.5 text-sm text-[#141413] focus:border-[#C2410C] focus:outline-none"
                  />
                </div>

                <div>
                  <label className="block text-xs font-medium text-[#141413] mb-1.5">
                    Dietary Preference
                  </label>
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5">
                    {DIET_OPTIONS.map((opt) => (
                      <button
                        key={opt.value}
                        type="button"
                        onClick={() => setDiet(opt.value)}
                        className={`rounded-md border px-2 py-2 text-xs font-medium transition-colors whitespace-nowrap ${
                          diet === opt.value
                            ? 'border-[#C2410C] bg-[#FFF7ED] text-[#9A3412]'
                            : 'border-[#E6E4DE] bg-white text-[#57534E] hover:text-[#141413]'
                        }`}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-medium text-[#141413] mb-1.5">
                    Allergens to Block
                  </label>
                  <div className="flex flex-wrap gap-1.5">
                    {ALLERGENS.map((alg) => {
                      const active = allergens.includes(alg);
                      return (
                        <button
                          key={alg}
                          type="button"
                          onClick={() => toggleAllergen(alg)}
                          className={`rounded-md border px-2.5 py-1.5 text-xs font-medium capitalize transition-colors whitespace-nowrap ${
                            active
                              ? 'border-[#B45309] bg-[#FFFBEB] text-[#92400E]'
                              : 'border-[#E6E4DE] bg-white text-[#57534E] hover:text-[#141413]'
                          }`}
                        >
                          {alg}
                        </button>
                      );
                    })}
                  </div>
                </div>
              </>
            )}

            <button
              type="submit"
              disabled={loading}
              className="w-full rounded-lg bg-[#C2410C] px-4 py-2.5 text-sm font-medium text-white hover:bg-[#9A3412] transition-colors disabled:opacity-50"
            >
              {loading
                ? 'Please wait…'
                : mode === 'signup'
                  ? 'Create Account & Start Ordering'
                  : 'Sign In'}
            </button>
          </form>

          <div className="mt-5 border-t border-[#E6E4DE] pt-5">
            <button
              type="button"
              disabled={loading}
              onClick={() => void handleQuickGuest()}
              className="w-full rounded-lg border border-[#E6E4DE] bg-white px-4 py-2.5 text-xs font-medium text-[#141413] hover:bg-[#F0EFEA] transition-colors disabled:opacity-50"
            >
              Quick Start with Fresh Token (via /api/eval/token)
            </button>
            <p className="mt-2 text-center text-[11px] text-[#78716C]">
              Issues a fresh database-backed bearer token using your selected diet, allergens, and budget above.
            </p>
          </div>
        </div>
      </div>
    </div>
  );
}
