import { useEffect, useRef, useState } from "react";
import { AlertTriangle, Bug, Check, FileDown, X } from "lucide-react";
import { useI18n } from "../i18n";
import type { BugTicket, Segment, TelemetrySummary } from "../types";
import { PixelSelect } from "./PixelSelect";

interface BetaXRayDrawerProps {
  open: boolean;
  onClose: () => void;
  activeTtsModel?: string;
  telemetry: TelemetrySummary | null;
  bugs: BugTicket[];
  segments: Segment[];
  onExportFeedback: () => Promise<string>;
}

export function BetaXRayDrawer({
  open,
  onClose,
  activeTtsModel = "bulbul:v4-pro",
  telemetry,
  bugs,
  segments,
  onExportFeedback,
}: BetaXRayDrawerProps) {
  const { t } = useI18n();
  const [selectedSegId, setSelectedSegId] = useState<string>("");
  const [exported, setExported] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [exportErr, setExportErr] = useState<string | null>(null);
  const exportedTimerRef = useRef<number | null>(null);
  const drawerRef = useRef<HTMLElement | null>(null);
  const prevFocusRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    return () => {
      if (exportedTimerRef.current !== null) {
        window.clearTimeout(exportedTimerRef.current);
      }
    };
  }, []);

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
    <aside
      ref={drawerRef}
      role="dialog"
      aria-modal="true"
      aria-label={t("xray.title", { model: activeTtsModel })}
      className="fixed inset-y-0 right-0 z-40 flex w-full max-w-md flex-col border-l border-white/[0.09] bg-[#101223] shadow-2xl shadow-black/70"
    >
      <div className="flex items-center justify-between border-b border-white/[0.09] bg-[#121428] px-4 py-3">
        <div>
          <div className="font-mono-num text-[11px] uppercase text-[#FFB053]">
            {t("xray.kicker")}
          </div>
          <h3 className="text-sm font-bold text-[#E4E6F2]">
            {t("xray.title", { model: activeTtsModel })}
          </h3>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close Beta X-Ray drawer"
          className="rounded-lg border border-white/[0.09] bg-[#101223] p-1 text-[#8E93B8] hover:border-white/[0.10] hover:text-[#E4E6F2]"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      <div className="flex-1 space-y-5 overflow-y-auto p-4">
        {/* Aggregate KPIs */}
        <div className="grid grid-cols-2 gap-3">
          {[
            { label: "Mean TTFA", val: telemetry?.mean_ttfa_ms != null ? `${telemetry.mean_ttfa_ms} ms` : "—" },
            { label: "p95 Latency", val: telemetry?.p95_latency_ms != null ? `${telemetry.p95_latency_ms} ms` : "—" },
            { label: "Mean RTF", val: telemetry?.mean_rtf != null ? `${telemetry.mean_rtf}×` : "—" },
            { label: "Timing Fit", val: telemetry ? `${telemetry.timing_fit_rate_pct}%` : "—" },
            { label: "Clipping", val: telemetry?.clipping_alerts ?? 0, warn: (telemetry?.clipping_alerts ?? 0) > 0 },
            { label: "Cutoffs", val: telemetry?.abrupt_cutoff_alerts ?? 0, warn: (telemetry?.abrupt_cutoff_alerts ?? 0) > 0 },
          ].map((k) => (
            <div key={k.label} className="rounded-lg border border-white/[0.10] bg-[#1C1F38] p-3">
              <div className="font-mono-num text-[11px] uppercase text-[#8E93B8]">{k.label}</div>
              <div className={`font-mono-num mt-1.5 text-base ${k.warn ? "text-[#FFB053]" : "text-[#E4E6F2]"}`}>
                {k.val}
              </div>
            </div>
          ))}
        </div>

        {/* Credit Ledger */}
        {telemetry?.ledger && (
          <div className="rounded-lg border border-[#E96C2F] bg-[#1C1F38] p-3">
            <div className="font-mono-num mb-2 text-[11px] uppercase text-[#FFB053]">
              {t("xray.ledger")}
            </div>
            <div className="grid grid-cols-3 gap-2 text-center text-[11px]">
              <div className="rounded-lg border border-white/[0.09] bg-[#101223] p-2">
                <div className="font-mono-num text-base text-[#E96C2F]">{telemetry.ledger.live_calls}</div>
                <div className="text-[#8E93B8]">{t("xray.liveCalls")}</div>
              </div>
              <div className="rounded-lg border border-white/[0.09] bg-[#101223] p-2">
                <div className="font-mono-num text-base text-[#6FD39C]">{telemetry.ledger.cache_hits}</div>
                <div className="text-[#8E93B8]">{t("xray.cacheHits")}</div>
              </div>
              <div className="rounded-lg border border-white/[0.09] bg-[#101223] p-2">
                <div className="font-mono-num text-base text-[#8196F8]">{telemetry.ledger.mock_calls}</div>
                <div className="text-[#8E93B8]">{t("xray.mockCalls")}</div>
              </div>
            </div>
          </div>
        )}

        {/* Segment Raw Request / Sanitized cURL */}
        {activeSeg && (
          <div className="space-y-2 rounded-lg border border-white/[0.09] bg-[#1C1F38] p-3">
            <div className="flex items-center justify-between gap-2">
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
                className="w-[165px]"
              />
            </div>
            <div className="font-mono-num text-[11px] uppercase text-[#E96C2F]">
              {t("xray.curl")}
            </div>
            <pre className="max-h-40 overflow-auto rounded-lg border border-white/[0.09] bg-[#101223] p-2 font-mono text-[11px] text-[#E4E6F2]">
              {activeSeg.qa_metrics.repro_curl || "No request captured yet."}
            </pre>
            <div className="font-mono-num text-[11px] uppercase text-[#8196F8]">
              {t("xray.rawQa")}
            </div>
            <pre className="max-h-40 overflow-auto rounded-lg border border-white/[0.09] bg-[#101223] p-2 font-mono text-[11px] text-[#E4E6F2]">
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
          <div className="flex items-center gap-1.5 text-xs font-semibold text-[#E4E6F2]">
            <Bug className="h-3.5 w-3.5 text-[#FFB053]" />
            {t("xray.logged", { count: bugs.length })}
          </div>
          {bugs.length === 0 ? (
            <div className="rounded-lg border border-white/[0.09] bg-[#232746] p-3 text-xs text-[#8E93B8]">
              {t("xray.noBugs")}
            </div>
          ) : (
            bugs.map((b) => (
              <div key={b.id} className="rounded-lg border border-white/[0.09] bg-[#1C1F38] p-3">
                <div className="flex items-center gap-2">
                  <span className="font-mono-num rounded-lg border border-[#FFB053] bg-[#FFB053]/[0.12] px-1.5 py-0.5 text-[11px] text-[#FFB053]">
                    {b.severity}
                  </span>
                  <span className="text-xs font-semibold text-[#E4E6F2]">{b.title}</span>
                </div>
                {b.notes && <p className="mt-1 text-[11px] text-[#8E93B8]">{b.notes}</p>}
              </div>
            ))
          )}
        </div>
      </div>

      <div className="border-t border-white/[0.09] bg-[#121428] p-4">
        {exportErr && (
          <div role="alert" className="mb-2 rounded-lg border border-[#FF8A80]/40 bg-[#FF8A80]/10 px-2.5 py-1.5 text-[11px] text-[#FFD0CC]">
            {exportErr}
          </div>
        )}
        <button
          type="button"
          onClick={handleExport}
          disabled={exporting}
          className="studio-btn studio-btn-primary flex w-full items-center justify-center gap-2 py-2.5 text-xs disabled:opacity-50"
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
  );
}
