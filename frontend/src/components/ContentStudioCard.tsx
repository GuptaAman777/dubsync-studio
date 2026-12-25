import { useEffect, useMemo, useState } from "react";
import {
  Clapperboard,
  Clock,
  Download,
  Film,
  Loader2,
  Mic,
  RefreshCw,
} from "lucide-react";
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
  onStart: (opts: ContentStudioRunOptions) => Promise<void>;
  onVideoPlay?: () => void;
}

const FALLBACK_LANGUAGES = [
  { code: "hi-IN", name: "Hindi" },
  { code: "en-IN", name: "English" },
  { code: "bn-IN", name: "Bengali" },
  { code: "ta-IN", name: "Tamil" },
  { code: "te-IN", name: "Telugu" },
  { code: "kn-IN", name: "Kannada" },
  { code: "ml-IN", name: "Malayalam" },
  { code: "mr-IN", name: "Marathi" },
  { code: "gu-IN", name: "Gujarati" },
  { code: "pa-IN", name: "Punjabi" },
  { code: "od-IN", name: "Odia" },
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

export function ContentStudioCard({ project, catalog, onStart, onVideoPlay }: ContentStudioCardProps) {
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

  const langList = catalog?.languages?.length ? catalog.languages : FALLBACK_LANGUAGES;

  const sourceLangOptions = useMemo<PixelSelectOption[]>(
    () => [
      { value: "auto", label: "Auto-detect", badge: "AUTO", hint: "Detect spoken language" },
      ...langList.map((l) => ({
        value: l.code,
        label: l.name,
        badge: l.code === "od-IN" ? "OR-IN" : l.code.toUpperCase(),
        hint: l.code === defaultSrc && defaultSrc !== "auto" ? "From pipeline" : undefined,
      })),
    ],
    [langList, defaultSrc]
  );

  const targetLangOptions = useMemo<PixelSelectOption[]>(
    () =>
      langList.map((l) => ({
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
    [langList, defaultTgt]
  );

  const csStatus = project.cs_status || "";
  const isBusy = starting || csStatus === "processing";
  const pct = project.cs_progress_pct ?? 0;
  const est = project.cost_estimate;

  const handleRun = async () => {
    setStarting(true);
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
    } finally {
      setStarting(false);
    }
  };

  const formatMb = (mb: number | null | undefined) => {
    if (mb == null) return "—";
    return mb < 1 ? `${Math.max(0.1, mb).toFixed(1)} MB` : `${mb.toFixed(1)} MB`;
  };

  const optionsGrid = (
    <div className="space-y-2.5">
      <div className="grid grid-cols-2 gap-2.5">
        <div className="space-y-1">
          <label className="font-pixel block text-[8px] uppercase text-[#A6A9C8]">
            Source language
          </label>
          <PixelSelect
            size="sm"
            value={srcLang}
            options={sourceLangOptions}
            onChange={setSrcLang}
            ariaLabel="Content Studio source language"
            searchable
          />
        </div>
        <div className="space-y-1">
          <label className="font-pixel block text-[8px] uppercase text-[#A6A9C8]">
            Target language
          </label>
          <PixelSelect
            size="sm"
            value={tgtLang}
            options={targetLangOptions}
            onChange={setTgtLang}
            ariaLabel="Content Studio target language"
            align="right"
            searchable
          />
        </div>
        <div className="space-y-1">
          <label className="font-pixel block text-[8px] uppercase text-[#A6A9C8]">
            Number of speakers
          </label>
          <PixelSelect
            size="sm"
            value={numSpeakers}
            options={SPEAKER_COUNT_OPTIONS}
            onChange={setNumSpeakers}
            ariaLabel="Number of speakers"
          />
        </div>
        <div className="space-y-1">
          <label className="font-pixel block text-[8px] uppercase text-[#A6A9C8]">
            Translation style
          </label>
          <PixelSelect
            size="sm"
            value={register}
            options={REGISTER_OPTIONS}
            onChange={setRegister}
            ariaLabel="Translation style"
            align="right"
          />
        </div>
      </div>

      <div className="space-y-1">
        <label className="font-pixel block text-[8px] uppercase text-[#A6A9C8]">
          Voice
        </label>
        <PixelSelect
          size="sm"
          value={voiceChoice}
          options={VOICE_OPTIONS}
          onChange={setVoiceChoice}
          ariaLabel="Content Studio voice"
          searchable
        />
      </div>
    </div>
  );

  const modeSelector = (
    <div className="grid grid-cols-2 gap-2">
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
            Audio Only
            <span className="font-pixel rounded-[2px] border border-[#6FD39C]/70 bg-[#13262B] px-1 py-0.5 text-[7px] uppercase text-[#6FD39C]">
              FAST
            </span>
          </div>
          <div className="mt-0.5 text-[10px] text-[#A6A9C8]">
            ~{formatMb(est?.audio_est_mb)} · remuxed locally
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
            Full Video
            <span className="font-pixel rounded-[2px] border border-[#FFB053]/70 bg-[#3A2A12] px-1 py-0.5 text-[7px] uppercase text-[#FFB053]">
              SLOWER
            </span>
          </div>
          <div className="mt-0.5 text-[10px] text-[#A6A9C8]">
            {formatMb(est?.video_mb)} · takes more time
          </div>
        </div>
      </button>
    </div>
  );

  return (
    <div className="pixel-card space-y-3 overflow-visible p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2.5">
          <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-[4px] border-2 border-[#131313] bg-[#8196F8]">
            <Clapperboard className="h-4 w-4 text-[#131313]" />
          </div>
          <div>
            <div className="font-pixel text-[9px] uppercase text-[#FFB053]">
              6TH PRODUCT · OPT-IN BENCHMARK
            </div>
            <h4 className="text-xs font-bold text-[#FBFAFA]">
              Sarvam Content Studio Dubbing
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
                READY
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
              EST. COST · {est.billed_seconds}S BILLED (₹1 = 1 CREDIT)
            </span>
            <span className="font-pixel rounded-[3px] border border-[#FFB053] bg-[#3A2A12] px-1.5 py-0.5 text-[8px] uppercase text-[#FFB053]">
              Better quality · ~{est.multiplier.toFixed(1)}× more cost
              {est.promo_active ? ` (${est.multiplier_regular.toFixed(1)}× regular)` : ""}
            </span>
          </div>

          {est.promo_active && (
            <div className="flex flex-wrap items-center gap-1.5 rounded-[3px] border border-[#6FD39C]/70 bg-[#13262B] px-2 py-1 text-[10px] font-semibold text-[#6FD39C]">
              <span className="font-pixel rounded-[2px] border border-[#6FD39C] bg-[#0E0F26] px-1 py-0.5 text-[7px] uppercase">
                {est.promo_discount_pct}% OFF
              </span>
              <span>
                Limited-time discount: Content Studio starts at <strong>₹40/min</strong> until{" "}
                <strong>31 Dec 2026</strong> (will be ₹80/min later).
              </span>
            </div>
          )}

          <div className="grid grid-cols-2 gap-2 text-xs">
            <div className="rounded-[3px] border border-[#2A2D55] bg-[#181A3A] px-2.5 py-1.5">
              <div className="text-[10px] text-[#A6A9C8]">
                Content Studio ({est.promo_active ? "₹40/min promo" : "₹80/min"})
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
              <div className="text-[10px] text-[#A6A9C8]">DubSync 5-product est.</div>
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
            {est.breakdown.tts.toFixed(2)}. Starts at ₹40/min until 31 Dec 2026 (will be ₹80/min
            regular); Audio Only &amp; Video cost the same (<code>editor_flow=false</code>;{" "}
            <code>true</code> would be ₹{est.content_studio_editor_credits.toFixed(2)} regular). Excl.
            GST; <code>bulbul:v4-pro</code> Beta uses published <code>v4-flash</code> rate (₹2/1K
            chars).
          </div>
        </div>
      )}

      {csStatus === "" && (
        <div className="space-y-3">
          {modeSelector}
          {optionsGrid}

          {inputMode === "video" ? (
            <div className="flex items-start gap-2 rounded-[4px] border border-[#FFB053]/60 bg-[#3A2A12]/50 px-2.5 py-1.5 text-[11px] text-[#FFB053]">
              <Clock className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              <span>
                <strong>Video takes longer</strong> to upload and process on Content Studio than
                Audio Only, with the same credit cost. Use it when you want Sarvam&apos;s direct
                video export.
              </span>
            </div>
          ) : (
            <p className="text-[11px] leading-relaxed text-[#A6A9C8]">
              Uploads a compact AAC <code>.m4a</code> audio track only (much faster), then remuxes
              the dubbed audio back onto your original video locally with FFmpeg{" "}
              <code>-c:v copy</code> (0 extra credits).
            </p>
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
              Run {inputMode === "audio" ? "Audio Only" : "Full Video"}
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
            <div className="text-[10px] text-[#FFB053]">
              Video mode takes longer to upload &amp; export than Audio Only.
            </div>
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
          <div className="flex justify-end">
            <button
              type="button"
              disabled={isBusy}
              onClick={handleRun}
              className="pixel-btn-sec flex items-center gap-1.5 px-3 py-1 text-xs"
            >
              <RefreshCw className="h-3 w-3" />
              Retry ({inputMode === "audio" ? "Audio Only" : "Full Video"})
            </button>
          </div>
        </div>
      )}

      {csStatus === "completed" && project.cs_video_url && (
        <div className="space-y-2.5">
          <video
            src={project.cs_video_url}
            controls
            onPlay={onVideoPlay}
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
                {inputMode === "video"
                  ? "Video takes more time to upload & process."
                  : "Audio Only uploads faster & remuxes locally."}
              </span>
              <button
                type="button"
                disabled={isBusy}
                onClick={handleRun}
                className="flex shrink-0 items-center gap-1 text-[11px] font-semibold text-[#F1F1F7] hover:text-[#FFB053]"
              >
                <RefreshCw className="h-3 w-3" />
                Re-run ({inputMode === "audio" ? "Audio" : "Video"})
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
