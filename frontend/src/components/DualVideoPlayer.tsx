import { useCallback, useEffect, useRef, useState } from "react";
import { Headphones, Pause, Play, Subtitles, Volume2, VolumeX } from "lucide-react";
import type { Project, Segment } from "../types";

type TrackMode = "original" | "dubbed" | "both";
type PanMode = "center" | "orig_l_dub_r" | "dub_l_orig_r";

interface DualVideoPlayerProps {
  project: Project;
  seekMs: number | null;
  pauseSignal: number;
  onPlaybackStart: () => void;
  onSeekHandled: () => void;
  onTimeUpdateMs: (ms: number) => void;
  activeSegment: Segment | null;
}

interface AudioGraph {
  ctx: AudioContext;
  origGain: GainNode;
  dubGain: GainNode;
  origPan: StereoPannerNode;
  dubPan: StereoPannerNode;
}

export function DualVideoPlayer({
  project,
  seekMs,
  pauseSignal,
  onPlaybackStart,
  onSeekHandled,
  onTimeUpdateMs,
  activeSegment,
}: DualVideoPlayerProps) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const dubAudioRef = useRef<HTMLAudioElement>(null);
  const graphRef = useRef<AudioGraph | null>(null);

  const [trackMode, setTrackMode] = useState<TrackMode>("dubbed");
  const [origVol, setOrigVol] = useState(0.35);
  const [dubVol, setDubVol] = useState(1.0);
  const [panMode, setPanMode] = useState<PanMode>("center");
  const [playing, setPlaying] = useState(false);
  const [showSubs, setShowSubs] = useState(true);
  const [curMs, setCurMs] = useState(0);

  const uniqueModels = Array.from(
    new Set(
      (project.segments || [])
        .map((s) => s.tts_model || s.qa_metrics?.model)
        .filter((m): m is string => Boolean(m))
    )
  );
  const dubModelLabel =
    uniqueModels.length === 1
      ? uniqueModels[0]
      : uniqueModels.length > 1
      ? "Mixed models"
      : project.default_tts_model || "bulbul:v4-pro";
  const dubModelTitle =
    uniqueModels.length > 1 ? `Models used: ${uniqueModels.join(", ")}` : `Dubbed with ${dubModelLabel}`;

  // Use pure dub-only stem when available so zero original audio leaks in Dubbed / Side-by-Side
  const dubTrackBase = project.dub_only_audio_url || project.dubbed_audio_url;
  const dubTrackSrc = dubTrackBase
    ? `${dubTrackBase}?v=${project.segments.map((s) => s.beta_cache_key).join("")}`
    : null;

  // Lazily create Web Audio stereo panning graph only when needed (L/R split)
  const ensureAudioGraph = useCallback((): AudioGraph | null => {
    if (graphRef.current) return graphRef.current;
    const v = videoRef.current;
    const a = dubAudioRef.current;
    if (!v || !a) return null;
    try {
      const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      const ctx = new AudioCtx();
      const origSrc = ctx.createMediaElementSource(v);
      const dubSrc = ctx.createMediaElementSource(a);
      const origGain = ctx.createGain();
      const dubGain = ctx.createGain();
      const origPan = ctx.createStereoPanner();
      const dubPan = ctx.createStereoPanner();

      origSrc.connect(origGain).connect(origPan).connect(ctx.destination);
      dubSrc.connect(dubGain).connect(dubPan).connect(ctx.destination);

      const graph: AudioGraph = { ctx, origGain, dubGain, origPan, dubPan };
      graphRef.current = graph;
      return graph;
    } catch {
      return null;
    }
  }, []);

  // Close Web Audio context on unmount
  useEffect(() => {
    return () => {
      const g = graphRef.current;
      graphRef.current = null;
      if (g) {
        g.ctx.close().catch(() => {});
      }
    };
  }, []);

  // Sync seek commands from segment clicks
  useEffect(() => {
    if (seekMs === null) return;
    const sec = seekMs / 1000;
    if (videoRef.current) videoRef.current.currentTime = sec;
    if (dubAudioRef.current) dubAudioRef.current.currentTime = sec;
    setCurMs(seekMs);
    onSeekHandled();
  }, [seekMs, onSeekHandled]);

  // Pause video + dubbed audio when a segment preview starts or tab changes
  useEffect(() => {
    if (pauseSignal <= 0) return;
    videoRef.current?.pause();
    dubAudioRef.current?.pause();
    setPlaying(false);
  }, [pauseSignal]);

  // Apply mute/volume/pan instantly for Original, Dubbed (pure dub only!), and Side-by-Side
  useEffect(() => {
    const v = videoRef.current;
    const a = dubAudioRef.current;
    if (!v || !a) return;

    const wantOrig = trackMode === "original" ? 1.0 : trackMode === "both" ? origVol : 0.0;
    const wantDub = trackMode === "dubbed" ? 1.0 : trackMode === "both" ? dubVol : 0.0;
    const wantOrigPan =
      trackMode === "both"
        ? panMode === "orig_l_dub_r"
          ? -1
          : panMode === "dub_l_orig_r"
          ? 1
          : 0
        : 0;
    const wantDubPan =
      trackMode === "both"
        ? panMode === "orig_l_dub_r"
          ? 1
          : panMode === "dub_l_orig_r"
          ? -1
          : 0
        : 0;

    // If user activates L/R stereo split, initialize Web Audio graph on demand
    const graph =
      graphRef.current || (trackMode === "both" && panMode !== "center" ? ensureAudioGraph() : null);

    if (graph) {
      // Let Web Audio GainNodes handle all volume/muting cleanly while keeping elements unmuted
      v.muted = wantOrig === 0;
      a.muted = wantDub === 0;
      v.volume = 1.0;
      a.volume = 1.0;
      graph.origGain.gain.value = wantOrig;
      graph.dubGain.gain.value = wantDub;
      graph.origPan.pan.value = wantOrigPan;
      graph.dubPan.pan.value = wantDubPan;
      if (graph.ctx.state === "suspended" && playing) {
        graph.ctx.resume().catch(() => {});
      }
    } else {
      v.muted = wantOrig === 0;
      v.volume = wantOrig;
      a.muted = wantDub === 0;
      a.volume = wantDub;
    }
  }, [trackMode, origVol, dubVol, panMode, ensureAudioGraph, playing]);

  const togglePlay = async () => {
    const v = videoRef.current;
    const a = dubAudioRef.current;
    if (!v) return;
    if (v.paused) {
      onPlaybackStart();
      if (graphRef.current?.ctx.state === "suspended") {
        await graphRef.current.ctx.resume().catch(() => {});
      }
      if (a) {
        a.currentTime = v.currentTime;
        a.play().catch(() => {});
      }
      await v.play().catch(() => {});
      setPlaying(true);
    } else {
      v.pause();
      a?.pause();
      setPlaying(false);
    }
  };

  const handleTimeUpdate = () => {
    const v = videoRef.current;
    const a = dubAudioRef.current;
    if (!v) return;
    const ms = Math.round(v.currentTime * 1000);
    setCurMs(ms);
    onTimeUpdateMs(ms);
    if (a && !v.paused && Math.abs(a.currentTime - v.currentTime) > 0.12) {
      a.currentTime = v.currentTime;
    }
  };

  const subText = activeSegment
    ? trackMode === "original"
      ? activeSegment.source_text
      : activeSegment.dub_text
    : "";

  const fmtTime = (ms: number) => {
    const s = Math.floor(ms / 1000);
    const m = Math.floor(s / 60);
    const rem = s % 60;
    return `${m}:${String(rem).padStart(2, "0")}`;
  };

  const handlePanClick = (mode: PanMode) => {
    setPanMode(mode);
    if (mode !== "center") {
      const g = ensureAudioGraph();
      if (g?.ctx.state === "suspended") {
        g.ctx.resume().catch(() => {});
      }
    }
  };

  return (
    <div className="pixel-card overflow-hidden">
      {/* Audio Track Switcher Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b-2 border-[#2A2D55] bg-[#1B1C4B] px-3.5 py-2.5">
        <div className="flex items-center gap-1 rounded-full border border-[#2A2D55] bg-[#0E0F26] p-1">
          <button
            type="button"
            onClick={() => setTrackMode("original")}
            className={`rounded-full px-3 py-1 text-xs font-semibold transition ${
              trackMode === "original"
                ? "bg-[#8196F8] text-[#131313]"
                : "text-[#A6A9C8] hover:text-[#F1F1F7]"
            }`}
          >
            Original Audio
          </button>
          <button
            type="button"
            onClick={() => setTrackMode("dubbed")}
            title={dubModelTitle}
            className={`rounded-full px-3 py-1 text-xs font-bold transition ${
              trackMode === "dubbed"
                ? "bg-[#E96C2F] text-[#131313]"
                : "text-[#A6A9C8] hover:text-[#F1F1F7]"
            }`}
          >
            Dubbed ({dubModelLabel})
          </button>
          <button
            type="button"
            onClick={() => setTrackMode("both")}
            className={`rounded-full px-3 py-1 text-xs font-semibold transition ${
              trackMode === "both"
                ? "bg-[#F1F1F7] text-[#131313]"
                : "text-[#A6A9C8] hover:text-[#F1F1F7]"
            }`}
          >
            Side-by-Side
          </button>
        </div>

        <button
          type="button"
          onClick={() => setShowSubs((s) => !s)}
          className={`flex items-center gap-1.5 rounded-full border-2 px-3 py-1 text-xs font-semibold transition ${
            showSubs
              ? "border-[#FFB053] bg-[#3A2A12] text-[#FFB053]"
              : "border-[#2A2D55] bg-[#0E0F26] text-[#A6A9C8] hover:text-[#F1F1F7]"
          }`}
        >
          <Subtitles className="h-3.5 w-3.5" />
          Live Subs
        </button>
      </div>

      {/* Video Stage */}
      <div className="relative aspect-video bg-[#080917]" onClick={togglePlay}>
        <video
          ref={videoRef}
          src={project.video_url}
          crossOrigin="anonymous"
          className="h-full w-full cursor-pointer object-contain"
          onTimeUpdate={handleTimeUpdate}
          onPlay={() => {
            onPlaybackStart();
            if (graphRef.current?.ctx.state === "suspended") {
              graphRef.current.ctx.resume().catch(() => {});
            }
            if (dubAudioRef.current && videoRef.current) {
              dubAudioRef.current.currentTime = videoRef.current.currentTime;
              dubAudioRef.current.play().catch(() => {});
            }
            setPlaying(true);
          }}
          onPause={() => {
            dubAudioRef.current?.pause();
            setPlaying(false);
          }}
          onEnded={() => {
            dubAudioRef.current?.pause();
            setPlaying(false);
          }}
        />
        {dubTrackSrc && (
          <audio ref={dubAudioRef} src={dubTrackSrc} crossOrigin="anonymous" preload="auto" />
        )}

        {/* Live Subtitle Overlay */}
        {showSubs && subText && (
          <div className="pointer-events-none absolute inset-x-4 bottom-5 flex justify-center">
            <div className="max-w-[90%] rounded-[6px] border-2 border-[#F1F1F7] bg-[#0E0F26]/90 px-4 py-2 text-center text-sm font-medium text-[#F1F1F7] shadow-[3px_3px_0_#131313]">
              {subText}
            </div>
          </div>
        )}
      </div>

      {/* Transport Bar */}
      <div className="flex items-center gap-3 border-t-2 border-[#2A2D55] bg-[#181A3A] px-4 py-2.5">
        <button
          type="button"
          onClick={togglePlay}
          className="flex h-8 w-8 shrink-0 items-center justify-center rounded-[4px] border-2 border-[#F1F1F7] bg-[#22255A] text-[#F1F1F7] shadow-[2px_2px_0_#F1F1F7] transition hover:bg-[#E96C2F] hover:text-[#131313]"
        >
          {playing ? <Pause className="h-4 w-4" /> : <Play className="h-4 w-4" />}
        </button>

        <span className="font-pixel w-12 text-[11px] text-[#A6A9C8]">{fmtTime(curMs)}</span>

        <input
          type="range"
          min={0}
          max={Math.max(1000, project.duration_ms)}
          value={curMs}
          onChange={(e) => {
            const ms = Number(e.target.value);
            const sec = ms / 1000;
            if (videoRef.current) videoRef.current.currentTime = sec;
            if (dubAudioRef.current) dubAudioRef.current.currentTime = sec;
            setCurMs(ms);
          }}
          className="studio-range flex-1"
        />

        <span className="font-pixel w-12 text-right text-[11px] text-[#A6A9C8]">
          {fmtTime(project.duration_ms)}
        </span>

        {trackMode === "original" ? (
          <Volume2 className="h-4 w-4 shrink-0 text-[#8196F8]" />
        ) : trackMode === "dubbed" ? (
          <Volume2 className="h-4 w-4 shrink-0 text-[#E96C2F]" />
        ) : (
          <Headphones className="h-4 w-4 shrink-0 text-[#FFB053]" />
        )}
      </div>

      {/* Animated Side-by-Side Audio Mixer & L/R Stereo Split */}
      <div className="accordion-grid" data-open={trackMode === "both" ? "true" : "false"}>
        <div className="accordion-inner">
          <div className="space-y-3 border-t-2 border-[#2A2D55] bg-[#131533] px-4 py-3">
            <div className="grid gap-3 sm:grid-cols-2">
              {/* Original Volume */}
              <label className="flex flex-col gap-1.5 text-[11px]">
                <span className="flex items-center justify-between">
                  <span className="flex items-center gap-1.5 font-semibold text-[#8196F8]">
                    {origVol === 0 ? <VolumeX className="h-3.5 w-3.5" /> : <Volume2 className="h-3.5 w-3.5" />}
                    Original Audio
                  </span>
                  <span className="font-mono font-bold tabular-nums text-[#F1F1F7]">
                    {Math.round(origVol * 100)}%
                  </span>
                </span>
                <input
                  type="range"
                  min={0}
                  max={1}
                  step={0.05}
                  value={origVol}
                  onChange={(e) => setOrigVol(Number(e.target.value))}
                  className="studio-range w-full"
                />
              </label>

              {/* Dubbed Volume */}
              <label className="flex flex-col gap-1.5 text-[11px]">
                <span className="flex items-center justify-between">
                  <span className="flex items-center gap-1.5 font-semibold text-[#E96C2F]">
                    {dubVol === 0 ? <VolumeX className="h-3.5 w-3.5" /> : <Volume2 className="h-3.5 w-3.5" />}
                    Dubbed (Pure Voice)
                  </span>
                  <span className="font-mono font-bold tabular-nums text-[#F1F1F7]">
                    {Math.round(dubVol * 100)}%
                  </span>
                </span>
                <input
                  type="range"
                  min={0}
                  max={1}
                  step={0.05}
                  value={dubVol}
                  onChange={(e) => setDubVol(Number(e.target.value))}
                  className="studio-range w-full"
                />
              </label>
            </div>

            {/* L / R Stereo Split Controls */}
            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[#2A2D55] pt-2.5">
              <span className="flex items-center gap-1.5 font-pixel text-[9px] uppercase text-[#FFB053]">
                <Headphones className="h-3.5 w-3.5" />
                Stereo L/R Split
              </span>
              <div className="flex flex-wrap items-center gap-1.5">
                {[
                  { id: "center" as const, label: "Center Mix" },
                  { id: "orig_l_dub_r" as const, label: "Orig L · Dub R" },
                  { id: "dub_l_orig_r" as const, label: "Dub L · Orig R" },
                ].map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => handlePanClick(opt.id)}
                    className={`rounded-full border px-2.5 py-1 text-[11px] font-semibold transition ${
                      panMode === opt.id
                        ? "border-[#131313] bg-[#FFB053] text-[#131313]"
                        : "border-[#2A2D55] bg-[#0E0F26] text-[#A6A9C8] hover:border-[#F1F1F7] hover:text-[#F1F1F7]"
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
