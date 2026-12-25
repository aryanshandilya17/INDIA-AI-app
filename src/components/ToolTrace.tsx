import { useState } from 'react';
import { ChevronDown, ChevronRight, ShieldAlert, Check, AlertCircle } from 'lucide-react';
import type { ToolTraceEntry } from '../../shared/types.ts';

interface ToolTraceProps {
  traces: ToolTraceEntry[];
  defaultOpen?: boolean;
}

export function ToolTrace({ traces, defaultOpen = false }: ToolTraceProps) {
  const [expanded, setExpanded] = useState(defaultOpen);
  const [openItemId, setOpenItemId] = useState<string | null>(null);

  if (!traces || traces.length === 0) return null;

  const blockedCount = traces.filter((t) => t.status === 'blocked').length;
  const totalMs = traces.reduce((s, t) => s + t.latency_ms, 0);

  return (
    <div className="mt-3 rounded-lg border border-[#E6E4DE] bg-[#F7F7F5] text-xs">
      <button
        type="button"
        onClick={() => setExpanded((v) => !v)}
        className="flex w-full items-center justify-between gap-3 px-3 py-2 text-left transition-colors hover:bg-[#F0EFEA] rounded-lg focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#C2410C]"
      >
        <div className="flex items-center gap-2 min-w-0">
          {expanded ? (
            <ChevronDown className="h-3.5 w-3.5 shrink-0 text-[#57534E]" />
          ) : (
            <ChevronRight className="h-3.5 w-3.5 shrink-0 text-[#57534E]" />
          )}
          <span className="font-medium text-[#141413] truncate">
            MCP Tool Trace
          </span>
          <span className="text-[#78716C] tabular-nums whitespace-nowrap">
            · {traces.length} call{traces.length === 1 ? '' : 's'}
          </span>
          <span className="text-[#78716C] tabular-nums whitespace-nowrap">
            · {totalMs} ms
          </span>
          {blockedCount > 0 && (
            <span className="text-[#B45309] font-medium whitespace-nowrap">
              · {blockedCount} safety block{blockedCount === 1 ? '' : 's'}
            </span>
          )}
        </div>
        <span className="text-[#78716C] shrink-0 whitespace-nowrap">
          {expanded ? 'Hide' : 'Inspect'}
        </span>
      </button>

      {expanded && (
        <div className="divide-y divide-[#E6E4DE] border-t border-[#E6E4DE]">
          {traces.map((trace) => {
            const isOpen = openItemId === trace.id;
            return (
              <div key={trace.id} className="bg-white/60">
                <button
                  type="button"
                  onClick={() => setOpenItemId(isOpen ? null : trace.id)}
                  className="flex w-full items-center justify-between gap-3 px-3 py-2 text-left hover:bg-[#F0EFEA]/70 transition-colors"
                >
                  <div className="flex items-center gap-2 min-w-0">
                    {trace.status === 'ok' && (
                      <Check className="h-3.5 w-3.5 shrink-0 text-[#15803D]" />
                    )}
                    {trace.status === 'blocked' && (
                      <ShieldAlert className="h-3.5 w-3.5 shrink-0 text-[#B45309]" />
                    )}
                    {trace.status === 'error' && (
                      <AlertCircle className="h-3.5 w-3.5 shrink-0 text-[#B91C1C]" />
                    )}
                    <span className="font-mono text-[11px] font-medium text-[#141413] truncate">
                      {trace.tool_name}
                    </span>
                    <span className="text-[#78716C] text-[11px] whitespace-nowrap">
                      · {trace.status === 'ok' ? 'OK' : trace.status === 'blocked' ? 'BLOCKED' : 'ERROR'}
                    </span>
                    {trace.safety_flags && trace.safety_flags.length > 0 && (
                      <span className="text-[#B45309] text-[11px] truncate">
                        · {trace.safety_flags.join(', ')}
                      </span>
                    )}
                  </div>
                  <span className="font-mono text-[11px] text-[#78716C] tabular-nums shrink-0">
                    {trace.latency_ms} ms
                  </span>
                </button>

                {isOpen && (
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3 px-3 pb-3 pt-1">
                    <div>
                      <div className="mb-1 text-[11px] font-medium text-[#57534E]">
                        Arguments
                      </div>
                      <pre className="max-h-44 overflow-auto rounded-md border border-[#E6E4DE] bg-[#FFFFFF] p-2 font-mono text-[11px] text-[#141413] leading-relaxed">
                        {JSON.stringify(trace.arguments, null, 2)}
                      </pre>
                    </div>
                    <div>
                      <div className="mb-1 text-[11px] font-medium text-[#57534E]">
                        MCP Result
                      </div>
                      <pre className="max-h-44 overflow-auto rounded-md border border-[#E6E4DE] bg-[#FFFFFF] p-2 font-mono text-[11px] text-[#141413] leading-relaxed">
                        {JSON.stringify(trace.result, null, 2)}
                      </pre>
                    </div>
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
