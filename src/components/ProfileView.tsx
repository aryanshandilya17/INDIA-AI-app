import { useEffect, useState } from 'react';
import { Check, Copy, LogOut } from 'lucide-react';
import { ALLERGENS, CITIES } from '../../shared/types.ts';
import type { DietType, UserProfile } from '../../shared/types.ts';
import { api } from '../lib/api.ts';

interface ProfileViewProps {
  token: string;
  user: UserProfile;
  onProfileUpdated: (user: UserProfile) => void;
  onLogout: () => void;
}

const DIET_OPTIONS: Array<{ value: DietType; label: string }> = [
  { value: 'jain', label: 'Jain' },
  { value: 'veg', label: 'Vegetarian' },
  { value: 'eggetarian', label: 'Eggetarian' },
  { value: 'non_veg', label: 'Non-Veg' },
];

export function ProfileView({ token, user, onProfileUpdated, onLogout }: ProfileViewProps) {
  const [name, setName] = useState(user.name);
  const [city, setCity] = useState(user.city);
  const [address, setAddress] = useState(user.address);
  const [diet, setDiet] = useState<DietType>(user.diet);
  const [allergens, setAllergens] = useState<string[]>(user.allergens);
  const [budget, setBudget] = useState(String(user.budget));
  const [saving, setSaving] = useState(false);
  const [savedMsg, setSavedMsg] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [tools, setTools] = useState<Array<{ name: string; description: string }>>([]);
  const [copied, setCopied] = useState<string | null>(null);

  useEffect(() => {
    setName(user.name);
    setCity(user.city);
    setAddress(user.address);
    setDiet(user.diet);
    setAllergens(user.allergens);
    setBudget(String(user.budget));
  }, [user]);

  useEffect(() => {
    void api.getMcpTools(token).then((res) => setTools(res.tools)).catch(() => {});
  }, [token]);

  const toggleAllergen = (a: string) => {
    setAllergens((prev) => (prev.includes(a) ? prev.filter((x) => x !== a) : [...prev, a]));
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setSavedMsg(null);
    setError(null);
    try {
      const res = await api.updateProfile(token, {
        name,
        city,
        address,
        diet,
        allergens,
        budget: Math.max(50, Number(budget) || 1000),
      });
      onProfileUpdated(res.user);
      setSavedMsg('Profile saved. Pending confirmations have been invalidated.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to save profile.');
    } finally {
      setSaving(false);
    }
  };

  const origin = typeof window !== 'undefined' ? window.location.origin : 'http://localhost:3000';
  const curlSnippet = `curl -X POST ${origin}/mcp \\
  -H "Authorization: Bearer $TWIGGY_TOKEN" \\
  -H "Content-Type: application/json" \\
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/list"}'`;

  const pythonSnippet = `import asyncio
from mcp import ClientSession
from mcp.client.streamable_http import streamablehttp_client

async def main():
    headers = {"Authorization": "Bearer $TWIGGY_TOKEN"}
    async with streamablehttp_client("${origin}/mcp", headers=headers) as (r, w, _):
        async with ClientSession(r, w) as session:
            await session.initialize()
            tools = await session.list_tools()
            print([t.name for t in tools.tools])

asyncio.run(main())`;

  const copyText = (key: string, value: string) => {
    navigator.clipboard?.writeText(value);
    setCopied(key);
    window.setTimeout(() => setCopied(null), 1800);
  };

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
      {/* Editable Profile Form */}
      <form
        onSubmit={handleSave}
        className="lg:col-span-6 rounded-xl border border-[#E6E4DE] bg-white p-6 space-y-5"
      >
        <div className="flex items-start justify-between gap-4 border-b border-[#E6E4DE] pb-4">
          <div>
            <h1 className="font-display text-2xl font-bold text-[#141413]">
              Food Profile
            </h1>
            <p className="mt-1 text-xs text-[#57534E]">{user.email}</p>
          </div>
          <button
            type="button"
            onClick={onLogout}
            className="flex items-center gap-1.5 rounded-lg border border-[#E6E4DE] bg-white px-3 py-1.5 text-xs font-medium text-[#57534E] hover:text-[#B91C1C] transition-colors whitespace-nowrap"
          >
            <LogOut className="h-3.5 w-3.5" />
            Sign Out
          </button>
        </div>

        {error && (
          <div className="rounded-lg border border-[#FECACA] bg-[#FEF2F2] px-3.5 py-2.5 text-xs text-[#B91C1C]">
            {error}
          </div>
        )}
        {savedMsg && (
          <div className="flex items-center gap-2 rounded-lg border border-[#BBF7D0] bg-[#F0FDF4] px-3.5 py-2.5 text-xs text-[#15803D]">
            <Check className="h-4 w-4 shrink-0" />
            {savedMsg}
          </div>
        )}

        <div>
          <label className="block text-xs font-medium text-[#141413] mb-1">Full Name</label>
          <input
            type="text"
            value={name}
            onChange={(e) => setName(e.target.value)}
            className="w-full rounded-lg border border-[#E6E4DE] bg-white px-3.5 py-2.5 text-sm focus:border-[#C2410C] focus:outline-none"
          />
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label className="block text-xs font-medium text-[#141413] mb-1">City</label>
            <select
              value={city}
              onChange={(e) => setCity(e.target.value)}
              className="w-full rounded-lg border border-[#E6E4DE] bg-white px-3 py-2.5 text-sm focus:border-[#C2410C] focus:outline-none"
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
              Order Budget Cap (₹)
            </label>
            <input
              type="number"
              min={50}
              max={50000}
              value={budget}
              onChange={(e) => setBudget(e.target.value)}
              className="w-full rounded-lg border border-[#E6E4DE] bg-white px-3.5 py-2.5 font-mono text-sm tabular-nums focus:border-[#C2410C] focus:outline-none"
            />
          </div>
        </div>

        <div>
          <label className="block text-xs font-medium text-[#141413] mb-1">Delivery Address</label>
          <input
            type="text"
            value={address}
            onChange={(e) => setAddress(e.target.value)}
            className="w-full rounded-lg border border-[#E6E4DE] bg-white px-3.5 py-2.5 text-sm focus:border-[#C2410C] focus:outline-none"
          />
        </div>

        <div>
          <label className="block text-xs font-medium text-[#141413] mb-1.5">Dietary Rule</label>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5">
            {DIET_OPTIONS.map((opt) => (
              <button
                key={opt.value}
                type="button"
                onClick={() => setDiet(opt.value)}
                className={`rounded-md border px-2.5 py-2 text-xs font-medium transition-colors whitespace-nowrap ${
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
            Blocked Allergens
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

        <button
          type="submit"
          disabled={saving}
          className="w-full rounded-lg bg-[#C2410C] px-4 py-2.5 text-sm font-medium text-white hover:bg-[#9A3412] transition-colors disabled:opacity-50"
        >
          {saving ? 'Saving…' : 'Save Safety Profile'}
        </button>
      </form>

      {/* MCP Server Connection Guide */}
      <section className="lg:col-span-6 rounded-xl border border-[#E6E4DE] bg-white p-6 space-y-5">
        <div className="border-b border-[#E6E4DE] pb-4">
          <h2 className="font-display text-2xl font-bold text-[#141413]">
            MCP Connection
          </h2>
          <p className="mt-1 text-xs text-[#57534E]">
            Authenticated Streamable HTTP endpoint at{' '}
            <code className="font-mono text-[#141413] bg-[#F0EFEA] px-1.5 py-0.5 rounded">
              {origin}/mcp
            </code>
          </p>
        </div>

        <div className="flex items-center justify-between gap-2 rounded-lg bg-[#F7F7F5] px-3.5 py-2.5 text-xs">
          <span className="text-[#57534E]">Session Bearer Token</span>
          <button
            type="button"
            onClick={() => copyText('token', token)}
            className="flex items-center gap-1 font-medium text-[#C2410C] hover:underline whitespace-nowrap"
          >
            {copied === 'token' ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
            {copied === 'token' ? 'Copied' : 'Copy Token'}
          </button>
        </div>

        <div>
          <div className="mb-1.5 flex items-center justify-between text-xs font-medium text-[#141413]">
            <span>curl (JSON-RPC 2.0)</span>
            <button
              type="button"
              onClick={() => copyText('curl', curlSnippet)}
              className="text-[#57534E] hover:text-[#141413]"
            >
              {copied === 'curl' ? 'Copied' : 'Copy'}
            </button>
          </div>
          <pre className="overflow-x-auto rounded-lg border border-[#E6E4DE] bg-[#F7F7F5] p-3 font-mono text-[11px] text-[#141413] leading-relaxed">
            {curlSnippet}
          </pre>
        </div>

        <div>
          <div className="mb-1.5 flex items-center justify-between text-xs font-medium text-[#141413]">
            <span>Python MCP SDK (Streamable HTTP)</span>
            <button
              type="button"
              onClick={() => copyText('py', pythonSnippet)}
              className="text-[#57534E] hover:text-[#141413]"
            >
              {copied === 'py' ? 'Copied' : 'Copy'}
            </button>
          </div>
          <pre className="overflow-x-auto rounded-lg border border-[#E6E4DE] bg-[#F7F7F5] p-3 font-mono text-[11px] text-[#141413] leading-relaxed">
            {pythonSnippet}
          </pre>
        </div>

        <div>
          <h3 className="mb-2 text-xs font-semibold text-[#141413]">
            Registered MCP Tools ({tools.length || 8})
          </h3>
          <div className="divide-y divide-[#E6E4DE] border border-[#E6E4DE] rounded-lg">
            {tools.map((t) => (
              <div key={t.name} className="px-3 py-2 text-xs">
                <div className="font-mono font-medium text-[#141413]">{t.name}</div>
                <div className="mt-0.5 text-[11px] text-[#57534E] leading-relaxed">
                  {t.description}
                </div>
              </div>
            ))}
          </div>
        </div>
      </section>
    </div>
  );
}
