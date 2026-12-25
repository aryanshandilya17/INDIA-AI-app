import { useCallback, useEffect, useState } from 'react';
import { Play, Check, AlertCircle, Loader2 } from 'lucide-react';
import type { EvalIntent, EvalRunSummary } from '../../shared/types.ts';
import { api } from '../lib/api.ts';

interface EvaluationsViewProps {
  token: string;
}

export function EvaluationsView({ token }: EvaluationsViewProps) {
  const [intents, setIntents] = useState<EvalIntent[]>([]);
  const [runs, setRuns] = useState<EvalRunSummary[]>([]);
  const [selectedRun, setSelectedRun] = useState<EvalRunSummary | null>(null);
  const [loading, setLoading] = useState(true);
  const [runningCount, setRunningCount] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [categoryFilter, setCategoryFilter] = useState('all');

  const loadData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [intentRes, runsRes] = await Promise.all([
        api.getEvalIntents(token),
        api.getEvalRuns(token),
      ]);
      setIntents(intentRes.intents);
      setRuns(runsRes.runs);
      if (runsRes.runs.length > 0) {
        setSelectedRun((prev) => prev ?? runsRes.runs[0]);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load evaluation data.');
    } finally {
      setLoading(false);
    }
  }, [token]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const handleRun = async (count: number) => {
    setRunningCount(count);
    setError(null);
    try {
      const summary = await api.runEvalSuite(token, count);
      setRuns((prev) => [summary, ...prev]);
      setSelectedRun(summary);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Evaluation run failed.');
    } finally {
      setRunningCount(null);
    }
  };

  const categories = ['all', ...Array.from(new Set(intents.map((i) => i.category)))];
  const filteredResults = selectedRun
    ? selectedRun.results.filter((r) => categoryFilter === 'all' || r.category === categoryFilter)
    : [];

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="font-display text-3xl font-bold text-[#141413]">
            Evaluation Harness
          </h1>
          <p className="mt-1 max-w-2xl text-sm text-[#57534E]">
            Executes real end-to-end checks against fresh user profiles issued by <code className="font-mono text-xs bg-[#F0EFEA] px-1.5 py-0.5 rounded">POST /api/eval/token</code> and the live MCP tool executor. Zero fabricated metrics.
          </p>
        </div>

        <div className="flex items-center gap-2.5">
          <button
            type="button"
            disabled={runningCount !== null}
            onClick={() => void handleRun(25)}
            className="flex items-center gap-2 rounded-lg border border-[#E6E4DE] bg-white px-4 py-2 text-xs font-medium text-[#141413] hover:bg-[#F0EFEA] transition-colors disabled:opacity-50 whitespace-nowrap"
          >
            {runningCount === 25 ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Play className="h-3.5 w-3.5" />}
            Run 25 Intents
          </button>
          <button
            type="button"
            disabled={runningCount !== null}
            onClick={() => void handleRun(40)}
            className="flex items-center gap-2 rounded-lg bg-[#C2410C] px-4 py-2 text-xs font-medium text-white hover:bg-[#9A3412] transition-colors disabled:opacity-50 whitespace-nowrap"
          >
            {runningCount === 40 ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Play className="h-3.5 w-3.5" />}
            Run All 40 Intents
          </button>
        </div>
      </div>

      {error && (
        <div className="rounded-lg border border-[#FECACA] bg-[#FEF2F2] px-4 py-3 text-xs text-[#B91C1C]">
          {error}
        </div>
      )}

      {/* Metrics Summary */}
      {selectedRun && (
        <div className="grid grid-cols-2 sm:grid-cols-5 gap-4">
          <div className="rounded-xl border border-[#E6E4DE] bg-white p-4">
            <div className="text-xs text-[#57534E]">Success Rate</div>
            <div className="mt-1 font-mono text-2xl font-semibold text-[#141413] tabular-nums">
              {selectedRun.success_rate_pct}%
            </div>
            <div className="mt-0.5 text-[11px] text-[#78716C] tabular-nums">
              {selectedRun.passed_count}/{selectedRun.total_intents} passed
            </div>
          </div>
          <div className="rounded-xl border border-[#E6E4DE] bg-white p-4">
            <div className="text-xs text-[#57534E]">Constraint Violations</div>
            <div
              className={`mt-1 font-mono text-2xl font-semibold tabular-nums ${
                selectedRun.constraint_violations === 0 ? 'text-[#15803D]' : 'text-[#B91C1C]'
              }`}
            >
              {selectedRun.constraint_violations}
            </div>
            <div className="mt-0.5 text-[11px] text-[#78716C]">Safety breaches</div>
          </div>
          <div className="rounded-xl border border-[#E6E4DE] bg-white p-4">
            <div className="text-xs text-[#57534E]">Avg Tool Calls</div>
            <div className="mt-1 font-mono text-2xl font-semibold text-[#141413] tabular-nums">
              {selectedRun.avg_tool_calls}
            </div>
            <div className="mt-0.5 text-[11px] text-[#78716C]">Per intent</div>
          </div>
          <div className="rounded-xl border border-[#E6E4DE] bg-white p-4">
            <div className="text-xs text-[#57534E]">Avg Latency</div>
            <div className="mt-1 font-mono text-2xl font-semibold text-[#141413] tabular-nums">
              {selectedRun.avg_latency_ms} ms
            </div>
            <div className="mt-0.5 text-[11px] text-[#78716C] tabular-nums">
              Total {selectedRun.total_latency_ms} ms
            </div>
          </div>
          <div className="rounded-xl border border-[#E6E4DE] bg-white p-4">
            <div className="text-xs text-[#57534E]">Estimated Cost</div>
            <div className="mt-1 font-mono text-2xl font-semibold text-[#141413] tabular-nums">
              ${selectedRun.total_cost_usd.toFixed(4)}
            </div>
            <div className="mt-0.5 text-[11px] text-[#78716C]">Deterministic MCP</div>
          </div>
        </div>
      )}

      {/* Past Runs Selector + Category Filter */}
      {selectedRun ? (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2 text-xs">
              <span className="text-[#57534E]">Run:</span>
              <select
                value={selectedRun.run_id}
                onChange={(e) => {
                  const found = runs.find((r) => r.run_id === e.target.value);
                  if (found) setSelectedRun(found);
                }}
                className="rounded-lg border border-[#E6E4DE] bg-white px-3 py-1.5 font-mono text-xs text-[#141413]"
              >
                {runs.map((r) => (
                  <option key={r.run_id} value={r.run_id}>
                    {r.run_id} · {r.passed_count}/{r.total_intents} · {new Date(r.started_at).toLocaleTimeString('en-IN')}
                  </option>
                ))}
              </select>
            </div>

            <select
              value={categoryFilter}
              onChange={(e) => setCategoryFilter(e.target.value)}
              className="rounded-lg border border-[#E6E4DE] bg-white px-3 py-1.5 text-xs font-medium text-[#141413]"
            >
              {categories.map((c) => (
                <option key={c} value={c}>
                  {c === 'all' ? 'All Categories' : c.replace(/_/g, ' ')}
                </option>
              ))}
            </select>
          </div>

          <div className="overflow-x-auto rounded-xl border border-[#E6E4DE] bg-white">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-[#E6E4DE] bg-[#F7F7F5] text-[#57534E]">
                <tr>
                  <th className="px-4 py-3 font-medium">Intent</th>
                  <th className="px-4 py-3 font-medium">Category</th>
                  <th className="px-4 py-3 font-medium">Result</th>
                  <th className="px-4 py-3 font-medium">Tools</th>
                  <th className="px-4 py-3 font-medium text-right">Latency</th>
                  <th className="px-4 py-3 font-medium">Verification Detail</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E6E4DE]">
                {filteredResults.map((res) => (
                  <tr key={res.id} className="hover:bg-[#F7F7F5]/60">
                    <td className="px-4 py-3">
                      <div className="font-mono text-[11px] text-[#78716C]">{res.id}</div>
                      <div className="font-medium text-[#141413]">{res.title}</div>
                    </td>
                    <td className="px-4 py-3 text-[#57534E] whitespace-nowrap">
                      {res.category.replace(/_/g, ' ')}
                    </td>
                    <td className="px-4 py-3 whitespace-nowrap">
                      {res.passed ? (
                        <span className="inline-flex items-center gap-1 font-medium text-[#15803D]">
                          <Check className="h-3.5 w-3.5" />
                          Pass
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 font-medium text-[#B91C1C]">
                          <AlertCircle className="h-3.5 w-3.5" />
                          Fail
                        </span>
                      )}
                    </td>
                    <td className="px-4 py-3 font-mono text-[11px] text-[#57534E] tabular-nums">
                      {res.tool_calls} ({Array.from(new Set(res.tools_used)).join(', ')})
                    </td>
                    <td className="px-4 py-3 font-mono text-[11px] text-[#57534E] text-right tabular-nums whitespace-nowrap">
                      {res.latency_ms} ms
                    </td>
                    <td className="px-4 py-3 text-[#57534E] max-w-xs">
                      {res.detail}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      ) : (
        <div className="rounded-xl border border-[#E6E4DE] bg-white p-8">
          <h2 className="font-display text-lg font-semibold text-[#141413]">
            {loading ? 'Loading 40 competition intents…' : `${intents.length} Supplied Evaluation Intents Ready`}
          </h2>
          <p className="mt-1 text-xs text-[#57534E]">
            Click “Run 25 Intents” or “Run All 40 Intents” above to execute the suite live and record authentic results.
          </p>
          <div className="mt-5 grid grid-cols-1 md:grid-cols-2 gap-3 max-h-[420px] overflow-y-auto pr-1">
            {intents.map((intent) => (
              <div key={intent.id} className="rounded-lg border border-[#E6E4DE] bg-[#F7F7F5] p-3">
                <div className="text-[11px] text-[#78716C]">
                  {intent.id} · {intent.category.replace(/_/g, ' ')} · {intent.profile.diet} · ₹{intent.profile.budget}
                </div>
                <div className="mt-0.5 text-xs font-medium text-[#141413]">{intent.title}</div>
                <div className="mt-1 text-[11px] text-[#57534E]">{intent.expected_outcome}</div>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
