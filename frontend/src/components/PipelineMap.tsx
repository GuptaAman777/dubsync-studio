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
      return { color: "#6FD39C", dash: "", width: 2.2, opacity: 0.9 };
    case "active":
      return { color: "#E96C2F", dash: "7 6", width: 2.8, opacity: 1 };
    case "skipped":
      return { color: "#2A2D55", dash: "3 6", width: 1.5, opacity: 0.45 };
    default:
      return { color: "#393E74", dash: "4 5", width: 1.8, opacity: 0.65 };
  }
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
}: PipelineMapProps) {
  const isCompleted = allDone || (overrideStageKey === null && project?.status === "completed");
  const isProcessing = !isCompleted && (overrideStageKey !== null || project?.status === "processing");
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

  const bedReady = isCompleted || curIdx > 0;
  const bedSt: NodeStatus = isCompleted
    ? "done"
    : muxSt === "active"
    ? "active"
    : bedReady
    ? "done"
    : "pending";

  const nodes: MapNodeDef[] = [
    {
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
    },
    {
      id: "stt",
      x: 204,
      y: 26,
      w: 132,
      h: 58,
      label: "Saaras STT",
      sub: sttModel,
      badge: "API",
      tooltip: `Sarvam ${sttModel} speech-to-text with word-level timestamps & silence chunking.`,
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
      sub: "local audio cues",
      badge: "LOCAL",
      tooltip: "Zero-credit local DSP extraction for pitch, loudness, pace & pauses.",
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
    {
      id: "bed",
      x: 344,
      y: 242,
      w: 164,
      h: 50,
      label: "Original Bed",
      sub: "EQ-notch · ducking",
      badge: "LOCAL",
      tooltip: "Original audio bed held ready for dynamic ducking beneath the dubbed voice.",
      status: bedSt,
    },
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
      label: "original audio bed",
      lx: 204,
      ly: 256,
      dur: 1.8,
    },
    {
      id: "e-stt-trans",
      d: "M 336 55 L 376 55",
      status: edgeBetween(sttSt, transSt),
      label: "text",
      lx: 356,
      ly: 46,
      dur: 0.85,
    },
    {
      id: "e-prosody-prism",
      d: "M 336 165 L 376 165",
      status: edgeBetween(prosodySt, prismSt),
      label: "cues",
      lx: 356,
      ly: 156,
      dur: 0.85,
    },
    ...(hasTranslate && hasPrismStage
      ? [
          {
            id: "e-trans-prism",
            d: "M 442 84 L 442 136",
            status: edgeBetween(transSt, prismSt),
            label: "draft",
            lx: 461,
            ly: 112,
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
      lx: 626,
      ly: 194,
      dur: 1.45,
    },
    {
      id: "e-llm-tts",
      d: "M 680 110 L 720 110",
      status: edgeBetween(llmSt, ttsSt),
      label: "script",
      lx: 700,
      ly: 101,
      dur: 0.85,
    },
    {
      id: "e-tts-master",
      d: "M 793 139 C 793 206, 635 186, 635 240",
      status: edgeBetween(ttsSt, muxSt),
      label: "TTS WAV",
      lx: 734,
      ly: 198,
      dur: 1.25,
    },
    {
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

  return (
    <div
      className={`pixel-card-beta overflow-hidden p-4 sm:p-6 ${
        exiting ? "pipe-screen-exit" : "pipe-studio-enter"
      }`}
    >
      {/* Top Telemetry Bar */}
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2 text-xs">
        <div className="flex min-w-0 items-center gap-2">
          <span
            className={`inline-block h-2.5 w-2.5 shrink-0 rounded-full ${
              isCompleted
                ? "bg-[#6FD39C] shadow-[0_0_8px_#6FD39C]"
                : "animate-pulse bg-[#E96C2F] shadow-[0_0_8px_#E96C2F]"
            }`}
          />
          <span className="truncate font-semibold text-[#F1F1F7]">
            {isCompleted
              ? "Ready — opening studio..."
              : overrideStepLabel || project?.progress_step || "Processing..."}
          </span>
        </div>
        <div className="flex items-center gap-3">
          <div className="hidden items-center gap-2.5 text-[10px] text-[#A6A9C8] sm:flex">
            <span className="inline-flex items-center gap-1">
              <span className="inline-block h-2 w-2 rounded-[1px] bg-[#6FD39C]" />
              Local · 0 cr
            </span>
            <span className="inline-flex items-center gap-1">
              <span className="inline-block h-2 w-2 rounded-[1px] bg-[#8196F8]" />
              Sarvam API
            </span>
            <span className="inline-flex items-center gap-1">
              <span className="inline-block h-2 w-2 rounded-full bg-[#E96C2F]" />
              Active Flow
            </span>
          </div>
          <span
            className={`font-mono text-sm font-bold ${
              isCompleted ? "text-[#6FD39C]" : "text-[#E96C2F]"
            }`}
          >
            {pct}%
          </span>
        </div>
      </div>

      {/* Slim Crisp Progress Bar */}
      <div className="mb-4 h-2 w-full overflow-hidden rounded-[2px] border border-[#F1F1F7]/40 bg-[#0E0F26]">
        <div
          className={`h-full transition-all duration-500 ${
            isCompleted ? "bg-[#6FD39C]" : "bg-[#E96C2F]"
          }`}
          style={{ width: `${pct}%` }}
        />
      </div>

      {/* Real-time Architecture Map */}
      <div className="overflow-x-auto rounded-[6px] border border-[#2A2D55] bg-[#0B0C20] px-3 py-3">
        <svg
          viewBox="0 0 886 312"
          className="block h-auto w-full min-w-[620px] select-none"
          role="img"
          aria-label="Live DubSync Studio pipeline architecture map"
        >
          <defs>
            <pattern id="pipeGridDots" width="22" height="22" patternUnits="userSpaceOnUse">
              <circle cx="2" cy="2" r="0.9" fill="#2A2D55" opacity="0.55" />
            </pattern>
            <filter id="pipeGlow" x="-40%" y="-40%" width="180%" height="180%">
              <feGaussianBlur stdDeviation="2.6" result="blur" />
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
              <path d="M 0 1.5 L 8.5 5 L 0 8.5 z" fill="#6FD39C" />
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
              <path d="M 0 1.5 L 8.5 5 L 0 8.5 z" fill="#E96C2F" />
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
              <path d="M 0 1.5 L 8.5 5 L 0 8.5 z" fill="#444A86" />
            </marker>
          </defs>

          <rect x="0" y="0" width="884" height="310" fill="url(#pipeGridDots)" rx="4" />

          {/* Subtle lane captions */}
          <text x="204" y="16" fill="#6F76AA" fontSize="8" fontFamily="Silkscreen, monospace">
            TEXT & SCRIPT LANE
          </text>
          <text x="204" y="126" fill="#6F76AA" fontSize="8" fontFamily="Silkscreen, monospace">
            ACOUSTIC & EMOTION LANE
          </text>
          <text x="344" y="232" fill="#6F76AA" fontSize="8" fontFamily="Silkscreen, monospace">
            AUDIO BED & MASTERING BUS
          </text>

          {/* Animated Connectors */}
          {edges.map((e) => {
            const st = edgeStroke(e.status);
            const markerId =
              e.status === "done"
                ? "url(#arrowDone)"
                : e.status === "active"
                ? "url(#arrowActive)"
                : "url(#arrowIdle)";
            const showPacket = e.status === "active" || (isCompleted && e.status === "done");
            const packetDur = e.status === "active" ? (e.dur ?? 0.95) : 2.6;
            const packetColor = e.status === "active" ? "#FFB053" : "#6FD39C";

            return (
              <g key={e.id}>
                {e.status === "active" && (
                  <path
                    d={e.d}
                    fill="none"
                    stroke="#E96C2F"
                    strokeWidth="6"
                    opacity="0.22"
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
                {showPacket && (
                  <g filter="url(#pipeGlow)">
                    <circle r={e.status === "active" ? 4.2 : 2.6} fill={packetColor}>
                      <animateMotion dur={`${packetDur}s`} repeatCount="indefinite" path={e.d} />
                    </circle>
                    {e.status === "active" && (
                      <circle r="1.9" fill="#FBFAFA">
                        <animateMotion dur={`${packetDur}s`} repeatCount="indefinite" path={e.d} />
                      </circle>
                    )}
                  </g>
                )}
                {e.label && e.lx != null && e.ly != null && (
                  <text
                    x={e.lx}
                    y={e.ly}
                    textAnchor="middle"
                    fill={
                      e.status === "active"
                        ? "#FFB053"
                        : e.status === "done"
                        ? "#8FDDB2"
                        : "#7B81B4"
                    }
                    fontSize="8.5"
                    fontFamily="ui-monospace, SFMono-Regular, monospace"
                  >
                    {e.label}
                  </text>
                )}
              </g>
            );
          })}

          {/* Pipeline Stage Nodes */}
          {nodes.map((n) => {
            const isDone = n.status === "done";
            const isAct = n.status === "active";
            const isSkip = n.status === "skipped";
            const border = isDone
              ? "#6FD39C"
              : isAct
              ? "#E96C2F"
              : isSkip
              ? "#2A2D55"
              : "#3D4278";
            const bg = isDone
              ? "#13262B"
              : isAct
              ? "#2B1E47"
              : isSkip
              ? "#111229"
              : "#161838";
            const badgeBg = n.badge === "API" ? "#212862" : "#153230";
            const badgeFg = n.badge === "API" ? "#A8B8FF" : "#6FD39C";

            const showNodePct =
              isAct &&
              subProgress !== null &&
              ((n.id === "stt" && curStage === "Transcribing") ||
                (n.id === "prism" && curStage === "Scoring") ||
                (n.id === "tts" && curStage === "Dubbing"));

            return (
              <g key={n.id} opacity={isSkip ? 0.45 : 1}>
                <title>{n.tooltip}</title>
                <rect
                  x={n.x + 3}
                  y={n.y + 3}
                  width={n.w}
                  height={n.h}
                  rx="5"
                  fill={isAct ? "#E96C2F" : isDone ? "#2A6B52" : "#060714"}
                  opacity={isAct ? 0.6 : 0.75}
                />
                <rect
                  x={n.x}
                  y={n.y}
                  width={n.w}
                  height={n.h}
                  rx="5"
                  fill={bg}
                  stroke={border}
                  strokeWidth={isAct ? 2.4 : 1.7}
                />
                <rect x={n.x + 7} y={n.y + 6} width={n.badge === "API" ? 26 : 36} height={11} rx="2" fill={badgeBg} />
                <text
                  x={n.x + 7 + (n.badge === "API" ? 13 : 18)}
                  y={n.y + 14.3}
                  textAnchor="middle"
                  fill={badgeFg}
                  fontSize="6.8"
                  fontFamily="Silkscreen, monospace"
                >
                  {n.badge}
                </text>

                {isDone ? (
                  <g transform={`translate(${n.x + n.w - 15}, ${n.y + 6})`}>
                    <circle cx="4.5" cy="5.5" r="4.5" fill="#6FD39C" />
                    <path
                      d="M 2.3 5.5 L 4 7.1 L 6.9 3.8"
                      fill="none"
                      stroke="#0E0F26"
                      strokeWidth="1.5"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    />
                  </g>
                ) : showNodePct && subProgress ? (
                  <g>
                    <rect
                      x={n.x + n.w - 36}
                      y={n.y + 5.5}
                      width="29"
                      height="12"
                      rx="2"
                      fill="#3A2318"
                      stroke="#FFB053"
                      strokeWidth="0.9"
                    />
                    <text
                      x={n.x + n.w - 21.5}
                      y={n.y + 14}
                      textAnchor="middle"
                      fill="#FFB053"
                      fontSize="7.4"
                      fontWeight="700"
                      fontFamily="ui-monospace, SFMono-Regular, monospace"
                    >
                      {subProgress.pct}%
                    </text>
                  </g>
                ) : isAct ? (
                  <circle
                    cx={n.x + n.w - 10}
                    cy={n.y + 11.5}
                    r="4"
                    fill="#FFB053"
                    filter="url(#pipeGlow)"
                  >
                    <animate attributeName="r" values="3;4.8;3" dur="0.9s" repeatCount="indefinite" />
                  </circle>
                ) : (
                  <rect
                    x={n.x + n.w - 14}
                    y={n.y + 8}
                    width="7"
                    height="7"
                    rx="1"
                    fill="none"
                    stroke="#5B6198"
                    strokeWidth="1.2"
                  />
                )}

                <text
                  x={n.x + n.w / 2}
                  y={n.y + n.h * 0.56}
                  textAnchor="middle"
                  fill={isAct ? "#FBFAFA" : "#F1F1F7"}
                  fontSize="11.5"
                  fontWeight="700"
                  fontFamily="Figtree, system-ui, sans-serif"
                >
                  {n.label}
                </text>

                <text
                  x={n.x + n.w / 2}
                  y={n.y + n.h - (showNodePct ? 11 : 9)}
                  textAnchor="middle"
                  fill={isAct ? "#FFB053" : isDone ? "#8FDDB2" : "#A6A9C8"}
                  fontSize="8"
                  fontFamily="ui-monospace, SFMono-Regular, monospace"
                >
                  {showNodePct && subProgress ? `${subProgress.done}/${subProgress.total} · ${n.sub}` : n.sub}
                </text>

                {showNodePct && subProgress && (
                  <g>
                    <rect
                      x={n.x + 8}
                      y={n.y + n.h - 6.5}
                      width={n.w - 16}
                      height="3"
                      rx="1.5"
                      fill="#0E0F26"
                    />
                    <rect
                      x={n.x + 8}
                      y={n.y + n.h - 6.5}
                      width={Math.max(4, ((n.w - 16) * subProgress.pct) / 100)}
                      height="3"
                      rx="1.5"
                      fill="#E96C2F"
                    />
                  </g>
                )}
              </g>
            );
          })}
        </svg>
      </div>
    </div>
  );
}
