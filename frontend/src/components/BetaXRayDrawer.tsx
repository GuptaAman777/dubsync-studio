import { useEffect, useState } from "react";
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

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  if (!open) return null;

  const activeSeg = segments.find((s) => s.id === selectedSegId) || segments[0] || null;

  const handleExport = async () => {
    await onExportFeedback();
    setExported(true);
    setTimeout(() => setExported(false), 2500);
    const link = document.createElement("a");
    link.href = "/api/feedback/download";
    link.download = "FEEDBACK.md";
    document.body.appendChild(link);
    link.click();
    link.remove();
  };

  return (
    <aside
      role="dialog"
      aria-label={t("xray.title", { model: activeTtsModel })}
      className="fixed inset-y-0 right-0 z-40 flex w-full max-w-md flex-col border-l-2 border-[#F1F1F7] bg-[#0E0F26] shadow-[-5px_0_0_rgba(19,19,19,0.65)]"
    >
      <div className="flex items-center justify-between border-b-2 border-[#2A2D55] bg-[#1B1C4B] px-4 py-3">
        <div>
          <div className="font-pixel text-[9px] uppercase text-[#FFB053]">
            {t("xray.kicker")}
          </div>
          <h3 className="text-sm font-bold text-[#F1F1F7]">
            {t("xray.title", { model: activeTtsModel })}
          </h3>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close Beta X-Ray drawer"
          className="rounded-[4px] border border-[#2A2D55] bg-[#0E0F26] p-1 text-[#A6A9C8] hover:border-[#F1F1F7] hover:text-[#F1F1F7]"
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
            <div key={k.label} className="rounded-[6px] border-2 border-[#F1F1F7] bg-[#181A3A] p-3 shadow-[3px_3px_0_#F1F1F7]">
              <div className="font-pixel text-[9px] uppercase text-[#A6A9C8]">{k.label}</div>
              <div className={`font-pixel mt-1.5 text-base ${k.warn ? "text-[#FFB053]" : "text-[#F1F1F7]"}`}>
                {k.val}
              </div>
            </div>
          ))}
        </div>

        {/* Credit Ledger */}
        {telemetry?.ledger && (
          <div className="rounded-[6px] border-2 border-[#E96C2F] bg-[#211B3F] p-3 shadow-[3px_3px_0_#E96C2F]">
            <div className="font-pixel mb-2 text-[10px] uppercase text-[#FFB053]">
              {t("xray.ledger")}
            </div>
            <div className="grid grid-cols-3 gap-2 text-center text-[11px]">
              <div className="rounded-[4px] border border-[#2A2D55] bg-[#0E0F26] p-2">
                <div className="font-pixel text-base text-[#E96C2F]">{telemetry.ledger.live_calls}</div>
                <div className="text-[#A6A9C8]">{t("xray.liveCalls")}</div>
              </div>
              <div className="rounded-[4px] border border-[#2A2D55] bg-[#0E0F26] p-2">
                <div className="font-pixel text-base text-[#6FD39C]">{telemetry.ledger.cache_hits}</div>
                <div className="text-[#A6A9C8]">{t("xray.cacheHits")}</div>
              </div>
              <div className="rounded-[4px] border border-[#2A2D55] bg-[#0E0F26] p-2">
                <div className="font-pixel text-base text-[#8196F8]">{telemetry.ledger.mock_calls}</div>
                <div className="text-[#A6A9C8]">{t("xray.mockCalls")}</div>
              </div>
            </div>
          </div>
        )}

        {/* Segment Raw Request / Sanitized cURL */}
        {activeSeg && (
          <div className="space-y-2 rounded-[6px] border-2 border-[#2A2D55] bg-[#181A3A] p-3">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-semibold text-[#F1F1F7]">{t("xray.inspector")}</span>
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
            <div className="font-pixel text-[9px] uppercase text-[#E96C2F]">
              {t("xray.curl")}
            </div>
            <pre className="max-h-40 overflow-auto rounded-[4px] border border-[#2A2D55] bg-[#0E0F26] p-2 font-mono text-[10px] text-[#F1F1F7]">
              {activeSeg.qa_metrics.repro_curl || "No request captured yet."}
            </pre>
            <div className="font-pixel text-[9px] uppercase text-[#8196F8]">
              {t("xray.rawQa")}
            </div>
            <pre className="max-h-40 overflow-auto rounded-[4px] border border-[#2A2D55] bg-[#0E0F26] p-2 font-mono text-[10px] text-[#F1F1F7]">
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
          <div className="flex items-center gap-1.5 text-xs font-semibold text-[#F1F1F7]">
            <Bug className="h-3.5 w-3.5 text-[#FFB053]" />
            {t("xray.logged", { count: bugs.length })}
          </div>
          {bugs.length === 0 ? (
            <div className="rounded-[6px] border border-[#2A2D55] bg-[#22255A] p-3 text-xs text-[#A6A9C8]">
              {t("xray.noBugs")}
            </div>
          ) : (
            bugs.map((b) => (
              <div key={b.id} className="rounded-[6px] border-2 border-[#2A2D55] bg-[#181A3A] p-3">
                <div className="flex items-center gap-2">
                  <span className="font-pixel rounded-[4px] border border-[#FFB053] bg-[#3A2A12] px-1.5 py-0.5 text-[9px] text-[#FFB053]">
                    {b.severity}
                  </span>
                  <span className="text-xs font-semibold text-[#F1F1F7]">{b.title}</span>
                </div>
                {b.notes && <p className="mt-1 text-[11px] text-[#A6A9C8]">{b.notes}</p>}
              </div>
            ))
          )}
        </div>
      </div>

      <div className="border-t-2 border-[#2A2D55] bg-[#1B1C4B] p-4">
        <button
          onClick={handleExport}
          className="pixel-btn-pri flex w-full items-center justify-center gap-2 py-2.5 text-xs"
        >
          {exported ? <Check className="h-4 w-4" /> : <FileDown className="h-4 w-4" />}
          {exported ? t("xray.exportedBtn") : t("xray.exportBtn")}
        </button>
        {(telemetry?.clipping_alerts ?? 0) > 0 && (
          <div className="mt-2 flex items-center justify-center gap-1 text-[10px] text-[#FFB053]">
            <AlertTriangle className="h-3 w-3" /> Includes clipping/DSP snapshots automatically
          </div>
        )}
      </div>
    </aside>
  );
}
