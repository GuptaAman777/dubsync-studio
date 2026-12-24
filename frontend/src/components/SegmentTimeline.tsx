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
    const barW = w / data.length;
    ctx.fillStyle = color;
    data.forEach((p, i) => {
      const barH = Math.max(2, p * (h - 2));
      ctx.fillRect(i * barW + 0.5, (h - barH) / 2, Math.max(1, barW - 1.2), barH);
    });
  }, [peaks, color]);

  return <canvas ref={ref} width={220} height={28} className="h-7 w-full rounded bg-[#0A0C14]/70" />;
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
    <div className="space-y-3">
      <div className="flex items-center justify-between px-1">
        <h3 className="text-sm font-bold text-white">
          Timeline Segments <span className="ml-1 text-xs font-normal text-slate-400">({segments.length})</span>
        </h3>
        <span className="text-[11px] text-slate-400">
          Editing 1 line re-synthesizes only that 1 line
        </span>
      </div>

      {segments.map((seg) => {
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
            className={`rounded-2xl border p-4 transition ${
              isActive
                ? "border-[#FF6B2B]/70 bg-[#181D31]"
                : "border-[#252D47] bg-[#131726] hover:border-[#364166]"
            }`}
          >
            {/* Header Row */}
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
                <button
                  onClick={() => onJumpTo(seg.start_ms)}
                  className="rounded-lg bg-[#0A0C14] px-2.5 py-1 font-mono text-[11px] font-semibold text-[#38BDF8] hover:bg-[#38BDF8]/15"
                >
                  {fmtMs(seg.start_ms)} – {fmtMs(seg.end_ms)}
                </button>
                <span className="inline-flex items-center gap-1 rounded-full border border-amber-500/30 bg-amber-500/10 px-2.5 py-0.5 text-[11px] font-medium text-amber-300">
                  <Zap className="h-3 w-3" />
                  {seg.prosody.summary || "Steady"}
                </span>
                {seg.speed_factor_applied > 1.01 && (
                  <span className="rounded-full bg-[#252D47] px-2 py-0.5 font-mono text-[10px] text-slate-300">
                    atempo {seg.speed_factor_applied.toFixed(2)}×
                  </span>
                )}
                {seg.timing_overflow_warning && (
                  <span className="inline-flex items-center gap-1 rounded-full border border-red-500/40 bg-red-500/15 px-2 py-0.5 text-[10px] font-semibold text-red-300">
                    <AlertTriangle className="h-3 w-3" />
                    Tighten text
                  </span>
                )}
              </div>

              <div className="flex items-center gap-2">
                <span
                  title={hasFlag ? "DSP QA alert detected" : "DSP QA healthy"}
                  className={`h-2.5 w-2.5 rounded-full ${hasFlag ? "bg-amber-400" : "bg-emerald-400"}`}
                />
                <button
                  onClick={() => onFlagBug(seg)}
                  className="flex items-center gap-1 rounded-lg border border-[#252D47] px-2 py-1 text-[11px] text-slate-300 transition hover:border-red-500/50 hover:text-red-300"
                >
                  <Flag className="h-3 w-3" />
                  Flag
                </button>
              </div>
            </div>

            {/* Source -> Editable Dub */}
            <div className="grid gap-3 md:grid-cols-2">
              <div className="rounded-xl border border-[#252D47] bg-[#0A0C14]/70 p-3">
                <div className="mb-1 text-[10px] font-semibold uppercase tracking-wider text-[#38BDF8]">
                  Original Transcript
                </div>
                <p className="text-xs leading-relaxed text-slate-300">{seg.source_text}</p>
              </div>

              <div className="rounded-xl border border-[#252D47] bg-[#0A0C14]/70 p-3">
                <div className="mb-1 flex items-center justify-between">
                  <span className="text-[10px] font-semibold uppercase tracking-wider text-[#FF8A54]">
                    Dubbed Script (Native Script)
                  </span>
                  <span
                    className={`font-mono text-[10px] ${
                      charLen > 480 ? "text-red-400" : "text-slate-500"
                    }`}
                  >
                    {charLen}/500
                  </span>
                </div>
                <textarea
                  value={draft.text}
                  onChange={(e) => updateDraft(seg, { text: e.target.value })}
                  rows={2}
                  className="w-full resize-none bg-transparent text-xs leading-relaxed text-white outline-none"
                />
              </div>
            </div>

            {/* Pro Controls */}
            <div className="mt-3 grid gap-3 border-t border-[#252D47]/70 pt-3 lg:grid-cols-[1fr_auto]">
              <div className="flex flex-wrap items-center gap-2">
                <select
                  value={draft.params.emotion_tag || ""}
                  onChange={(e) =>
                    updateDraft(seg, {
                      params: { ...draft.params, emotion_tag: e.target.value || null },
                    })
                  }
                  className="rounded-lg border border-[#252D47] bg-[#0A0C14] px-2 py-1 text-[11px] text-[#FF8A54] outline-none"
                >
                  <option value="">No emotion tag</option>
                  {(catalog?.emotion_tags ?? []).map((t) => (
                    <option key={t} value={t}>
                      &lt;{t}&gt;
                    </option>
                  ))}
                </select>

                {(catalog?.sound_tags ?? ["LAUGH", "CRY", "SIGH", "COUGH"]).map((tag) => {
                  const active = (draft.params.sound_tags ?? []).includes(tag);
                  return (
                    <button
                      key={tag}
                      onClick={() => toggleSoundTag(seg, tag)}
                      className={`rounded-md border px-1.5 py-0.5 font-mono text-[10px] transition ${
                        active
                          ? "border-[#FF6B2B] bg-[#FF6B2B]/20 text-[#FF8A54]"
                          : "border-[#252D47] bg-[#0A0C14] text-slate-400 hover:text-white"
                      }`}
                    >
                      [{tag}]
                    </button>
                  );
                })}

                <label className="ml-1 flex items-center gap-1.5 text-[10px] text-slate-400">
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
                  <span className="w-7 font-mono text-slate-200">{(draft.params.pace ?? 1.0).toFixed(2)}</span>
                </label>

                <label className="flex items-center gap-1.5 text-[10px] text-slate-400">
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
                  <span className="w-7 font-mono text-slate-200">{(draft.params.pitch ?? 0.0).toFixed(2)}</span>
                </label>
              </div>

              {/* Action Buttons */}
              <div className="flex flex-wrap items-center gap-2">
                <button
                  onClick={() => playUrl(seg.beta_audio_url)}
                  disabled={!seg.beta_audio_url}
                  className="flex items-center gap-1 rounded-lg bg-[#FF6B2B]/15 px-2.5 py-1.5 text-[11px] font-semibold text-[#FF8A54] transition hover:bg-[#FF6B2B]/25 disabled:opacity-40"
                >
                  <Play className="h-3 w-3" />
                  Pro
                </button>

                <button
                  onClick={() => handleRedub(seg, "beta")}
                  disabled={busyId === seg.id}
                  className="flex items-center gap-1 rounded-lg bg-[#FF6B2B] px-2.5 py-1.5 text-[11px] font-semibold text-white transition hover:bg-[#e55a1f] disabled:opacity-50"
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
                  className="flex items-center gap-1 rounded-lg border border-[#38BDF8]/40 bg-[#38BDF8]/10 px-2.5 py-1.5 text-[11px] font-semibold text-[#38BDF8] transition hover:bg-[#38BDF8]/20 disabled:opacity-50"
                >
                  {busyId === seg.id && busyMode === "baseline" ? (
                    <Loader2 className="h-3 w-3 animate-spin" />
                  ) : (
                    <GitCompare className="h-3 w-3" />
                  )}
                  {seg.baseline_audio_url ? "Play Baseline" : "A/B Baseline"}
                </button>
              </div>
            </div>

            {/* Mini Waveform */}
            <div className="mt-2.5">
              <MiniWaveform peaks={qa.waveform_peaks ?? []} color="#FF6B2B" />
            </div>
          </div>
        );
      })}
    </div>
  );
}
