import { useState } from "react";
import { AlertTriangle, Bug, Check, FileDown, X } from "lucide-react";
import type { BugTicket, Segment, TelemetrySummary } from "../types";

interface BetaXRayDrawerProps {
  open: boolean;
  onClose: () => void;
  telemetry: TelemetrySummary | null;
  bugs: BugTicket[];
  segments: Segment[];
  onExportFeedback: () => Promise<string>;
}

export function BetaXRayDrawer({
  open,
  onClose,
  telemetry,
  bugs,
  segments,
  onExportFeedback,
}: BetaXRayDrawerProps) {
  const [selectedSegId, setSelectedSegId] = useState<string>("");
  const [exported, setExported] = useState(false);

  if (!open) return null;

  const activeSeg = segments.find((s) => s.id === selectedSegId) || segments[0] || null;

  const handleExport = async () => {
    await onExportFeedback();
    setExported(true);
    setTimeout(() => setExported(false), 2500);
    window.open("/api/feedback/download", "_blank");
  };

  return (
    <aside className="fixed inset-y-0 right-0 z-40 flex w-full max-w-md flex-col border-l border-[#252D47] bg-[#0F1320] shadow-2xl">
      <div className="flex items-center justify-between border-b border-[#252D47] px-4 py-3">
        <div>
          <h3 className="text-sm font-bold text-white">Beta X-Ray · bulbul:v4-pro QA</h3>
          <p className="text-[11px] text-slate-400">Live telemetry, DSP alerts & sanitized repros</p>
        </div>
        <button onClick={onClose} className="rounded-lg p-1 text-slate-400 hover:bg-[#1B2136] hover:text-white">
          <X className="h-5 w-5" />
        </button>
      </div>

      <div className="flex-1 space-y-5 overflow-y-auto p-4">
        {/* Aggregate KPIs */}
        <div className="grid grid-cols-2 gap-2.5">
          {[
            { label: "Mean TTFA", val: telemetry?.mean_ttfa_ms != null ? `${telemetry.mean_ttfa_ms} ms` : "—" },
            { label: "p95 Latency", val: telemetry?.p95_latency_ms != null ? `${telemetry.p95_latency_ms} ms` : "—" },
            { label: "Mean RTF", val: telemetry?.mean_rtf != null ? `${telemetry.mean_rtf}×` : "—" },
            { label: "Timing Fit Rate", val: telemetry ? `${telemetry.timing_fit_rate_pct}%` : "—" },
            { label: "Clipping Alerts", val: telemetry?.clipping_alerts ?? 0, warn: (telemetry?.clipping_alerts ?? 0) > 0 },
            { label: "Cutoff Alerts", val: telemetry?.abrupt_cutoff_alerts ?? 0, warn: (telemetry?.abrupt_cutoff_alerts ?? 0) > 0 },
          ].map((k) => (
            <div key={k.label} className="rounded-xl border border-[#252D47] bg-[#131726] p-3">
              <div className="text-[10px] uppercase tracking-wider text-slate-400">{k.label}</div>
              <div className={`mt-1 font-mono text-base font-bold ${k.warn ? "text-amber-400" : "text-white"}`}>
                {k.val}
              </div>
            </div>
          ))}
        </div>

        {/* Credit Ledger */}
        {telemetry?.ledger && (
          <div className="rounded-xl border border-[#252D47] bg-[#131726] p-3">
            <div className="mb-2 text-[11px] font-semibold text-white">Credit Protection Ledger</div>
            <div className="grid grid-cols-3 gap-2 text-center text-[11px]">
              <div className="rounded-lg bg-[#0A0C14] p-2">
                <div className="font-mono text-sm font-bold text-[#FF8A54]">{telemetry.ledger.live_calls}</div>
                <div className="text-slate-400">Live Calls</div>
              </div>
              <div className="rounded-lg bg-[#0A0C14] p-2">
                <div className="font-mono text-sm font-bold text-emerald-400">{telemetry.ledger.cache_hits}</div>
                <div className="text-slate-400">Cache Hits</div>
              </div>
              <div className="rounded-lg bg-[#0A0C14] p-2">
                <div className="font-mono text-sm font-bold text-[#38BDF8]">{telemetry.ledger.mock_calls}</div>
                <div className="text-slate-400">Mock Calls</div>
              </div>
            </div>
          </div>
        )}

        {/* Segment Raw Request / Sanitized cURL */}
        {activeSeg && (
          <div className="space-y-2 rounded-xl border border-[#252D47] bg-[#131726] p-3">
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-semibold text-white">Inspector</span>
              <select
                value={activeSeg.id}
                onChange={(e) => setSelectedSegId(e.target.value)}
                className="rounded-md border border-[#252D47] bg-[#0A0C14] px-2 py-0.5 text-[10px] text-slate-200"
              >
                {segments.map((s, idx) => (
                  <option key={s.id} value={s.id}>
                    Segment #{idx + 1} ({(s.start_ms / 1000).toFixed(1)}s)
                  </option>
                ))}
              </select>
            </div>
            <div className="text-[10px] font-semibold uppercase tracking-wider text-[#FF8A54]">
              Sanitized Repro cURL
            </div>
            <pre className="max-h-40 overflow-auto rounded-lg bg-[#0A0C14] p-2 font-mono text-[10px] text-slate-300">
              {activeSeg.qa_metrics.repro_curl || "No request captured yet."}
            </pre>
            <div className="text-[10px] font-semibold uppercase tracking-wider text-[#38BDF8]">
              Raw QA &amp; Warnings
            </div>
            <pre className="max-h-40 overflow-auto rounded-lg bg-[#0A0C14] p-2 font-mono text-[10px] text-slate-300">
              {JSON.stringify(
                {
                  model: activeSeg.qa_metrics.model,
                  request_id: activeSeg.qa_metrics.request_id,
                  warnings: activeSeg.qa_metrics.warnings,
                  peak_dbfs: activeSeg.qa_metrics.peak_dbfs,
                  clipping_count: activeSeg.qa_metrics.clipping_count,
                  abrupt_cutoff_flag: activeSeg.qa_metrics.abrupt_cutoff_flag,
                  trailing_silence_ms: activeSeg.qa_metrics.trailing_silence_ms,
                },
                null,
                2
              )}
            </pre>
          </div>
        )}

        {/* Logged Bugs */}
        <div className="space-y-2">
          <div className="flex items-center gap-1.5 text-xs font-semibold text-white">
            <Bug className="h-3.5 w-3.5 text-amber-400" />
            Logged Quirks ({bugs.length})
          </div>
          {bugs.length === 0 ? (
            <div className="rounded-xl border border-[#252D47] bg-[#131726] p-3 text-xs text-slate-400">
              No quirks flagged yet. Use <strong>Flag</strong> on any segment card to log P0–P3 issues.
            </div>
          ) : (
            bugs.map((b) => (
              <div key={b.id} className="rounded-xl border border-[#252D47] bg-[#131726] p-3">
                <div className="flex items-center gap-2">
                  <span className="rounded bg-amber-500/20 px-1.5 py-0.5 font-mono text-[10px] font-bold text-amber-300">
                    {b.severity}
                  </span>
                  <span className="text-xs font-semibold text-white">{b.title}</span>
                </div>
                {b.notes && <p className="mt-1 text-[11px] text-slate-400">{b.notes}</p>}
              </div>
            ))
          )}
        </div>
      </div>

      <div className="border-t border-[#252D47] p-4">
        <button
          onClick={handleExport}
          className="flex w-full items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-[#FF6B2B] to-[#E14A10] py-2.5 text-xs font-bold text-white transition hover:brightness-110"
        >
          {exported ? <Check className="h-4 w-4" /> : <FileDown className="h-4 w-4" />}
          {exported ? "FEEDBACK.md Generated!" : "Export FEEDBACK.md (1-Click)"}
        </button>
        {(telemetry?.clipping_alerts ?? 0) > 0 && (
          <div className="mt-2 flex items-center justify-center gap-1 text-[10px] text-amber-400">
            <AlertTriangle className="h-3 w-3" /> Includes clipping/DSP snapshots automatically
          </div>
        )}
      </div>
    </aside>
  );
}
