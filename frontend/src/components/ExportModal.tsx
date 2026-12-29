import { useState } from "react";
import {
  AlertTriangle,
  Check,
  ChevronDown,
  Download,
  FileAudio,
  FileText,
  Film,
  Loader2,
  RotateCcw,
  X,
} from "lucide-react";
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
  const mixQa = project.mix_qa;
  const preserveStems = Boolean(mixQa?.preserve_background_stems);
  const initialDuck = project.original_duck_volume ?? (preserveStems ? 0.5 : 0.0);
  const initialSrtMode = project.last_srt_mode ?? "dub";
  const initialAdvanced = Boolean(mixQa?.advanced_filters);
  const initialEq = mixQa?.eq_match_strength ?? 0.0;
  const initialSuppress = Boolean(mixQa?.vocal_suppress_bed);
  const initialDynamic = Boolean(mixQa?.dynamic_ducking);

  const [advancedFilters, setAdvancedFilters] = useState(initialAdvanced);
  const [showAudioOptions, setShowAudioOptions] = useState(initialAdvanced);
  const [duckVolume, setDuckVolume] = useState(initialDuck);
  const [srtMode, setSrtMode] = useState<"dub" | "bilingual">(initialSrtMode);
  const [eqMatch, setEqMatch] = useState(initialEq);
  const [vocalSuppress, setVocalSuppress] = useState(initialSuppress);
  const [dynamicDuck, setDynamicDuck] = useState(initialDynamic);
  const [building, setBuilding] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const handleReset = () => {
    setAdvancedFilters(initialAdvanced);
    setDuckVolume(initialDuck);
    setSrtMode(initialSrtMode);
    setEqMatch(initialEq);
    setVocalSuppress(initialSuppress);
    setDynamicDuck(initialDynamic);
    setErr(null);
  };

  const handleRebuild = async () => {
    setBuilding(true);
    setErr(null);
    try {
      const nextDuck = advancedFilters || preserveStems ? duckVolume : 0.0;
      await onRebuild(nextDuck, srtMode, {
        advanced_filters: advancedFilters,
        preserve_background_stems: preserveStems,
        eq_match_strength: advancedFilters ? eqMatch : 0.0,
        vocal_suppress_bed: advancedFilters && !preserveStems ? vocalSuppress : false,
        dynamic_ducking: advancedFilters ? (preserveStems ? true : dynamicDuck) : preserveStems,
      });
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Failed to rebuild export.");
    } finally {
      setBuilding(false);
    }
  };

  const revQuery = mixQa?.revision ? `?v=${encodeURIComponent(mixQa.revision)}` : "";
  const isDirty =
    srtMode !== initialSrtMode ||
    advancedFilters !== initialAdvanced ||
    ((advancedFilters || preserveStems) && Math.abs(duckVolume - initialDuck) > 0.005) ||
    (advancedFilters &&
      (Math.abs(eqMatch - initialEq) > 0.005 ||
        (!preserveStems &&
          (vocalSuppress !== initialSuppress || dynamicDuck !== initialDynamic))));
  const hasAnyExport = Boolean(
    project.exported_mp4_url || project.dubbed_audio_url || project.exported_srt_url
  );
  const isStale = Boolean(mixQa?.export_stale) || isDirty;
  const needsBuild = isStale || !project.exported_mp4_url;

  const mixSummaryLabel = advancedFilters
    ? "Custom mix"
    : preserveStems
    ? "Clean voice + bed"
    : "Clean voice";

  const activeSrtShort = srtMode === "bilingual" ? "Dub + Original" : "Localized";
  const audioSubLabel = preserveStems ? "Dub + background" : "Voice only";
  const specBits: string[] = [];
  if (mixQa?.sample_rate != null) {
    specBits.push(`${(mixQa.sample_rate / 1000).toFixed(mixQa.sample_rate % 1000 === 0 ? 0 : 1)} kHz`);
  }
  if (mixQa?.master_peak_dbfs != null) {
    specBits.push(`${mixQa.master_peak_dbfs.toFixed(1)} dB peak`);
  }

  return (
    <Modal ariaLabel={t("export.title")} onClose={onClose} maxWidthClass="max-w-md">
      <div className="overflow-y-auto px-4 pt-3 pb-[max(1.25rem,env(safe-area-inset-bottom))] sm:p-6">
        {/* Mobile sheet handle */}
        <div
          aria-hidden="true"
          className="mx-auto mb-3 h-1 w-10 rounded-full bg-hair/[0.20] sm:hidden"
        />

        {/* Header — no eyebrow kicker, compact audio spec */}
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <h3 className="text-[18px] font-semibold tracking-[-0.015em] text-ink sm:text-[17px]">
              {t("export.title")}
            </h3>
            <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-mute">
              <span>{t("export.subtitle")}</span>
              {specBits.length > 0 && (
                <>
                  <span aria-hidden="true" className="opacity-45">
                    ·
                  </span>
                  <span className="font-mono-num text-[11px]">{specBits.join(" · ")}</span>
                </>
              )}
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close export dialog"
            className="flex h-11 w-11 shrink-0 items-center justify-center rounded-lg border border-hair/[0.09] bg-canvas text-mute transition hover:border-hair/[0.18] hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sig-ind sm:h-8 sm:w-8"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Alerts */}
        <div className="mt-4 space-y-4 sm:mt-5">
          {err && (
            <div
              role="alert"
              className="rounded-lg border border-sig-no/60 bg-sig-no/10 px-3 py-2.5 text-xs leading-snug text-sig-no-ink sm:py-2"
            >
              {err}
            </div>
          )}

          {isStale && hasAnyExport && (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-sig-am/45 bg-sig-am/10 px-3 py-2.5 text-xs text-sig-am-ink sm:flex-nowrap sm:py-2">
              <div className="flex min-w-0 items-start gap-2 sm:items-center">
                <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 sm:mt-0" />
                <span className="leading-snug">
                  {isDirty
                    ? "Options changed — rebuild to update files."
                    : "Audio updated — rebuild before saving."}
                </span>
              </div>
              {isDirty && (
                <button
                  type="button"
                  onClick={handleReset}
                  className="inline-flex min-h-[36px] shrink-0 items-center gap-1 rounded-md px-2.5 py-1 text-xs font-semibold text-sig-am-ink transition hover:bg-sig-am/15 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sig-ind sm:min-h-0 sm:px-1.5 sm:py-0.5 sm:text-[11px]"
                >
                  <RotateCcw className="h-3.5 w-3.5 sm:h-3 sm:w-3" />
                  Reset
                </button>
              )}
            </div>
          )}

          {/* Primary Save Action */}
          <div className="space-y-2.5">
            {needsBuild ? (
              <button
                type="button"
                onClick={handleRebuild}
                disabled={building}
                className="studio-btn studio-btn-primary flex h-12 w-full items-center justify-center gap-2 text-sm font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sig-ind disabled:opacity-50 sm:h-11"
              >
                {building ? (
                  <Loader2 className="h-4 w-4 motion-safe:animate-spin" />
                ) : (
                  <Film className="h-4 w-4" />
                )}
                {building
                  ? "Building files…"
                  : isStale
                  ? "Apply & Rebuild Files"
                  : t("export.rebuild")}
              </button>
            ) : (
              <a
                href={`${project.exported_mp4_url}${revQuery}`}
                download
                className="studio-btn studio-btn-primary flex h-12 w-full items-center justify-center gap-2 text-sm font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sig-ind sm:h-11"
              >
                <Download className="h-4 w-4" />
                <span>Download {t("export.mp4")}</span>
              </a>
            )}

            {/* Secondary Formats — stack cleanly on narrow phones, 2-col on wider screens */}
            <div className="grid grid-cols-1 gap-2 min-[430px]:grid-cols-2">
              {project.dubbed_audio_url && !isStale ? (
                <a
                  href={`/api/projects/${project.id}/export/wav${revQuery}`}
                  download
                  className="flex min-h-[52px] items-center gap-3 rounded-lg border border-hair/[0.10] bg-elevated px-3.5 py-2.5 text-start transition hover:border-sig-ind/60 hover:bg-inset active:bg-inset focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sig-ind sm:min-h-[48px] sm:gap-2.5 sm:px-3"
                >
                  <FileAudio className="h-4 w-4 shrink-0 text-sig-ind-ink" />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[13px] font-semibold text-ink sm:text-xs">
                      {t("export.wav")}
                    </span>
                    <span className="block truncate text-xs text-mute sm:text-[11px]">
                      {audioSubLabel}
                    </span>
                  </span>
                  <Download className="h-3.5 w-3.5 shrink-0 text-mute min-[430px]:hidden" />
                </a>
              ) : (
                <span
                  aria-disabled="true"
                  className="flex min-h-[52px] cursor-not-allowed items-center gap-3 rounded-lg border border-hair/[0.07] bg-canvas px-3.5 py-2.5 text-start text-mute sm:min-h-[48px] sm:gap-2.5 sm:px-3"
                >
                  <FileAudio className="h-4 w-4 shrink-0 opacity-50" />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[13px] font-semibold sm:text-xs">
                      {t("export.wav")}
                    </span>
                    <span className="block truncate text-xs sm:text-[11px]">
                      {isStale ? "Rebuild first" : audioSubLabel}
                    </span>
                  </span>
                </span>
              )}

              {project.exported_srt_url && !isStale ? (
                <a
                  href={`${project.exported_srt_url}${revQuery}`}
                  download
                  className="flex min-h-[52px] items-center gap-3 rounded-lg border border-hair/[0.10] bg-elevated px-3.5 py-2.5 text-start transition hover:border-sig-ok/60 hover:bg-inset active:bg-inset focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sig-ind sm:min-h-[48px] sm:gap-2.5 sm:px-3"
                >
                  <FileText className="h-4 w-4 shrink-0 text-sig-ok-ink" />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[13px] font-semibold text-ink sm:text-xs">
                      {t("export.srt")}
                    </span>
                    <span className="block truncate text-xs text-mute sm:text-[11px]">
                      {activeSrtShort}
                    </span>
                  </span>
                  <Download className="h-3.5 w-3.5 shrink-0 text-mute min-[430px]:hidden" />
                </a>
              ) : (
                <span
                  aria-disabled="true"
                  className="flex min-h-[52px] cursor-not-allowed items-center gap-3 rounded-lg border border-hair/[0.07] bg-canvas px-3.5 py-2.5 text-start text-mute sm:min-h-[48px] sm:gap-2.5 sm:px-3"
                >
                  <FileText className="h-4 w-4 shrink-0 opacity-50" />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[13px] font-semibold sm:text-xs">
                      {t("export.srt")}
                    </span>
                    <span className="block truncate text-xs sm:text-[11px]">
                      {isStale ? "Rebuild first" : activeSrtShort}
                    </span>
                  </span>
                </span>
              )}
            </div>
          </div>

          {/* Options — flat hairline section, progressive disclosure for audio */}
          <div className="space-y-3 border-t border-hair/[0.09] pt-4">
            {/* Subtitles Mode Row — stacked full-width on mobile, inline on sm+ */}
            <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between sm:gap-3">
              <span className="text-[13px] font-medium text-ink-2 sm:text-xs">
                {t("export.srtMode")}
              </span>
              <div
                role="group"
                aria-label={t("export.srtMode")}
                className="grid grid-cols-2 rounded-lg border border-hair/[0.09] bg-canvas p-0.5 sm:inline-flex"
              >
                <button
                  type="button"
                  aria-pressed={srtMode === "dub"}
                  onClick={() => setSrtMode("dub")}
                  className={`min-h-[40px] rounded-md px-3 py-1.5 text-xs font-semibold transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sig-ind sm:min-h-0 sm:px-2.5 sm:py-1 sm:text-[11px] ${
                    srtMode === "dub"
                      ? "bg-elevated text-ink shadow-sm"
                      : "text-mute hover:text-ink"
                  }`}
                >
                  {t("export.srtDub")}
                </button>
                <button
                  type="button"
                  aria-pressed={srtMode === "bilingual"}
                  onClick={() => setSrtMode("bilingual")}
                  className={`min-h-[40px] rounded-md px-3 py-1.5 text-xs font-semibold transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sig-ind sm:min-h-0 sm:px-2.5 sm:py-1 sm:text-[11px] ${
                    srtMode === "bilingual"
                      ? "bg-elevated text-ink shadow-sm"
                      : "text-mute hover:text-ink"
                  }`}
                >
                  {t("export.srtBilingual")}
                </button>
              </div>
            </div>

            {/* Collapsible Audio Mix Row */}
            <div>
              <button
                type="button"
                aria-expanded={showAudioOptions}
                onClick={() => setShowAudioOptions((v) => !v)}
                className="flex min-h-[44px] w-full items-center justify-between gap-2 rounded-lg py-1.5 text-start transition hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sig-ind sm:min-h-[32px] sm:py-1"
              >
                <span className="text-[13px] font-medium text-ink-2 sm:text-xs">Audio mix</span>
                <span className="flex items-center gap-1.5 text-xs text-mute sm:text-[11px]">
                  <span
                    className={`font-medium ${
                      advancedFilters ? "text-sig-am-ink" : "text-sig-ok-ink"
                    }`}
                  >
                    {mixSummaryLabel}
                  </span>
                  <ChevronDown
                    className={`h-4 w-4 transition-transform duration-150 sm:h-3.5 sm:w-3.5 ${
                      showAudioOptions ? "rotate-180" : ""
                    }`}
                  />
                </span>
              </button>

              {showAudioOptions && (
                <div className="mt-2 space-y-4 border-t border-hair/[0.06] pt-3 sm:mt-2.5 sm:space-y-3.5">
                  {/* Clean voice vs Custom mix */}
                  <div
                    role="group"
                    aria-label="Audio processing mode"
                    className="grid grid-cols-2 gap-1 rounded-lg border border-hair/[0.09] bg-canvas p-0.5"
                  >
                    <button
                      type="button"
                      aria-pressed={!advancedFilters}
                      onClick={() => setAdvancedFilters(false)}
                      className={`min-h-[40px] rounded-md px-2.5 py-1.5 text-xs font-semibold transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sig-ind sm:min-h-0 sm:text-[11px] ${
                        !advancedFilters
                          ? "bg-elevated text-sig-ok-ink"
                          : "text-mute hover:text-ink"
                      }`}
                    >
                      Clean voice
                    </button>
                    <button
                      type="button"
                      aria-pressed={advancedFilters}
                      onClick={() => setAdvancedFilters(true)}
                      className={`min-h-[40px] rounded-md px-2.5 py-1.5 text-xs font-semibold transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sig-ind sm:min-h-0 sm:text-[11px] ${
                        advancedFilters
                          ? "bg-elevated text-sig-am-ink"
                          : "text-mute hover:text-ink"
                      }`}
                    >
                      Custom mix
                    </button>
                  </div>

                  {!advancedFilters ? (
                    <p className="text-xs leading-relaxed text-mute">
                      {preserveStems
                        ? "Unmodified voice blended with your separated background audio, auto-dipped while speaking."
                        : "Unmodified generated voice with no EQ, trimming, or stretching."}
                    </p>
                  ) : (
                    <div className="space-y-4 sm:space-y-3">
                      <label className="block space-y-1">
                        <div className="flex items-center justify-between text-[13px] sm:text-xs">
                          <span className="text-ink-2">Background level</span>
                          <span className="font-mono-num text-xs text-sig-or-ink sm:text-[11px]">
                            {duckVolume === 0 ? "Off" : `${Math.round(duckVolume * 100)}%`}
                          </span>
                        </div>
                        <div className="py-2 sm:py-1">
                          <input
                            type="range"
                            aria-label="Background level"
                            min={0}
                            max={0.5}
                            step={0.01}
                            value={duckVolume}
                            onChange={(e) => setDuckVolume(Number(e.target.value))}
                            className="studio-range w-full touch-pan-x focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sig-ind"
                          />
                        </div>
                        <div className="flex justify-between text-[11px] text-mute">
                          <span>Off</span>
                          <span className="font-mono-num">25%</span>
                          <span className="font-mono-num">50%</span>
                        </div>
                      </label>

                      <label className="block space-y-1">
                        <div className="flex items-center justify-between text-[13px] sm:text-xs">
                          <span className="text-ink-2">Match speaker tone</span>
                          <span className="font-mono-num text-xs text-ink sm:text-[11px]">
                            {eqMatch === 0 ? "Off" : `${Math.round(eqMatch * 100)}%`}
                          </span>
                        </div>
                        <div className="py-2 sm:py-1">
                          <input
                            type="range"
                            aria-label="Match speaker tone"
                            min={0}
                            max={1}
                            step={0.05}
                            value={eqMatch}
                            onChange={(e) => setEqMatch(Number(e.target.value))}
                            className="studio-range w-full touch-pan-x focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sig-ind"
                          />
                        </div>
                      </label>

                      {preserveStems ? (
                        <p className="text-xs leading-relaxed text-mute">
                          Original vocals are already separated by AI stems and background audio auto-dips under speech.
                        </p>
                      ) : (
                        <div className="grid grid-cols-1 gap-2 min-[400px]:grid-cols-2">
                          <button
                            type="button"
                            aria-pressed={vocalSuppress}
                            onClick={() => setVocalSuppress((v) => !v)}
                            className={`flex min-h-[44px] items-center justify-center gap-1.5 rounded-lg border px-2.5 py-2 text-xs font-semibold transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sig-ind sm:min-h-0 sm:text-[11px] ${
                              vocalSuppress
                                ? "border-sig-ok/60 bg-sig-ok/10 text-sig-ok-ink"
                                : "border-hair/[0.09] bg-canvas text-mute hover:text-ink"
                            }`}
                          >
                            {vocalSuppress && <Check className="h-3.5 w-3.5 shrink-0" />}
                            <span>Mute original voice</span>
                          </button>
                          <button
                            type="button"
                            aria-pressed={dynamicDuck}
                            onClick={() => setDynamicDuck((v) => !v)}
                            className={`flex min-h-[44px] items-center justify-center gap-1.5 rounded-lg border px-2.5 py-2 text-xs font-semibold transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sig-ind sm:min-h-0 sm:text-[11px] ${
                              dynamicDuck
                                ? "border-sig-ind/60 bg-sig-ind/[0.12] text-sig-ind-soft"
                                : "border-hair/[0.09] bg-canvas text-mute hover:text-ink"
                            }`}
                          >
                            {dynamicDuck && <Check className="h-3.5 w-3.5 shrink-0" />}
                            <span>Auto-dip under speech</span>
                          </button>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>
        </div>
      </div>
    </Modal>
  );
}
