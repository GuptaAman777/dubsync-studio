import { useEffect, useRef, useState } from "react";
import { AlertTriangle, Check, Loader2, RotateCcw, X } from "lucide-react";
import type { Project } from "../types";
import { syncNotice, type FitState } from "../utils/drift";

interface LiveTonePanelProps {
  project: Project;
  onRedub?: () => void;
  onApplyLive: (
    duckVolume: number,
    srtMode: "dub" | "bilingual",
    mastering: {
      eq_match_strength: number;
      vocal_suppress_bed: boolean;
      dynamic_ducking: boolean;
      preserve_background_stems: boolean;
      advanced_filters: boolean;
      skip_video_mux: boolean;
    }
  ) => Promise<void>;
}

const MAX_DUCK_VOLUME = 0.5;

const EQ_PRESETS = [
  { label: "Off", val: 0 },
  { label: "35%", val: 0.35 },
  { label: "65%", val: 0.65 },
  { label: "90%", val: 0.9 },
];

export function LiveTonePanel({
  project,
  onRedub,
  onApplyLive,
}: LiveTonePanelProps) {
  const [advancedFilters, setAdvancedFilters] = useState(Boolean(project.mix_qa?.advanced_filters));
  const [preserveStems, setPreserveStems] = useState(Boolean(project.mix_qa?.preserve_background_stems));
  const [eqMatch, setEqMatch] = useState(project.mix_qa?.eq_match_strength ?? 0.0);
  const [duckVolume, setDuckVolume] = useState(project.original_duck_volume ?? 0.0);
  const [vocalSuppress, setVocalSuppress] = useState(Boolean(project.mix_qa?.vocal_suppress_bed));
  const [dynamicDuck, setDynamicDuck] = useState(Boolean(project.mix_qa?.dynamic_ducking));
  const [applying, setApplying] = useState(false);
  const [applyErr, setApplyErr] = useState<string | null>(null);

  const debounceRef = useRef<number | null>(null);
  const seqRef = useRef(0);
  const isDirtyRef = useRef(false);
  const latestProjectRef = useRef(project);
  latestProjectRef.current = project;
  const lastAdvancedRef = useRef<{
    eqMatch: number;
    duckVolume: number;
    vocalSuppress: boolean;
    dynamicDuck: boolean;
  }>({
    eqMatch: project.mix_qa?.eq_match_strength ?? 0.0,
    duckVolume: project.original_duck_volume ?? 0.0,
    vocalSuppress: Boolean(project.mix_qa?.vocal_suppress_bed),
    dynamicDuck: Boolean(project.mix_qa?.dynamic_ducking),
  });
  const lastAttemptedRef = useRef<{
    advancedFilters: boolean;
    preserveStems: boolean;
    eqMatch: number;
    duckVolume: number;
    vocalSuppress: boolean;
    dynamicDuck: boolean;
  } | null>(null);

  // Cancel pending debounced commit when switching projects (fixes cross-project leak)
  useEffect(() => {
    if (debounceRef.current !== null) {
      window.clearTimeout(debounceRef.current);
      debounceRef.current = null;
    }
    seqRef.current += 1;
    isDirtyRef.current = false;
    setApplyErr(null);
    setApplying(false);
    lastAttemptedRef.current = null;
    lastAdvancedRef.current = {
      eqMatch: latestProjectRef.current.mix_qa?.eq_match_strength ?? 0.0,
      duckVolume: latestProjectRef.current.original_duck_volume ?? 0.0,
      vocalSuppress: Boolean(latestProjectRef.current.mix_qa?.vocal_suppress_bed),
      dynamicDuck: Boolean(latestProjectRef.current.mix_qa?.dynamic_ducking),
    };
  }, [project.id]);

  // Sync local sliders when switching projects or when ExportModal updates the server mix
  useEffect(() => {
    if (isDirtyRef.current) return;
    setAdvancedFilters(Boolean(project.mix_qa?.advanced_filters));
    setPreserveStems(Boolean(project.mix_qa?.preserve_background_stems));
    setEqMatch(project.mix_qa?.eq_match_strength ?? 0.0);
    setDuckVolume(project.original_duck_volume ?? 0.0);
    setVocalSuppress(Boolean(project.mix_qa?.vocal_suppress_bed));
    setDynamicDuck(Boolean(project.mix_qa?.dynamic_ducking));
  }, [
    project.id,
    project.original_duck_volume,
    project.mix_qa?.advanced_filters,
    project.mix_qa?.preserve_background_stems,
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
    advancedFilters: boolean;
    preserveStems: boolean;
    eqMatch: number;
    duckVolume: number;
    vocalSuppress: boolean;
    dynamicDuck: boolean;
  }) => {
    const seq = ++seqRef.current;
    lastAttemptedRef.current = next;
    setApplying(true);
    setApplyErr(null);
    try {
      await onApplyLive(next.duckVolume, latestProjectRef.current.last_srt_mode ?? "dub", {
        advanced_filters: next.advancedFilters,
        preserve_background_stems: next.preserveStems,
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
        const snap = latestProjectRef.current;
        isDirtyRef.current = false;
        setAdvancedFilters(Boolean(snap.mix_qa?.advanced_filters));
        setPreserveStems(Boolean(snap.mix_qa?.preserve_background_stems));
        setEqMatch(snap.mix_qa?.eq_match_strength ?? 0.0);
        setDuckVolume(snap.original_duck_volume ?? 0.0);
        setVocalSuppress(Boolean(snap.mix_qa?.vocal_suppress_bed));
        setDynamicDuck(Boolean(snap.mix_qa?.dynamic_ducking));
        setApplyErr(e instanceof Error ? e.message : "Failed to update audio mode");
      }
    } finally {
      if (seq === seqRef.current) {
        setApplying(false);
      }
    }
  };

  const scheduleCommit = (
    next: {
      advancedFilters: boolean;
      preserveStems: boolean;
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
  const rev = mixQa?.revision ?? "current";
  const notice = mixQa
    ? syncNotice(
        {
          revision: rev,
          mode: advancedFilters ? "transparent" : "clean",
          fit: (mixQa.fit_state ?? "unknown") as FitState,
          maxAbsShiftMs: mixQa.max_abs_shift_ms ?? mixQa.max_shift_ms ?? null,
          over150: mixQa.shifted_segments ?? null,
          dropped: mixQa.dropped_ids ? mixQa.dropped_ids.length : null,
          missing: mixQa.missing_audio_ids ? mixQa.missing_audio_ids.length : null,
          lostFrames: mixQa.total_lost_frames ?? null,
          sampleRate: mixQa.render_sample_rate ?? mixQa.sample_rate ?? null,
          truncatedLineNumbers: mixQa.truncated_segments?.map((t) => t.order_index + 1) ?? null,
          overlapCount: mixQa.overlap_count ?? null,
          gapViolations: mixQa.gap_violations ?? null,
          unresolvedLines: mixQa.overflow_segments ?? null,
          paceLimitedLines: mixQa.pace_limited_lines ?? null,
          creditsAvailable: null,
        },
        rev
      )
    : null;

  const masterPeak = project.mix_qa?.master_peak_dbfs;
  const masterSilent =
    project.segments.length > 0 &&
    typeof masterPeak === "number" &&
    masterPeak < -45;

  return (
    <div className="studio-card overflow-hidden">
      {masterSilent && (
        <div
          role="alert"
          className="flex items-start gap-2 border-b border-[#FF8A80]/30 bg-[#FF8A80]/10 px-3.5 py-2 text-xs text-[#FFD0CC]"
        >
          <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#FF8A80]" />
          <p>
            <strong className="font-semibold text-[#FF8A80]">Master mix is silent: </strong>
            peak is <span className="font-mono-num">{masterPeak.toFixed(1)} dBFS</span>. Re-dub affected lines or rebuild the mix.
          </p>
        </div>
      )}
      {/* Primary Compact Control Strip */}
      <div className="flex flex-wrap items-center justify-between gap-2.5 px-3.5 py-2.5">
        <div className="flex flex-wrap items-center gap-2.5">
          <div
            role="group"
            aria-label="Audio processing mode"
            data-index={advancedFilters ? "1" : "0"}
            className="seg-switch"
          >
            <span aria-hidden="true" className="seg-switch-thumb" />
            <button
              type="button"
              aria-pressed={!advancedFilters}
              onClick={() => {
                if (advancedFilters) {
                  lastAdvancedRef.current = { eqMatch, duckVolume, vocalSuppress, dynamicDuck };
                }
                const next = {
                  advancedFilters: false,
                  preserveStems,
                  eqMatch: 0.0,
                  duckVolume: preserveStems ? duckVolume : 0.0,
                  vocalSuppress: false,
                  dynamicDuck: preserveStems,
                };
                setAdvancedFilters(false);
                setEqMatch(0.0);
                if (!preserveStems) setDuckVolume(0.0);
                setVocalSuppress(false);
                setDynamicDuck(preserveStems);
                scheduleCommit(next, true);
              }}
              className={`relative z-10 inline-flex min-h-[28px] items-center justify-center gap-1.5 whitespace-nowrap rounded-md px-2.5 py-1 text-xs font-medium transition-colors duration-200 ${
                !advancedFilters
                  ? "text-[#E4E6F2]"
                  : "text-[#8E93B8] hover:text-[#B8BCD4]"
              }`}
            >
              <span
                aria-hidden="true"
                className={`h-1.5 w-1.5 shrink-0 rounded-full bg-[#6FD39C] transition-opacity duration-200 ${
                  !advancedFilters ? "opacity-100" : "opacity-30"
                }`}
              />
              <span>Exact Clean</span>
            </button>
            <button
              type="button"
              aria-pressed={advancedFilters}
              onClick={() => {
                const prev = lastAdvancedRef.current;
                const next = {
                  advancedFilters: true,
                  preserveStems,
                  eqMatch: prev.eqMatch,
                  duckVolume: preserveStems ? duckVolume : prev.duckVolume,
                  vocalSuppress: prev.vocalSuppress,
                  dynamicDuck: prev.dynamicDuck,
                };
                setAdvancedFilters(true);
                setEqMatch(next.eqMatch);
                if (!preserveStems) setDuckVolume(next.duckVolume);
                setVocalSuppress(next.vocalSuppress);
                setDynamicDuck(next.dynamicDuck);
                scheduleCommit(next, true);
              }}
              className={`relative z-10 inline-flex min-h-[28px] items-center justify-center gap-1.5 whitespace-nowrap rounded-md px-2.5 py-1 text-xs font-medium transition-colors duration-200 ${
                advancedFilters
                  ? "text-[#E4E6F2]"
                  : "text-[#8E93B8] hover:text-[#B8BCD4]"
              }`}
            >
              <span
                aria-hidden="true"
                className={`h-1.5 w-1.5 shrink-0 rounded-full bg-[#E96C2F] transition-opacity duration-200 ${
                  advancedFilters ? "opacity-100" : "opacity-30"
                }`}
              />
              <span>Advanced</span>
            </button>
          </div>

          <span
            role="status"
            aria-live="polite"
            className={`inline-flex items-center gap-1.5 text-xs ${
              applying
                ? "text-[#FFB053]"
                : advancedFilters
                ? "text-[#FFB053]"
                : "text-[#6FD39C]"
            }`}
          >
            {applying ? (
              <>
                <Loader2 className="h-3 w-3 motion-safe:animate-spin text-[#FFB053]" />
                <span>Applying…</span>
              </>
            ) : (
              <>
                <span
                  className={`h-1.5 w-1.5 rounded-full ${
                    advancedFilters ? "bg-[#E96C2F]" : "bg-[#6FD39C]"
                  }`}
                />
                <span>
                  {advancedFilters ? "Level-matched mix · 0 cr" : "Unprocessed voice · 0 filters"}
                </span>
              </>
            )}
          </span>
        </div>

        {mixQa && (
          <div className="font-mono-num flex items-center gap-2 text-[11px] text-[#8E93B8]">
            {mixQa.sample_rate && (
              <span>
                {(mixQa.sample_rate / 1000).toFixed(mixQa.sample_rate % 1000 === 0 ? 0 : 1)} kHz
              </span>
            )}
            {mixQa.sample_rate && mixQa.master_peak_dbfs != null && (
              <span className="text-white/20">·</span>
            )}
            {mixQa.master_peak_dbfs != null && (
              <span className={mixQa.master_peak_dbfs > -0.3 ? "font-semibold text-[#FF8A80]" : undefined}>
                Peak {mixQa.master_peak_dbfs.toFixed(1)} dB
              </span>
            )}
          </div>
        )}
      </div>

      {mixQa?.stem_warning && (
        <div
          role="status"
          aria-live="polite"
          className="border-t border-[#FFB053]/25 bg-[#FFB053]/10 px-3.5 py-2 text-xs text-[#FFE0B5]"
        >
          {mixQa.stem_warning}
        </div>
      )}

      {applyErr && (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-2 border-t border-[#FF8A80]/30 bg-[#FF8A80]/10 px-3.5 py-2 text-xs text-[#FFD0CC]"
        >
          <span className="min-w-0 flex-1">{applyErr}</span>
          <div className="flex shrink-0 items-center gap-1.5">
            {lastAttemptedRef.current && (
              <button
                type="button"
                onClick={() => {
                  if (lastAttemptedRef.current) void commit(lastAttemptedRef.current);
                }}
                className="min-h-[26px] rounded-lg border border-[#FF8A80]/45 bg-[#FF8A80]/15 px-2.5 py-1 text-[11px] font-semibold text-[#FFD0CC] transition hover:bg-[#FF8A80]/25"
              >
                Retry
              </button>
            )}
            <button
              type="button"
              onClick={() => setApplyErr(null)}
              aria-label="Dismiss audio update error"
              className="flex h-7 w-7 items-center justify-center rounded-lg text-[#FFD0CC]/80 transition hover:bg-white/[0.08] hover:text-white"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      )}

      {/* Prominent QA Alert Banner (never buried) */}
      {notice && (
        <div
          role="status"
          className={`flex items-start gap-2 border-t px-3.5 py-2 text-xs leading-relaxed ${
            notice.severity === "error"
              ? "border-[#FF8A80]/25 bg-[#FF8A80]/10 text-[#FFD0CC]"
              : notice.severity === "warning"
                ? "border-[#FFB053]/25 bg-[#FFB053]/10 text-[#FFE0B5]"
                : "border-[#8196F8]/25 bg-[#8196F8]/10 text-[#D8E0FF]"
          }`}
        >
          <AlertTriangle
            className={`mt-0.5 h-3.5 w-3.5 shrink-0 ${
              notice.severity === "error"
                ? "text-[#FF8A80]"
                : notice.severity === "warning"
                  ? "text-[#FFB053]"
                  : "text-[#8196F8]"
            }`}
          />
          <div className="flex min-w-0 flex-1 flex-wrap items-center justify-between gap-2">
            <p className="min-w-0">{notice.message}</p>
            {notice.action === "refresh" && (
              <button
                type="button"
                disabled={applying}
                onClick={() => {
                  scheduleCommit(
                    { advancedFilters, preserveStems, eqMatch, duckVolume, vocalSuppress, dynamicDuck },
                    true
                  );
                }}
                className="min-h-[26px] shrink-0 rounded-lg border border-[#8196F8]/45 bg-[#8196F8]/15 px-2.5 py-1 text-[11px] font-semibold text-[#D8E0FF] transition hover:bg-[#8196F8]/25 disabled:opacity-50"
              >
                Refresh Preview
              </button>
            )}
            {notice.action === "preview_sync" && !advancedFilters && (
              <button
                type="button"
                onClick={() => {
                  const prev = lastAdvancedRef.current;
                  setAdvancedFilters(true);
                  setEqMatch(prev.eqMatch);
                  if (!preserveStems) setDuckVolume(prev.duckVolume);
                  setVocalSuppress(prev.vocalSuppress);
                  setDynamicDuck(prev.dynamicDuck);
                  scheduleCommit(
                    {
                      advancedFilters: true,
                      preserveStems,
                      eqMatch: prev.eqMatch,
                      duckVolume: preserveStems ? duckVolume : prev.duckVolume,
                      vocalSuppress: prev.vocalSuppress,
                      dynamicDuck: prev.dynamicDuck,
                    },
                    true
                  );
                }}
                className="min-h-[26px] shrink-0 rounded-lg border border-[#FFB053]/45 bg-[#FFB053]/15 px-2.5 py-1 text-[11px] font-semibold text-[#FFE0B5] transition hover:bg-[#FFB053]/25"
              >
                Switch to Advanced
              </button>
            )}
            {notice.action === "run_fit" && onRedub && (
              <button
                type="button"
                onClick={onRedub}
                className="min-h-[26px] shrink-0 rounded-lg border border-[#E96C2F]/50 bg-[#E96C2F]/20 px-2.5 py-1 text-[11px] font-semibold text-[#FFE0B5] transition hover:bg-[#E96C2F]/30"
              >
                Re-Dub Video
              </button>
            )}
          </div>
        </div>
      )}

      {/* Expandable Mastering Controls (only when Advanced active) */}
      {advancedFilters && (
        <div className="space-y-3 border-t border-white/[0.08] bg-[#121428] px-3.5 py-3">
          <div className="space-y-1.5">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <span className="font-medium text-[#E4E6F2]">
                Room tone match{" "}
                <span className="font-normal text-[#8E93B8]">(live · 0 credits)</span>
              </span>
              <span className="font-mono-num text-[11px] font-semibold text-[#6FD39C]">
                {eqMatch === 0 ? "OFF" : `${Math.round(eqMatch * 100)}%`}
              </span>
            </div>
            <input
              type="range"
              aria-label="Room tone match"
              aria-valuetext={eqMatch === 0 ? "Off" : `${Math.round(eqMatch * 100)}%`}
              min={0}
              max={1}
              step={0.05}
              value={eqMatch}
              onChange={(e) => {
                const val = Number(e.target.value);
                setEqMatch(val);
                lastAdvancedRef.current = { ...lastAdvancedRef.current, eqMatch: val };
                scheduleCommit({ advancedFilters: true, preserveStems, eqMatch: val, duckVolume, vocalSuppress, dynamicDuck });
              }}
              className="studio-range w-full"
            />
            <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
              <div role="group" aria-label="Room tone match presets" className="flex flex-wrap items-center gap-1.5">
                {EQ_PRESETS.map((p) => {
                  const active = Math.abs(eqMatch - p.val) < 0.02;
                  return (
                    <button
                      key={p.label}
                      type="button"
                      aria-pressed={active}
                      onClick={() => {
                        setEqMatch(p.val);
                        lastAdvancedRef.current = { ...lastAdvancedRef.current, eqMatch: p.val };
                        scheduleCommit(
                          { advancedFilters: true, preserveStems, eqMatch: p.val, duckVolume, vocalSuppress, dynamicDuck },
                          true
                        );
                      }}
                      className={`min-h-[26px] rounded-lg border px-2.5 py-1 text-[11px] font-medium transition ${
                        active
                          ? "border-[#6FD39C]/50 bg-[#6FD39C]/[0.12] text-[#6FD39C]"
                          : "border-white/10 bg-[#16182D] text-[#8E93B8] hover:border-white/[0.16] hover:text-[#E4E6F2]"
                      }`}
                    >
                      {p.label}
                    </button>
                  );
                })}
              </div>
              <button
                type="button"
                onClick={() => {
                  const reset = {
                    eqMatch: 0.0,
                    duckVolume: preserveStems ? duckVolume : 0.0,
                    vocalSuppress: false,
                    dynamicDuck: preserveStems,
                  };
                  lastAdvancedRef.current = reset;
                  setEqMatch(reset.eqMatch);
                  setDuckVolume(reset.duckVolume);
                  setVocalSuppress(reset.vocalSuppress);
                  setDynamicDuck(reset.dynamicDuck);
                  scheduleCommit({ advancedFilters: true, preserveStems, ...reset }, true);
                }}
                title="Reset mastering controls to defaults"
                className="inline-flex min-h-[26px] items-center gap-1 rounded-lg border border-white/10 bg-transparent px-2 py-1 text-[11px] font-medium text-[#8E93B8] transition hover:border-white/[0.18] hover:text-[#E4E6F2]"
              >
                <RotateCcw className="h-3 w-3" />
                Reset
              </button>
              {mixQa?.loudness_gain_db != null && (
                <span className="font-mono-num ms-auto text-[11px] text-[#8E93B8]">
                  Gain {mixQa.loudness_gain_db >= 0 ? "+" : ""}
                  {mixQa.loudness_gain_db.toFixed(1)} dB
                </span>
              )}
            </div>
          </div>

          {preserveStems ? (
            <p className="border-t border-white/10 pt-2.5 text-xs text-[#8E93B8]">
              AI Stems active — background level and auto-ducking are controlled by Preserve Original Background in the top config bar.
            </p>
          ) : (
            <div className="grid gap-2.5 border-t border-white/10 pt-2.5 sm:grid-cols-2">
              <div className="space-y-1 sm:col-span-2">
                <div className="flex items-center justify-between text-xs">
                  <span className="text-[#B8BCD4]">Original bed level</span>
                  <span className="font-mono-num text-[11px] font-semibold text-[#E96C2F]">
                    {Math.round(duckVolume * 100)}%
                  </span>
                </div>
                <input
                  type="range"
                  aria-label="Original bed level"
                  aria-valuetext={`${Math.round(duckVolume * 100)}%`}
                  min={0}
                  max={MAX_DUCK_VOLUME}
                  step={0.01}
                  value={duckVolume}
                  onChange={(e) => {
                    const val = Number(e.target.value);
                    setDuckVolume(val);
                    lastAdvancedRef.current = { ...lastAdvancedRef.current, duckVolume: val };
                    scheduleCommit({ advancedFilters: true, preserveStems, eqMatch, duckVolume: val, vocalSuppress, dynamicDuck });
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
                  lastAdvancedRef.current = { ...lastAdvancedRef.current, vocalSuppress: val };
                  scheduleCommit({ advancedFilters: true, preserveStems, eqMatch, duckVolume, vocalSuppress: val, dynamicDuck }, true);
                }}
                className={`inline-flex min-h-[32px] items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-start text-xs font-medium transition ${
                  vocalSuppress
                    ? "border-[#6FD39C]/45 bg-[#6FD39C]/[0.12] text-[#6FD39C]"
                    : "border-white/10 bg-[#16182D] text-[#8E93B8] hover:border-white/[0.16] hover:text-[#E4E6F2]"
                }`}
              >
                {vocalSuppress && <Check className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />}
                <span>Reduce original voice bleed</span>
              </button>
              <button
                type="button"
                aria-pressed={dynamicDuck}
                onClick={() => {
                  const val = !dynamicDuck;
                  setDynamicDuck(val);
                  lastAdvancedRef.current = { ...lastAdvancedRef.current, dynamicDuck: val };
                  scheduleCommit({ advancedFilters: true, preserveStems, eqMatch, duckVolume, vocalSuppress, dynamicDuck: val }, true);
                }}
                className={`inline-flex min-h-[32px] items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-start text-xs font-medium transition ${
                  dynamicDuck
                    ? "border-[#8196F8]/45 bg-[#8196F8]/15 text-[#A8B8FF]"
                    : "border-white/10 bg-[#16182D] text-[#8E93B8] hover:border-white/[0.16] hover:text-[#E4E6F2]"
                }`}
              >
                {dynamicDuck && <Check className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />}
                <span>Auto-dip under speech</span>
              </button>
            </div>
          )}
          {mixQa && (mixQa.spectral_rmse_vs_orig_db != null || ((mixQa.total_trimmed_ms ?? 0) + (mixQa.total_pause_compressed_ms ?? 0)) > 0) && (
            <div className="font-mono-num flex flex-wrap items-center gap-3 border-t border-white/10 pt-2 text-[11px] text-[#8E93B8]">
              {mixQa.spectral_rmse_vs_orig_db != null && (
                <span title="Lower dB means dubbed tone matches the original recording more closely">
                  Tone diff {mixQa.spectral_rmse_vs_orig_db.toFixed(2)} dB (lower = closer)
                </span>
              )}
              {((mixQa.total_trimmed_ms ?? 0) + (mixQa.total_pause_compressed_ms ?? 0)) > 0 && (
                <span className="text-[#FFB053]">
                  -{(((mixQa.total_trimmed_ms ?? 0) + (mixQa.total_pause_compressed_ms ?? 0)) / 1000).toFixed(1)}s dead air
                </span>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
