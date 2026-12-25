import { useEffect, useRef, useState } from "react";
import { Loader2, SlidersHorizontal } from "lucide-react";
import type { Project } from "../types";

interface LiveTonePanelProps {
  project: Project;
  onApplyLive: (
    duckVolume: number,
    srtMode: "dub" | "bilingual",
    mastering: {
      eq_match_strength: number;
      vocal_suppress_bed: boolean;
      dynamic_ducking: boolean;
      skip_video_mux: boolean;
    }
  ) => Promise<void>;
}

const EQ_PRESETS = [
  { label: "Off", val: 0 },
  { label: "35%", val: 0.35 },
  { label: "65%", val: 0.65 },
  { label: "90%", val: 0.9 },
];

export function LiveTonePanel({ project, onApplyLive }: LiveTonePanelProps) {
  const [eqMatch, setEqMatch] = useState(project.mix_qa?.eq_match_strength ?? 0.9);
  const [duckVolume, setDuckVolume] = useState(project.original_duck_volume ?? 0.08);
  const [vocalSuppress, setVocalSuppress] = useState(project.mix_qa?.vocal_suppress_bed ?? true);
  const [dynamicDuck, setDynamicDuck] = useState(project.mix_qa?.dynamic_ducking ?? true);
  const [applying, setApplying] = useState(false);
  const [applyErr, setApplyErr] = useState<string | null>(null);

  const debounceRef = useRef<number | null>(null);
  const seqRef = useRef(0);
  const isDirtyRef = useRef(false);

  // Sync local sliders when switching projects or when ExportModal updates the server mix
  useEffect(() => {
    if (isDirtyRef.current) return;
    setEqMatch(project.mix_qa?.eq_match_strength ?? 0.9);
    setDuckVolume(project.original_duck_volume ?? 0.08);
    setVocalSuppress(project.mix_qa?.vocal_suppress_bed ?? true);
    setDynamicDuck(project.mix_qa?.dynamic_ducking ?? true);
  }, [
    project.id,
    project.original_duck_volume,
    project.mix_qa?.eq_match_strength,
    project.mix_qa?.vocal_suppress_bed,
    project.mix_qa?.dynamic_ducking,
  ]);

  useEffect(() => {
    return () => {
      if (debounceRef.current !== null) window.clearTimeout(debounceRef.current);
    };
  }, []);

  const commit = async (next: {
    eqMatch: number;
    duckVolume: number;
    vocalSuppress: boolean;
    dynamicDuck: boolean;
  }) => {
    const seq = ++seqRef.current;
    setApplying(true);
    setApplyErr(null);
    try {
      await onApplyLive(next.duckVolume, "dub", {
        eq_match_strength: next.eqMatch,
        vocal_suppress_bed: next.vocalSuppress,
        dynamic_ducking: next.dynamicDuck,
        skip_video_mux: true,
      });
      if (seq === seqRef.current) {
        isDirtyRef.current = false;
      }
    } catch (e) {
      if (seq === seqRef.current) {
        setApplyErr(e instanceof Error ? e.message : "Failed to update tone mix");
      }
    } finally {
      if (seq === seqRef.current) {
        setApplying(false);
      }
    }
  };

  const scheduleCommit = (
    next: {
      eqMatch: number;
      duckVolume: number;
      vocalSuppress: boolean;
      dynamicDuck: boolean;
    },
    immediate = false
  ) => {
    isDirtyRef.current = true;
    if (debounceRef.current !== null) {
      window.clearTimeout(debounceRef.current);
      debounceRef.current = null;
    }
    if (immediate) {
      void commit(next);
    } else {
      debounceRef.current = window.setTimeout(() => {
        debounceRef.current = null;
        void commit(next);
      }, 350);
    }
  };

  const mixQa = project.mix_qa;

  return (
    <div className="pixel-card space-y-3 p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <SlidersHorizontal className="h-3.5 w-3.5 text-[#8196F8]" />
          <span className="font-pixel text-[10px] uppercase text-[#8196F8]">
            Tone &amp; Mix
          </span>
          <span className="font-pixel rounded-[3px] border border-[#6FD39C]/60 bg-[#13262B] px-1.5 py-0.5 text-[8px] uppercase text-[#6FD39C]">
            LIVE · 0 CREDITS
          </span>
        </div>
        <div className="flex items-center gap-2 text-[10px] font-mono">
          {applying ? (
            <span className="inline-flex items-center gap-1 text-[#FFB053]">
              <Loader2 className="h-3 w-3 animate-spin" />
              Applying...
            </span>
          ) : (
            <span className="text-[#6FD39C]">● Synced</span>
          )}
        </div>
      </div>

      {applyErr && (
        <div className="rounded-[4px] border border-[#FF8A80] bg-[#2D1622] px-2.5 py-1.5 text-[11px] text-[#FF8A80]">
          {applyErr}
        </div>
      )}

      {/* Primary live control: FIR Tone / Mic Match (updates Dubbed player immediately!) */}
      <div className="space-y-1.5">
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
          <span className="font-semibold text-[#F1F1F7]">
            Mic &amp; Room Tone Match <span className="font-normal text-[#A6A9C8]">(FIR EQ · live in player)</span>
          </span>
          <span className="font-pixel text-xs tabular-nums text-[#6FD39C]">
            {eqMatch === 0 ? "OFF" : `${Math.round(eqMatch * 100)}%`}
          </span>
        </div>
        <input
          type="range"
          aria-label="Mic and Room Tone Match"
          min={0}
          max={1}
          step={0.05}
          value={eqMatch}
          onChange={(e) => {
            const val = Number(e.target.value);
            setEqMatch(val);
            scheduleCommit({ eqMatch: val, duckVolume, vocalSuppress, dynamicDuck });
          }}
          className="studio-range w-full"
        />
        <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
          {EQ_PRESETS.map((p) => {
            const active = Math.abs(eqMatch - p.val) < 0.02;
            return (
              <button
                key={p.label}
                type="button"
                aria-pressed={active}
                onClick={() => {
                  setEqMatch(p.val);
                  scheduleCommit({ eqMatch: p.val, duckVolume, vocalSuppress, dynamicDuck }, true);
                }}
                className={`rounded-full border px-2.5 py-0.5 text-[10px] font-semibold transition ${
                  active
                    ? "border-[#6FD39C] bg-[#13262B] text-[#6FD39C]"
                    : "border-[#2A2D55] bg-[#0E0F26] text-[#A6A9C8] hover:border-[#F1F1F7] hover:text-[#F1F1F7]"
                }`}
              >
                {p.label}
              </button>
            );
          })}
          {mixQa?.loudness_gain_db != null && (
            <span className="ml-auto font-mono text-[10px] tabular-nums text-[#A6A9C8]">
              Gain: {mixQa.loudness_gain_db >= 0 ? "+" : ""}{mixQa.loudness_gain_db.toFixed(1)} dB
            </span>
          )}
        </div>
      </div>

      {/* Master bed controls (also live-remixed; included in Export MP4/WAV) */}
      <div className="grid gap-2.5 border-t border-[#2A2D55] pt-2.5 sm:grid-cols-2">
        <div className="space-y-1 sm:col-span-2">
          <div className="flex items-center justify-between text-[11px]">
            <span className="text-[#A6A9C8]">
              Original Bed Ducking <span className="text-[#A6A9C8]/70">(master mix &amp; export)</span>
            </span>
            <span className="font-mono font-bold tabular-nums text-[#E96C2F]">
              {Math.round(duckVolume * 100)}%
            </span>
          </div>
          <input
            type="range"
            aria-label="Original Bed Ducking"
            min={0}
            max={0.25}
            step={0.01}
            value={duckVolume}
            onChange={(e) => {
              const val = Number(e.target.value);
              setDuckVolume(val);
              scheduleCommit({ eqMatch, duckVolume: val, vocalSuppress, dynamicDuck });
            }}
            className="studio-range w-full"
          />
        </div>
        <button
          type="button"
          aria-pressed={vocalSuppress}
          onClick={() => {
            const val = !vocalSuppress;
            setVocalSuppress(val);
            scheduleCommit({ eqMatch, duckVolume, vocalSuppress: val, dynamicDuck }, true);
          }}
          className={`rounded-[6px] border px-2.5 py-1.5 text-left text-[11px] font-semibold transition ${
            vocalSuppress
              ? "border-[#6FD39C] bg-[#13262B] text-[#6FD39C]"
              : "border-[#2A2D55] bg-[#0E0F26] text-[#A6A9C8] hover:border-[#F1F1F7]"
          }`}
        >
          {vocalSuppress ? "✓ " : ""}Cut Ghost Voice
        </button>
        <button
          type="button"
          aria-pressed={dynamicDuck}
          onClick={() => {
            const val = !dynamicDuck;
            setDynamicDuck(val);
            scheduleCommit({ eqMatch, duckVolume, vocalSuppress, dynamicDuck: val }, true);
          }}
          className={`rounded-[6px] border px-2.5 py-1.5 text-left text-[11px] font-semibold transition ${
            dynamicDuck
              ? "border-[#8196F8] bg-[#1B224D] text-[#A8B8FF]"
              : "border-[#2A2D55] bg-[#0E0F26] text-[#A6A9C8] hover:border-[#F1F1F7]"
          }`}
        >
          {dynamicDuck ? "✓ " : ""}Dynamic Ducking
        </button>
      </div>

      {mixQa && (mixQa.overlap_count !== undefined || mixQa.spectral_rmse_vs_orig_db != null) && (
        <div className="flex flex-wrap items-center gap-2 border-t border-[#2A2D55] pt-2 text-[10px]">
          <span className="font-pixel rounded-[3px] border border-[#6FD39C]/70 bg-[#13262B] px-1.5 py-0.5 text-[8px] text-[#6FD39C]">
            {mixQa.overlap_count ?? 0} OVERLAPS
          </span>
          {mixQa.spectral_rmse_vs_orig_db != null && (
            <span className="font-mono text-[#F1F1F7]">
              Match: <strong className="text-[#6FD39C]">{mixQa.spectral_rmse_vs_orig_db.toFixed(2)} dB</strong>
            </span>
          )}
          {mixQa.master_peak_dbfs != null && (
            <span className="font-mono text-[#A6A9C8]">
              Peak: {mixQa.master_peak_dbfs.toFixed(1)} dB
            </span>
          )}
          {((mixQa.total_trimmed_ms ?? 0) + (mixQa.total_pause_compressed_ms ?? 0)) > 0 && (
            <span className="font-mono text-[#FFB053]">
              -{(((mixQa.total_trimmed_ms ?? 0) + (mixQa.total_pause_compressed_ms ?? 0)) / 1000).toFixed(1)}s dead air
            </span>
          )}
        </div>
      )}
    </div>
  );
}
