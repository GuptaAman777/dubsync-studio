import { useState } from "react";
import { Download, FileAudio, FileText, Film, Loader2, X } from "lucide-react";
import { useI18n } from "../i18n";
import type { Project } from "../types";
import { Modal } from "./Modal";

interface ExportModalProps {
  project: Project;
  onClose: () => void;
  onRebuild: (
    duckVolume: number,
    srtMode: "dub" | "bilingual",
    mastering?: {
      eq_match_strength: number;
      vocal_suppress_bed: boolean;
      dynamic_ducking: boolean;
      preserve_background_stems?: boolean;
      advanced_filters: boolean;
    }
  ) => Promise<void>;
}

export function ExportModal({ project, onClose, onRebuild }: ExportModalProps) {
  const { t } = useI18n();
  const preserveStems = Boolean(project.mix_qa?.preserve_background_stems);
  const [advancedFilters, setAdvancedFilters] = useState(Boolean(project.mix_qa?.advanced_filters));
  const [duckVolume, setDuckVolume] = useState(project.original_duck_volume ?? (preserveStems ? 0.5 : 0.0));
  const [srtMode, setSrtMode] = useState<"dub" | "bilingual">(project.last_srt_mode ?? "dub");
  const [eqMatch, setEqMatch] = useState(project.mix_qa?.eq_match_strength ?? 0.0);
  const [vocalSuppress, setVocalSuppress] = useState(Boolean(project.mix_qa?.vocal_suppress_bed));
  const [dynamicDuck, setDynamicDuck] = useState(Boolean(project.mix_qa?.dynamic_ducking));
  const [building, setBuilding] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const handleRebuild = async () => {
    setBuilding(true);
    setErr(null);
    try {
      const nextDuck = advancedFilters || preserveStems ? duckVolume : 0.0;
      await onRebuild(nextDuck, srtMode, {
        advanced_filters: advancedFilters,
        preserve_background_stems: preserveStems,
        eq_match_strength: advancedFilters ? eqMatch : 0.0,
        vocal_suppress_bed: advancedFilters ? vocalSuppress : false,
        dynamic_ducking: advancedFilters ? dynamicDuck : preserveStems,
      });
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Failed to rebuild export.");
    } finally {
      setBuilding(false);
    }
  };

  const mixQa = project.mix_qa;
  const revQuery = mixQa?.revision ? `?v=${encodeURIComponent(mixQa.revision)}` : "";

  return (
    <Modal ariaLabel={t("export.title")} onClose={onClose} maxWidthClass="max-w-lg">
      <div className="overflow-y-auto p-6">
        <div className="mb-5 flex items-center justify-between border-b border-white/[0.09] pb-3">
          <div>
            <div className="font-mono-num text-[11px] uppercase text-[#E96C2F]">
              {t("export.kicker")}
            </div>
            <h3 className="text-lg font-bold text-[#E4E6F2]">{t("export.title")}</h3>
            <p className="text-xs text-[#8E93B8]">{t("export.subtitle")}</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close export dialog"
            className="rounded-lg border border-white/[0.09] bg-[#101223] p-1.5 text-[#8E93B8] hover:border-white/[0.10] hover:text-[#E4E6F2]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="space-y-5">
          {err && (
            <div role="alert" className="rounded-lg border border-[#FF8A80] bg-[#FF8A80]/10 px-3 py-2 text-xs text-[#FF8A80]">
              {err}
            </div>
          )}

          <div>
            <div className="mb-2 text-xs font-semibold text-[#E4E6F2]">{t("export.srtMode")}</div>
            <div className="grid grid-cols-2 gap-2.5">
              <button
                type="button"
                aria-pressed={srtMode === "dub"}
                onClick={() => setSrtMode("dub")}
                className={`rounded-lg border px-3 py-2 text-xs font-semibold transition ${
                  srtMode === "dub"
                    ? "border-[#E96C2F] bg-[#1C1F38] text-[#FFB053]"
                    : "border-white/[0.09] bg-[#101223] text-[#8E93B8] hover:border-white/[0.10]"
                }`}
              >
                {t("export.srtDub")}
              </button>
              <button
                type="button"
                aria-pressed={srtMode === "bilingual"}
                onClick={() => setSrtMode("bilingual")}
                className={`rounded-lg border px-3 py-2 text-xs font-semibold transition ${
                  srtMode === "bilingual"
                    ? "border-[#8196F8] bg-[#232746] text-[#E4E6F2]"
                    : "border-white/[0.09] bg-[#101223] text-[#8E93B8] hover:border-white/[0.10]"
                }`}
              >
                {t("export.srtBilingual")}
              </button>
            </div>
          </div>

          {mixQa && (
            <div className="flex flex-wrap items-center gap-2 rounded-lg border border-[#6FD39C]/50 bg-[#6FD39C]/10 px-3 py-2 text-[11px]">
              <span className="font-mono-num rounded border border-[#6FD39C]/50 bg-[#101223] px-1.5 py-0.5 text-[11px] leading-none text-[#6FD39C]">
                {mixQa.advanced_filters ? "FILTERS ON" : "0 FILTERS · RAW"}
              </span>
              {mixQa.sample_rate != null && (
                <span className="font-mono text-[#E4E6F2]">
                  {(mixQa.sample_rate / 1000).toFixed(mixQa.sample_rate % 1000 === 0 ? 0 : 1)} kHz
                </span>
              )}
              {mixQa.master_peak_dbfs != null && (
                <span className="font-mono text-[#8E93B8]">
                  Peak: {mixQa.master_peak_dbfs.toFixed(1)} dB
                </span>
              )}
              {mixQa.export_stale && (
                <span className="ml-auto rounded border border-[#FFB053]/45 bg-[#FFB053]/15 px-1.5 py-0.5 text-[11px] font-semibold text-[#FFB053]">
                  Audio updated — rebuild MP4/SRT
                </span>
              )}
            </div>
          )}

          {/* Advanced Audio Processing (OFF by default — pure unmodified Bulbul voice!) */}
          <div className="space-y-3 rounded-lg border border-white/[0.09] bg-[#101223] p-3.5">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <span className="font-mono-num text-[11px] uppercase text-[#6FD39C]">
                {advancedFilters ? "Advanced Audio Processing" : "Exact Clean Voice (0 filters)"}
              </span>
              <button
                type="button"
                aria-pressed={advancedFilters}
                onClick={() => setAdvancedFilters((v) => !v)}
                className={`rounded-lg border px-2.5 py-1 text-[11px] font-semibold transition ${
                  advancedFilters
                    ? "border-[#FFB053] bg-[#FFB053]/[0.12] text-[#FFB053]"
                    : "border-white/[0.09] bg-[#1C1F38] text-[#8E93B8] hover:border-[#8196F8] hover:text-[#E4E6F2]"
                }`}
              >
                {advancedFilters ? "Advanced: ON" : "Advanced: OFF"}
              </button>
            </div>
            {!advancedFilters ? (
              <p className="text-[11px] text-[#8E93B8]">
                {preserveStems
                  ? "Exports unmodified Bulbul voice mixed with your AI-separated background stem (−4.5 dB lookahead ducking)."
                  : "Exports unmodified generated Bulbul audio directly — zero EQ, trimming, time-stretch, limiting, or bed mixing."}
              </p>
            ) : (
              <>
                <div>
                  <div className="mb-2 flex items-center justify-between text-xs">
                    <span className="font-semibold text-[#E4E6F2]">{t("export.ducking")}</span>
                    <span className="font-mono-num text-sm tabular-nums text-[#E96C2F]">{Math.round(duckVolume * 100)}%</span>
                  </div>
                  <input
                    type="range"
                    aria-label={t("export.ducking")}
                    min={0}
                    max={0.5}
                    step={0.01}
                    value={duckVolume}
                    onChange={(e) => setDuckVolume(Number(e.target.value))}
                    className="studio-range w-full"
                  />
                  <div className="mt-1.5 flex justify-between text-[11px] text-[#8E93B8]">
                    <span>{t("export.duck0")}</span>
                    <span>{t("export.duck8")}</span>
                    <span>50%</span>
                  </div>
                </div>
                <label className="block space-y-1">
                  <div className="flex justify-between text-[11px] text-[#8E93B8]">
                    <span>Mic &amp; Room Tone Match (FIR EQ)</span>
                    <span className="font-mono text-[#E4E6F2]">{eqMatch === 0 ? "Off" : `${Math.round(eqMatch * 100)}%`}</span>
                  </div>
                  <input
                    type="range"
                    aria-label="Mic and Room Tone Match"
                    min={0}
                    max={1}
                    step={0.05}
                    value={eqMatch}
                    onChange={(e) => setEqMatch(Number(e.target.value))}
                    className="studio-range w-full"
                  />
                </label>
                <div className="grid gap-2 sm:grid-cols-2">
                  <button
                    type="button"
                    aria-pressed={vocalSuppress}
                    onClick={() => setVocalSuppress((v) => !v)}
                    className={`rounded-lg border px-2.5 py-2 text-left text-[11px] font-semibold transition ${
                      vocalSuppress
                        ? "border-[#6FD39C] bg-[#6FD39C]/10 text-[#6FD39C]"
                        : "border-white/[0.09] bg-[#1C1F38] text-[#8E93B8]"
                    }`}
                  >
                    {vocalSuppress ? "✓ " : ""}Cut Original Ghost Voice
                  </button>
                  <button
                    type="button"
                    aria-pressed={dynamicDuck}
                    onClick={() => setDynamicDuck((v) => !v)}
                    className={`rounded-lg border px-2.5 py-2 text-left text-[11px] font-semibold transition ${
                      dynamicDuck
                        ? "border-[#8196F8] bg-[#8196F8]/[0.12] text-[#A8B8FF]"
                        : "border-white/[0.09] bg-[#1C1F38] text-[#8E93B8]"
                    }`}
                  >
                    {dynamicDuck ? "✓ " : ""}Dynamic Speech Ducking
                  </button>
                </div>
              </>
            )}
          </div>

          <button
            type="button"
            onClick={handleRebuild}
            disabled={building}
            className="studio-btn studio-btn-primary flex w-full items-center justify-center gap-2 py-2.5 text-sm disabled:opacity-50"
          >
            {building ? <Loader2 className="h-4 w-4 animate-spin" /> : <Film className="h-4 w-4" />}
            {t("export.rebuild")}
          </button>

          <div className="grid gap-2.5 border-t border-white/[0.09] pt-4 sm:grid-cols-3">
            {project.exported_mp4_url ? (
              <a
                href={`${project.exported_mp4_url}${revQuery}`}
                download
                className="flex flex-col items-center gap-1.5 rounded-lg border border-white/[0.10] bg-[#232746] p-3 text-center text-xs font-semibold text-[#E4E6F2] transition hover:bg-[#3133A3]"
              >
                <Download className="h-4 w-4 text-[#E96C2F]" />
                {t("export.mp4")}
              </a>
            ) : (
              <span className="flex cursor-not-allowed flex-col items-center gap-1.5 rounded-lg border border-white/[0.09] bg-[#101223] p-3 text-center text-xs font-semibold text-[#8E93B8]/50">
                <Download className="h-4 w-4" />
                {t("export.mp4")}
              </span>
            )}
            {project.dubbed_audio_url ? (
              <a
                href={`/api/projects/${project.id}/export/wav${revQuery}`}
                download
                className="flex flex-col items-center gap-1.5 rounded-lg border border-white/[0.10] bg-[#232746] p-3 text-center text-xs font-semibold text-[#E4E6F2] transition hover:bg-[#3133A3]"
              >
                <FileAudio className="h-4 w-4 text-[#8196F8]" />
                {t("export.wav")}
              </a>
            ) : (
              <span className="flex cursor-not-allowed flex-col items-center gap-1.5 rounded-lg border border-white/[0.09] bg-[#101223] p-3 text-center text-xs font-semibold text-[#8E93B8]/50">
                <FileAudio className="h-4 w-4" />
                {t("export.wav")}
              </span>
            )}
            {project.exported_srt_url ? (
              <a
                href={`${project.exported_srt_url}${revQuery}`}
                download
                className="flex flex-col items-center gap-1.5 rounded-lg border border-white/[0.10] bg-[#232746] p-3 text-center text-xs font-semibold text-[#E4E6F2] transition hover:bg-[#3133A3]"
              >
                <FileText className="h-4 w-4 text-[#6FD39C]" />
                {t("export.srt")}
              </a>
            ) : (
              <span className="flex cursor-not-allowed flex-col items-center gap-1.5 rounded-lg border border-white/[0.09] bg-[#101223] p-3 text-center text-xs font-semibold text-[#8E93B8]/50">
                <FileText className="h-4 w-4" />
                {t("export.srt")}
              </span>
            )}
          </div>
        </div>
      </div>
    </Modal>
  );
}
