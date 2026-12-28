import { useEffect, useRef, useState } from "react";
import { AlertTriangle, Bug, Check, Copy, FileDown, X } from "lucide-react";
import { useI18n } from "../i18n";
import type { BugTicket, HostedQuotaInfo, Segment, TelemetrySummary } from "../types";
import { PixelSelect } from "./PixelSelect";

interface BetaXRayDrawerProps {
  open: boolean;
  onClose: () => void;
  activeTtsModel?: string;
  telemetry: TelemetrySummary | null;
  hostedQuota?: HostedQuotaInfo | null;
  bugs: BugTicket[];
  segments: Segment[];
  onExportFeedback: () => Promise<string>;
}

export function BetaXRayDrawer({
  open,
  onClose,
  activeTtsModel = "bulbul:v4-pro",
  telemetry,
  hostedQuota = null,
  bugs,
  segments,
  onExportFeedback,
}: BetaXRayDrawerProps) {
  const { t } = useI18n();
  const [selectedSegId, setSelectedSegId] = useState<string>("");
  const [exported, setExported] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [exportErr, setExportErr] = useState<string | null>(null);
  const [copiedKey, setCopiedKey] = useState<"curl" | "qa" | null>(null);
  const copyTimerRef = useRef<number | null>(null);
  const exportedTimerRef = useRef<number | null>(null);
  const drawerRef = useRef<HTMLElement | null>(null);
  const prevFocusRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    return () => {
      if (exportedTimerRef.current !== null) {
        window.clearTimeout(exportedTimerRef.current);
      }
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
    };
  }, []);

  const copyText = async (key: "curl" | "qa", text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current);
      copyTimerRef.current = window.setTimeout(() => {
        copyTimerRef.current = null;
        setCopiedKey(null);
      }, 1800);
    } catch {
      // ignore clipboard errors on non-HTTPS origins
    }
  };

  useEffect(() => {
    if (!open) return;
    prevFocusRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const focusTimer = window.setTimeout(() => {
      const btn = drawerRef.current?.querySelector<HTMLElement>("button:not([disabled])");
      btn?.focus();
    }, 10);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    document.addEventListener("keydown", onKey);
    return () => {
      window.clearTimeout(focusTimer);
      document.removeEventListener("keydown", onKey);
      prevFocusRef.current?.focus();
    };
  }, [open, onClose]);

  if (!open) return null;

  const activeSeg = segments.find((s) => s.id === selectedSegId) || segments[0] || null;

  const handleExport = async () => {
    if (exporting) return;
    setExporting(true);
    setExportErr(null);
    try {
      await onExportFeedback();
      setExported(true);
      if (exportedTimerRef.current !== null) {
        window.clearTimeout(exportedTimerRef.current);
      }
      exportedTimerRef.current = window.setTimeout(() => {
        exportedTimerRef.current = null;
        setExported(false);
      }, 2500);
      const link = document.createElement("a");
      link.href = "/api/feedback/download";
      link.download = "FEEDBACK.md";
      document.body.appendChild(link);
      link.click();
      link.remove();
    } catch (e) {
      setExportErr(e instanceof Error ? e.message : "Failed to export feedback.");
    } finally {
      setExporting(false);
    }
  };

  return (
    <div
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      className="step-backdrop-in fixed inset-0 z-40 flex justify-end bg-[#0B0D1C]/65 backdrop-blur-[2px]"
    >
    <aside
      ref={drawerRef}
      role="dialog"
      aria-modal="true"
      aria-label={t("xray.title", { model: activeTtsModel })}
      className="drawer-slide-in flex h-[100dvh] w-full max-w-md flex-col border-s border-white/[0.10] bg-[#101223] shadow-2xl shadow-black/75"
    >
      <div className="flex items-center justify-between gap-3 border-b border-white/[0.08] bg-[#121428] px-4 pb-3 pt-[max(0.75rem,env(safe-area-inset-top))]">
        <div className="min-w-0">
          <div className="font-mono-num text-[11px] uppercase tracking-[0.04em] text-[#FFB053]">
            {t("xray.kicker")}
          </div>
          <h3 className="truncate text-sm font-semibold text-[#E4E6F2]">
            {t("xray.title", { model: activeTtsModel })}
          </h3>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close Beta X-Ray drawer"
          className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-white/[0.09] bg-[#101223] text-[#8E93B8] transition-colors hover:border-white/[0.18] hover:text-[#E4E6F2] sm:h-8 sm:w-8"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      <div className="flex-1 space-y-4 overflow-y-auto p-4 [-webkit-overflow-scrolling:touch]">
        {/* Aggregate KPIs — tighter 3-col grid on desktop, 2-col on mobile */}
        <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3">
          {[
            { label: "Mean TTFA", val: telemetry?.mean_ttfa_ms != null ? `${telemetry.mean_ttfa_ms} ms` : "—", tone: "neutral" as const },
            { label: "p95 Latency", val: telemetry?.p95_latency_ms != null ? `${telemetry.p95_latency_ms} ms` : "—", tone: "neutral" as const },
            { label: "Mean RTF", val: telemetry?.mean_rtf != null ? `${telemetry.mean_rtf}×` : "—", tone: "neutral" as const },
            {
              label: "Timing Fit",
              val: telemetry ? `${telemetry.timing_fit_rate_pct}%` : "—",
              tone: telemetry && telemetry.timing_fit_rate_pct >= 85 ? ("ok" as const) : ("neutral" as const),
            },
            {
              label: "Clipping",
              val: telemetry?.clipping_alerts ?? 0,
              tone: (telemetry?.clipping_alerts ?? 0) > 0 ? ("warn" as const) : ("ok" as const),
            },
            {
              label: "Cutoffs",
              val: telemetry?.abrupt_cutoff_alerts ?? 0,
              tone: (telemetry?.abrupt_cutoff_alerts ?? 0) > 0 ? ("warn" as const) : ("ok" as const),
            },
          ].map((k) => (
            <div key={k.label} className="rounded-lg border border-white/[0.08] bg-[#16182D] p-3">
              <div className="font-mono-num text-[11px] uppercase tracking-[0.03em] text-[#8E93B8]">{k.label}</div>
              <div
                className={`font-mono-num mt-1 text-[15px] font-semibold ${
                  k.tone === "warn" ? "text-[#FFB053]" : k.tone === "ok" ? "text-[#6FD39C]" : "text-[#E4E6F2]"
                }`}
              >
                {k.val}
              </div>
            </div>
          ))}
        </div>

        {/* Credit Ledger */}
        {telemetry?.ledger && (() => {
          const activeQuota = hostedQuota && hostedQuota.ip_limit > 0 ? hostedQuota : null;
          const liveCallsVal = activeQuota ? activeQuota.ip_used : telemetry.ledger.live_calls;
          const liveLeftVal = activeQuota
            ? Math.max(0, activeQuota.ip_limit - activeQuota.ip_used)
            : telemetry.ledger.live_remaining;
          return (
          <div className="rounded-xl border border-[#E96C2F]/35 bg-[#16182D] p-3.5">
            <div className="font-mono-num mb-2.5 flex items-center justify-between text-[11px] uppercase tracking-[0.04em] text-[#FFB053]">
              <span>{t("xray.ledger")}</span>
              <span className="text-[#8E93B8]">
                {liveLeftVal} left
              </span>
            </div>
            <div className="grid grid-cols-3 gap-2 text-center text-[11px]">
              <div className="rounded-lg border border-white/[0.07] bg-[#101223] p-2">
                <div className="font-mono-num text-base font-semibold text-[#FFB053]">{liveCallsVal}</div>
                <div className="text-[#8E93B8]">{activeQuota ? "IP Live" : t("xray.liveCalls")}</div>
              </div>
              <div className="rounded-lg border border-white/[0.07] bg-[#101223] p-2">
                <div className="font-mono-num text-base font-semibold text-[#6FD39C]">{telemetry.ledger.cache_hits}</div>
                <div className="text-[#8E93B8]">{t("xray.cacheHits")}</div>
              </div>
              <div className="rounded-lg border border-white/[0.07] bg-[#101223] p-2">
                <div className="font-mono-num text-base font-semibold text-[#8196F8]">{telemetry.ledger.mock_calls}</div>
                <div className="text-[#8E93B8]">{t("xray.mockCalls")}</div>
              </div>
            </div>
            {activeQuota && (
              <div className="font-mono-num mt-2 flex items-center justify-between text-[11px] text-[#8E93B8]">
                <span>Session: {telemetry.ledger.live_calls} · Window: {activeQuota.ip_window_hours}h</span>
                <span>Global: {activeQuota.global_used}/{activeQuota.global_limit}</span>
              </div>
            )}
          </div>
          );
        })()}

        {/* Segment Raw Request / Sanitized cURL */}
        {activeSeg && (() => {
          const curlText = activeSeg.qa_metrics.repro_curl || "No request captured yet.";
          const rawQaText = JSON.stringify(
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
          );
          return (
          <div className="space-y-2.5 rounded-xl border border-white/[0.08] bg-[#16182D] p-3.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-semibold text-[#E4E6F2]">{t("xray.inspector")}</span>
              <PixelSelect
                ariaLabel="Inspector Segment"
                value={activeSeg.id}
                onChange={setSelectedSegId}
                options={segments.map((s, idx) => ({
                  value: s.id,
                  label: `Segment #${idx + 1} (${(s.start_ms / 1000).toFixed(1)}s)`,
                }))}
                size="sm"
                align="right"
                menuMinWidth={190}
                className="w-[172px]"
              />
            </div>

            <div className="flex items-center justify-between gap-2">
              <span className="font-mono-num text-[11px] uppercase tracking-[0.03em] text-[#FFB053]">
                {t("xray.curl")}
              </span>
              <button
                type="button"
                disabled={!activeSeg.qa_metrics.repro_curl}
                onClick={() => void copyText("curl", curlText)}
                className="inline-flex h-7 items-center gap-1 rounded-md border border-white/[0.08] bg-[#101223] px-2 text-[11px] text-[#B8BCD4] transition-colors hover:border-white/[0.16] hover:text-[#E4E6F2] disabled:opacity-40"
              >
                {copiedKey === "curl" ? <Check className="h-3 w-3 text-[#6FD39C]" /> : <Copy className="h-3 w-3" />}
                <span>{copiedKey === "curl" ? "Copied" : "Copy"}</span>
              </button>
            </div>
            <pre className="max-h-36 overflow-auto rounded-lg border border-white/[0.07] bg-[#101223] p-2.5 font-mono text-[11px] leading-relaxed text-[#E4E6F2]">
              {curlText}
            </pre>

            <div className="flex items-center justify-between gap-2">
              <span className="font-mono-num text-[11px] uppercase tracking-[0.03em] text-[#8196F8]">
                {t("xray.rawQa")}
              </span>
              <button
                type="button"
                onClick={() => void copyText("qa", rawQaText)}
                className="inline-flex h-7 items-center gap-1 rounded-md border border-white/[0.08] bg-[#101223] px-2 text-[11px] text-[#B8BCD4] transition-colors hover:border-white/[0.16] hover:text-[#E4E6F2]"
              >
                {copiedKey === "qa" ? <Check className="h-3 w-3 text-[#6FD39C]" /> : <Copy className="h-3 w-3" />}
                <span>{copiedKey === "qa" ? "Copied" : "Copy"}</span>
              </button>
            </div>
            <pre className="max-h-36 overflow-auto rounded-lg border border-white/[0.07] bg-[#101223] p-2.5 font-mono text-[11px] leading-relaxed text-[#E4E6F2]">
              {rawQaText}
            </pre>
          </div>
          );
        })()}

        {/* Logged Bugs */}
        <div className="space-y-2">
          <div className="flex items-center gap-1.5 text-xs font-semibold text-[#E4E6F2]">
            <Bug className="h-3.5 w-3.5 text-[#FFB053]" />
            {t("xray.logged", { count: bugs.length })}
          </div>
          {bugs.length === 0 ? (
            <div className="rounded-xl border border-white/[0.08] bg-[#16182D] p-3.5 text-xs text-[#8E93B8]">
              {t("xray.noBugs")}
            </div>
          ) : (
            bugs.map((b) => (
              <div key={b.id} className="rounded-xl border border-white/[0.08] bg-[#16182D] p-3">
                <div className="flex items-center gap-2">
                  <span className="font-mono-num rounded-md bg-[#FFB053]/[0.14] px-1.5 py-0.5 text-[11px] font-semibold text-[#FFB053]">
                    {b.severity}
                  </span>
                  <span className="text-xs font-semibold text-[#E4E6F2]">{b.title}</span>
                </div>
                {b.notes && <p className="mt-1.5 text-xs text-[#8E93B8]">{b.notes}</p>}
              </div>
            ))
          )}
        </div>
      </div>

      <div className="border-t border-white/[0.08] bg-[#121428] px-4 pb-[max(1rem,env(safe-area-inset-bottom))] pt-3">
        {exportErr && (
          <div role="alert" className="mb-2 rounded-lg border border-[#FF8A80]/40 bg-[#FF8A80]/10 px-2.5 py-1.5 text-xs text-[#FFD0CC]">
            {exportErr}
          </div>
        )}
        <button
          type="button"
          onClick={handleExport}
          disabled={exporting}
          className="studio-btn studio-btn-primary flex h-10 w-full items-center justify-center gap-2 text-xs font-semibold disabled:opacity-50"
        >
          {exported ? <Check className="h-4 w-4" /> : <FileDown className="h-4 w-4" />}
          {exporting ? "Exporting..." : exported ? t("xray.exportedBtn") : t("xray.exportBtn")}
        </button>
        {(telemetry?.clipping_alerts ?? 0) > 0 && (
          <div className="mt-2 flex items-center justify-center gap-1 text-[11px] text-[#FFB053]">
            <AlertTriangle className="h-3 w-3" /> Includes clipping/DSP snapshots automatically
          </div>
        )}
      </div>
    </aside>
    </div>
  );
}
