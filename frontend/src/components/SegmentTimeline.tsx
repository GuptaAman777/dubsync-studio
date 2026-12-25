import { useEffect, useRef, useState } from "react";
import {
  AlertTriangle,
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
import { ABCompareModal } from "./ABCompareModal";
import { PixelSelect } from "./PixelSelect";

interface SegmentTimelineProps {
  segments: Segment[];
  catalog: ConfigCatalog | null;
  targetLanguage?: string;
  baselineModel?: string;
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
    const w = canvas.width;
    const h = canvas.height;
    ctx.clearRect(0, 0, w, h);
    const data = peaks.length > 0 ? peaks : Array(40).fill(0.08);
    const padX = 6;
    const innerW = w - padX * 2;
    const step = innerW / data.length;
    const rectW = Math.max(2, step - 3);
    ctx.fillStyle = color;
    data.forEach((p, i) => {
      const clamped = Math.max(0, Math.min(1, p));
      const barH = Math.max(2, clamped * (h - 6));
      const x = padX + i * step + (step - rectW) / 2;
      ctx.fillRect(x, (h - barH) / 2, rectW, barH);
    });
  }, [peaks, color]);

  return (
    <canvas
      ref={ref}
      width={640}
      height={28}
      className="block h-7 w-full rounded-[4px] border border-[#2A2D55] bg-[#0E0F26]"
    />
  );
}

export function SegmentTimeline({
  segments,
  catalog,
  targetLanguage = "hi-IN",
  baselineModel = "bulbul:v4-flash",
  activeSegmentId,
  pauseSignal,
  onPreviewPlay,
  onJumpTo,
  onRedub,
  onFlagBug,
}: SegmentTimelineProps) {
  const [drafts, setDrafts] = useState<
    Record<string, { baseVersion: string; text: string; params: ProParams }>
  >({});
  const [expandedIds, setExpandedIds] = useState<Record<string, boolean>>({});
  const [busyId, setBusyId] = useState<string | null>(null);
  const [busyMode, setBusyMode] = useState<"beta" | "baseline" | null>(null);
  const [compareSeg, setCompareSeg] = useState<Segment | null>(null);

  // Single shared audio element so previews NEVER overlap and can pause cleanly.
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const [playingKey, setPlayingKey] = useState<string | null>(null);

  const stopPreview = () => {
    const el = audioRef.current;
    if (el) {
      el.pause();
      el.currentTime = 0;
    }
    setPlayingKey(null);
  };

  // Stop preview when main DualVideoPlayer starts playing
  useEffect(() => {
    if (pauseSignal > 0) stopPreview();
  }, [pauseSignal]);

  // Cleanup on unmount
  useEffect(() => {
    return () => {
      const el = audioRef.current;
      if (el) {
        el.pause();
        el.src = "";
      }
    };
  }, []);

  const toggleAudio = (key: string, url: string | null) => {
    if (!url) return;
    if (playingKey === key) {
      stopPreview();
      return;
    }
    onPreviewPlay();
    if (!audioRef.current) {
      audioRef.current = new Audio();
      audioRef.current.onended = () => setPlayingKey(null);
      audioRef.current.onerror = () => setPlayingKey(null);
    }
    const el = audioRef.current;
    el.pause();
    el.src = url;
    el.currentTime = 0;
    setPlayingKey(key);
    el.play().catch(() => setPlayingKey(null));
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
    `${seg.beta_cache_key ?? ""}|${seg.speaker_id ?? ""}|${seg.dub_text ?? ""}`;

  const getDraft = (seg: Segment) => {
    const version = segVersion(seg);
    const saved = drafts[seg.id];
    if (saved && saved.baseVersion === version) {
      return saved;
    }
    return {
      baseVersion: version,
      text: seg.dub_text,
      params: { ...seg.pro_params },
    };
  };

  const updateDraft = (
    seg: Segment,
    patch: Partial<{ text: string; params: ProParams }>
  ) => {
    const version = segVersion(seg);
    setDrafts((prev) => {
      const saved = prev[seg.id];
      const cur =
        saved && saved.baseVersion === version
          ? saved
          : { baseVersion: version, text: seg.dub_text, params: { ...seg.pro_params } };
      return {
        ...prev,
        [seg.id]: {
          baseVersion: version,
          text: patch.text ?? cur.text,
          params: patch.params ?? cur.params,
        },
      };
    });
  };

  const toggleSoundTag = (seg: Segment, tag: string) => {
    const cur = getDraft(seg);
    const existing = cur.params.sound_tags ?? [];
    const next = existing.includes(tag)
      ? existing.filter((t) => t !== tag)
      : [...existing, tag].slice(0, 2);
    updateDraft(seg, { params: { ...cur.params, sound_tags: next } });
  };

  const handleRedub = async (seg: Segment, target: "beta" | "baseline") => {
    const draft = getDraft(seg);
    stopPreview();
    setBusyId(seg.id);
    setBusyMode(target);
    try {
      const segModel = seg.tts_model || seg.qa_metrics.model || "bulbul:v4-pro";
      const supportsTags = segModel === "bulbul:v4-pro";
      await onRedub(seg.id, {
        target,
        dub_text: draft.text,
        tts_model: target === "beta" ? segModel : undefined,
        pro_params: supportsTags
          ? draft.params
          : { ...draft.params, emotion_tag: null, sound_tags: [] },
      });
    } finally {
      setBusyId(null);
      setBusyMode(null);
    }
  };

  const fmtMs = (ms: number) => `${(ms / 1000).toFixed(1)}s`;

  return (
    <div className="space-y-2.5">
      <div className="flex flex-wrap items-center justify-between gap-2 px-0.5 pb-1">
        <div className="flex items-center gap-2.5">
          <h3 className="text-lg font-semibold tracking-[-0.02em] text-[#F1F1F7]">
            Timeline Segments
          </h3>
          <span className="font-pixel rounded-[4px] border border-[#2A2D55] bg-[#22255A] px-2 py-0.5 text-[11px] text-[#FFB053]">
            {segments.length}
          </span>
        </div>

        <button
          type="button"
          onClick={toggleExpandAll}
          className="flex items-center gap-1.5 rounded-full border border-[#2A2D55] bg-[#181A3A] px-3 py-1 text-[11px] font-semibold text-[#A6A9C8] transition hover:border-[#F1F1F7] hover:text-[#F1F1F7]"
        >
          {allExpanded ? (
            <>
              <ChevronsDownUp className="h-3.5 w-3.5" />
              Collapse all
            </>
          ) : (
            <>
              <ChevronsUpDown className="h-3.5 w-3.5" />
              Expand all
            </>
          )}
        </button>
      </div>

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
        const segModel = seg.tts_model || seg.qa_metrics.model || "bulbul:v4-pro";
        const shortSegModel = segModel.replace("bulbul:", "");
        const resolvedBaseModel = seg.baseline_qa_metrics?.model || baselineModel || "bulbul:v4-flash";
        const shortBaseModel = resolvedBaseModel.replace("bulbul:", "");
        const baseSpeaker = seg.baseline_qa_metrics?.speaker_id || "";
        const baseLang = seg.baseline_qa_metrics?.language_code || targetLanguage;
        const supportsTags = segModel === "bulbul:v4-pro";
        const charLen =
          draft.text.length +
          (supportsTags && draft.params.emotion_tag ? draft.params.emotion_tag.length + 2 : 0);
        const charLimit = supportsTags ? 500 : 2500;
        const modelBadge =
          segModel === "bulbul:v4-pro"
            ? { text: "PRO", cls: "border-[#E96C2F]/70 bg-[#3A2212] text-[#FFB053]" }
            : segModel === "bulbul:v4-flash"
            ? { text: "FLASH", cls: "border-[#8196F8]/70 bg-[#1B224D] text-[#A8B8FF]" }
            : { text: "V3", cls: "border-[#6FD39C]/70 bg-[#13262B] text-[#6FD39C]" };
        const betaKey = `${seg.id}:beta`;
        const baseKey = `${seg.id}:baseline`;
        const isBetaPlaying = playingKey === betaKey;
        const isBasePlaying = playingKey === baseKey;

        return (
          <div
            key={seg.id}
            className={`transition-all duration-150 ${
              isActive
                ? "pixel-card-beta"
                : isOpen
                ? "pixel-card"
                : "rounded-[6px] border-2 border-[#2A2D55] bg-[#181A3A] hover:border-[#F1F1F7]"
            }`}
          >
            {/* Compact Accordion Header Row */}
            <div
              role="button"
              tabIndex={0}
              aria-expanded={isOpen}
              onClick={() => toggleExpand(seg.id)}
              onKeyDown={(e) => {
                if (e.key === "Enter" || e.key === " ") {
                  e.preventDefault();
                  toggleExpand(seg.id);
                }
              }}
              className="flex cursor-pointer items-center gap-2 px-3 py-2.5 select-none"
            >
              <span className="font-pixel shrink-0 text-[10px] text-[#E96C2F]">
                {String(idx + 1).padStart(2, "0")}
              </span>

              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onJumpTo(seg.start_ms);
                }}
                title="Jump video here"
                className="font-pixel shrink-0 rounded-[4px] border border-[#8196F8]/60 bg-[#0E0F26] px-1.5 py-0.5 text-[9px] text-[#8196F8] hover:border-[#F1F1F7] hover:text-[#F1F1F7]"
              >
                {fmtMs(seg.start_ms)}–{fmtMs(seg.end_ms)}
              </button>

              <span className="min-w-0 flex-1 truncate text-xs font-medium text-[#F1F1F7]">
                {draft.text}
              </span>

              {supportsTags && draft.params.emotion_tag && (
                <span className="hidden shrink-0 rounded-[4px] border border-[#E96C2F]/60 bg-[#211B3F] px-1.5 py-0.5 font-mono text-[10px] text-[#FFB053] sm:inline-block">
                  &lt;{draft.params.emotion_tag}&gt;
                </span>
              )}

              {supportsTags &&
                (draft.params.sound_tags ?? []).slice(0, 1).map((t) => (
                  <span
                    key={t}
                    className="font-pixel hidden shrink-0 rounded-[4px] border border-[#2A2D55] bg-[#0E0F26] px-1.5 py-0.5 text-[8px] text-[#A6A9C8] xl:inline-block"
                  >
                    [{t}]
                  </span>
                ))}

              <span
                title={`Synthesized with ${segModel}`}
                className={`font-pixel hidden shrink-0 rounded-[3px] border px-1.5 py-0.5 text-[7.5px] uppercase sm:inline-block ${modelBadge.cls}`}
              >
                {modelBadge.text}
              </span>

              {seg.timing_overflow_warning && (
                <span
                  title="Timing overflow — tighten text"
                  className="shrink-0 text-[#FF8A80]"
                >
                  <AlertTriangle className="h-3.5 w-3.5" />
                </span>
              )}

              <span
                title={hasFlag ? "DSP QA alert detected" : "DSP QA healthy"}
                className={`inline-block h-2 w-2 shrink-0 rounded-[1px] border border-[#131313] ${
                  hasFlag ? "bg-[#FFB053]" : "bg-[#6FD39C]"
                }`}
              />

              {/* Quick Row Play/Pause Pro Button */}
              <button
                type="button"
                disabled={!seg.beta_audio_url}
                onClick={(e) => {
                  e.stopPropagation();
                  toggleAudio(betaKey, seg.beta_audio_url);
                }}
                title={isBetaPlaying ? `Pause ${shortSegModel} preview` : `Play ${shortSegModel} preview`}
                aria-label={isBetaPlaying ? `Pause ${shortSegModel} preview` : `Play ${shortSegModel} preview`}
                className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-full border-2 transition disabled:opacity-35 ${
                  isBetaPlaying
                    ? "border-[#131313] bg-[#E96C2F] text-[#131313]"
                    : "border-[#2A2D55] bg-[#0E0F26] text-[#F1F1F7] hover:border-[#F1F1F7]"
                }`}
              >
                {isBetaPlaying ? (
                  <Pause className="h-3 w-3" />
                ) : (
                  <Play className="h-3 w-3 translate-x-[0.5px]" />
                )}
              </button>

              <ChevronDown
                className={`h-4 w-4 shrink-0 text-[#A6A9C8] transition-transform duration-200 ${
                  isOpen ? "rotate-180 text-[#E96C2F]" : ""
                }`}
              />
            </div>

            {/* Animated Collapsible Body */}
            <div className="accordion-grid" data-open={isOpen ? "true" : "false"}>
              <div className="accordion-inner">
                <div className="space-y-3 border-t border-[#2A2D55] px-4 pb-4 pt-3">
                  {/* Meta Pills Row */}
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="inline-flex items-center gap-1 rounded-full border border-[#FFB053] bg-[#3A2A12] px-2.5 py-0.5 text-[11px] font-medium text-[#FFB053]">
                        <Zap className="h-3 w-3" />
                        {seg.prosody.summary || "Steady"}
                      </span>
                      {seg.prism_scores?.model && (
                        <span
                          title={`Calibrated by ${seg.prism_scores.model} · intensity ${(seg.prism_scores.intensity_score ?? 0).toFixed(1)}/4`}
                          className="font-pixel inline-flex items-center gap-1 rounded-full border border-[#8196F8] bg-[#1B224D] px-2 py-0.5 text-[8.5px] uppercase text-[#A8B8FF]"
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
                          className="font-pixel inline-flex items-center rounded-full border border-[#6FD39C]/70 bg-[#13262B] px-2 py-0.5 text-[8.5px] uppercase text-[#6FD39C]"
                        >
                          {seg.translate_model}
                        </span>
                      )}
                      {seg.speed_factor_applied > 1.01 && (
                        <span className="font-pixel rounded-full border border-[#2A2D55] bg-[#22255A] px-2 py-0.5 text-[9px] text-[#F1F1F7]">
                          {seg.speed_factor_applied.toFixed(2)}×
                        </span>
                      )}
                      {seg.timing_overflow_warning && (
                        <span className="inline-flex items-center gap-1 rounded-full border border-[#FF8A80] bg-[#2D1622] px-2 py-0.5 text-[10px] font-semibold text-[#FF8A80]">
                          <AlertTriangle className="h-3 w-3" />
                          Tighten text
                        </span>
                      )}
                    </div>

                    <button
                      type="button"
                      onClick={() => onFlagBug(seg)}
                      className="flex items-center gap-1 rounded-full border-2 border-[#2A2D55] bg-[#0E0F26] px-2.5 py-0.5 text-[11px] font-semibold text-[#A6A9C8] transition hover:border-[#FF8A80] hover:text-[#FF8A80]"
                    >
                      <Flag className="h-3 w-3" />
                      Flag
                    </button>
                  </div>

                  {/* Source -> Editable Dub */}
                  <div className="grid gap-3 md:grid-cols-2">
                    <div className="rounded-[6px] border border-[#2A2D55] bg-[#0E0F26] p-3">
                      <div className="font-pixel mb-1 text-[9px] uppercase text-[#8196F8]">
                        Original Transcript
                      </div>
                      <p className="text-xs leading-relaxed text-[#A6A9C8]">{seg.source_text}</p>
                      {seg.translated_draft_text &&
                        seg.translated_draft_text.trim() !== seg.dub_text.trim() && (
                          <div className="mt-2 border-t border-[#2A2D55] pt-1.5 text-[10px] text-[#6FD39C]/90">
                            <span className="font-pixel text-[8px] uppercase text-[#6FD39C]">
                              {seg.translate_model || "mayura:v1"} draft:{" "}
                            </span>
                            {seg.translated_draft_text}
                          </div>
                        )}
                      {seg.prism_scores?.emotion_probabilities && (
                        <div className="mt-2 flex flex-wrap items-center gap-1 border-t border-[#2A2D55] pt-1.5">
                          <span className="font-pixel mr-1 text-[7.5px] uppercase text-[#8196F8]">
                            Prism:
                          </span>
                          {Object.entries(seg.prism_scores.emotion_probabilities)
                            .sort((a, b) => b[1] - a[1])
                            .slice(0, 3)
                            .map(([k, v]) => (
                              <span
                                key={k}
                                className="rounded-[3px] border border-[#2A2D55] bg-[#181A3A] px-1.5 py-0.5 font-mono text-[9px] text-[#A8B8FF]"
                              >
                                {k} {Math.round(v * 100)}%
                              </span>
                            ))}
                        </div>
                      )}
                    </div>

                    <div className="rounded-[6px] border border-[#2A2D55] bg-[#0E0F26] p-3 focus-within:border-[#E96C2F]">
                      <div className="mb-1 flex items-center justify-between gap-2">
                        <span className="font-pixel whitespace-nowrap text-[9px] uppercase text-[#E96C2F]">
                          Dubbed Script (Native)
                        </span>
                        <span
                          className={`font-pixel shrink-0 text-[9px] ${
                            charLen > charLimit - 20 ? "text-[#FF8A80]" : "text-[#A6A9C8]"
                          }`}
                        >
                          {charLen}/{charLimit}
                        </span>
                      </div>
                      <textarea
                        value={draft.text}
                        onChange={(e) => updateDraft(seg, { text: e.target.value })}
                        rows={2}
                        className="w-full resize-none bg-transparent text-xs leading-relaxed text-[#F1F1F7] outline-none"
                      />
                    </div>
                  </div>

                  {/* Pro Controls */}
                  <div className="flex flex-col gap-2.5 border-t border-[#2A2D55] pt-3">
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
                                { value: "", label: "No emotion tag" },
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
                                    onClick={() => toggleSoundTag(seg, tag)}
                                    className={`font-pixel whitespace-nowrap rounded-[4px] border px-1.5 py-1 text-[9px] transition ${
                                      active
                                        ? "border-[#131313] bg-[#E96C2F] text-[#131313]"
                                        : "border-[#2A2D55] bg-[#0E0F26] text-[#A6A9C8] hover:border-[#F1F1F7] hover:text-[#F1F1F7]"
                                    }`}
                                  >
                                    [{tag}]
                                  </button>
                                );
                              })}
                            </div>
                          </>
                        ) : (
                          <span className="rounded-[4px] border border-[#2A2D55] bg-[#0E0F26] px-2.5 py-1 text-[10px] text-[#A6A9C8]">
                            No emotion/sound tags on <code>{segModel}</code> (automatically stripped)
                          </span>
                        )}
                      </div>

                      <div className="flex shrink-0 flex-wrap items-center gap-3">
                        <label className="flex items-center gap-1.5 text-[11px] text-[#A6A9C8]">
                          Pace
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
                          <span className="font-mono text-[11px] tabular-nums text-[#F1F1F7]">
                            {(draft.params.pace ?? 1.0).toFixed(2)}
                          </span>
                        </label>

                        <label className="flex items-center gap-1.5 text-[11px] text-[#A6A9C8]">
                          Pitch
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
                          <span className="font-mono text-[11px] tabular-nums text-[#F1F1F7]">
                            {(draft.params.pitch ?? 0.0).toFixed(2)}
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
                        className={`flex items-center gap-1 rounded-full border-2 px-3 py-1 text-[11px] font-semibold transition disabled:opacity-40 ${
                          isBetaPlaying
                            ? "border-[#131313] bg-[#E96C2F] text-[#131313]"
                            : "border-[#F1F1F7] bg-[#181A3A] text-[#F1F1F7] hover:bg-[#22255A]"
                        }`}
                      >
                        {isBetaPlaying ? (
                          <Pause className="h-3 w-3" />
                        ) : (
                          <Play className="h-3 w-3 text-[#E96C2F]" />
                        )}
                        {isBetaPlaying ? `Pause ${shortSegModel}` : `Play ${shortSegModel}`}
                      </button>

                      <button
                        type="button"
                        onClick={() => handleRedub(seg, "beta")}
                        disabled={busyId === seg.id}
                        className="pixel-btn-pri flex items-center gap-1 px-3 py-1 text-[11px] disabled:opacity-50"
                      >
                        {busyId === seg.id && busyMode === "beta" ? (
                          <Loader2 className="h-3 w-3 animate-spin" />
                        ) : (
                          <RefreshCw className="h-3 w-3" />
                        )}
                        Re-Dub Line
                      </button>

                      {seg.baseline_audio_url ? (
                        <div className="inline-flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => toggleAudio(baseKey, seg.baseline_audio_url)}
                            disabled={busyId === seg.id}
                            title={`Play cached ${resolvedBaseModel}${baseSpeaker ? ` · ${baseSpeaker}` : ""} · ${baseLang}`}
                            className={`flex items-center gap-1 rounded-full border-2 px-3 py-1 text-[11px] font-semibold transition disabled:opacity-50 ${
                              isBasePlaying
                                ? "border-[#131313] bg-[#8196F8] text-[#131313]"
                                : "border-[#8196F8] bg-[#22255A] text-[#F1F1F7] hover:bg-[#3133A3]"
                            }`}
                          >
                            {isBasePlaying ? (
                              <Pause className="h-3 w-3" />
                            ) : (
                              <GitCompare className="h-3 w-3 text-[#8196F8]" />
                            )}
                            {isBasePlaying ? `Pause ${shortBaseModel}` : `Play ${shortBaseModel}`}
                          </button>
                          <button
                            type="button"
                            onClick={() => setCompareSeg(seg)}
                            disabled={busyId === seg.id}
                            aria-label="Change A/B compare settings"
                            title="Change compare model, language, gender & voice"
                            className="flex h-7 w-7 items-center justify-center rounded-full border-2 border-[#2A2D55] bg-[#181A3A] text-[#A6A9C8] transition hover:border-[#8196F8] hover:text-[#F1F1F7] disabled:opacity-50"
                          >
                            <SlidersHorizontal className="h-3 w-3" />
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setCompareSeg(seg)}
                          disabled={busyId === seg.id}
                          title={`Choose model, language & voice to compare against ${segModel}`}
                          className="flex items-center gap-1 rounded-full border-2 border-[#8196F8] bg-[#22255A] px-3 py-1 text-[11px] font-semibold text-[#F1F1F7] transition hover:bg-[#3133A3] disabled:opacity-50"
                        >
                          {busyId === seg.id && busyMode === "baseline" ? (
                            <Loader2 className="h-3 w-3 animate-spin" />
                          ) : (
                            <GitCompare className="h-3 w-3 text-[#8196F8]" />
                          )}
                          A/B Compare
                        </button>
                      )}
                    </div>
                  </div>

                  {/* Mini Waveform */}
                  <MiniWaveform peaks={qa.waveform_peaks ?? []} color="#E96C2F" />
                </div>
              </div>
            </div>
          </div>
        );
      })}

      {compareSeg && (
        <ABCompareModal
          segment={compareSeg}
          catalog={catalog}
          defaultTargetLanguage={targetLanguage}
          defaultBaselineModel={baselineModel}
          onClose={() => setCompareSeg(null)}
          onRunCompare={async ({ tts_model, language_code, speaker_id }) => {
            const d = getDraft(compareSeg);
            setBusyId(compareSeg.id);
            setBusyMode("baseline");
            try {
              await onRedub(compareSeg.id, {
                target: "baseline",
                dub_text: d.text,
                speaker_id,
                tts_model,
                language_code,
                pro_params: d.params,
              });
            } finally {
              setBusyId(null);
              setBusyMode(null);
            }
          }}
        />
      )}
    </div>
  );
}
