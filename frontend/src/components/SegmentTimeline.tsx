import { useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronsDownUp,
  ChevronsUpDown,
  Flag,
  GitCompare,
  Loader2,
  Pause,
  Play,
  RefreshCw,
  SlidersHorizontal,
  Zap,
} from "lucide-react";
import type { ConfigCatalog, ProParams, Segment } from "../types";
import { useI18n } from "../i18n";
import { useClipPreview } from "../hooks/useClipPreview";
import { formatTimecodeMs } from "../utils/time";
import {
  buildVoiceSelectOptions,
  getSpeakerStyle,
  makeVoiceComposite,
  parseVoiceComposite,
} from "../utils/speakers";
import { ABCompareModal } from "./ABCompareModal";
import { PixelSelect } from "./PixelSelect";

interface SegmentTimelineProps {
  segments: Segment[];
  catalog: ConfigCatalog | null;
  targetLanguage?: string;
  baselineModel?: string;
  numSpeakers?: number;
  activeSegmentId: string | null;
  pauseSignal: number;
  onPreviewPlay: () => void;
  onJumpTo: (ms: number) => void;
  onRedub: (
    segmentId: string,
    payload: {
      target: "beta" | "baseline";
      dub_text?: string;
      emotion_label?: string;
      speaker_id?: string;
      tts_model?: string;
      language_code?: string;
      pro_params?: ProParams;
      force_refresh?: boolean;
    }
  ) => Promise<void>;
  onFlagBug: (segment: Segment) => void;
}

function MiniWaveform({ peaks, color }: { peaks: number[]; color: string }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const rect = canvas.getBoundingClientRect();
    const cssW = Math.max(200, Math.round(rect.width || 640));
    const cssH = 28;
    if (canvas.width !== cssW * dpr || canvas.height !== cssH * dpr) {
      canvas.width = cssW * dpr;
      canvas.height = cssH * dpr;
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, cssW, cssH);
    const data = peaks.length > 0 ? peaks : Array(40).fill(0.08);
    const padX = 6;
    const innerW = cssW - padX * 2;
    const step = innerW / data.length;
    const rectW = Math.max(2, step - 3);
    ctx.fillStyle = color;
    data.forEach((p, i) => {
      const clamped = Math.max(0, Math.min(1, p));
      const barH = Math.max(2, clamped * (cssH - 6));
      const x = padX + i * step + (step - rectW) / 2;
      ctx.fillRect(x, (cssH - barH) / 2, rectW, barH);
    });
  }, [peaks, color]);

  return (
    <canvas
      ref={ref}
      width={640}
      height={28}
      className="block h-7 w-full rounded-lg border border-white/[0.09] bg-[#101223]"
    />
  );
}

export function SegmentTimeline({
  segments,
  catalog,
  targetLanguage = "hi-IN",
  baselineModel = "bulbul:v4-flash",
  numSpeakers = 1,
  activeSegmentId,
  pauseSignal,
  onPreviewPlay,
  onJumpTo,
  onRedub,
  onFlagBug,
}: SegmentTimelineProps) {
  const { t } = useI18n();
  const [drafts, setDrafts] = useState<
    Record<
      string,
      {
        baseVersion: string;
        text: string;
        speakerId: string;
        ttsModel: string;
        params: ProParams;
      }
    >
  >({});
  const [expandedIds, setExpandedIds] = useState<Record<string, boolean>>({});
  const [busyMap, setBusyMap] = useState<Record<string, "beta" | "baseline">>({});
  const [soundHintSegId, setSoundHintSegId] = useState<string | null>(null);
  const [compareSeg, setCompareSeg] = useState<Segment | null>(null);

  // Single token-guarded audio preview hook so rapid clicks never clobber state or hide decode errors
  const preview = useClipPreview();
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const rowRefs = useRef<Record<string, HTMLDivElement | null>>({});
  const playingKey = preview.playingKey;
  const stopPreview = preview.stop;

  // Keep the active playhead segment visible inside the timeline pane without scrolling the page.
  useEffect(() => {
    const container = scrollContainerRef.current;
    const row = activeSegmentId ? rowRefs.current[activeSegmentId] : null;
    if (!container || !row) return;
    const rowTop = row.offsetTop;
    const rowBottom = rowTop + row.offsetHeight;
    const viewTop = container.scrollTop;
    const viewBottom = viewTop + container.clientHeight;
    if (rowTop < viewTop + 8 || rowBottom > viewBottom - 8) {
      container.scrollTo({
        top: Math.max(0, rowTop - container.clientHeight / 2 + row.offsetHeight / 2),
        behavior: "smooth",
      });
    }
  }, [activeSegmentId]);

  // Stop preview when main DualVideoPlayer starts playing
  useEffect(() => {
    if (pauseSignal > 0) stopPreview();
  }, [pauseSignal, stopPreview]);

  const toggleAudio = (key: string, url: string | null) => {
    if (!url) return;
    if (playingKey !== key) {
      onPreviewPlay();
    }
    void preview.toggle(key, url);
  };

  const toggleExpand = (id: string) => {
    setExpandedIds((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  const allExpanded = segments.length > 0 && segments.every((s) => expandedIds[s.id]);

  const toggleExpandAll = () => {
    if (allExpanded) {
      setExpandedIds({});
    } else {
      const next: Record<string, boolean> = {};
      segments.forEach((s) => {
        next[s.id] = true;
      });
      setExpandedIds(next);
    }
  };

  const segVersion = (seg: Segment) =>
    `${seg.beta_cache_key ?? ""}|${seg.speaker_id ?? ""}|${seg.tts_model ?? ""}|${seg.dub_text ?? ""}|${JSON.stringify(seg.pro_params ?? {})}`;

  const getDraft = (seg: Segment) => {
    const version = segVersion(seg);
    const saved = drafts[seg.id];
    if (saved && saved.baseVersion === version) {
      return saved;
    }
    return {
      baseVersion: version,
      text: seg.dub_text,
      speakerId: seg.speaker_id,
      ttsModel: seg.tts_model || seg.qa_metrics.model || "bulbul:v4-pro",
      params: { ...seg.pro_params },
    };
  };

  const updateDraft = (
    seg: Segment,
    patch: Partial<{ text: string; speakerId: string; ttsModel: string; params: ProParams }>
  ) => {
    const version = segVersion(seg);
    setDrafts((prev) => {
      const saved = prev[seg.id];
      const cur =
        saved && saved.baseVersion === version
          ? saved
          : {
              baseVersion: version,
              text: seg.dub_text,
              speakerId: seg.speaker_id,
              ttsModel: seg.tts_model || seg.qa_metrics.model || "bulbul:v4-pro",
              params: { ...seg.pro_params },
            };
      return {
        ...prev,
        [seg.id]: {
          baseVersion: version,
          text: patch.text ?? cur.text,
          speakerId: patch.speakerId ?? cur.speakerId,
          ttsModel: patch.ttsModel ?? cur.ttsModel,
          params: patch.params ?? cur.params,
        },
      };
    });
  };

  const toggleSoundTag = (seg: Segment, tag: string) => {
    const version = segVersion(seg);
    setDrafts((prev) => {
      const saved = prev[seg.id];
      const cur =
        saved && saved.baseVersion === version
          ? saved
          : {
              baseVersion: version,
              text: seg.dub_text,
              speakerId: seg.speaker_id,
              ttsModel: seg.tts_model || seg.qa_metrics.model || "bulbul:v4-pro",
              params: { ...seg.pro_params },
            };
      const existing = cur.params.sound_tags ?? [];
      if (!existing.includes(tag) && existing.length >= 2) {
        setSoundHintSegId(seg.id);
        return prev;
      }
      setSoundHintSegId(null);
      const next = existing.includes(tag)
        ? existing.filter((t) => t !== tag)
        : [...existing, tag];
      return {
        ...prev,
        [seg.id]: {
          ...cur,
          params: { ...cur.params, sound_tags: next },
        },
      };
    });
  };

  const handleRedub = async (seg: Segment, target: "beta" | "baseline") => {
    const draft = getDraft(seg);
    stopPreview();
    setBusyMap((prev) => ({ ...prev, [seg.id]: target }));
    try {
      const segModel = draft.ttsModel || seg.tts_model || seg.qa_metrics.model || "bulbul:v4-pro";
      const supportsTags = segModel === "bulbul:v4-pro";
      await onRedub(seg.id, {
        target,
        dub_text: draft.text,
        speaker_id: target === "beta" ? draft.speakerId : undefined,
        tts_model: target === "beta" ? segModel : undefined,
        pro_params: supportsTags
          ? draft.params
          : { ...draft.params, emotion_tag: null, sound_tags: [] },
      });
    } finally {
      setBusyMap((prev) => {
        const next = { ...prev };
        delete next[seg.id];
        return next;
      });
    }
  };

  const uniqueSpeakerLabels = useMemo(
    () =>
      new Set(
        segments.map((s) => s.source_speaker_label).filter((lbl): lbl is string => Boolean(lbl))
      ),
    [segments]
  );
  const showSpeakerTags = numSpeakers > 1 || uniqueSpeakerLabels.size >= 2;
  const drawerVoiceOptions = useMemo(
    () => buildVoiceSelectOptions(catalog, targetLanguage, "all", true),
    [catalog, targetLanguage]
  );

  const silentSegments = useMemo(
    () =>
      segments.filter(
        (s) =>
          s.dub_text.trim().length > 0 &&
          typeof s.qa_metrics?.peak_dbfs === "number" &&
          s.qa_metrics.peak_dbfs < -45
      ),
    [segments]
  );

  return (
    <div className="flex h-full min-h-0 w-full min-w-0 max-w-full flex-col">
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-white/[0.08] bg-[#16182D] px-3.5 py-2.5">
        <div className="flex items-center gap-2">
          <h3 className="text-sm font-semibold text-[#E4E6F2]">
            {t("seg.title")}
          </h3>
          <span className="font-mono-num rounded-md bg-[#1C1F38] px-1.5 py-0.5 text-[11px] font-medium text-[#FFB053]">
            {segments.length}
          </span>
        </div>

        <button
          type="button"
          onClick={toggleExpandAll}
          className="studio-btn studio-btn-secondary px-2.5 py-1 text-[11px]"
        >
          {allExpanded ? (
            <>
              <ChevronsDownUp className="h-3.5 w-3.5" />
              {t("seg.collapseAll")}
            </>
          ) : (
            <>
              <ChevronsUpDown className="h-3.5 w-3.5" />
              {t("seg.expandAll")}
            </>
          )}
        </button>
      </div>

      {preview.previewError && (
        <div
          role="alert"
          className="flex shrink-0 items-center justify-between gap-2 border-b border-[#FFB053]/30 bg-[#FFB053]/10 px-3.5 py-2 text-[11px] text-[#FFE0B5]"
        >
          <span>{preview.previewError}</span>
          <button
            type="button"
            onClick={() => preview.setPreviewError(null)}
            className="shrink-0 font-semibold underline hover:text-white"
          >
            Dismiss
          </button>
        </div>
      )}

      {silentSegments.length > 0 && (
        <div
          role="alert"
          className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-[#FF8A80]/30 bg-[#FF8A80]/10 px-3.5 py-2 text-[11px] text-[#FFD0CC]"
        >
          <span>
            <strong className="font-semibold text-[#FF8A80]">Silent audio detected: </strong>
            Line{silentSegments.length > 1 ? "s" : ""}{" "}
            {silentSegments.map((s) => `#${s.order_index + 1}`).join(", ")} below −45 dBFS.
          </span>
          <div className="flex shrink-0 flex-wrap items-center gap-1.5">
            <button
              type="button"
              disabled={Boolean(busyMap[silentSegments[0].id])}
              onClick={() => {
                const seg = silentSegments[0];
                setBusyMap((prev) => ({ ...prev, [seg.id]: "beta" }));
                void onRedub(seg.id, { target: "beta", force_refresh: true }).finally(() => {
                  setBusyMap((prev) => {
                    const next = { ...prev };
                    delete next[seg.id];
                    return next;
                  });
                });
              }}
              className="shrink-0 rounded-md bg-[#FF8A80] px-2.5 py-1 text-[11px] font-semibold text-[#101223] transition hover:brightness-105 disabled:opacity-50"
            >
              Re-dub #{silentSegments[0].order_index + 1}
            </button>
            {silentSegments.length > 1 && (
              <button
                type="button"
                disabled={silentSegments.some((s) => Boolean(busyMap[s.id]))}
                onClick={() => {
                  for (const seg of silentSegments) {
                    setBusyMap((prev) => ({ ...prev, [seg.id]: "beta" }));
                    void onRedub(seg.id, { target: "beta", force_refresh: true }).finally(() => {
                      setBusyMap((prev) => {
                        const next = { ...prev };
                        delete next[seg.id];
                        return next;
                      });
                    });
                  }
                }}
                className="shrink-0 rounded-md border border-[#FF8A80]/55 bg-[#FF8A80]/15 px-2.5 py-1 text-[11px] font-semibold text-[#FFD0CC] transition hover:bg-[#FF8A80]/25 disabled:opacity-50"
              >
                Re-dub all ({silentSegments.length})
              </button>
            )}
          </div>
        </div>
      )}

      <div
        ref={scrollContainerRef}
        className="relative min-h-0 flex-1 divide-y divide-white/[0.06] overflow-y-auto"
      >
      {segments.map((seg, idx) => {
        const draft = getDraft(seg);
        const isActive = seg.id === activeSegmentId;
        const isOpen = Boolean(expandedIds[seg.id]);
        const qa = seg.qa_metrics;
        const hasFlag = Boolean(
          qa.clipping_flag ||
            qa.abrupt_cutoff_flag ||
            qa.dead_air_flag ||
            seg.timing_overflow_warning
        );
        const segModel = draft.ttsModel || seg.tts_model || seg.qa_metrics.model || "bulbul:v4-pro";
        const shortSegModel = segModel.replace("bulbul:", "");
        const spBadgeStyle = showSpeakerTags ? getSpeakerStyle(seg.source_speaker_label) : null;
        const ttsDurMs =
          typeof seg.qa_metrics?.duration_ms === "number" && seg.qa_metrics.duration_ms > 0
            ? seg.qa_metrics.duration_ms
            : 0;
        const tailGapMs = ttsDurMs > 0 ? Math.max(0, seg.duration_ms - ttsDurMs) : 0;
        const hasDeadTail =
          seg.duration_ms >= 3000 &&
          ttsDurMs > 0 &&
          tailGapMs >= 1500 &&
          ttsDurMs / seg.duration_ms < 0.8;
        const resolvedBaseModel = seg.baseline_qa_metrics?.model || baselineModel || "bulbul:v4-flash";
        const shortBaseModel = resolvedBaseModel.replace("bulbul:", "");
        const baseSpeaker = seg.baseline_qa_metrics?.speaker_id || "";
        const baseLang = seg.baseline_qa_metrics?.language_code || targetLanguage;
        const supportsTags = segModel === "bulbul:v4-pro";
        const soundTagsLen = supportsTags
          ? (draft.params.sound_tags ?? []).reduce((acc, tg) => acc + tg.length + 3, 0)
          : 0;
        const emotionTagOverhead =
          supportsTags && draft.params.emotion_tag ? draft.params.emotion_tag.length + 2 : 0;
        const tagOverhead = supportsTags ? emotionTagOverhead + soundTagsLen : 0;
        const charLen = draft.text.length + tagOverhead;
        const charLimit = supportsTags ? 500 : 2500;
        const textMaxLen = Math.max(1, charLimit - tagOverhead);
        const segBusy = busyMap[seg.id];
        const modelBadge =
          segModel === "bulbul:v4-pro"
            ? { text: "PRO", cls: "bg-[#8196F8]/[0.12] text-[#8196F8]" }
            : segModel === "bulbul:v4-flash"
            ? { text: "FLASH", cls: "bg-[#FFB053]/[0.12] text-[#FFB053]" }
            : { text: "V3", cls: "bg-[#6FD39C]/[0.12] text-[#6FD39C]" };
        const betaKey = `${seg.id}:beta`;
        const baseKey = `${seg.id}:baseline`;
        const isBetaPlaying = playingKey === betaKey;
        const isBasePlaying = playingKey === baseKey;

        return (
          <div
            key={seg.id}
            ref={(el) => {
              rowRefs.current[seg.id] = el;
            }}
            className={`border-l-2 transition-colors duration-150 ${
              isActive
                ? "border-l-[#E96C2F] bg-[#232746]/80"
                : isOpen
                ? "border-l-[#8196F8]/60 bg-[#1C1F38]/60"
                : "border-l-transparent hover:bg-[#1C1F38]/45"
            }`}
          >
            {/* Scannable Studio Row */}
            <div className="flex items-start gap-2.5 px-3.5 py-2.5 select-none">
              <div className="min-w-0 flex-1 text-left">
                <div className="mb-1 flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    aria-expanded={isOpen}
                    onClick={() => toggleExpand(seg.id)}
                    className="font-mono-num text-[11px] font-semibold text-[#7C80A3] hover:text-[#E4E6F2]"
                  >
                    {String(idx + 1).padStart(2, "0")}
                  </button>
                  <button
                    type="button"
                    onClick={() => onJumpTo(seg.start_ms)}
                    title="Jump video here"
                    className={`font-mono-num text-[11px] transition hover:underline ${
                      isActive ? "text-[#FFB053]" : "text-[#7C80A3] hover:text-[#B8BCD4]"
                    }`}
                  >
                    {formatTimecodeMs(seg.start_ms, true)} – {formatTimecodeMs(seg.end_ms, true)}
                  </button>

                  <span
                    title={`Synthesized with ${segModel}`}
                    className={`rounded px-1.5 py-0.5 text-[10px] font-semibold leading-none uppercase tracking-wide ${modelBadge.cls}`}
                  >
                    {modelBadge.text}
                  </span>

                  {spBadgeStyle && seg.source_speaker_label && (
                    <span
                      title={`Detected source speaker (${seg.source_speaker_label}) · Voice: ${draft.speakerId}`}
                      className={`font-mono-num rounded border px-1.5 py-0.5 text-[10px] font-semibold leading-none ${spBadgeStyle.pillCls}`}
                    >
                      {spBadgeStyle.short}
                    </span>
                  )}

                  {supportsTags && draft.params.emotion_tag && (
                    <span className="font-mono-num hidden rounded bg-[#E96C2F]/[0.12] px-1.5 py-0.5 text-[10px] leading-none text-[#FFB053] sm:inline-block">
                      &lt;{draft.params.emotion_tag}&gt;
                    </span>
                  )}

                  {supportsTags &&
                    (draft.params.sound_tags ?? []).slice(0, 1).map((tg) => (
                      <span
                        key={tg}
                        className="font-mono-num hidden rounded bg-white/[0.06] px-1.5 py-0.5 text-[10px] leading-none text-[#B8BCD4] xl:inline-block"
                      >
                        [{tg}]
                      </span>
                    ))}

                  {seg.timing_overflow_warning ? (
                    <span
                      title="Timing overflow — tighten text"
                      className="inline-flex items-center text-[#FF8A80]"
                    >
                      <AlertTriangle className="h-3.5 w-3.5" />
                    </span>
                  ) : hasFlag ? (
                    <span
                      title="DSP QA alert detected"
                      className="inline-flex items-center text-[#FFB053]"
                    >
                      <AlertTriangle className="h-3.5 w-3.5" />
                    </span>
                  ) : hasDeadTail ? (
                    <span
                      title={`Voice ends ${(tailGapMs / 1000).toFixed(1)}s before this line ends (${formatTimecodeMs(ttsDurMs, true)} spoken in ${formatTimecodeMs(seg.duration_ms, true)}). Expand the wording or lower pace, then re-dub.`}
                      className="font-mono-num inline-flex items-center gap-1 rounded bg-[#FFB053]/[0.12] px-1.5 py-0.5 text-[10px] leading-none text-[#FFB053]"
                    >
                      <AlertTriangle className="h-2.5 w-2.5" />
                      {(tailGapMs / 1000).toFixed(1)}s gap
                    </span>
                  ) : (
                    <CheckCircle2
                      className="h-3.5 w-3.5 text-[#6FD39C]"
                      aria-label="Synthesized and synced"
                    />
                  )}
                </div>

                <button
                  type="button"
                  aria-expanded={isOpen}
                  onClick={() => toggleExpand(seg.id)}
                  className="block w-full text-left"
                >
                  <p
                    className={`text-[14px] leading-[1.6] text-[#E4E6F2] ${
                      isOpen ? "" : "line-clamp-2"
                    }`}
                  >
                    {draft.text}
                  </p>
                </button>
              </div>

              {/* Quick Row Play/Pause & Expand Icon Buttons (matched calm visual weight) */}
              <div className="flex shrink-0 items-center gap-1 pt-0.5">
                <button
                  type="button"
                  disabled={!seg.beta_audio_url}
                  onClick={(e) => {
                    e.stopPropagation();
                    toggleAudio(betaKey, seg.beta_audio_url);
                  }}
                  title={isBetaPlaying ? `Pause ${shortSegModel} preview` : `Play ${shortSegModel} preview`}
                  aria-label={isBetaPlaying ? `Pause ${shortSegModel} preview` : `Play ${shortSegModel} preview`}
                  className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-md transition disabled:opacity-35 ${
                    isBetaPlaying
                      ? "bg-[#E96C2F]/[0.18] text-[#FFB053]"
                      : "text-[#7C80A3] hover:bg-white/[0.06] hover:text-[#E4E6F2]"
                  }`}
                >
                  {isBetaPlaying ? (
                    <Pause className="h-3.5 w-3.5" />
                  ) : (
                    <Play className="h-3.5 w-3.5 translate-x-[0.5px]" />
                  )}
                </button>

                <button
                  type="button"
                  onClick={() => toggleExpand(seg.id)}
                  aria-label={isOpen ? "Collapse segment" : "Expand segment"}
                  className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-[#7C80A3] transition hover:bg-white/[0.06] hover:text-[#E4E6F2]"
                >
                  <ChevronDown
                    className={`h-4 w-4 transition-transform duration-200 ${
                      isOpen ? "rotate-180 text-[#E96C2F]" : ""
                    }`}
                  />
                </button>
              </div>
            </div>

            {/* Lazy-rendered Collapsible Body (removes hidden tab stops & boosts perf) */}
            {isOpen && (
                <div className="space-y-3 border-t border-white/[0.09] px-4 pb-4 pt-3 pixel-drop-in">
                  {/* Meta Pills Row */}
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="inline-flex items-center gap-1 rounded-full border border-[#FFB053] bg-[#FFB053]/[0.12] px-2.5 py-0.5 text-[11px] font-medium text-[#FFB053]">
                        <Zap className="h-3 w-3" />
                        {seg.prosody.summary || "Steady"}
                      </span>
                      {seg.prism_scores?.model && (
                        <span
                          title={`Calibrated by ${seg.prism_scores.model} · intensity ${(seg.prism_scores.intensity_score ?? 0).toFixed(1)}/4`}
                          className="font-mono-num inline-flex items-center gap-1 rounded-full border border-[#8196F8] bg-[#8196F8]/[0.12] px-2 py-0.5 text-[8.5px] uppercase text-[#A8B8FF]"
                        >
                          PRISM{" "}
                          {Math.round(
                            (seg.emotion_confidence ?? seg.prism_scores.emotion_confidence ?? 0) * 100
                          )}
                          %
                        </span>
                      )}
                      {seg.translate_model && (
                        <span
                          title={`Drafted by ${seg.translate_model}`}
                          className="font-mono-num inline-flex items-center rounded-full border border-[#6FD39C]/70 bg-[#6FD39C]/10 px-2 py-0.5 text-[8.5px] uppercase text-[#6FD39C]"
                        >
                          {seg.translate_model}
                        </span>
                      )}
                      {seg.speed_factor_applied > 1.01 && (
                        <span className="font-mono-num rounded-full border border-white/[0.09] bg-[#232746] px-2 py-0.5 text-[9px] text-[#E4E6F2]">
                          {seg.speed_factor_applied.toFixed(2)}×
                        </span>
                      )}
                      {seg.timing_overflow_warning && (
                        <span className="inline-flex items-center gap-1 rounded-full border border-[#FF8A80] bg-[#FF8A80]/10 px-2 py-0.5 text-[10px] font-semibold text-[#FF8A80]">
                          <AlertTriangle className="h-3 w-3" />
                          {t("seg.tightenText")}
                        </span>
                      )}
                    </div>

                    <button
                      type="button"
                      onClick={() => onFlagBug(seg)}
                      className="flex items-center gap-1 rounded-full border border-white/[0.09] bg-[#101223] px-2.5 py-0.5 text-[11px] font-semibold text-[#7C80A3] transition hover:border-[#FF8A80] hover:text-[#FF8A80]"
                    >
                      <Flag className="h-3 w-3" />
                      {t("seg.flag")}
                    </button>
                  </div>

                  {/* Source -> Editable Dub */}
                  <div className="grid gap-3 md:grid-cols-2">
                    <div className="rounded-lg border border-white/[0.09] bg-[#101223] p-3">
                      <div className="font-mono-num mb-1 text-[9px] uppercase text-[#8196F8]">
                        {t("seg.originalTranscript")}
                      </div>
                      <p className="text-xs leading-relaxed text-[#7C80A3]">{seg.source_text}</p>
                      {seg.translated_draft_text &&
                        seg.translated_draft_text.trim() !== seg.dub_text.trim() && (
                          <div className="mt-2 border-t border-white/[0.09] pt-1.5 text-[10px] text-[#6FD39C]/90">
                            <span className="font-mono-num text-[10px] font-semibold uppercase text-[#6FD39C]">
                              {seg.translate_model || "mayura:v1"} {t("seg.draft")}{" "}
                            </span>
                            {seg.translated_draft_text}
                          </div>
                        )}
                      {seg.prism_scores?.emotion_probabilities && (
                        <div className="mt-2 flex flex-wrap items-center gap-1 border-t border-white/[0.09] pt-1.5">
                          <span className="font-mono-num mr-1 text-[10px] font-semibold uppercase text-[#8196F8]">
                            Prism:
                          </span>
                          {Object.entries(seg.prism_scores.emotion_probabilities)
                            .sort((a, b) => b[1] - a[1])
                            .slice(0, 3)
                            .map(([k, v]) => (
                              <span
                                key={k}
                                className="rounded-md border border-white/[0.09] bg-[#1C1F38] px-1.5 py-0.5 font-mono text-[9px] text-[#A8B8FF]"
                              >
                                {k} {Math.round(v * 100)}%
                              </span>
                            ))}
                        </div>
                      )}
                    </div>

                    <div className="rounded-lg border border-white/[0.09] bg-[#101223] p-3 focus-within:border-[#E96C2F]">
                      <div className="mb-1 flex items-center justify-between gap-2">
                        <span className="font-mono-num whitespace-nowrap text-[9px] uppercase text-[#E96C2F]">
                          {t("seg.dubbedScript")}
                        </span>
                        <span
                          className={`font-mono-num shrink-0 text-[9px] ${
                            charLen > charLimit - 20 ? "text-[#FF8A80]" : "text-[#7C80A3]"
                          }`}
                        >
                          {charLen}/{charLimit}
                        </span>
                      </div>
                      <textarea
                        value={draft.text}
                        maxLength={textMaxLen}
                        onChange={(e) => updateDraft(seg, { text: e.target.value })}
                        rows={2}
                        className="w-full resize-none bg-transparent text-xs leading-relaxed text-[#E4E6F2] outline-none"
                      />
                    </div>
                  </div>

                  {/* Pro Controls */}
                  <div className="flex flex-col gap-2.5 border-t border-white/[0.09] pt-3">
                    {/* Per-segment Voice Reassignment */}
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-[11px] font-medium text-[#7C80A3]">Voice</span>
                      <PixelSelect
                        ariaLabel="Segment voice and model"
                        value={makeVoiceComposite(segModel, draft.speakerId)}
                        options={drawerVoiceOptions}
                        onChange={(raw) => {
                          const { modelId, speakerId: nextSp } = parseVoiceComposite(raw);
                          updateDraft(seg, { speakerId: nextSp, ttsModel: modelId });
                        }}
                        size="sm"
                        searchable={drawerVoiceOptions.length > 4}
                        menuMinWidth={360}
                        className="w-[240px] max-w-full"
                      />
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-1.5">
                        {supportsTags ? (
                          <>
                            <PixelSelect
                              ariaLabel="Emotion tag"
                              value={draft.params.emotion_tag || ""}
                              onChange={(val) =>
                                updateDraft(seg, {
                                  params: { ...draft.params, emotion_tag: val || null },
                                })
                              }
                              options={[
                                { value: "", label: t("seg.noEmotionTag") },
                                ...(catalog?.emotion_tags ?? []).map((t) => ({
                                  value: t,
                                  label: `<${t}>`,
                                })),
                              ]}
                              size="sm"
                              accent="coral"
                              menuMinWidth={165}
                              className="w-[132px] shrink-0"
                            />

                            <div className="flex shrink-0 items-center gap-1">
                              {(catalog?.sound_tags ?? ["LAUGH", "CRY", "SIGH", "COUGH"]).map((tag) => {
                                const active = (draft.params.sound_tags ?? []).includes(tag);
                                return (
                                  <button
                                    key={tag}
                                    type="button"
                                    aria-pressed={active}
                                    onClick={() => toggleSoundTag(seg, tag)}
                                    className={`font-mono-num whitespace-nowrap rounded-lg border px-1.5 py-1 text-[9px] transition ${
                                      active
                                        ? "border-white/[0.10] bg-[#E96C2F] text-[#131313]"
                                        : "border-white/[0.09] bg-[#101223] text-[#7C80A3] hover:border-white/[0.10] hover:text-[#E4E6F2]"
                                    }`}
                                  >
                                    [{tag}]
                                  </button>
                                );
                              })}
                            </div>
                            {soundHintSegId === seg.id && (
                              <span className="text-[10px] text-[#FFB053]">
                                {t("seg.soundCapHint")}
                              </span>
                            )}
                          </>
                        ) : (
                          <span className="rounded-lg border border-white/[0.09] bg-[#101223] px-2.5 py-1 text-[10px] text-[#7C80A3]">
                            {t("seg.noTagsModel", { model: segModel })}
                          </span>
                        )}
                      </div>

                      <div className="flex shrink-0 flex-wrap items-center gap-3">
                        <label className="flex items-center gap-1.5 text-[11px] text-[#7C80A3]">
                          {t("seg.pace")}
                          <input
                            type="range"
                            min={0.5}
                            max={2.0}
                            step={0.05}
                            value={draft.params.pace ?? 1.0}
                            onChange={(e) =>
                              updateDraft(seg, {
                                params: { ...draft.params, pace: Number(e.target.value) },
                              })
                            }
                            className="studio-range w-16"
                          />
                          <span className="font-mono text-[11px] tabular-nums text-[#E4E6F2]">
                            {(draft.params.pace ?? 1.0).toFixed(2)}
                          </span>
                        </label>

                        <label className="flex items-center gap-1.5 text-[11px] text-[#7C80A3]">
                          {t("seg.pitch")}
                          <input
                            type="range"
                            min={-0.5}
                            max={0.5}
                            step={0.05}
                            value={draft.params.pitch ?? 0.0}
                            onChange={(e) =>
                              updateDraft(seg, {
                                params: { ...draft.params, pitch: Number(e.target.value) },
                              })
                            }
                            className="studio-range w-14"
                          />
                          <span className="font-mono text-[11px] tabular-nums text-[#E4E6F2]">
                            {(draft.params.pitch ?? 0.0).toFixed(2)}
                          </span>
                        </label>

                        <label className="flex items-center gap-1.5 text-[11px] text-[#7C80A3]">
                          {t("seg.loudness")}
                          <input
                            type="range"
                            min={0.5}
                            max={2.0}
                            step={0.05}
                            value={draft.params.loudness ?? 1.0}
                            onChange={(e) =>
                              updateDraft(seg, {
                                params: { ...draft.params, loudness: Number(e.target.value) },
                              })
                            }
                            className="studio-range w-14"
                          />
                          <span className="font-mono text-[11px] tabular-nums text-[#E4E6F2]">
                            {(draft.params.loudness ?? 1.0).toFixed(2)}
                          </span>
                        </label>
                      </div>
                    </div>

                    {/* Action Buttons */}
                    <div className="flex flex-wrap items-center justify-end gap-2">
                      <button
                        type="button"
                        onClick={() => toggleAudio(betaKey, seg.beta_audio_url)}
                        disabled={!seg.beta_audio_url}
                        className={`flex items-center gap-1 rounded-full border px-3 py-1 text-[11px] font-semibold transition disabled:opacity-40 ${
                          isBetaPlaying
                            ? "border-white/[0.10] bg-[#E96C2F] text-[#131313]"
                            : "border-white/[0.10] bg-[#1C1F38] text-[#E4E6F2] hover:bg-[#232746]"
                        }`}
                      >
                        {isBetaPlaying ? (
                          <Pause className="h-3 w-3" />
                        ) : (
                          <Play className="h-3 w-3 text-[#E96C2F]" />
                        )}
                        {isBetaPlaying
                          ? t("seg.pause", { model: shortSegModel })
                          : t("seg.play", { model: shortSegModel })}
                      </button>

                      <button
                        type="button"
                        onClick={() => handleRedub(seg, "beta")}
                        disabled={Boolean(segBusy)}
                        className="studio-btn studio-btn-primary flex items-center gap-1 px-3 py-1 text-[11px] disabled:opacity-50"
                      >
                        {segBusy === "beta" ? (
                          <Loader2 className="h-3 w-3 animate-spin" />
                        ) : (
                          <RefreshCw className="h-3 w-3" />
                        )}
                        {t("seg.redubLine")}
                      </button>

                      {seg.baseline_audio_url ? (
                        <div className="inline-flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => toggleAudio(baseKey, seg.baseline_audio_url)}
                            disabled={Boolean(segBusy)}
                            title={`Play cached ${resolvedBaseModel}${baseSpeaker ? ` · ${baseSpeaker}` : ""} · ${baseLang}`}
                            className={`flex items-center gap-1 rounded-full border px-3 py-1 text-[11px] font-semibold transition disabled:opacity-50 ${
                              isBasePlaying
                                ? "border-white/[0.10] bg-[#8196F8] text-[#131313]"
                                : "border-[#8196F8] bg-[#232746] text-[#E4E6F2] hover:bg-[#3133A3]"
                            }`}
                          >
                            {isBasePlaying ? (
                              <Pause className="h-3 w-3" />
                            ) : (
                              <GitCompare className="h-3 w-3 text-[#8196F8]" />
                            )}
                            {isBasePlaying
                              ? t("seg.pause", { model: shortBaseModel })
                              : t("seg.play", { model: shortBaseModel })}
                          </button>
                          <button
                            type="button"
                            onClick={() => setCompareSeg(seg)}
                            disabled={Boolean(segBusy)}
                            aria-label="Change A/B compare settings"
                            title="Change compare model, language, gender & voice"
                            className="flex h-7 w-7 items-center justify-center rounded-full border border-white/[0.09] bg-[#1C1F38] text-[#7C80A3] transition hover:border-[#8196F8] hover:text-[#E4E6F2] disabled:opacity-50"
                          >
                            {segBusy === "baseline" ? (
                              <Loader2 className="h-3 w-3 animate-spin" />
                            ) : (
                              <SlidersHorizontal className="h-3 w-3" />
                            )}
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setCompareSeg(seg)}
                          disabled={Boolean(segBusy)}
                          title={`Choose model, language & voice to compare against ${segModel}`}
                          className="flex items-center gap-1 rounded-full border border-[#8196F8] bg-[#232746] px-3 py-1 text-[11px] font-semibold text-[#E4E6F2] transition hover:bg-[#3133A3] disabled:opacity-50"
                        >
                          {segBusy === "baseline" ? (
                            <Loader2 className="h-3 w-3 animate-spin" />
                          ) : (
                            <GitCompare className="h-3 w-3 text-[#8196F8]" />
                          )}
                          {t("seg.abCompare")}
                        </button>
                      )}
                    </div>
                  </div>

                  {/* Mini Waveform */}
                  <MiniWaveform peaks={qa.waveform_peaks ?? []} color="#E96C2F" />
                </div>
            )}
          </div>
        );
      })}
      </div>

      {compareSeg && (
        <ABCompareModal
          segment={compareSeg}
          catalog={catalog}
          defaultTargetLanguage={targetLanguage}
          defaultBaselineModel={baselineModel}
          onClose={() => setCompareSeg(null)}
          onRunCompare={async ({ tts_model, language_code, speaker_id }) => {
            const d = getDraft(compareSeg);
            const targetSupportsTags = tts_model === "bulbul:v4-pro";
            setBusyMap((prev) => ({ ...prev, [compareSeg.id]: "baseline" }));
            try {
              await onRedub(compareSeg.id, {
                target: "baseline",
                dub_text: d.text,
                speaker_id,
                tts_model,
                language_code,
                pro_params: targetSupportsTags
                  ? d.params
                  : { ...d.params, emotion_tag: null, sound_tags: [] },
              });
            } finally {
              setBusyMap((prev) => {
                const next = { ...prev };
                delete next[compareSeg.id];
                return next;
              });
            }
          }}
        />
      )}
    </div>
  );
}
