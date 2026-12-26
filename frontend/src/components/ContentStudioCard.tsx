import { useEffect, useMemo, useRef, useState } from "react";
import {
  Clapperboard,
  Clock,
  Download,
  Film,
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

export function ContentStudioCard({ project, catalog, pauseSignal = 0, onStart, onSync, onVideoPlay }: ContentStudioCardProps) {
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
  const isBusy = starting || csStatus === "processing";
  const pct = project.cs_progress_pct ?? 0;
  const est = project.cost_estimate;

  const handleRun = async () => {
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
          <label className="font-pixel block text-[8px] uppercase text-[#A6A9C8]">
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
          <label className="font-pixel block text-[8px] uppercase text-[#A6A9C8]">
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
          <label className="font-pixel block text-[8px] uppercase text-[#A6A9C8]">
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
          <label className="font-pixel block text-[8px] uppercase text-[#A6A9C8]">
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
        <label className="font-pixel block text-[8px] uppercase text-[#A6A9C8]">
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
        className={`flex items-start gap-2 rounded-[4px] border-2 px-3 py-2 text-left transition ${
          inputMode === "audio"
            ? "border-[#E96C2F] bg-[#2B1F21] text-[#FBFAFA]"
            : "border-[#2A2D55] bg-[#0E0F26] text-[#A6A9C8] hover:border-[#8196F8]"
        } disabled:opacity-60`}
      >
        <Mic
          className={`mt-0.5 h-3.5 w-3.5 shrink-0 ${
            inputMode === "audio" ? "text-[#E96C2F]" : "text-[#A6A9C8]"
          }`}
        />
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-1.5 text-[11px] font-bold">
            {t("cs.audioOnly")}
            <span className="font-pixel rounded-[2px] border border-[#6FD39C]/70 bg-[#13262B] px-1 py-0.5 text-[7px] uppercase text-[#6FD39C]">
              {t("cs.fast")}
            </span>
          </div>
          <div className="mt-0.5 text-[10px] text-[#A6A9C8]">
            {t("cs.audioSub", { size: formatMb(est?.audio_est_mb) })}
          </div>
        </div>
      </button>

      <button
        type="button"
        disabled={isBusy}
        onClick={() => setInputMode("video")}
        className={`flex items-start gap-2 rounded-[4px] border-2 px-3 py-2 text-left transition ${
          inputMode === "video"
            ? "border-[#FFB053] bg-[#3A2A12]/60 text-[#FBFAFA]"
            : "border-[#2A2D55] bg-[#0E0F26] text-[#A6A9C8] hover:border-[#8196F8]"
        } disabled:opacity-60`}
      >
        <Film
          className={`mt-0.5 h-3.5 w-3.5 shrink-0 ${
            inputMode === "video" ? "text-[#FFB053]" : "text-[#A6A9C8]"
          }`}
        />
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-1.5 text-[11px] font-bold">
            {t("cs.fullVideo")}
            <span className="font-pixel rounded-[2px] border border-[#FFB053]/70 bg-[#3A2A12] px-1 py-0.5 text-[7px] uppercase text-[#FFB053]">
              {t("cs.slower")}
            </span>
          </div>
          <div className="mt-0.5 text-[10px] text-[#A6A9C8]">
            {t("cs.videoSub", { size: formatMb(est?.video_mb) })}
          </div>
        </div>
      </button>
    </div>
  );

  return (
    <div className="pixel-card w-full min-w-0 max-w-full space-y-3 overflow-visible p-3 sm:p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2.5">
          <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-[4px] border-2 border-[#131313] bg-[#8196F8]">
            <Clapperboard className="h-4 w-4 text-[#131313]" />
          </div>
          <div>
            <div className="font-pixel text-[9px] uppercase text-[#FFB053]">
              {t("cs.badge")}
            </div>
            <h4 className="text-xs font-bold text-[#FBFAFA]">
              {t("cs.title")}
            </h4>
          </div>
        </div>

        <div className="flex items-center gap-1.5">
          {csStatus === "completed" && (
            <>
              <span className="font-pixel rounded-[3px] border border-[#8196F8] bg-[#181A3A] px-1.5 py-0.5 text-[8px] uppercase text-[#8196F8]">
                {(project.cs_mode || "audio").toUpperCase()}
              </span>
              <span className="font-pixel rounded-[3px] border border-[#6FD39C] bg-[#13262B] px-1.5 py-0.5 text-[8px] uppercase text-[#6FD39C]">
                {t("cs.ready")}
              </span>
            </>
          )}
        </div>
      </div>

      {/* Live credit & cost comparison calculator */}
      {est && (
        <div className="space-y-2 rounded-[4px] border-2 border-[#2A2D55] bg-[#0E0F26] p-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="font-pixel text-[8px] uppercase text-[#A6A9C8]">
              {t("cs.estCostHeader", { sec: est.billed_seconds })}
            </span>
            <span className="font-pixel rounded-[3px] border border-[#FFB053] bg-[#3A2A12] px-1.5 py-0.5 text-[8px] uppercase text-[#FFB053]">
              {t("cs.costCompare", { mult: est.multiplier.toFixed(1) })}
              {est.promo_active ? t("cs.costRegular", { mult: est.multiplier_regular.toFixed(1) }) : ""}
            </span>
          </div>

          {est.promo_active && (
            <div className="flex flex-wrap items-center gap-1.5 rounded-[3px] border border-[#6FD39C]/70 bg-[#13262B] px-2 py-1 text-[10px] font-semibold text-[#6FD39C]">
              <span className="font-pixel rounded-[2px] border border-[#6FD39C] bg-[#0E0F26] px-1 py-0.5 text-[7px] uppercase">
                {t("cs.promoOff", { pct: est.promo_discount_pct })}
              </span>
              <span>{t("cs.promoBanner")}</span>
            </div>
          )}

          <div className="grid grid-cols-2 gap-2 text-xs">
            <div className="rounded-[3px] border border-[#2A2D55] bg-[#181A3A] px-2.5 py-1.5">
              <div className="text-[10px] text-[#A6A9C8]">
                {est.promo_active ? t("cs.csLabelPromo") : t("cs.csLabelRegular")}
              </div>
              <div className="flex flex-wrap items-baseline gap-1.5 font-mono text-sm font-bold text-[#FFB053]">
                {est.promo_active && (
                  <span className="text-[11px] font-normal text-[#A6A9C8] line-through">
                    ₹{est.content_studio_credits.toFixed(2)}
                  </span>
                )}
                <span>₹{est.content_studio_effective_credits.toFixed(2)}</span>
                <span className="text-[10px] font-normal text-[#A6A9C8]">
                  ({est.content_studio_effective_credits.toFixed(1)} cr)
                </span>
              </div>
            </div>
            <div className="rounded-[3px] border border-[#2A2D55] bg-[#181A3A] px-2.5 py-1.5">
              <div className="text-[10px] text-[#A6A9C8]">{t("cs.dubsyncEst")}</div>
              <div className="font-mono text-sm font-bold text-[#6FD39C]">
                ₹{est.dubsync_credits.toFixed(2)}{" "}
                <span className="text-[10px] font-normal text-[#A6A9C8]">
                  ({est.dubsync_credits.toFixed(1)} cr)
                </span>
              </div>
            </div>
          </div>

          <div className="text-[10px] leading-relaxed text-[#A6A9C8]">
            Breakdown: STT ₹{est.breakdown.stt.toFixed(2)} · Translate ₹
            {est.breakdown.translate.toFixed(2)}
            {est.same_language_skip_translate ? " (skipped)" : ""} · Prism ₹
            {est.breakdown.prism.toFixed(3)} · LLM ₹{est.breakdown.llm.toFixed(2)} · TTS ₹
            {est.breakdown.tts.toFixed(2)}.{" "}
            {est.promo_active
              ? `Starts at ₹40/min until ${est.promo_ends_on} (₹80/min regular after); `
              : "Regular rate ₹80/min; "}
            Audio Only &amp; Video cost the same (<code>editor_flow=false</code>;{" "}
            <code>true</code> would be ₹{est.content_studio_editor_credits.toFixed(2)} regular). Excl.
            GST; <code>bulbul:v4-pro</code> Beta uses published <code>v4-flash</code> rate (₹2/1K
            chars).
          </div>
        </div>
      )}

      {localError && (
        <div role="alert" className="rounded-[4px] border-2 border-[#FF8A80] bg-[#2D1622] px-3 py-2 text-xs text-[#FF8A80]">
          {localError}
        </div>
      )}

      {csStatus === "" && (
        <div className="space-y-3">
          {modeSelector}
          {optionsGrid}

          {inputMode === "video" ? (
            <div className="flex items-start gap-2 rounded-[4px] border border-[#FFB053]/60 bg-[#3A2A12]/50 px-2.5 py-1.5 text-[11px] text-[#FFB053]">
              <Clock className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              <span>{t("cs.videoWarn")}</span>
            </div>
          ) : (
            <p className="text-[11px] leading-relaxed text-[#A6A9C8]">{t("cs.audioInfo")}</p>
          )}

          <div className="flex justify-end">
            <button
              type="button"
              disabled={isBusy}
              onClick={handleRun}
              className="pixel-btn-sec flex items-center gap-1.5 px-4 py-1.5 text-xs hover:border-[#8196F8] disabled:opacity-50"
            >
              {isBusy ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin text-[#E96C2F]" />
              ) : (
                <Clapperboard className="h-3.5 w-3.5 text-[#8196F8]" />
              )}
              {inputMode === "audio" ? t("cs.runAudio") : t("cs.runVideo")}
            </button>
          </div>
        </div>
      )}

      {csStatus === "processing" && (
        <div className="space-y-2">
          <div className="flex items-center justify-between text-xs">
            <span className="flex items-center gap-1.5 font-medium text-[#F1F1F7]">
              <Loader2 className="h-3.5 w-3.5 animate-spin text-[#E96C2F]" />
              {project.cs_progress_step || "Processing on Content Studio..."}
            </span>
            <span className="font-mono text-xs font-bold text-[#FFB053]">{pct}%</span>
          </div>
          <div className="h-2.5 w-full overflow-hidden rounded-[2px] border border-[#2A2D55] bg-[#0E0F26]">
            <div
              className="h-full bg-[#8196F8] transition-all duration-300"
              style={{ width: `${Math.max(5, pct)}%` }}
            />
          </div>
          {(project.cs_mode || inputMode) === "video" && (
            <div className="text-[10px] text-[#FFB053]">{t("cs.videoSlowNote")}</div>
          )}
        </div>
      )}

      {csStatus === "error" && (
        <div className="space-y-2.5">
          <div className="rounded-[4px] border-2 border-[#FF8A80] bg-[#2D1622] px-3 py-2 text-xs text-[#FF8A80]">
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
                className="flex items-center gap-1.5 rounded-full border-2 border-[#8196F8] bg-[#1B224D] px-3 py-1 text-xs font-semibold text-[#A8B8FF] transition hover:bg-[#3133A3] hover:text-[#F1F1F7] disabled:opacity-50"
              >
                <RefreshCw className={`h-3 w-3 ${syncing ? "animate-spin" : ""}`} />
                {syncing ? t("cs.syncing") : t("cs.syncStatus")}
              </button>
            )}
            <button
              type="button"
              disabled={isBusy}
              onClick={handleRun}
              className="pixel-btn-sec flex items-center gap-1.5 px-3 py-1 text-xs"
            >
              {isBusy ? (
                <Loader2 className="h-3 w-3 animate-spin" />
              ) : (
                <RefreshCw className="h-3 w-3" />
              )}
              {inputMode === "audio" ? t("cs.retryAudio") : t("cs.retryVideo")}
            </button>
          </div>
        </div>
      )}

      {csStatus === "completed" && project.cs_video_url && (
        <div className="space-y-2.5">
          <video
            ref={csVideoRef}
            src={`${project.cs_video_url}?${new URLSearchParams({ j: project.cs_job_id || project.cs_mode || "cs" }).toString()}`}
            controls
            onPlay={onVideoPlay}
            onError={() => setLocalError("Content Studio video failed to load.")}
            className="aspect-video w-full rounded-[4px] border-2 border-[#2A2D55] bg-[#0E0F26]"
          />
          <div className="flex flex-wrap items-center gap-2">
            {project.cs_mp4_url && (
              <a
                href={project.cs_mp4_url}
                download
                className="pixel-btn-pri flex items-center gap-1.5 px-3 py-1 text-[11px]"
              >
                <Download className="h-3 w-3" />
                CS MP4
              </a>
            )}
            {project.cs_wav_url && (
              <a
                href={project.cs_wav_url}
                download
                className="pixel-btn-sec flex items-center gap-1.5 px-3 py-1 text-[11px]"
              >
                <Download className="h-3 w-3" />
                CS WAV
              </a>
            )}
            {project.cs_srt_url && (
              <a
                href={project.cs_srt_url}
                download
                className="pixel-btn-sec flex items-center gap-1.5 px-3 py-1 text-[11px]"
              >
                <Download className="h-3 w-3" />
                CS SRT
              </a>
            )}
          </div>
          <div className="space-y-2.5 border-t border-[#2A2D55] pt-2.5">
            {modeSelector}
            {optionsGrid}
            <div className="flex items-center justify-between gap-2">
              <span className="text-[10px] text-[#A6A9C8]">
                {inputMode === "video" ? t("cs.videoShortNote") : t("cs.audioShortNote")}
              </span>
              <button
                type="button"
                disabled={isBusy}
                onClick={handleRun}
                className="flex shrink-0 items-center gap-1 text-[11px] font-semibold text-[#F1F1F7] hover:text-[#FFB053]"
              >
                <RefreshCw className={`h-3 w-3 ${isBusy ? "animate-spin" : ""}`} />
                {inputMode === "audio" ? t("cs.rerunAudio") : t("cs.rerunVideo")}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
