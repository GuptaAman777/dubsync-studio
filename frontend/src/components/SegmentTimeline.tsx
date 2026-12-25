import { useEffect, useRef, useState } from "react";
import {
  AlertTriangle,
  Flag,
  GitCompare,
  Loader2,
  Play,
  RefreshCw,
  Zap,
} from "lucide-react";
import type { ConfigCatalog, ProParams, Segment } from "../types";

interface SegmentTimelineProps {
  segments: Segment[];
  catalog: ConfigCatalog | null;
  activeSegmentId: string | null;
  onJumpTo: (ms: number) => void;
  onRedub: (
    segmentId: string,
    payload: {
      target: "beta" | "baseline";
      dub_text?: string;
      emotion_label?: string;
      speaker_id?: string;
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
  activeSegmentId,
  onJumpTo,
  onRedub,
  onFlagBug,
}: SegmentTimelineProps) {
  const [drafts, setDrafts] = useState<Record<string, { text: string; params: ProParams; speaker: string }>>({});
  const [busyId, setBusyId] = useState<string | null>(null);
  const [busyMode, setBusyMode] = useState<"beta" | "baseline" | null>(null);

  const getDraft = (seg: Segment) =>
    drafts[seg.id] ?? {
      text: seg.dub_text,
      params: { ...seg.pro_params },
      speaker: seg.speaker_id,
    };

  const updateDraft = (
    seg: Segment,
    patch: Partial<{ text: string; params: ProParams; speaker: string }>
  ) => {
    const cur = getDraft(seg);
    setDrafts((prev) => ({
      ...prev,
      [seg.id]: {
        text: patch.text ?? cur.text,
        params: patch.params ?? cur.params,
        speaker: patch.speaker ?? cur.speaker,
      },
    }));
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
    setBusyId(seg.id);
    setBusyMode(target);
    try {
      await onRedub(seg.id, {
        target,
        dub_text: draft.text,
        speaker_id: draft.speaker,
        pro_params: draft.params,
      });
    } finally {
      setBusyId(null);
      setBusyMode(null);
    }
  };

  const playUrl = (url: string | null) => {
    if (!url) return;
    new Audio(url).play().catch(() => {});
  };

  const fmtMs = (ms: number) => `${(ms / 1000).toFixed(1)}s`;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2 px-0.5">
        <div className="flex items-center gap-2.5">
          <h3 className="text-lg font-semibold tracking-[-0.02em] text-[#F1F1F7]">
            Timeline Segments
          </h3>
          <span className="font-pixel rounded-[4px] border border-[#2A2D55] bg-[#22255A] px-2 py-0.5 text-[11px] text-[#FFB053]">
            {segments.length}
          </span>
        </div>
        <span className="text-[11px] text-[#A6A9C8]">
          Editing 1 line re-synthesizes only that 1 line
        </span>
      </div>

      {segments.map((seg, idx) => {
        const draft = getDraft(seg);
        const isActive = seg.id === activeSegmentId;
        const qa = seg.qa_metrics;
        const hasFlag = Boolean(
          qa.clipping_flag || qa.abrupt_cutoff_flag || qa.dead_air_flag || seg.timing_overflow_warning
        );
        const charLen = draft.text.length + (draft.params.emotion_tag ? draft.params.emotion_tag.length + 2 : 0);

        return (
          <div
            key={seg.id}
            className={`p-4 transition ${isActive ? "pixel-card-beta" : "pixel-card"}`}
          >
            {/* Header Row */}
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-pixel text-[11px] text-[#E96C2F]">
                  SEG {String(idx + 1).padStart(2, "0")}
                </span>
                <button
                  onClick={() => onJumpTo(seg.start_ms)}
                  className="font-pixel rounded-[4px] border border-[#8196F8]/60 bg-[#0E0F26] px-2 py-0.5 text-[10px] text-[#8196F8] hover:border-[#F1F1F7] hover:text-[#F1F1F7]"
                >
                  {fmtMs(seg.start_ms)}–{fmtMs(seg.end_ms)}
                </button>
                <span className="inline-flex items-center gap-1 rounded-full border border-[#FFB053] bg-[#3A2A12] px-2.5 py-0.5 text-[11px] font-medium text-[#FFB053]">
                  <Zap className="h-3 w-3" />
                  {seg.prosody.summary || "Steady"}
                </span>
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

              <div className="flex items-center gap-2">
                <span
                  title={hasFlag ? "DSP QA alert detected" : "DSP QA healthy"}
                  className={`inline-block h-2.5 w-2.5 rounded-[1px] border border-[#131313] ${
                    hasFlag ? "bg-[#FFB053]" : "bg-[#6FD39C]"
                  }`}
                />
                <button
                  onClick={() => onFlagBug(seg)}
                  className="flex items-center gap-1 rounded-full border-2 border-[#2A2D55] bg-[#0E0F26] px-2.5 py-0.5 text-[11px] font-semibold text-[#A6A9C8] transition hover:border-[#FF8A80] hover:text-[#FF8A80]"
                >
                  <Flag className="h-3 w-3" />
                  Flag
                </button>
              </div>
            </div>

            {/* Source -> Editable Dub */}
            <div className="grid gap-3 md:grid-cols-2">
              <div className="rounded-[6px] border border-[#2A2D55] bg-[#0E0F26] p-3">
                <div className="font-pixel mb-1 text-[9px] uppercase text-[#8196F8]">
                  Original Transcript
                </div>
                <p className="text-xs leading-relaxed text-[#A6A9C8]">{seg.source_text}</p>
              </div>

              <div className="rounded-[6px] border border-[#2A2D55] bg-[#0E0F26] p-3 focus-within:border-[#E96C2F]">
                <div className="mb-1 flex items-center justify-between gap-2">
                  <span className="font-pixel whitespace-nowrap text-[9px] uppercase text-[#E96C2F]">
                    Dubbed Script (Native)
                  </span>
                  <span
                    className={`font-pixel shrink-0 text-[9px] ${
                      charLen > 480 ? "text-[#FF8A80]" : "text-[#A6A9C8]"
                    }`}
                  >
                    {charLen}/500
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
            <div className="mt-3 flex flex-col gap-2.5 border-t border-[#2A2D55] pt-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-1.5">
                  <select
                    value={draft.params.emotion_tag || ""}
                    onChange={(e) =>
                      updateDraft(seg, {
                        params: { ...draft.params, emotion_tag: e.target.value || null },
                      })
                    }
                    className="pixel-select shrink-0 px-2 py-1 text-[11px] font-semibold text-[#FFB053]"
                  >
                    <option value="">No emotion tag</option>
                    {(catalog?.emotion_tags ?? []).map((t) => (
                      <option key={t} value={t}>
                        &lt;{t}&gt;
                      </option>
                    ))}
                  </select>

                  <div className="flex shrink-0 items-center gap-1">
                    {(catalog?.sound_tags ?? ["LAUGH", "CRY", "SIGH", "COUGH"]).map((tag) => {
                      const active = (draft.params.sound_tags ?? []).includes(tag);
                      return (
                        <button
                          key={tag}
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
                    <span className="font-pixel w-9 text-[10px] text-[#F1F1F7]">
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
                    <span className="font-pixel w-9 text-[10px] text-[#F1F1F7]">
                      {(draft.params.pitch ?? 0.0).toFixed(2)}
                    </span>
                  </label>
                </div>
              </div>

              {/* Action Buttons */}
              <div className="flex flex-wrap items-center justify-end gap-2">
                <button
                  onClick={() => playUrl(seg.beta_audio_url)}
                  disabled={!seg.beta_audio_url}
                  className="pixel-btn-sec flex items-center gap-1 px-3 py-1 text-[11px] disabled:opacity-40"
                >
                  <Play className="h-3 w-3 text-[#E96C2F]" />
                  Pro
                </button>

                <button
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

                <button
                  onClick={() =>
                    seg.baseline_audio_url
                      ? playUrl(seg.baseline_audio_url)
                      : handleRedub(seg, "baseline")
                  }
                  disabled={busyId === seg.id}
                  className="flex items-center gap-1 rounded-full border-2 border-[#8196F8] bg-[#22255A] px-3 py-1 text-[11px] font-semibold text-[#F1F1F7] transition hover:bg-[#3133A3] disabled:opacity-50"
                >
                  {busyId === seg.id && busyMode === "baseline" ? (
                    <Loader2 className="h-3 w-3 animate-spin" />
                  ) : (
                    <GitCompare className="h-3 w-3 text-[#8196F8]" />
                  )}
                  {seg.baseline_audio_url ? "Play Baseline" : "A/B Baseline"}
                </button>
              </div>
            </div>

            {/* Mini Waveform */}
            <div className="mt-2.5">
              <MiniWaveform peaks={qa.waveform_peaks ?? []} color="#E96C2F" />
            </div>
          </div>
        );
      })}
    </div>
  );
}
