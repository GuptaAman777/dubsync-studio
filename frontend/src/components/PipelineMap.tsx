import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { CheckCircle2, Circle, Loader2, MinusCircle } from "lucide-react";
import type { Project } from "../types";

export interface PipelineMapProps {
  project?: Project | null;
  sttModel: string;
  translateModel: string;
  emotionEngine: string;
  llmModel: string;
  ttsModel: string;
  overrideStageKey?: string | null;
  overrideStepLabel?: string | null;
  overridePct?: number | null;
  allDone?: boolean;
  exiting?: boolean;
  preserveBackgroundStems?: boolean;
  stemDevice?: "gpu" | "cpu";
  onCancelDub?: () => void;
  cancellingDub?: boolean;
  onSkipToStudio?: () => void;
}

type NodeStatus = "pending" | "active" | "done" | "skipped";

interface MapNodeDef {
  id: string;
  x: number;
  y: number;
  w: number;
  h: number;
  label: string;
  sub: string;
  badge: "LOCAL" | "API";
  tooltip: string;
  status: NodeStatus;
}

interface MapEdgeDef {
  id: string;
  d: string;
  status: NodeStatus;
  label?: string;
  lx?: number;
  ly?: number;
  dur?: number;
}

const STAGE_ORDER = [
  "Extracting",
  "Separating",
  "Transcribing",
  "Translating",
  "Scoring",
  "Localizing",
  "Dubbing",
  "Muxing",
] as const;

type StageKey = (typeof STAGE_ORDER)[number];

function resolveStageKey(stepText: string, pct: number): StageKey {
  const hit = STAGE_ORDER.find((k) => stepText.startsWith(k));
  if (hit) return hit;
  const idx = Math.min(STAGE_ORDER.length - 1, Math.floor((Math.max(0, pct) / 100) * STAGE_ORDER.length));
  return STAGE_ORDER[idx];
}

function parseSubProgress(stepText: string): { done: number; total: number; pct: number } | null {
  const m = stepText.match(/(\d+)\s*\/\s*(\d+)\s*\((\d+)%\)/);
  if (!m) return null;
  const done = Number(m[1]);
  const total = Number(m[2]);
  const pct = Math.max(0, Math.min(100, Number(m[3])));
  if (!Number.isFinite(total) || total <= 0) return null;
  return { done, total, pct };
}

function shortenTts(ttsModel: string): string {
  if (ttsModel === "bulbul:v4-pro") return "v4-pro";
  if (ttsModel === "bulbul:v4-flash") return "v4-flash";
  if (ttsModel === "bulbul:v3") return "bulbul:v3";
  return ttsModel;
}

function edgeStroke(status: NodeStatus): { color: string; dash: string; width: number; opacity: number } {
  switch (status) {
    case "done":
      return { color: "var(--ok)", dash: "", width: 1.75, opacity: 0.85 };
    case "active":
      return { color: "var(--or)", dash: "6 5", width: 2.2, opacity: 1 };
    case "skipped":
      return { color: "var(--mute)", dash: "3 5", width: 1.25, opacity: 0.35 };
    default:
      return { color: "var(--mute)", dash: "4 5", width: 1.35, opacity: 0.42 };
  }
}

function EdgeLabel({
  x,
  y,
  text,
  tone,
}: {
  x: number;
  y: number;
  text: string;
  tone: NodeStatus;
}) {
  const textRef = useRef<SVGTextElement | null>(null);
  const padX = 7;
  const fallbackW = Math.max(32, Math.ceil(text.length * 6.4) + padX * 2);
  const [measuredW, setMeasuredW] = useState<number>(fallbackW);

  useLayoutEffect(() => {
    let cancelled = false;
    const measure = () => {
      if (cancelled || !textRef.current) return;
      try {
        const len = textRef.current.getComputedTextLength();
        if (Number.isFinite(len) && len > 0) {
          setMeasuredW(Math.max(32, Math.ceil(len) + padX * 2));
        }
      } catch {
        setMeasuredW(fallbackW);
      }
    };
    measure();
    if (typeof document !== "undefined" && document.fonts?.ready) {
      document.fonts.ready.then(measure).catch(() => {});
    }
    return () => {
      cancelled = true;
    };
  }, [text, fallbackW]);

  const w = measuredW;
  const h = 18;
  const textFill =
    tone === "active"
      ? "var(--am)"
      : tone === "done"
      ? "var(--ok)"
      : tone === "skipped"
      ? "var(--mute)"
      : "var(--ink-2)";
  const stroke =
    tone === "active"
      ? "rgba(233,108,47,0.48)"
      : tone === "done"
      ? "rgba(var(--ok-rgb) / 0.42)"
      : "var(--pipe-pill-stroke)";
  return (
    <g transform={`translate(${x - w / 2}, ${y - h / 2})`}>
      <rect width={w} height={h} rx={h / 2} fill="var(--pipe-pill-bg)" stroke={stroke} strokeWidth={1} />
      <text
        ref={textRef}
        x={w / 2}
        y={h / 2}
        textAnchor="middle"
        dominantBaseline="central"
        fill={textFill}
        fontSize="10"
        fontFamily="JetBrains Mono, ui-monospace, SFMono-Regular, monospace"
      >
        {text}
      </text>
    </g>
  );
}

function NodeStatusIconHtml({ state }: { state: NodeStatus }) {
  if (state === "done") return <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-sig-ok-ink" />;
  if (state === "active") return <Loader2 className="h-3.5 w-3.5 shrink-0 text-sig-am-ink motion-safe:animate-spin" />;
  if (state === "skipped") return <MinusCircle className="h-3.5 w-3.5 shrink-0 text-mute" />;
  return <Circle className="h-3.5 w-3.5 shrink-0 text-mute/45" />;
}

export function PipelineMap({
  project,
  sttModel,
  translateModel,
  emotionEngine,
  llmModel,
  ttsModel,
  overrideStageKey = null,
  overrideStepLabel = null,
  overridePct = null,
  allDone = false,
  exiting = false,
  preserveBackgroundStems,
  stemDevice,
  onCancelDub,
  cancellingDub = false,
  onSkipToStudio,
}: PipelineMapProps) {
  const isCompleted = allDone || (overrideStageKey === null && project?.status === "completed");
  const isProcessing = !isCompleted && (overrideStageKey !== null || project?.status === "processing");
  const [prefersReducedMotion, setPrefersReducedMotion] = useState(() =>
    typeof window !== "undefined" && typeof window.matchMedia === "function"
      ? window.matchMedia("(prefers-reduced-motion: reduce)").matches
      : false
  );
  useEffect(() => {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") return;
    const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
    const onChange = () => setPrefersReducedMotion(mq.matches);
    mq.addEventListener("change", onChange);
    return () => mq.removeEventListener("change", onChange);
  }, []);
  const [elapsedSec, setElapsedSec] = useState(0);
  const startTimeRef = useRef<number>(Date.now());

  useEffect(() => {
    if (!isProcessing) {
      setElapsedSec(0);
      return;
    }
    const createdMs = project?.created_at ? Date.parse(project.created_at) : NaN;
    const fallbackStart =
      Number.isFinite(createdMs) && createdMs > 0 && Date.now() - createdMs < 3600_000
        ? createdMs
        : Date.now();
    startTimeRef.current = fallbackStart;
    setElapsedSec(Math.max(0, Math.floor((Date.now() - startTimeRef.current) / 1000)));
    const id = window.setInterval(() => {
      setElapsedSec(Math.max(0, Math.floor((Date.now() - startTimeRef.current) / 1000)));
    }, 1000);
    return () => window.clearInterval(id);
  }, [isProcessing, project?.id, project?.created_at]);

  const elapsedLabel = `${Math.floor(elapsedSec / 60)}:${String(elapsedSec % 60).padStart(2, "0")}`;
  const pct = isCompleted
    ? 100
    : Math.max(0, Math.min(100, overridePct ?? project?.progress_pct ?? 0));
  const effectiveStepLabel = overrideStepLabel || overrideStageKey || project?.progress_step || "";
  const curStage = resolveStageKey(effectiveStepLabel, pct);
  const subProgress = isProcessing ? parseSubProgress(effectiveStepLabel) : null;
  const curIdx = STAGE_ORDER.indexOf(curStage);

  const hasTranslate = translateModel !== "sarvam-105b";
  const hasPrismStage = emotionEngine === "sarvam-prism" || emotionEngine === "local_dsp";

  const stOf = (key: StageKey, enabled = true): NodeStatus => {
    if (!enabled) return "skipped";
    if (isCompleted) return "done";
    const idx = STAGE_ORDER.indexOf(key);
    if (idx < curIdx) return "done";
    if (isProcessing && idx === curIdx) return "active";
    return "pending";
  };

  const extractSt = stOf("Extracting");
  const sttSt = stOf("Transcribing");
  // Built-in local prosody DSP runs during the transcribe/analyze pass
  const prosodySt: NodeStatus = sttSt;
  const transSt = stOf("Translating", hasTranslate);
  const prismSt = stOf("Scoring", hasPrismStage);
  const llmSt = stOf("Localizing");
  const ttsSt = stOf("Dubbing");
  const muxSt = stOf("Muxing");

  const stemPreservationOn = Boolean(
    preserveBackgroundStems ?? project?.mix_qa?.preserve_background_stems
  );
  const resolvedStemDevice: "gpu" | "cpu" =
    (stemDevice || project?.mix_qa?.stem_device_used || "cpu") === "gpu" ? "gpu" : "cpu";
  const usesOriginalBed = Boolean(
    stemPreservationOn ||
      (project?.mix_qa?.advanced_filters &&
        ((project?.original_duck_volume ?? 0) > 0.001 || (project?.mix_qa?.eq_match_strength ?? 0) > 0.01))
  );
  const bedReady = isCompleted || curIdx > STAGE_ORDER.indexOf("Separating");
  const sepSt = stOf("Separating", stemPreservationOn);
  const bedSt: NodeStatus = !usesOriginalBed
    ? "skipped"
    : isCompleted
    ? "done"
    : curStage === "Separating" || muxSt === "active"
    ? "active"
    : bedReady
    ? "done"
    : "pending";

  const bedNode: MapNodeDef = {
    id: "bed",
    x: stemPreservationOn ? 18 : 344,
    y: stemPreservationOn ? 236 : 242,
    w: stemPreservationOn ? 138 : 164,
    h: stemPreservationOn ? 56 : 50,
    label: stemPreservationOn ? "MDX-Net Stems" : "Original Bed",
    sub: stemPreservationOn
      ? `vocals + bg · ${resolvedStemDevice.toUpperCase()}`
      : usesOriginalBed
      ? "EQ-notch · ducking"
      : "Not enabled",
    badge: "LOCAL",
    tooltip: stemPreservationOn
      ? `Splits original audio via UVR-MDX-NET-Inst_HQ_3.onnx (${resolvedStemDevice.toUpperCase()}) into vocals.wav (16 kHz → Saaras STT & Prosody DSP) and background.wav (−4.5 dB ducked → Master).`
      : usesOriginalBed
      ? "Original audio bed dynamically ducked beneath the dubbed voice."
      : "Not enabled — turn on Preserve Original Background above to separate music & SFX via MDX-Net (0 credits).",
    status: bedSt,
  };

  const extractNode: MapNodeDef = {
    id: "extract",
    x: 18,
    y: 96,
    w: 122,
    h: 58,
    label: "FFmpeg",
    sub: "Extract WAV",
    badge: "LOCAL",
    tooltip: "Extracts 16 kHz mono STT track + stereo original WAV (0 credits).",
    status: extractSt,
  };

  const nodes: MapNodeDef[] = [
    extractNode,
    ...(stemPreservationOn ? [bedNode] : []),
    {
      id: "stt",
      x: 204,
      y: 26,
      w: 132,
      h: 58,
      label: "Saaras STT",
      sub: sttModel,
      badge: "API",
      tooltip: stemPreservationOn
        ? `Sarvam ${sttModel} speech-to-text on separated vocals_16k.wav (falls back to raw WAV if stems fail).`
        : `Sarvam ${sttModel} speech-to-text with word-level timestamps & silence chunking.`,
      status: sttSt,
    },
    {
      id: "translate",
      x: 376,
      y: 26,
      w: 132,
      h: 58,
      label: "Translate",
      sub: hasTranslate ? translateModel : "LLM direct",
      badge: "API",
      tooltip: hasTranslate
        ? `Drafts style-mapped translation via ${translateModel}.`
        : "Skipped — Sarvam 105B translates directly.",
      status: transSt,
    },
    {
      id: "prosody",
      x: 204,
      y: 136,
      w: 132,
      h: 58,
      label: "Prosody DSP",
      sub: stemPreservationOn ? "vocals cues" : "local audio cues",
      badge: "LOCAL",
      tooltip: stemPreservationOn
        ? "Zero-credit local DSP pitch/loudness/pause cues extracted from clean separated vocals."
        : "Zero-credit local DSP extraction for pitch, loudness, pace & pauses.",
      status: prosodySt,
    },
    {
      id: "prism",
      x: 376,
      y: 136,
      w: 132,
      h: 58,
      label: emotionEngine === "local_dsp" ? "Local DSP" : "Sarvam Prism",
      sub:
        emotionEngine === "sarvam-prism"
          ? "emotion · sound"
          : emotionEngine === "local_dsp"
          ? "0-credit fallback"
          : "LLM tags",
      badge: emotionEngine === "local_dsp" ? "LOCAL" : "API",
      tooltip: "Scores per-segment emotion, intensity & sound cues before synthesis.",
      status: prismSt,
    },
    {
      id: "llm",
      x: 548,
      y: 81,
      w: 132,
      h: 58,
      label: "Sarvam 105B",
      sub: llmModel,
      badge: "API",
      tooltip: "Duration-aware cultural localization and pacing polish.",
      status: llmSt,
    },
    {
      id: "tts",
      x: 720,
      y: 81,
      w: 146,
      h: 58,
      label: "Bulbul TTS",
      sub: shortenTts(ttsModel),
      badge: "API",
      tooltip: `Synthesizes expressive ${ttsModel} audio with pace, pitch & inline tags.`,
      status: ttsSt,
    },
    ...(!stemPreservationOn ? [bedNode] : []),
    {
      id: "master",
      x: 556,
      y: 240,
      w: 158,
      h: 54,
      label: "Clean Voice",
      sub: "0 filters · raw WAV",
      badge: "LOCAL",
      tooltip: "Exact unmodified Bulbul audio by default (optional DSP filters live under Advanced Settings).",
      status: muxSt,
    },
    {
      id: "mux",
      x: 752,
      y: 240,
      w: 114,
      h: 54,
      label: "Mux MP4",
      sub: "-c:v copy",
      badge: "LOCAL",
      tooltip: "Lossless video stream copy + AAC audio mux + synced .srt export.",
      status: muxSt,
    },
  ];

  const edgeBetween = (src: NodeStatus, dst: NodeStatus, activeOverride?: boolean): NodeStatus => {
    if (src === "skipped" || dst === "skipped") return "skipped";
    if (isCompleted) return "done";
    if (activeOverride) return "active";
    if (dst === "active") return "active";
    if (src === "done" && dst === "done") return "done";
    return "pending";
  };

  const edges: MapEdgeDef[] = [
    ...(stemPreservationOn
      ? [
          {
            id: "e-ext-bed",
            d: "M 79 154 L 79 236",
            status: edgeBetween(extractSt, sepSt),
            label: "stereo WAV",
            lx: 79,
            ly: 188,
            dur: 1.0,
          },
          {
            id: "e-bed-stt",
            d: "M 156 248 C 174 248, 174 55, 204 55",
            status: edgeBetween(sepSt, sttSt),
            label: "vocals 16k",
            lx: 170,
            ly: 215,
            dur: 1.35,
          },
          {
            id: "e-bed-prosody",
            d: "M 156 248 C 174 248, 174 165, 204 165",
            status: edgeBetween(sepSt, prosodySt),
            dur: 1.15,
          },
        ]
      : [
          {
            id: "e-ext-stt",
            d: "M 140 112 C 168 112, 174 55, 204 55",
            status: edgeBetween(extractSt, sttSt),
            label: "16k WAV",
            lx: 168,
            ly: 46,
            dur: 1.0,
          },
          {
            id: "e-ext-prosody",
            d: "M 140 138 C 168 138, 174 165, 204 165",
            status: edgeBetween(extractSt, prosodySt),
            dur: 1.05,
          },
          {
            id: "e-ext-bed",
            d: "M 79 154 C 79 267, 204 267, 344 267",
            status: edgeBetween(extractSt, bedSt, bedSt === "active"),
            label: usesOriginalBed ? "original audio bed" : "not enabled",
            lx: 210,
            ly: 267,
            dur: 1.8,
          },
        ]),
    {
      id: "e-stt-trans",
      d: "M 336 55 L 376 55",
      status: edgeBetween(sttSt, transSt),
      label: "text",
      lx: 356,
      ly: 14,
      dur: 0.85,
    },
    {
      id: "e-prosody-prism",
      d: "M 336 165 L 376 165",
      status: edgeBetween(prosodySt, prismSt),
      label: "cues",
      lx: 356,
      ly: 124,
      dur: 0.85,
    },
    ...(hasTranslate && hasPrismStage
      ? [
          {
            id: "e-trans-prism",
            d: "M 442 84 L 442 136",
            status: edgeBetween(transSt, prismSt),
            label: "draft",
            lx: 472,
            ly: 110,
            dur: 0.9,
          },
        ]
      : []),
    hasTranslate
      ? {
          id: "e-trans-llm",
          d: "M 508 55 C 528 55, 526 99, 548 99",
          status: edgeBetween(transSt, llmSt),
          dur: 0.95,
        }
      : {
          id: "e-stt-llm",
          d: "M 336 55 C 430 55, 466 99, 548 99",
          status: edgeBetween(sttSt, llmSt),
          dur: 1.3,
        },
    {
      id: "e-prism-llm",
      d: "M 508 156 C 528 156, 526 120, 548 120",
      status: edgeBetween(prismSt, llmSt),
      dur: 0.95,
    },
    {
      id: "e-prism-tts",
      d: "M 508 178 C 598 196, 672 176, 740 139",
      status: edgeBetween(prismSt, ttsSt),
      label: "tags · pace · pitch",
      lx: 604,
      ly: 186,
      dur: 1.45,
    },
    {
      id: "e-llm-tts",
      d: "M 680 110 L 720 110",
      status: edgeBetween(llmSt, ttsSt),
      label: "script",
      lx: 700,
      ly: 63,
      dur: 0.85,
    },
    {
      id: "e-tts-master",
      d: "M 793 139 C 793 206, 635 186, 635 240",
      status: edgeBetween(ttsSt, muxSt),
      label: "TTS WAV",
      lx: 762,
      ly: 192,
      dur: 1.25,
    },
    stemPreservationOn
      ? {
          id: "e-bed-master",
          d: "M 156 268 L 556 268",
          status: edgeBetween(sepSt, muxSt),
          label: "bg stem",
          lx: 368,
          ly: 268,
          dur: 1.55,
        }
      : {
          id: "e-bed-master",
          d: "M 508 267 L 556 267",
          status: edgeBetween(bedSt, muxSt),
          dur: 0.95,
        },
    {
      id: "e-master-mux",
      d: "M 714 267 L 752 267",
      status: muxSt,
      dur: 0.85,
    },
  ];

  const activeStageOrder = STAGE_ORDER.filter(
    (k) =>
      (k !== "Separating" || stemPreservationOn) &&
      (k !== "Translating" || hasTranslate) &&
      (k !== "Scoring" || hasPrismStage)
  );
  const activeStepIdx = activeStageOrder.indexOf(curStage);
  const stepNum = Math.min(
    activeStageOrder.length,
    Math.max(1, activeStepIdx >= 0 ? activeStepIdx + 1 : 1)
  );

  return (
    <section
      aria-label="Live dubbing pipeline"
      className={`studio-card overflow-hidden ${
        exiting ? "pipe-screen-exit" : "pipe-studio-enter"
      }`}
    >
      {/* Top Telemetry Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 sm:px-5">
        <div className="flex min-w-0 items-center gap-2.5">
          {isCompleted ? (
            <CheckCircle2 className="h-4 w-4 shrink-0 text-sig-ok-ink" />
          ) : (
            <Loader2 className="h-4 w-4 shrink-0 text-sig-or-ink motion-safe:animate-spin" />
          )}
          <span className="truncate text-sm font-semibold text-ink">
            {isCompleted
              ? "Ready — opening studio..."
              : overrideStepLabel || project?.progress_step || "Processing..."}
          </span>
          {!isCompleted && (
            <span className="font-mono-num hidden rounded-md bg-hair/[0.06] px-2 py-0.5 text-[11px] text-mute sm:inline-block">
              Step {stepNum} of {activeStageOrder.length}
            </span>
          )}
          {isProcessing && (
            <span className="font-mono-num shrink-0 rounded-md bg-hair/[0.05] px-2 py-0.5 text-[11px] text-ink-2" title="Elapsed time in active view">
              {elapsedLabel}
            </span>
          )}
        </div>
        <div className="flex items-center gap-4">
          <div className="hidden items-center gap-3 text-[11px] text-mute md:flex">
            <span className="inline-flex items-center gap-1.5">
              <span className="h-2 w-2 rounded-full bg-sig-ok" />
              Local · 0 cr
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="h-2 w-2 rounded-full bg-sig-ind" />
              Sarvam API
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="h-2 w-2 rounded-full bg-sig-or" />
              Active
            </span>
          </div>
          <span
            className={`font-mono-num text-sm font-semibold ${
              isCompleted ? "text-sig-ok-ink" : "text-sig-am-ink"
            }`}
          >
            {Math.round(pct)}%
          </span>
          {isCompleted && onSkipToStudio && (
            <button
              type="button"
              onClick={onSkipToStudio}
              className="studio-btn studio-btn-primary h-7 px-3 text-xs"
            >
              Open studio
            </button>
          )}
          {isProcessing && onCancelDub && (
            <button
              type="button"
              disabled={cancellingDub}
              onClick={onCancelDub}
              className="studio-btn studio-btn-ghost h-7 border-sig-no/45 px-3 text-xs text-sig-no-ink hover:bg-sig-no/10 disabled:opacity-50"
            >
              {cancellingDub ? "Cancelling…" : "Cancel Dub"}
            </button>
          )}
        </div>
      </div>

      {/* Smooth Rounded Gradient Progress Bar */}
      <div className="px-4 pb-3 sm:px-5">
        <div className="h-1.5 w-full overflow-hidden rounded-full bg-hair/[0.08]">
          <div
            className={`h-full origin-left rounded-full transition-transform duration-300 ease-out rtl:origin-right ${
              isCompleted
                ? "bg-sig-ok"
                : "bg-gradient-to-r from-sig-or to-sig-am"
            }`}
            style={{ transform: `scaleX(${Math.min(1, Math.max(0, pct / 100))})` }}
          />
        </div>
      </div>

      {/* Desktop Workflow Canvas (>= 768px) */}
      <div className="hidden overflow-x-auto border-t border-hair/[0.08] bg-canvas px-3 py-3 md:block">
        <svg
          viewBox="0 0 886 312"
          className="block h-auto w-full min-w-[820px] select-none"
          role="img"
          aria-label="Live DubSync Studio pipeline architecture map"
        >
          <defs>
            <pattern id="pipeGridDots" width="18" height="18" patternUnits="userSpaceOnUse">
              <circle cx="1.5" cy="1.5" r="0.85" fill="var(--pipe-dot)" />
            </pattern>
            <filter id="pipeGlow" x="-40%" y="-40%" width="180%" height="180%">
              <feGaussianBlur stdDeviation="2.4" result="blur" />
              <feMerge>
                <feMergeNode in="blur" />
                <feMergeNode in="SourceGraphic" />
              </feMerge>
            </filter>
            <marker
              id="arrowDone"
              viewBox="0 0 10 10"
              refX="8"
              refY="5"
              markerWidth="5.5"
              markerHeight="5.5"
              orient="auto-start-reverse"
            >
              <path d="M 0 1.5 L 8.5 5 L 0 8.5 z" fill="var(--ok)" />
            </marker>
            <marker
              id="arrowActive"
              viewBox="0 0 10 10"
              refX="8"
              refY="5"
              markerWidth="5.5"
              markerHeight="5.5"
              orient="auto-start-reverse"
            >
              <path d="M 0 1.5 L 8.5 5 L 0 8.5 z" fill="var(--or)" />
            </marker>
            <marker
              id="arrowIdle"
              viewBox="0 0 10 10"
              refX="8"
              refY="5"
              markerWidth="5.5"
              markerHeight="5.5"
              orient="auto-start-reverse"
            >
              <path d="M 0 1.5 L 8.5 5 L 0 8.5 z" fill="var(--pipe-edge-arrow)" />
            </marker>
          </defs>

          <rect x="0" y="0" width="884" height="310" fill="url(#pipeGridDots)" rx="6" />

          {/* Clean Figtree lane captions */}
          <text x="204" y="16" fill="var(--pipe-label)" fontSize="11" fontWeight="600" letterSpacing="0.9" fontFamily="Figtree, system-ui, sans-serif">
            TEXT &amp; SCRIPT
          </text>
          <text x="204" y="126" fill="var(--pipe-label)" fontSize="11" fontWeight="600" letterSpacing="0.9" fontFamily="Figtree, system-ui, sans-serif">
            ACOUSTIC &amp; EMOTION
          </text>
          <text x={stemPreservationOn ? 556 : 344} y="232" fill="var(--pipe-label)" fontSize="11" fontWeight="600" letterSpacing="0.9" fontFamily="Figtree, system-ui, sans-serif">
            {stemPreservationOn ? "MASTERING & MUX" : "AUDIO BED & MASTERING"}
          </text>

          {/* Animated Connectors + Pill Edge Labels */}
          {edges.map((e) => {
            const st = edgeStroke(e.status);
            const markerId =
              e.status === "done"
                ? "url(#arrowDone)"
                : e.status === "active"
                ? "url(#arrowActive)"
                : "url(#arrowIdle)";
            const showPacket = e.status === "active" || e.status === "done";
            const packetDur = e.status === "active" ? (e.dur ?? 0.95) : 2.6;
            const packetColor = e.status === "active" ? "var(--am)" : "var(--ok)";

            return (
              <g key={e.id}>
                {e.status === "active" && (
                  <path
                    d={e.d}
                    fill="none"
                    stroke="var(--or)"
                    strokeWidth="5"
                    opacity="0.18"
                    strokeLinecap="round"
                  />
                )}
                <path
                  d={e.d}
                  fill="none"
                  stroke={st.color}
                  strokeWidth={st.width}
                  strokeDasharray={st.dash || undefined}
                  opacity={st.opacity}
                  strokeLinecap="round"
                  markerEnd={markerId}
                  className={e.status === "active" ? "pipe-edge-flow" : undefined}
                />
                {showPacket && !prefersReducedMotion && (
                  <g filter="url(#pipeGlow)">
                    <circle r={e.status === "active" ? 3.8 : 2.4} fill={packetColor}>
                      <animateMotion dur={`${packetDur}s`} repeatCount="indefinite" path={e.d} />
                    </circle>
                    {e.status === "active" && (
                      <circle r="1.6" fill="var(--pipe-spark)">
                        <animateMotion dur={`${packetDur}s`} repeatCount="indefinite" path={e.d} />
                      </circle>
                    )}
                  </g>
                )}
              </g>
            );
          })}

          {/* Sleek Workflow Stage Nodes */}
          {nodes.map((n) => {
            const isDone = n.status === "done";
            const isAct = n.status === "active";
            const isSkip = n.status === "skipped";
            const border = isDone
              ? "rgba(var(--ok-rgb) / 0.48)"
              : isAct
              ? "rgba(233,108,47,0.88)"
              : isSkip
              ? "var(--pipe-edge-idle)"
              : "var(--pipe-edge-idle-dim)";
            const bg = isDone
              ? "var(--pipe-node-stems)"
              : isAct
              ? "var(--pipe-node-cs)"
              : isSkip
              ? "var(--bg)"
              : "var(--surface-1)";
            const badgeBg = isSkip
              ? "var(--pipe-node-neutral)"
              : n.badge === "API"
              ? "var(--pipe-node-ind)"
              : "var(--pipe-node-ok)";
            const badgeFg = isSkip
              ? "var(--mute)"
              : n.badge === "API"
              ? "var(--ind2)"
              : "var(--ok)";

            const showNodePct =
              isAct &&
              subProgress !== null &&
              ((n.id === "stt" && curStage === "Transcribing") ||
                (n.id === "prism" && curStage === "Scoring") ||
                (n.id === "tts" && curStage === "Dubbing"));

            return (
              <g key={n.id} opacity={isSkip ? 0.62 : 1} role="img" aria-label={n.tooltip}>
                <title>{n.tooltip}</title>
                {isAct && (
                  <rect
                    x={n.x - 2}
                    y={n.y - 2}
                    width={n.w + 4}
                    height={n.h + 4}
                    rx="11"
                    fill="none"
                    stroke="var(--or)"
                    strokeWidth="3"
                    opacity="0.22"
                    className="pipe-node-active"
                  />
                )}
                <rect
                  x={n.x}
                  y={n.y}
                  width={n.w}
                  height={n.h}
                  rx="9"
                  fill={bg}
                  stroke={border}
                  strokeWidth={isAct ? 1.5 : 1}
                  strokeDasharray={isSkip ? "4 3" : undefined}
                />
                <rect
                  x={n.x + 8}
                  y={n.y + 6.5}
                  width={n.badge === "API" ? 32 : 44}
                  height={14}
                  rx="4"
                  fill={badgeBg}
                />
                <text
                  x={n.x + 8 + (n.badge === "API" ? 16 : 22)}
                  y={n.y + 16.5}
                  textAnchor="middle"
                  fill={badgeFg}
                  fontSize="10"
                  fontWeight="600"
                  fontFamily="JetBrains Mono, ui-monospace, monospace"
                >
                  {n.badge}
                </text>

                {isDone ? (
                  <g transform={`translate(${n.x + n.w - 17}, ${n.y + 7})`}>
                    <circle cx="5.5" cy="6" r="5.5" fill="rgba(var(--ok-rgb) / 0.18)" stroke="var(--ok)" strokeWidth="1" />
                    <path
                      d="M 3.2 6 L 4.8 7.6 L 7.9 4.3"
                      fill="none"
                      stroke="var(--ok)"
                      strokeWidth="1.4"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    />
                  </g>
                ) : isSkip ? (
                  <g transform={`translate(${n.x + n.w - 17}, ${n.y + 7})`}>
                    <circle cx="5.5" cy="6" r="5.5" fill="none" stroke="var(--mute)" strokeWidth="1" />
                    <line x1="3.1" y1="6" x2="7.9" y2="6" stroke="var(--mute)" strokeWidth="1.3" strokeLinecap="round" />
                  </g>
                ) : showNodePct && subProgress ? (
                  <g>
                    <rect
                      x={n.x + n.w - 42}
                      y={n.y + 6.5}
                      width="34"
                      height="14"
                      rx="4"
                      fill="rgba(233,108,47,0.16)"
                      stroke="rgba(var(--am-rgb) / 0.5)"
                      strokeWidth="0.9"
                    />
                    <text
                      x={n.x + n.w - 25}
                      y={n.y + 16.5}
                      textAnchor="middle"
                      fill="var(--am)"
                      fontSize="10"
                      fontWeight="600"
                      fontFamily="JetBrains Mono, ui-monospace, monospace"
                    >
                      {subProgress.pct}%
                    </text>
                  </g>
                ) : isAct ? (
                  <circle
                    cx={n.x + n.w - 12}
                    cy={n.y + 13}
                    r="3.8"
                    fill="var(--am)"
                    filter="url(#pipeGlow)"
                  >
                    {!prefersReducedMotion && (
                      <animate attributeName="r" values="2.8;4.4;2.8" dur="1s" repeatCount="indefinite" />
                    )}
                  </circle>
                ) : (
                  <circle
                    cx={n.x + n.w - 12}
                    cy={n.y + 13}
                    r="4.2"
                    fill="none"
                    stroke="var(--pipe-edge-arrow)"
                    strokeWidth="1.1"
                  />
                )}

                <text
                  x={n.x + n.w / 2}
                  y={n.y + n.h * 0.59}
                  textAnchor="middle"
                  fill={isSkip ? "var(--mute)" : "var(--ink)"}
                  fontSize="11.5"
                  fontWeight="600"
                  fontFamily="Figtree, system-ui, sans-serif"
                >
                  {n.label}
                </text>

                <text
                  x={n.x + n.w / 2}
                  y={n.y + n.h - (showNodePct ? 11.5 : 8.5)}
                  textAnchor="middle"
                  fill={isAct ? "var(--am)" : isDone ? "var(--ok)" : "var(--mute)"}
                  fontSize="10"
                  fontFamily="JetBrains Mono, ui-monospace, monospace"
                >
                  {showNodePct && subProgress ? `${subProgress.done}/${subProgress.total} · ${n.sub}` : n.sub}
                </text>

                {showNodePct && subProgress && (
                  <g>
                    <rect
                      x={n.x + 8}
                      y={n.y + n.h - 6}
                      width={n.w - 16}
                      height="3"
                      rx="1.5"
                      fill="var(--pipe-bar-track)"
                    />
                    <rect
                      x={n.x + 8}
                      y={n.y + n.h - 6}
                      width={Math.max(4, ((n.w - 16) * subProgress.pct) / 100)}
                      height="3"
                      rx="1.5"
                      fill="var(--or)"
                    />
                  </g>
                )}
              </g>
            );
          })}

          {/* Render edge pills above nodes so borders never clip a label */}
          <g className="pointer-events-none">
            {edges.map((e) =>
              e.label && e.lx != null && e.ly != null ? (
                <EdgeLabel key={`lbl-${e.id}`} x={e.lx} y={e.ly} text={e.label} tone={e.status} />
              ) : null
            )}
          </g>
        </svg>
      </div>

      {/* Mobile Vertical Stepper (< 768px) */}
      <ol className="divide-y divide-hair/[0.06] border-t border-hair/[0.08] bg-panel md:hidden">
        {nodes.map((n) => {
          const showPct =
            n.status === "active" &&
            subProgress !== null &&
            ((n.id === "stt" && curStage === "Transcribing") ||
              (n.id === "prism" && curStage === "Scoring") ||
              (n.id === "tts" && curStage === "Dubbing"));
          return (
            <li
              key={n.id}
              className={`flex items-center justify-between gap-3 px-4 py-2.5 ${
                n.status === "skipped" ? "opacity-55" : ""
              }`}
            >
              <div className="flex min-w-0 items-center gap-2.5">
                <NodeStatusIconHtml state={n.status} />
                <div className="min-w-0">
                  <p className="truncate text-xs font-semibold text-ink">{n.label}</p>
                  <p className="font-mono-num truncate text-xs text-mute">{n.sub}</p>
                </div>
              </div>
              <span className="font-mono-num shrink-0 rounded bg-hair/[0.06] px-1.5 py-0.5 text-[11px] font-medium uppercase text-mute">
                {showPct && subProgress
                  ? `${subProgress.pct}%`
                  : n.status === "skipped"
                  ? "SKIP"
                  : n.badge}
              </span>
            </li>
          );
        })}
      </ol>
    </section>
  );
}
