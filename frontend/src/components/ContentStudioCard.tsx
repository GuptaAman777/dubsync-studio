import { useEffect, useMemo, useRef, useState } from "react";
import {
  ChevronDown,
  Clapperboard,
  Clock,
  Download,
  Film,
  Info,
  Loader2,
  Mic,
  RefreshCw,
} from "lucide-react";
import { useI18n } from "../i18n";
import type { ConfigCatalog, Project } from "../types";
import { PixelSelect, type PixelSelectOption } from "./PixelSelect";

export interface ContentStudioRunOptions {
  input_mode: "audio" | "video";
  source_language: string;
  target_language: string;
  num_speakers: number;
  translation_style: string;
  voice_cloning: boolean;
  voice_id: string | null;
}

interface ContentStudioCardProps {
  project: Project;
  catalog: ConfigCatalog | null;
  pauseSignal?: number;
  isLiveMode?: boolean;
  onStart: (opts: ContentStudioRunOptions) => Promise<void>;
  onSync?: () => Promise<void>;
  onVideoPlay?: () => void;
}

const FALLBACK_TARGET_LANGUAGES = [
  { code: "hi-IN", name: "Hindi" },
  { code: "en-IN", name: "English (India)" },
  { code: "bn-IN", name: "Bengali" },
  { code: "ta-IN", name: "Tamil" },
  { code: "te-IN", name: "Telugu" },
  { code: "kn-IN", name: "Kannada" },
  { code: "ml-IN", name: "Malayalam" },
  { code: "mr-IN", name: "Marathi" },
  { code: "gu-IN", name: "Gujarati" },
  { code: "pa-IN", name: "Punjabi" },
  { code: "od-IN", name: "Odia" },
  { code: "as-IN", name: "Assamese" },
];

const FALLBACK_SOURCE_LANGUAGES = [
  ...FALLBACK_TARGET_LANGUAGES,
  { code: "brx-IN", name: "Bodo" },
  { code: "doi-IN", name: "Dogri" },
  { code: "ks-IN", name: "Kashmiri" },
  { code: "kok-IN", name: "Konkani" },
  { code: "mai-IN", name: "Maithili" },
  { code: "mni-IN", name: "Manipuri" },
  { code: "ne-IN", name: "Nepali" },
  { code: "sa-IN", name: "Sanskrit" },
  { code: "sat-IN", name: "Santali" },
  { code: "sd-IN", name: "Sindhi" },
  { code: "ur-IN", name: "Urdu" },
];

const REGISTER_OPTIONS: PixelSelectOption[] = [
  { value: "auto", label: "Auto", hint: "Let Content Studio pick tone", badge: "AUTO" },
  { value: "modern-colloquial", label: "Modern Colloquial", hint: "Casual YouTube / Reels" },
  { value: "classic-colloquial", label: "Classic Colloquial", hint: "Natural storytelling" },
  { value: "common-indic", label: "Common Indic", hint: "Everyday simple phrasing" },
  { value: "formal", label: "Formal", hint: "News / official grammar" },
  { value: "academic", label: "Academic", hint: "Lectures / technical" },
];

const SPEAKER_COUNT_OPTIONS: PixelSelectOption[] = [
  { value: "-1", label: "Auto-detect", hint: "Detect speaker count automatically", badge: "AUTO" },
  ...Array.from({ length: 10 }, (_, i) => ({
    value: String(i + 1),
    label: String(i + 1),
    hint: i === 0 ? "Single speaker" : `${i + 1} speakers`,
  })),
];

const VOICE_OPTIONS: PixelSelectOption[] = [
  {
    value: "clone",
    label: "Clone speaker voice",
    hint: "Preserve original speaker identity",
    group: "Voice Cloning",
    badges: [{ text: "CLONE", tone: "pro" }],
  },
  { value: "shubh", label: "Shubh", hint: "Confident & Bold (Male)", group: "Preset Male Voices", badges: [{ text: "PRESET", tone: "lang" }] },
  { value: "rahul", label: "Rahul", hint: "Deep & Authoritative (Male)", group: "Preset Male Voices", badges: [{ text: "PRESET", tone: "lang" }] },
  { value: "rohan", label: "Rohan", hint: "Confident & Bold (Male)", group: "Preset Male Voices", badges: [{ text: "PRESET", tone: "lang" }] },
  { value: "amit", label: "Amit", hint: "Steady & Trustworthy (Male)", group: "Preset Male Voices", badges: [{ text: "PRESET", tone: "lang" }] },
  { value: "dev", label: "Dev", hint: "Casual & Relatable (Male)", group: "Preset Male Voices", badges: [{ text: "PRESET", tone: "lang" }] },
  { value: "ratan", label: "Ratan", hint: "Warm & Steady (Male)", group: "Preset Male Voices", badges: [{ text: "PRESET", tone: "lang" }] },
  { value: "ishita", label: "Ishita", hint: "Polished & Articulate (Female)", group: "Preset Female Voices", badges: [{ text: "PRESET", tone: "v3" }] },
  { value: "priya", label: "Priya", hint: "Cheerful & Engaging (Female)", group: "Preset Female Voices", badges: [{ text: "PRESET", tone: "v3" }] },
  { value: "neha", label: "Neha", hint: "Energetic & Warm (Female)", group: "Preset Female Voices", badges: [{ text: "PRESET", tone: "v3" }] },
  { value: "ritu", label: "Ritu", hint: "Expressive & Lively (Female)", group: "Preset Female Voices", badges: [{ text: "PRESET", tone: "v3" }] },
  { value: "pooja", label: "Pooja", hint: "Cheerful & Engaging (Female)", group: "Preset Female Voices", badges: [{ text: "PRESET", tone: "v3" }] },
  { value: "simran", label: "Simran", hint: "Rich & Mature (Female)", group: "Preset Female Voices", badges: [{ text: "PRESET", tone: "v3" }] },
  { value: "kavya", label: "Kavya", hint: "Polished & Articulate (Female)", group: "Preset Female Voices", badges: [{ text: "PRESET", tone: "v3" }] },
];

export function ContentStudioCard({ project, catalog, pauseSignal = 0, isLiveMode = false, onStart, onSync, onVideoPlay }: ContentStudioCardProps) {
  const { t } = useI18n();
  const csVideoRef = useRef<HTMLVideoElement>(null);
  const defaultSrc =
    project.source_language && project.source_language !== "unknown"
      ? project.source_language
      : "auto";
  const defaultTgt = project.target_language || "hi-IN";

  const [inputMode, setInputMode] = useState<"audio" | "video">(project.cs_mode || "audio");
  const [srcLang, setSrcLang] = useState<string>(defaultSrc);
  const [tgtLang, setTgtLang] = useState<string>(defaultTgt);
  const [numSpeakers, setNumSpeakers] = useState<string>("1");
  const [register, setRegister] = useState<string>("auto");
  const [voiceChoice, setVoiceChoice] = useState<string>("clone");
  const [starting, setStarting] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [localError, setLocalError] = useState<string | null>(null);

  useEffect(() => {
    if (pauseSignal > 0) csVideoRef.current?.pause();
  }, [pauseSignal]);

  // Keep Source & Target auto-synced if the project's pipeline languages update
  useEffect(() => {
    setSrcLang(
      project.source_language && project.source_language !== "unknown"
        ? project.source_language
        : "auto"
    );
  }, [project.source_language]);

  useEffect(() => {
    if (project.target_language) setTgtLang(project.target_language);
  }, [project.target_language]);

  const sourceLangList = catalog?.cs_source_languages?.length
    ? catalog.cs_source_languages
    : FALLBACK_SOURCE_LANGUAGES;
  const targetLangList = catalog?.cs_target_languages?.length
    ? catalog.cs_target_languages
    : FALLBACK_TARGET_LANGUAGES;

  const sourceLangOptions = useMemo<PixelSelectOption[]>(
    () => [
      { value: "auto", label: t("cs.autoDetect"), badge: "AUTO" },
      ...sourceLangList.map((l) => ({
        value: l.code,
        label: l.name,
        badge: l.code === "od-IN" ? "OR-IN" : l.code.toUpperCase(),
        hint:
          l.code === "od-IN"
            ? "Auto-mapped to or-IN"
            : l.code === defaultSrc && defaultSrc !== "auto"
            ? "From pipeline"
            : undefined,
      })),
    ],
    [sourceLangList, defaultSrc, t]
  );

  const targetLangOptions = useMemo<PixelSelectOption[]>(
    () =>
      targetLangList.map((l) => ({
        value: l.code,
        label: l.name,
        badge: l.code === "od-IN" ? "OR-IN" : l.code.toUpperCase(),
        hint:
          l.code === "od-IN"
            ? "Auto-mapped to or-IN"
            : l.code === defaultTgt
            ? "From pipeline"
            : undefined,
      })),
    [targetLangList, defaultTgt]
  );

  const csStatus = project.cs_status || "";
  const [csRunSeq, setCsRunSeq] = useState(0);
  const [confirmingLive, setConfirmingLive] = useState(false);
  const [expanded, setExpanded] = useState(
    () => project.cs_status === "processing" || project.cs_status === "error"
  );
  useEffect(() => {
    if (project.cs_status === "processing" || project.cs_status === "error") {
      setExpanded(true);
    }
    if (project.cs_status === "completed") {
      setLocalError(null);
      setCsRunSeq((n) => n + 1);
    }
  }, [project.cs_status]);
  const isBusy = starting || csStatus === "processing";
  const pct = project.cs_progress_pct ?? 0;
  const est = project.cost_estimate;
  const effectivePrice = est?.content_studio_effective_credits ?? est?.content_studio_credits;
  const csCostBadge = isLiveMode
    ? effectivePrice
      ? `LIVE · ~₹${Math.round(effectivePrice)}`
      : "LIVE"
    : "0 cr";

  const executeRun = async () => {
    setConfirmingLive(false);
    setStarting(true);
    setLocalError(null);
    try {
      const isClone = voiceChoice === "clone";
      await onStart({
        input_mode: inputMode,
        source_language: srcLang,
        target_language: tgtLang,
        num_speakers: Number(numSpeakers),
        translation_style: register,
        voice_cloning: isClone,
        voice_id: isClone ? null : voiceChoice,
      });
    } catch (e) {
      setLocalError(e instanceof Error ? e.message : "Failed to start Content Studio dub.");
    } finally {
      setStarting(false);
    }
  };

  const handleRun = () => {
    if (isLiveMode && !confirmingLive) {
      setConfirmingLive(true);
      return;
    }
    void executeRun();
  };

  const handleSync = async () => {
    if (!onSync) return;
    setSyncing(true);
    setLocalError(null);
    try {
      await onSync();
    } catch (e) {
      setLocalError(e instanceof Error ? e.message : "Failed to sync Content Studio job.");
    } finally {
      setSyncing(false);
    }
  };

  const formatMb = (mb: number | null | undefined) => {
    if (mb == null) return "—";
    return mb < 1 ? `${Math.max(0.1, mb).toFixed(1)} MB` : `${mb.toFixed(1)} MB`;
  };

  const optionsGrid = (
    <div className="space-y-2.5">
      <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
        <div className="space-y-1">
          <label className="block text-[11px] font-medium text-mute">
            {t("cs.sourceLang")}
          </label>
          <PixelSelect
            size="sm"
            value={srcLang}
            options={sourceLangOptions}
            onChange={setSrcLang}
            ariaLabel={t("cs.sourceLang")}
            searchable
          />
        </div>
        <div className="space-y-1">
          <label className="block text-[11px] font-medium text-mute">
            {t("cs.targetLang")}
          </label>
          <PixelSelect
            size="sm"
            value={tgtLang}
            options={targetLangOptions}
            onChange={setTgtLang}
            ariaLabel={t("cs.targetLang")}
            align="right"
            searchable
          />
        </div>
        <div className="space-y-1">
          <label className="block text-[11px] font-medium text-mute">
            {t("cs.numSpeakers")}
          </label>
          <PixelSelect
            size="sm"
            value={numSpeakers}
            options={SPEAKER_COUNT_OPTIONS}
            onChange={setNumSpeakers}
            ariaLabel={t("cs.numSpeakers")}
          />
        </div>
        <div className="space-y-1">
          <label className="block text-[11px] font-medium text-mute">
            {t("cs.translationStyle")}
          </label>
          <PixelSelect
            size="sm"
            value={register}
            options={REGISTER_OPTIONS}
            onChange={setRegister}
            ariaLabel={t("cs.translationStyle")}
            align="right"
          />
        </div>
      </div>

      <div className="space-y-1">
        <label className="block text-[11px] font-medium text-mute">
          {t("cs.voice")}
        </label>
        <PixelSelect
          size="sm"
          value={voiceChoice}
          options={VOICE_OPTIONS}
          onChange={setVoiceChoice}
          ariaLabel={t("cs.voice")}
          searchable
        />
      </div>
    </div>
  );

  const modeSelector = (
    <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
      <button
        type="button"
        disabled={isBusy}
        onClick={() => setInputMode("audio")}
        className={`flex items-start gap-2.5 rounded-lg border px-3 py-2 text-start transition ${
          inputMode === "audio"
            ? "border-sig-or/60 bg-sig-or/10 text-ink"
            : "border-hair/10 bg-canvas text-mute hover:border-hair/[0.16] hover:text-ink-2"
        } disabled:opacity-60`}
      >
        <Mic
          className={`mt-0.5 h-3.5 w-3.5 shrink-0 ${
            inputMode === "audio" ? "text-sig-or-ink" : "text-mute"
          }`}
        />
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-1.5 text-xs font-semibold">
            {t("cs.audioOnly")}
            <span className="rounded bg-sig-ok/15 px-1.5 py-0.5 text-[11px] font-semibold uppercase tracking-wide text-sig-ok-ink">
              {t("cs.fast")}
            </span>
          </div>
          <div className="font-mono-num mt-0.5 text-[11px] text-mute">
            {t("cs.audioSub", { size: formatMb(est?.audio_est_mb) })}
          </div>
        </div>
      </button>

      <button
        type="button"
        disabled={isBusy}
        onClick={() => setInputMode("video")}
        className={`flex items-start gap-2.5 rounded-lg border px-3 py-2 text-start transition ${
          inputMode === "video"
            ? "border-sig-am/60 bg-sig-am/10 text-ink"
            : "border-hair/10 bg-canvas text-mute hover:border-hair/[0.16] hover:text-ink-2"
        } disabled:opacity-60`}
      >
        <Film
          className={`mt-0.5 h-3.5 w-3.5 shrink-0 ${
            inputMode === "video" ? "text-sig-am-ink" : "text-mute"
          }`}
        />
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-1.5 text-xs font-semibold">
            {t("cs.fullVideo")}
            <span className="rounded bg-sig-am/15 px-1.5 py-0.5 text-[11px] font-semibold uppercase tracking-wide text-sig-am-ink">
              {t("cs.slower")}
            </span>
          </div>
          <div className="font-mono-num mt-0.5 text-[11px] text-mute">
            {t("cs.videoSub", { size: formatMb(est?.video_mb) })}
          </div>
        </div>
      </button>
    </div>
  );

  const debugTooltip = est
    ? `Breakdown: STT ₹${est.breakdown.stt.toFixed(2)} · Translate ₹${est.breakdown.translate.toFixed(2)}${est.same_language_skip_translate ? " (skipped)" : ""} · Prism ₹${est.breakdown.prism.toFixed(3)} · LLM ₹${est.breakdown.llm.toFixed(2)} · TTS ₹${est.breakdown.tts.toFixed(2)}. ${est.promo_active ? `Starts at ₹40/min until ${est.promo_ends_on} (₹80/min regular after). ` : "Regular rate ₹80/min. "}Audio Only & Video cost the same (editor_flow=false; true = ₹${est.content_studio_editor_credits.toFixed(2)} regular). Excl. GST; bulbul:v4-pro Beta uses published v4-flash rate (₹2/1K chars).`
    : "";

  return (
    <div className="studio-card w-full min-w-0 max-w-full overflow-hidden">
      <button
        type="button"
        onClick={() => setExpanded((v) => !v)}
        aria-expanded={expanded}
        className="flex w-full items-center justify-between gap-3 px-3.5 py-2.5 text-start transition hover:bg-inset/60"
      >
        <div className="flex min-w-0 items-center gap-2.5">
          <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-sig-ind/15 text-sig-ind-ink">
            <Clapperboard className="h-3.5 w-3.5" />
          </div>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="truncate text-xs font-semibold text-ink">
                {t("cs.title")}
              </span>
              <span className="rounded bg-sig-ind/[0.12] px-1.5 py-0.5 text-[11px] font-semibold leading-none uppercase tracking-wide text-sig-ind-ink">
                Beta
              </span>
              {csStatus === "completed" && (
                <span className="rounded bg-sig-ok/15 px-1.5 py-0.5 text-[11px] font-semibold uppercase tracking-wide text-sig-ok-ink">
                  {t("cs.ready")}
                </span>
              )}
              {csStatus === "processing" && (
                <span className="font-mono-num inline-flex items-center gap-1 rounded bg-sig-or/15 px-1.5 py-0.5 text-[11px] font-semibold text-sig-am-ink">
                  <Loader2 className="h-2.5 w-2.5 motion-safe:animate-spin" />
                  {pct}%
                </span>
              )}
            </div>
            {est && (
              <p className="font-mono-num truncate text-xs text-mute">
                Est. ₹{est.content_studio_effective_credits.toFixed(0)}
                {est.promo_active ? ` (${est.promo_discount_pct}% off)` : ""} · vs ₹
                {est.dubsync_credits.toFixed(2)} DubSync · {est.billed_seconds}s billed
              </p>
            )}
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-1.5 text-xs text-ink-2">
          <span className="hidden sm:inline">{expanded ? "Hide" : "Configure"}</span>
          <ChevronDown
            className={`h-4 w-4 text-mute transition-transform ${expanded ? "rotate-180" : ""}`}
          />
        </div>
      </button>

      {expanded && (
        <div className="space-y-3 border-t border-hair/10 p-3.5">
          {/* Compact price comparison row (debug details tucked into Info tooltip) */}
          {est && (
            <div className="grid grid-cols-2 gap-2 text-xs">
              <div className="studio-card-inset px-3 py-2">
                <div className="flex items-center justify-between gap-1 text-[11px] text-mute">
                  <span>{est.promo_active ? t("cs.csLabelPromo") : t("cs.csLabelRegular")}</span>
                  <span
                    title={debugTooltip}
                    className="inline-flex cursor-help text-mute hover:text-ink"
                  >
                    <Info className="h-3.5 w-3.5" />
                  </span>
                </div>
                <div className="font-mono-num mt-0.5 flex flex-wrap items-baseline gap-1.5 text-sm font-semibold text-sig-am-ink">
                  {est.promo_active && (
                    <span className="text-[11px] font-normal text-mute line-through">
                      ₹{est.content_studio_credits.toFixed(2)}
                    </span>
                  )}
                  <span>₹{est.content_studio_effective_credits.toFixed(2)}</span>
                </div>
              </div>
              <div className="studio-card-inset px-3 py-2">
                <div className="text-[11px] text-mute">{t("cs.dubsyncEst")}</div>
                <div className="font-mono-num mt-0.5 text-sm font-semibold text-sig-ok-ink">
                  ₹{est.dubsync_credits.toFixed(2)}
                  <span className="ms-1.5 text-[11px] font-normal text-mute">
                    ~{est.multiplier.toFixed(1)}× cheaper
                  </span>
                </div>
              </div>
            </div>
          )}

      {localError && (
        <div role="alert" className="rounded-lg border border-sig-no bg-sig-no/10 px-3 py-2 text-xs text-sig-no-ink">
          {localError}
        </div>
      )}

      {csStatus === "" && (
        <div className="space-y-3">
          {modeSelector}
          {optionsGrid}

          {inputMode === "video" ? (
            <div className="flex items-start gap-2 rounded-lg border border-sig-am/35 bg-sig-am/10 px-2.5 py-1.5 text-[11px] text-sig-am-ink">
              <Clock className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              <span>{t("cs.videoWarn")}</span>
            </div>
          ) : (
            <p className="text-xs leading-relaxed text-mute">{t("cs.audioInfo")}</p>
          )}

          <div className="flex flex-wrap items-center justify-end gap-2">
            {confirmingLive && (
              <button
                type="button"
                onClick={() => setConfirmingLive(false)}
                className="studio-btn studio-btn-ghost px-3 py-1.5 text-xs"
              >
                Cancel
              </button>
            )}
            <button
              type="button"
              disabled={isBusy}
              onClick={handleRun}
              className={`studio-btn flex items-center gap-1.5 px-4 py-1.5 text-xs disabled:opacity-50 ${
                confirmingLive
                  ? "studio-btn-primary"
                  : "studio-btn-ghost hover:border-sig-ind"
              }`}
            >
              {isBusy ? (
                <Loader2 className="h-3.5 w-3.5 motion-safe:animate-spin text-sig-or-ink" />
              ) : (
                <Clapperboard className={`h-3.5 w-3.5 ${confirmingLive ? "text-sig-on-or" : "text-sig-ind-ink"}`} />
              )}
              <span>
                {confirmingLive
                  ? "Confirm & spend"
                  : inputMode === "audio"
                  ? t("cs.runAudio")
                  : t("cs.runVideo")}
              </span>
              <span className="font-mono-num rounded border border-current/25 px-1.5 py-0.5 text-[11px] leading-none">
                {csCostBadge}
              </span>
            </button>
          </div>
        </div>
      )}

      {csStatus === "processing" && (
        <div className="space-y-2">
          <div className="flex items-center justify-between gap-2 text-xs">
            <span className="flex items-center gap-1.5 font-medium text-ink">
              <Loader2 className="h-3.5 w-3.5 motion-safe:animate-spin text-sig-or-ink" />
              {project.cs_progress_step || "Processing on Content Studio..."}
            </span>
            <div className="flex shrink-0 items-center gap-2">
              {project.cs_job_id && onSync && (
                <button
                  type="button"
                  disabled={syncing}
                  onClick={handleSync}
                  className="inline-flex items-center gap-1 rounded-lg border border-sig-ind/45 bg-sig-ind/[0.12] px-2 py-0.5 text-[11px] font-semibold text-sig-ind-soft transition hover:bg-sig-ind-deep hover:text-sig-on-ind-deep disabled:opacity-50"
                >
                  <RefreshCw className={`h-3 w-3 ${syncing ? "motion-safe:animate-spin" : ""}`} />
                  {syncing ? t("cs.syncing") : t("cs.syncStatus")}
                </button>
              )}
              <span className="font-mono-num text-xs font-bold text-sig-am-ink">{pct}%</span>
            </div>
          </div>
          <div className="h-2.5 w-full overflow-hidden rounded border border-hair/[0.09] bg-canvas">
            <div
              className="h-full origin-left bg-sig-ind transition-transform duration-300 ease-out rtl:origin-right"
              style={{ transform: `scaleX(${Math.max(0.05, pct / 100)})` }}
            />
          </div>
          {(project.cs_mode || inputMode) === "video" && (
            <div className="text-[11px] text-sig-am-ink">{t("cs.videoSlowNote")}</div>
          )}
        </div>
      )}

      {csStatus === "error" && (
        <div className="space-y-2.5">
          <div className="rounded-lg border border-sig-no bg-sig-no/10 px-3 py-2 text-xs text-sig-no-ink">
            {project.cs_error_message || "Content Studio dubbing failed."}
          </div>
          {modeSelector}
          {optionsGrid}
          <div className="flex flex-wrap items-center justify-end gap-2">
            {project.cs_job_id && onSync && (
              <button
                type="button"
                disabled={syncing || isBusy}
                onClick={handleSync}
                className="flex items-center gap-1.5 rounded-lg border border-sig-ind bg-sig-ind/[0.12] px-3 py-1 text-xs font-semibold text-sig-ind-soft transition hover:bg-sig-ind-deep hover:text-sig-on-ind-deep disabled:opacity-50"
              >
                <RefreshCw className={`h-3 w-3 ${syncing ? "motion-safe:animate-spin" : ""}`} />
                {syncing ? t("cs.syncing") : t("cs.syncStatus")}
              </button>
            )}
            {confirmingLive && (
              <button
                type="button"
                onClick={() => setConfirmingLive(false)}
                className="studio-btn studio-btn-ghost px-3 py-1 text-xs"
              >
                Cancel
              </button>
            )}
            <button
              type="button"
              disabled={isBusy}
              onClick={handleRun}
              className={`studio-btn flex items-center gap-1.5 px-3 py-1 text-xs ${
                confirmingLive ? "studio-btn-primary" : "studio-btn-ghost"
              }`}
            >
              {isBusy ? (
                <Loader2 className="h-3 w-3 motion-safe:animate-spin" />
              ) : (
                <RefreshCw className="h-3 w-3" />
              )}
              <span>
                {confirmingLive
                  ? "Confirm retry"
                  : inputMode === "audio"
                  ? t("cs.retryAudio")
                  : t("cs.retryVideo")}
              </span>
              <span className="font-mono-num rounded border border-current/25 px-1.5 py-0.5 text-[11px] leading-none">
                {csCostBadge}
              </span>
            </button>
          </div>
        </div>
      )}

      {csStatus === "completed" && project.cs_video_url && (
        <div className="space-y-2.5">
          <video
            ref={csVideoRef}
            src={`${project.cs_video_url}?${new URLSearchParams({ j: project.cs_job_id || project.cs_mode || "cs", r: String(csRunSeq) }).toString()}`}
            controls
            onPlay={onVideoPlay}
            onError={() => setLocalError("Content Studio video failed to load.")}
            className="aspect-video w-full rounded-lg border border-hair/[0.09] bg-canvas"
          />
          <div className="flex flex-wrap items-center gap-2">
            {project.cs_mp4_url && (
              <a
                href={project.cs_mp4_url}
                download
                className="studio-btn studio-btn-primary flex items-center gap-1.5 px-3 py-1 text-[11px]"
              >
                <Download className="h-3 w-3" />
                CS MP4
              </a>
            )}
            {project.cs_wav_url && (
              <a
                href={project.cs_wav_url}
                download
                className="studio-btn studio-btn-ghost flex items-center gap-1.5 px-3 py-1 text-[11px]"
              >
                <Download className="h-3 w-3" />
                CS WAV
              </a>
            )}
            {project.cs_srt_url && (
              <a
                href={project.cs_srt_url}
                download
                className="studio-btn studio-btn-ghost flex items-center gap-1.5 px-3 py-1 text-[11px]"
              >
                <Download className="h-3 w-3" />
                CS SRT
              </a>
            )}
          </div>
          <div className="space-y-2.5 border-t border-hair/[0.09] pt-2.5">
            {modeSelector}
            {optionsGrid}
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-[11px] text-mute">
                {inputMode === "video" ? t("cs.videoShortNote") : t("cs.audioShortNote")}
              </span>
              <div className="flex items-center gap-2">
                {confirmingLive && (
                  <button
                    type="button"
                    onClick={() => setConfirmingLive(false)}
                    className="text-[11px] font-medium text-mute hover:text-ink"
                  >
                    Cancel
                  </button>
                )}
                <button
                  type="button"
                  disabled={isBusy}
                  onClick={handleRun}
                  className={`flex shrink-0 items-center gap-1.5 rounded-md px-2 py-1 text-[11px] font-semibold transition ${
                    confirmingLive
                      ? "bg-sig-or text-sig-on-or"
                      : "text-ink hover:text-sig-am-ink"
                  }`}
                >
                  <RefreshCw className={`h-3 w-3 ${isBusy ? "motion-safe:animate-spin" : ""}`} />
                  <span>
                    {confirmingLive
                      ? "Confirm"
                      : inputMode === "audio"
                      ? t("cs.rerunAudio")
                      : t("cs.rerunVideo")}
                  </span>
                  <span className="font-mono-num rounded border border-current/25 px-1 py-0.5 text-[11px] leading-none">
                    {csCostBadge}
                  </span>
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
        </div>
      )}
    </div>
  );
}
