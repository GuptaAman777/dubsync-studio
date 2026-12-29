import { lazy, Suspense, useEffect, useMemo, useRef, useState } from "react";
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
  X,
  Zap,
} from "lucide-react";
import type { ConfigCatalog, ProParams, Segment } from "../types";
import { useI18n } from "../i18n";
import { useTheme } from "../theme";
import { useClipPreview } from "../hooks/useClipPreview";
import { formatTimecodeMs } from "../utils/time";
import {
  buildVoiceSelectOptions,
  getSpeakerStyle,
  makeVoiceComposite,
  parseVoiceComposite,
} from "../utils/speakers";
import { PixelSelect } from "./PixelSelect";

const ABCompareModal = lazy(() =>
  import("./ABCompareModal").then((m) => ({ default: m.ABCompareModal }))
);

interface SegmentTimelineProps {
  segments: Segment[];
  catalog: ConfigCatalog | null;
  targetLanguage?: string;
  baselineModel?: string;
  numSpeakers?: number;
  isLiveMode?: boolean;
  labMode?: boolean;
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

function resolveWaveformColor(color: string, isLight: boolean): string {
  if (!isLight) return color;
  const low = color.toLowerCase();
  if (low === "#6fd39c") return "#0d7a4a";
  if (low === "#8196f8") return "#3d4fd1";
  if (low === "#ffb053") return "#b86b00";
  if (low === "#ff8a80") return "#c4302b";
  if (low === "#e96c2f") return "#d95b1e";
  return color;
}

function MiniWaveform({ peaks, color }: { peaks: number[]; color: string }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const { theme } = useTheme();
  const resolvedColor = resolveWaveformColor(color, theme === "light");
  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    const draw = () => {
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
      ctx.fillStyle = resolvedColor;
      data.forEach((p, i) => {
        const clamped = Math.max(0, Math.min(1, p));
        const barH = Math.max(2, clamped * (cssH - 6));
        const x = padX + i * step + (step - rectW) / 2;
        ctx.fillRect(x, (cssH - barH) / 2, rectW, barH);
      });
    };
    draw();
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(draw);
    ro.observe(canvas);
    return () => ro.disconnect();
  }, [peaks, resolvedColor]);

  return (
    <canvas
      ref={ref}
      aria-hidden="true"
      width={640}
      height={28}
      className="block h-7 w-full rounded-lg border border-hair/[0.09] bg-canvas"
    />
  );
}

export function SegmentTimeline({
  segments,
  catalog,
  targetLanguage = "hi-IN",
  baselineModel = "bulbul:v4-flash",
  numSpeakers = 1,
  isLiveMode = false,
  labMode = false,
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
  const [batchBusy, setBatchBusy] = useState(false);
  const [redubError, setRedubError] = useState<string | null>(null);
  const [soundHintSegId, setSoundHintSegId] = useState<string | null>(null);
  const [compareSeg, setCompareSeg] = useState<Segment | null>(null);

  // Single token-guarded audio preview hook so rapid clicks never clobber state or hide decode errors
  const preview = useClipPreview();
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const rowRefs = useRef<Record<string, HTMLDivElement | null>>({});
  const playingKey = preview.playingKey;
  const stopPreview = preview.stop;

  // Keep the active playhead segment visible without hijacking focus while editing or ignoring reduced motion.
  useEffect(() => {
    const container = scrollContainerRef.current;
    const row = activeSegmentId ? rowRefs.current[activeSegmentId] : null;
    if (!container || !row) return;
    const activeEl = document.activeElement as HTMLElement | null;
    if (
      activeEl &&
      container.contains(activeEl) &&
      (activeEl.tagName === "TEXTAREA" || activeEl.tagName === "INPUT")
    ) {
      return;
    }
    const rowTop = row.offsetTop;
    const rowBottom = rowTop + row.offsetHeight;
    const viewTop = container.scrollTop;
    const viewBottom = viewTop + container.clientHeight;
    if (rowTop < viewTop + 8 || rowBottom > viewBottom - 8) {
      const reduced =
        typeof window !== "undefined" &&
        window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
      container.scrollTo({
        top: Math.max(0, rowTop - container.clientHeight / 2 + row.offsetHeight / 2),
        behavior: reduced ? "auto" : "smooth",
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

  const resetDraft = (seg: Segment) => {
    setDrafts((prev) => {
      if (!(seg.id in prev)) return prev;
      const next = { ...prev };
      delete next[seg.id];
      return next;
    });
  };

  const toggleSoundTag = (seg: Segment, tag: string) => {
    const cur = getDraft(seg);
    const existing = cur.params.sound_tags ?? [];
    if (!existing.includes(tag) && existing.length >= 2) {
      setSoundHintSegId(seg.id);
      return;
    }
    setSoundHintSegId(null);
    const next = existing.includes(tag)
      ? existing.filter((t) => t !== tag)
      : [...existing, tag];
    updateDraft(seg, {
      params: { ...cur.params, sound_tags: next },
    });
  };

  const handleRedub = async (seg: Segment, target: "beta" | "baseline") => {
    const draft = getDraft(seg);
    stopPreview();
    setRedubError(null);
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
    } catch (err) {
      setRedubError(
        err instanceof Error
          ? `Line #${seg.order_index + 1}: ${err.message}`
          : `Failed to re-dub line #${seg.order_index + 1}.`
      );
    } finally {
      setBusyMap((prev) => {
        const next = { ...prev };
        delete next[seg.id];
        return next;
      });
    }
  };

  const handleRedubSilentSegments = async (list: Segment[]) => {
    if (batchBusy || list.length === 0) return;
    stopPreview();
    setRedubError(null);
    setBatchBusy(true);
    try {
      for (const seg of list) {
        setBusyMap((prev) => ({ ...prev, [seg.id]: "beta" }));
        try {
          await onRedub(seg.id, { target: "beta", force_refresh: true });
        } catch (err) {
          setRedubError(
            err instanceof Error
              ? `Line #${seg.order_index + 1}: ${err.message}`
              : `Failed to re-dub line #${seg.order_index + 1}.`
          );
          break;
        } finally {
          setBusyMap((prev) => {
            const next = { ...prev };
            delete next[seg.id];
            return next;
          });
        }
      }
    } finally {
      setBatchBusy(false);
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

  const [filterMode, setFilterMode] = useState<"all" | "issues" | "edited">("all");
  const isSegmentDirty = (seg: Segment) => {
    const draft = drafts[seg.id];
    if (!draft) return false;
    return (
      draft.text !== seg.dub_text ||
      draft.speakerId !== seg.speaker_id ||
      draft.ttsModel !== (seg.tts_model || seg.qa_metrics.model || "bulbul:v4-pro") ||
      (draft.params.emotion_tag ?? null) !== (seg.pro_params?.emotion_tag ?? null) ||
      (draft.params.pace ?? 1.0) !== (seg.pro_params?.pace ?? 1.0) ||
      (draft.params.pitch ?? 0.0) !== (seg.pro_params?.pitch ?? 0.0) ||
      (draft.params.loudness ?? 1.0) !== (seg.pro_params?.loudness ?? 1.0) ||
      (draft.params.sound_tags ?? []).join(",") !== (seg.pro_params?.sound_tags ?? []).join(",")
    );
  };
  const isSegmentIssue = (seg: Segment) => {
    const qa = seg.qa_metrics;
    const ttsDur = typeof qa?.duration_ms === "number" ? qa.duration_ms : 0;
    const hasDeadTail =
      Boolean(seg.beta_audio_url) && ttsDur > 0 && seg.duration_ms >= 2000 && seg.duration_ms - ttsDur >= 1500;
    return Boolean(
      qa.clipping_flag || qa.abrupt_cutoff_flag || qa.dead_air_flag || seg.timing_overflow_warning || hasDeadTail
    );
  };
  const issueCount = useMemo(() => segments.filter(isSegmentIssue).length, [segments]);
  const editedCount = useMemo(() => segments.filter(isSegmentDirty).length, [segments, drafts]);
  const visibleEntries = useMemo(
    () =>
      segments
        .map((seg, idx) => ({ seg, idx }))
        .filter(({ seg }) =>
          filterMode === "issues"
            ? isSegmentIssue(seg)
            : filterMode === "edited"
            ? isSegmentDirty(seg)
            : true
        ),
    [segments, filterMode, drafts]
  );

  return (
    <div className="flex h-full min-h-0 w-full min-w-0 max-w-full flex-col">
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-hair/[0.08] bg-panel px-3.5 py-2.5">
        <div className="flex flex-wrap items-center gap-2">
          <h3 className="text-sm font-semibold text-ink">
            {t("seg.title")}
          </h3>
          <span className="font-mono-num rounded-md bg-inset px-1.5 py-0.5 text-[11px] font-medium text-sig-am-ink">
            {filterMode === "all" ? segments.length : `${visibleEntries.length}/${segments.length}`}
          </span>
          {segments.length > 6 && (issueCount > 0 || editedCount > 0 || filterMode !== "all") && (
            <div role="group" aria-label="Filter segments" className="flex items-center gap-1">
              {(
                [
                  { id: "all", label: "All" },
                  ...(issueCount > 0 || filterMode === "issues" ? [{ id: "issues", label: `Issues ${issueCount}` }] : []),
                  ...(editedCount > 0 || filterMode === "edited" ? [{ id: "edited", label: `Edited ${editedCount}` }] : []),
                ] as Array<{ id: "all" | "issues" | "edited"; label: string }>
              ).map((f) => (
                <button
                  key={f.id}
                  type="button"
                  aria-pressed={filterMode === f.id}
                  onClick={() => setFilterMode(f.id)}
                  className={`font-mono-num rounded-md border px-2 py-0.5 text-[11px] font-medium transition ${
                    filterMode === f.id
                      ? "border-sig-ind/50 bg-sig-ind/[0.14] text-ink"
                      : "border-transparent bg-inset text-mute hover:text-ink-2"
                  }`}
                >
                  {f.label}
                </button>
              ))}
            </div>
          )}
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
          className="flex shrink-0 items-center justify-between gap-2 border-b border-sig-am/30 bg-sig-am/10 px-3.5 py-2 text-xs text-sig-am-soft"
        >
          <span className="min-w-0 flex-1">{preview.previewError}</span>
          <button
            type="button"
            onClick={() => preview.setPreviewError(null)}
            className="min-h-[24px] shrink-0 font-semibold underline hover:text-ink"
          >
            Dismiss
          </button>
        </div>
      )}

      {redubError && (
        <div
          role="alert"
          className="flex shrink-0 items-center justify-between gap-2 border-b border-sig-no/30 bg-sig-no/10 px-3.5 py-2 text-xs text-sig-no-soft"
        >
          <span className="min-w-0 flex-1">{redubError}</span>
          <button
            type="button"
            onClick={() => setRedubError(null)}
            aria-label="Dismiss re-dub error"
            className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-sig-no-soft/80 transition hover:bg-hair/[0.08] hover:text-ink"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {silentSegments.length > 0 && (
        <div
          role="alert"
          className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-sig-no/30 bg-sig-no/10 px-3.5 py-2 text-[11px] text-sig-no-soft"
        >
          <span>
            <strong className="font-semibold text-sig-no-ink">Silent audio detected: </strong>
            Line{silentSegments.length > 1 ? "s" : ""}{" "}
            {silentSegments.map((s) => `#${s.order_index + 1}`).join(", ")} below −45 dBFS.
          </span>
          <div className="flex shrink-0 flex-wrap items-center gap-1.5">
            <button
              type="button"
              disabled={batchBusy || Boolean(busyMap[silentSegments[0].id])}
              onClick={() => void handleRedubSilentSegments([silentSegments[0]])}
              title="Re-synthesizes this line bypassing cache (uses API credits in LIVE mode)"
              className="inline-flex min-h-[26px] shrink-0 items-center gap-1.5 rounded-lg bg-sig-no px-2.5 py-1 text-[11px] font-semibold text-sig-on-no transition hover:brightness-105 disabled:opacity-50"
            >
              {busyMap[silentSegments[0].id] && <Loader2 className="h-3 w-3 motion-safe:animate-spin" />}
              <span>Re-dub #{silentSegments[0].order_index + 1}</span>
              <span className="font-mono-num rounded border border-current/25 px-1 text-[11px] leading-tight">
                {isLiveMode ? "LIVE" : "0 cr"}
              </span>
            </button>
            {silentSegments.length > 1 && (
              <button
                type="button"
                disabled={batchBusy || silentSegments.some((s) => Boolean(busyMap[s.id]))}
                onClick={() => void handleRedubSilentSegments(silentSegments)}
                title="Re-synthesizes each silent line sequentially bypassing cache (uses API credits in LIVE mode)"
                className="inline-flex min-h-[26px] shrink-0 items-center gap-1.5 rounded-lg border border-sig-no/45 bg-sig-no/15 px-2.5 py-1 text-[11px] font-semibold text-sig-no-soft transition hover:bg-sig-no/25 disabled:opacity-50"
              >
                {batchBusy && <Loader2 className="h-3 w-3 motion-safe:animate-spin" />}
                <span>Re-dub all ({silentSegments.length})</span>
                <span className="font-mono-num rounded border border-current/25 px-1 text-[11px] leading-tight">
                  {isLiveMode ? "LIVE" : "0 cr"}
                </span>
              </button>
            )}
          </div>
        </div>
      )}

      <div
        ref={scrollContainerRef}
        className="relative min-h-0 flex-1 divide-y divide-hair/[0.06] overflow-y-auto"
      >
      {segments.length === 0 && (
        <div className="p-6">
          <div className="studio-card-inset px-4 py-10 text-center text-xs text-mute">
            No transcript lines yet. Once dubbing finishes, each line will appear here for editing and A/B comparison.
          </div>
        </div>
      )}
      {visibleEntries.length === 0 && segments.length > 0 && (
        <div className="p-6">
          <div className="studio-card-inset space-y-2 px-4 py-8 text-center text-xs text-mute">
            <p>No lines match the current filter.</p>
            <button
              type="button"
              onClick={() => setFilterMode("all")}
              className="studio-btn studio-btn-secondary px-3 py-1 text-xs"
            >
              Show all lines
            </button>
          </div>
        </div>
      )}
      {visibleEntries.map(({ seg, idx }) => {
        const draft = getDraft(seg);
        const isDirty =
          draft.text !== seg.dub_text ||
          draft.speakerId !== seg.speaker_id ||
          draft.ttsModel !== (seg.tts_model || seg.qa_metrics.model || "bulbul:v4-pro") ||
          (draft.params.emotion_tag ?? null) !== (seg.pro_params?.emotion_tag ?? null) ||
          (draft.params.pace ?? 1.0) !== (seg.pro_params?.pace ?? 1.0) ||
          (draft.params.pitch ?? 0.0) !== (seg.pro_params?.pitch ?? 0.0) ||
          (draft.params.loudness ?? 1.0) !== (seg.pro_params?.loudness ?? 1.0) ||
          (draft.params.sound_tags ?? []).join(",") !== (seg.pro_params?.sound_tags ?? []).join(",");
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
        const overLimit = charLen > charLimit;
        const textMaxLen = Math.max(1, charLimit - tagOverhead);
        const segBusy = busyMap[seg.id];
        const modelBadge =
          segModel === "bulbul:v4-pro"
            ? { text: "PRO", cls: "bg-sig-ind/[0.12] text-sig-ind-soft" }
            : segModel === "bulbul:v4-flash"
            ? { text: "FLASH", cls: "bg-sig-am/[0.12] text-sig-am-ink" }
            : { text: "V3", cls: "bg-sig-ok/[0.12] text-sig-ok-ink" };
        const betaKey = `${seg.id}:beta`;
        const baseKey = `${seg.id}:baseline`;
        const isBetaPlaying = playingKey === betaKey;
        const isBasePlaying = playingKey === baseKey;
        const panelId = `seg-panel-${seg.id}`;
        const dubInputId = `seg-dub-${seg.id}`;

        return (
          <div
            key={seg.id}
            ref={(el) => {
              rowRefs.current[seg.id] = el;
            }}
            className={`border-s-2 transition-colors duration-150 ${
              isActive
                ? "border-s-sig-or bg-elevated/80"
                : isOpen
                ? "border-s-sig-ind/60 bg-inset/60"
                : "border-s-transparent hover:bg-inset/45"
            }`}
          >
            {/* Scannable Studio Row */}
            <div className="flex items-start gap-2.5 px-3.5 py-2.5">
              <div className="min-w-0 flex-1 text-start">
                <div className="mb-1 flex flex-wrap items-center gap-2">
                  <span
                    aria-hidden="true"
                    className="font-mono-num rounded px-0.5 text-[11px] font-semibold text-mute"
                  >
                    {String(idx + 1).padStart(2, "0")}
                  </span>
                  <button
                    type="button"
                    dir="ltr"
                    onClick={() => onJumpTo(seg.start_ms)}
                    title="Jump video here"
                    className={`font-mono-num inline-flex min-h-[24px] items-center rounded px-1 py-0.5 text-[11px] transition hover:underline [unicode-bidi:isolate] ${
                      isActive ? "text-sig-am-ink" : "text-mute hover:text-ink-2"
                    }`}
                  >
                    {formatTimecodeMs(seg.start_ms, true)} – {formatTimecodeMs(seg.end_ms, true)}
                  </button>

                  <span
                    title={`Synthesized with ${segModel}`}
                    className={`rounded px-1.5 py-0.5 text-[11px] font-semibold leading-none uppercase tracking-wide ${modelBadge.cls}`}
                  >
                    {modelBadge.text}
                  </span>

                  {spBadgeStyle && seg.source_speaker_label && (
                    <span
                      title={`Detected source speaker (${seg.source_speaker_label}) · Voice: ${draft.speakerId}`}
                      className={`font-mono-num rounded border px-1.5 py-0.5 text-[11px] font-semibold leading-none ${spBadgeStyle.pillCls}`}
                    >
                      {spBadgeStyle.short}
                    </span>
                  )}

                  {isDirty && (
                    <span className="font-mono-num rounded bg-sig-am/[0.15] px-1.5 py-0.5 text-[11px] font-semibold leading-none text-sig-am-ink">
                      Edited
                    </span>
                  )}

                  {supportsTags && draft.params.emotion_tag && (
                    <span className="font-mono-num hidden rounded bg-sig-or/[0.12] px-1.5 py-0.5 text-[11px] leading-none text-sig-am-ink sm:inline-block">
                      &lt;{draft.params.emotion_tag}&gt;
                    </span>
                  )}

                  {supportsTags &&
                    (draft.params.sound_tags ?? []).slice(0, 1).map((tg) => (
                      <span
                        key={tg}
                        className="font-mono-num hidden rounded bg-hair/[0.06] px-1.5 py-0.5 text-[11px] leading-none text-ink-2 xl:inline-block"
                      >
                        [{tg}]
                      </span>
                    ))}

                  {seg.timing_overflow_warning ? (
                    <span
                      role="img"
                      aria-label="Timing overflow — tighten text"
                      title="Timing overflow — tighten text"
                      className="inline-flex items-center text-sig-no-ink"
                    >
                      <AlertTriangle className="h-3.5 w-3.5" />
                    </span>
                  ) : hasFlag ? (
                    <span
                      role="img"
                      aria-label="Audio quality alert detected"
                      title="Audio quality alert detected"
                      className="inline-flex items-center text-sig-am-ink"
                    >
                      <AlertTriangle className="h-3.5 w-3.5" />
                    </span>
                  ) : hasDeadTail ? (
                    <span
                      role="img"
                      aria-label={`Voice ends ${(tailGapMs / 1000).toFixed(1)} seconds before line ends`}
                      title={`Voice ends ${(tailGapMs / 1000).toFixed(1)}s before this line ends (${formatTimecodeMs(ttsDurMs, true)} spoken in ${formatTimecodeMs(seg.duration_ms, true)}). Expand the wording or lower pace, then re-dub.`}
                      className="font-mono-num inline-flex items-center gap-1 rounded bg-sig-am/[0.12] px-1.5 py-0.5 text-[11px] leading-none text-sig-am-ink"
                    >
                      <AlertTriangle className="h-2.5 w-2.5" />
                      {(tailGapMs / 1000).toFixed(1)}s gap
                    </span>
                  ) : (
                    <CheckCircle2
                      className="h-3.5 w-3.5 text-sig-ok-ink"
                      aria-label="Synthesized and synced"
                    />
                  )}
                </div>

                <button
                  type="button"
                  aria-expanded={isOpen}
                  aria-controls={panelId}
                  onClick={() => toggleExpand(seg.id)}
                  className="block w-full rounded text-start focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sig-ind"
                >
                  <p
                    dir="auto"
                    className={`break-words text-[14px] leading-[1.6] text-ink ${
                      isOpen ? "" : "line-clamp-2"
                    }`}
                  >
                    {draft.text}
                  </p>
                </button>
              </div>

              {/* Quick Row Play/Pause & Expand Icon Buttons */}
              <div className="flex shrink-0 items-center gap-1 pt-0.5">
                <button
                  type="button"
                  disabled={!seg.beta_audio_url}
                  onClick={(e) => {
                    e.stopPropagation();
                    toggleAudio(betaKey, seg.beta_audio_url);
                  }}
                  title={isBetaPlaying ? `Pause line ${idx + 1} (${shortSegModel})` : `Play line ${idx + 1} (${shortSegModel})`}
                  aria-label={isBetaPlaying ? `Pause line ${idx + 1} (${shortSegModel})` : `Play line ${idx + 1} (${shortSegModel})`}
                  className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-lg transition disabled:opacity-35 ${
                    isBetaPlaying
                      ? "bg-sig-or/[0.18] text-sig-am-ink"
                      : "text-mute hover:bg-hair/[0.06] hover:text-ink"
                  }`}
                >
                  {isBetaPlaying ? (
                    <Pause className="h-3.5 w-3.5" />
                  ) : (
                    <Play className="h-3.5 w-3.5" />
                  )}
                </button>

                <button
                  type="button"
                  tabIndex={-1}
                  aria-hidden="true"
                  onClick={() => toggleExpand(seg.id)}
                  className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-mute transition hover:bg-hair/[0.06] hover:text-ink"
                >
                  <ChevronDown
                    className={`h-4 w-4 transition-transform duration-200 ${
                      isOpen ? "rotate-180 text-sig-or-ink" : ""
                    }`}
                  />
                </button>
              </div>
            </div>

            {/* Lazy-rendered Collapsible Body (removes hidden tab stops & boosts perf) */}
            {isOpen && (
                <div id={panelId} className="space-y-3 border-t border-hair/[0.09] px-4 pb-4 pt-3 pixel-drop-in">
                  {/* Meta Pills Row */}
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="inline-flex items-center gap-1 rounded-full border border-sig-am/35 bg-sig-am/[0.12] px-2.5 py-0.5 text-[11px] font-medium text-sig-am-ink">
                        <Zap className="h-3 w-3" />
                        {seg.prosody.summary || "Steady"}
                      </span>
                      {labMode && seg.prism_scores?.model && (
                        <span
                          title={`Calibrated by ${seg.prism_scores.model} · intensity ${(seg.prism_scores.intensity_score ?? 0).toFixed(1)}/4`}
                          className="font-mono-num inline-flex items-center gap-1 rounded-full border border-sig-ind/35 bg-sig-ind/[0.12] px-2 py-0.5 text-[11px] uppercase text-sig-ind-soft"
                        >
                          PRISM{" "}
                          {Math.round(
                            (seg.emotion_confidence ?? seg.prism_scores.emotion_confidence ?? 0) * 100
                          )}
                          %
                        </span>
                      )}
                      {labMode && seg.translate_model && (
                        <span
                          title={`Drafted by ${seg.translate_model}`}
                          className="font-mono-num inline-flex items-center rounded-full border border-sig-ok/35 bg-sig-ok/10 px-2 py-0.5 text-[11px] uppercase text-sig-ok-ink"
                        >
                          {seg.translate_model}
                        </span>
                      )}
                      {seg.speed_factor_applied > 1.01 && (
                        <span className="font-mono-num rounded-full border border-hair/[0.09] bg-elevated px-2 py-0.5 text-[11px] text-ink">
                          {seg.speed_factor_applied.toFixed(2)}×
                        </span>
                      )}
                      {seg.timing_overflow_warning && (
                        <span className="inline-flex items-center gap-1 rounded-full border border-sig-no/40 bg-sig-no/10 px-2 py-0.5 text-[11px] font-semibold text-sig-no-ink">
                          <AlertTriangle className="h-3 w-3" />
                          {t("seg.tightenText")}
                        </span>
                      )}
                      {hasDeadTail && (
                        <span className="font-mono-num inline-flex items-center gap-1 rounded-full border border-sig-am/35 bg-sig-am/10 px-2 py-0.5 text-[11px] text-sig-am-ink">
                          Ends {(tailGapMs / 1000).toFixed(1)}s early ({formatTimecodeMs(ttsDurMs, true)} / {formatTimecodeMs(seg.duration_ms, true)})
                        </span>
                      )}
                    </div>

                    <button
                      type="button"
                      onClick={() => onFlagBug(seg)}
                      className="inline-flex min-h-[26px] items-center gap-1 rounded-lg border border-hair/[0.09] bg-canvas px-2.5 py-1 text-[11px] font-semibold text-mute transition hover:border-sig-no/45 hover:text-sig-no-ink"
                    >
                      <Flag className="h-3 w-3" />
                      {t("seg.flag")}
                    </button>
                  </div>

                  {/* Source -> Editable Dub */}
                  <div className="grid gap-3 md:grid-cols-2">
                    <div className="rounded-lg border border-hair/[0.09] bg-canvas p-3">
                      <div className="font-mono-num mb-1 text-[11px] uppercase text-sig-ind-ink">
                        {t("seg.originalTranscript")}
                      </div>
                      <p dir="auto" className="break-words text-[13px] leading-relaxed text-ink-2">
                        {seg.source_text}
                      </p>
                      {labMode &&
                        seg.translated_draft_text &&
                        seg.translated_draft_text.trim() !== seg.dub_text.trim() && (
                          <div className="mt-2 border-t border-hair/[0.09] pt-1.5 text-xs text-sig-ok-ink/90">
                            <span className="font-mono-num text-[11px] font-semibold uppercase text-sig-ok-ink">
                              {seg.translate_model || "mayura:v1"} {t("seg.draft")}{" "}
                            </span>
                            {seg.translated_draft_text}
                          </div>
                        )}
                      {labMode && seg.prism_scores?.emotion_probabilities && (
                        <div className="mt-2 flex flex-wrap items-center gap-1 border-t border-hair/[0.09] pt-1.5">
                          <span className="font-mono-num me-1 text-[11px] font-semibold uppercase text-sig-ind-ink">
                            Prism:
                          </span>
                          {Object.entries(seg.prism_scores.emotion_probabilities)
                            .sort((a, b) => b[1] - a[1])
                            .slice(0, 3)
                            .map(([k, v]) => (
                              <span
                                key={k}
                                className="font-mono-num rounded-md border border-hair/[0.09] bg-inset px-1.5 py-0.5 text-[11px] text-sig-ind-soft"
                              >
                                {k} {Math.round(v * 100)}%
                              </span>
                            ))}
                        </div>
                      )}
                    </div>

                    <div className={`rounded-lg border bg-canvas p-3 ${overLimit ? "border-sig-no" : "border-hair/[0.09] focus-within:border-sig-or focus-within:ring-2 focus-within:ring-sig-ind/60"}`}>
                      <div className="mb-1 flex items-center justify-between gap-2">
                        <label
                          htmlFor={dubInputId}
                          className="font-mono-num whitespace-nowrap text-[11px] uppercase text-sig-or-ink"
                        >
                          {t("seg.dubbedScript")}
                        </label>
                        <span
                          className={`font-mono-num shrink-0 text-[11px] ${
                            overLimit || charLen > charLimit - 20 ? "text-sig-no-ink" : "text-mute"
                          }`}
                        >
                          {charLen}/{charLimit}
                        </span>
                      </div>
                      <textarea
                        id={dubInputId}
                        dir="auto"
                        value={draft.text}
                        onChange={(e) => updateDraft(seg, { text: e.target.value })}
                        rows={3}
                        className="w-full resize-y bg-transparent text-[13px] leading-relaxed text-ink outline-none"
                      />
                      {overLimit && (
                        <p role="alert" className="mt-1 text-xs text-sig-no-ink">
                          Text + tags exceed {charLimit} characters. Remove a sound tag or shorten the line before re-dubbing.
                        </p>
                      )}
                    </div>
                  </div>

                  {/* Pro Controls */}
                  <div className="flex flex-col gap-3 border-t border-hair/[0.09] pt-3">
                    {/* Per-segment Voice Reassignment */}
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-[11px] font-medium text-mute">Voice</span>
                      <PixelSelect
                        ariaLabel={`Voice and model for line ${idx + 1}`}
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
                      {showSpeakerTags && seg.source_speaker_label && (
                        <span className="font-mono-num text-[11px] text-mute">
                          ({spBadgeStyle?.short}: {draft.speakerId})
                        </span>
                      )}
                    </div>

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
                            className="min-w-[132px] max-w-full shrink-0"
                          />

                          <div className="flex shrink-0 flex-wrap items-center gap-1">
                            {(catalog?.sound_tags ?? ["LAUGH", "CRY", "SIGH", "COUGH"]).map((tag) => {
                              const active = (draft.params.sound_tags ?? []).includes(tag);
                              return (
                                <button
                                  key={tag}
                                  type="button"
                                  aria-pressed={active}
                                  onClick={() => toggleSoundTag(seg, tag)}
                                  className={`font-mono-num min-h-[26px] whitespace-nowrap rounded-lg border px-2 py-1 text-[11px] transition ${
                                    active
                                      ? "border-hair/[0.10] bg-sig-or text-sig-on-or"
                                      : "border-hair/[0.09] bg-canvas text-mute hover:border-hair/[0.18] hover:text-ink"
                                  }`}
                                >
                                  [{tag}]
                                </button>
                              );
                            })}
                          </div>
                          <span className="font-mono-num text-[11px] text-mute">
                            {(draft.params.sound_tags ?? []).length}/2 max
                          </span>
                          {soundHintSegId === seg.id && (
                            <span role="status" aria-live="polite" className="text-[11px] text-sig-am-ink">
                              {t("seg.soundCapHint")}
                            </span>
                          )}
                        </>
                      ) : (
                        <span className="rounded-lg border border-hair/[0.09] bg-canvas px-2.5 py-1 text-[11px] text-mute">
                          {t("seg.noTagsModel", { model: segModel })}
                        </span>
                      )}
                    </div>

                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                      <label className="flex flex-col gap-1 text-[11px] text-mute">
                        <span className="flex items-center justify-between">
                          <span>{t("seg.pace")}</span>
                          <span className="font-mono-num text-ink">
                            {(draft.params.pace ?? 1.0).toFixed(2)}×
                          </span>
                        </span>
                        <input
                          type="range"
                          aria-valuetext={`${(draft.params.pace ?? 1.0).toFixed(2)} times`}
                          min={0.5}
                          max={2.0}
                          step={0.05}
                          value={draft.params.pace ?? 1.0}
                          onChange={(e) =>
                            updateDraft(seg, {
                              params: { ...draft.params, pace: Number(e.target.value) },
                            })
                          }
                          className="studio-range w-full"
                        />
                      </label>

                      <label className="flex flex-col gap-1 text-[11px] text-mute">
                        <span className="flex items-center justify-between">
                          <span>{t("seg.pitch")}</span>
                          <span className="font-mono-num text-ink">
                            {(draft.params.pitch ?? 0.0) > 0 ? "+" : ""}
                            {(draft.params.pitch ?? 0.0).toFixed(2)}
                          </span>
                        </span>
                        <input
                          type="range"
                          aria-valuetext={`${(draft.params.pitch ?? 0.0) > 0 ? "+" : ""}${(draft.params.pitch ?? 0.0).toFixed(2)}`}
                          min={-0.5}
                          max={0.5}
                          step={0.05}
                          value={draft.params.pitch ?? 0.0}
                          onChange={(e) =>
                            updateDraft(seg, {
                              params: { ...draft.params, pitch: Number(e.target.value) },
                            })
                          }
                          className="studio-range w-full"
                        />
                      </label>

                      <label className="flex flex-col gap-1 text-[11px] text-mute">
                        <span className="flex items-center justify-between">
                          <span>{t("seg.loudness")}</span>
                          <span className="font-mono-num text-ink">
                            {(draft.params.loudness ?? 1.0).toFixed(2)}×
                          </span>
                        </span>
                        <input
                          type="range"
                          aria-valuetext={`${(draft.params.loudness ?? 1.0).toFixed(2)} times`}
                          min={0.5}
                          max={2.0}
                          step={0.05}
                          value={draft.params.loudness ?? 1.0}
                          onChange={(e) =>
                            updateDraft(seg, {
                              params: { ...draft.params, loudness: Number(e.target.value) },
                            })
                          }
                          className="studio-range w-full"
                        />
                      </label>
                    </div>

                    {/* Action Buttons */}
                    <div className="flex flex-wrap items-center justify-end gap-2">
                      {isDirty && (
                        <button
                          type="button"
                          onClick={() => resetDraft(seg)}
                          disabled={Boolean(segBusy)}
                          className="studio-btn studio-btn-ghost inline-flex min-h-[36px] items-center gap-1.5 px-3 py-1 text-[11px] disabled:opacity-40 sm:min-h-[28px]"
                        >
                          Revert
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => toggleAudio(betaKey, seg.beta_audio_url)}
                        disabled={!seg.beta_audio_url}
                        className={`inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border px-3 py-1 text-[11px] font-semibold transition disabled:opacity-40 sm:min-h-[28px] ${
                          isBetaPlaying
                            ? "border-hair/[0.10] bg-sig-or text-sig-on-or"
                            : "border-hair/[0.10] bg-inset text-ink hover:bg-elevated"
                        }`}
                      >
                        {isBetaPlaying ? (
                          <Pause className="h-3 w-3" />
                        ) : (
                          <Play className="h-3 w-3 text-sig-or-ink" />
                        )}
                        {isBetaPlaying
                          ? t("seg.pause", { model: shortSegModel })
                          : t("seg.play", { model: shortSegModel })}
                      </button>

                      <button
                        type="button"
                        onClick={() => handleRedub(seg, "beta")}
                        disabled={Boolean(segBusy) || overLimit}
                        title={
                          overLimit
                            ? `Line exceeds ${charLimit}-character limit`
                            : "Re-dubs only this line (uses cached result if unchanged)"
                        }
                        className="studio-btn studio-btn-primary inline-flex min-h-[36px] items-center gap-1.5 px-3 py-1 text-[11px] disabled:opacity-50 sm:min-h-[28px]"
                      >
                        {segBusy === "beta" ? (
                          <Loader2 className="h-3 w-3 motion-safe:animate-spin" />
                        ) : (
                          <RefreshCw className="h-3 w-3" />
                        )}
                        <span>{t("seg.redubLine")}</span>
                        <span className="font-mono-num rounded border border-current/25 px-1 text-[11px] leading-tight">
                          {!isLiveMode ? "0 cr" : !isDirty && seg.beta_audio_url ? "Cached · 0 cr" : "LIVE"}
                        </span>
                      </button>

                      {seg.baseline_audio_url ? (
                        <div className="inline-flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => toggleAudio(baseKey, seg.baseline_audio_url)}
                            disabled={Boolean(segBusy)}
                            title={`Play cached ${resolvedBaseModel}${baseSpeaker ? ` · ${baseSpeaker}` : ""} · ${baseLang}`}
                            className={`inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border px-3 py-1 text-[11px] font-semibold transition disabled:opacity-50 sm:min-h-[28px] ${
                              isBasePlaying
                                ? "border-hair/[0.10] bg-sig-ind text-sig-on-ind"
                                : "border-sig-ind/45 bg-elevated text-ink hover:bg-sig-ind-deep hover:text-sig-on-ind-deep"
                            }`}
                          >
                            {isBasePlaying ? (
                              <Pause className="h-3 w-3" />
                            ) : (
                              <GitCompare className="h-3 w-3 text-sig-ind-ink" />
                            )}
                            {isBasePlaying
                              ? t("seg.pause", { model: shortBaseModel })
                              : t("seg.play", { model: shortBaseModel })}
                          </button>
                          <button
                            type="button"
                            onClick={() => setCompareSeg(seg)}
                            disabled={Boolean(segBusy)}
                            aria-label={`Change A/B compare settings for line ${idx + 1}`}
                            title="Change compare model, language, gender & voice"
                            className="flex h-8 w-8 items-center justify-center rounded-lg border border-hair/[0.09] bg-inset text-mute transition hover:border-sig-ind/50 hover:text-ink disabled:opacity-50"
                          >
                            {segBusy === "baseline" ? (
                              <Loader2 className="h-3 w-3 motion-safe:animate-spin" />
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
                          className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border border-sig-ind/45 bg-elevated px-3 py-1 text-[11px] font-semibold text-ink transition hover:bg-sig-ind-deep hover:text-sig-on-ind-deep disabled:opacity-50 sm:min-h-[28px]"
                        >
                          {segBusy === "baseline" ? (
                            <Loader2 className="h-3 w-3 motion-safe:animate-spin" />
                          ) : (
                            <GitCompare className="h-3 w-3 text-sig-ind-ink" />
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
        <Suspense fallback={null}>
        <ABCompareModal
          segment={compareSeg}
          catalog={catalog}
          defaultTargetLanguage={targetLanguage}
          defaultBaselineModel={baselineModel}
          isLiveMode={isLiveMode}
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
        </Suspense>
      )}
    </div>
  );
}
