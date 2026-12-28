import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Headphones, Loader2, Maximize2, Minimize2, Pause, Play, Subtitles, Volume2, VolumeX, X } from "lucide-react";
import { useI18n } from "../i18n";
import { formatTimecodeMs } from "../utils/time";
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
  const { t } = useI18n();
  const playerBoxRef = useRef<HTMLDivElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const dubAudioRef = useRef<HTMLAudioElement>(null);
  const graphRef = useRef<AudioGraph | null>(null);

  const [trackMode, setTrackMode] = useState<TrackMode>("dubbed");
  const [origVol, setOrigVol] = useState(0.35);
  const [dubVol, setDubVol] = useState(1.0);
  const [panMode, setPanMode] = useState<PanMode>("center");
  const [playing, setPlaying] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [showSubs, setShowSubs] = useState(true);
  const [curMs, setCurMs] = useState(0);
  const [mediaError, setMediaError] = useState<string | null>(null);
  const [audioCtxBlocked, setAudioCtxBlocked] = useState(false);
  const [buffering, setBuffering] = useState(false);
  const [retrying, setRetrying] = useState(false);
  const reloadTokenRef = useRef(0);
  const reloadInFlightRef = useRef(false);
  const playInFlightRef = useRef(false);
  const waitingOnAudioRef = useRef(false);
  const retryCleanupRef = useRef<(() => void) | null>(null);
  const clickTimerRef = useRef<number | null>(null);

  const { dubModelLabel, dubModelTitle, dubTrackSrc, dubTrackBase } = useMemo(() => {
    const uniqueModels = Array.from(
      new Set(
        (project.segments || [])
          .map((s) => s.tts_model || s.qa_metrics?.model)
          .filter((m): m is string => Boolean(m))
      )
    );
    const label =
      uniqueModels.length === 1
        ? uniqueModels[0]
        : uniqueModels.length > 1
        ? "Mixed models"
        : project.default_tts_model || "bulbul:v4-pro";
    const title =
      uniqueModels.length > 1 ? `Models used: ${uniqueModels.join(", ")}` : `Dubbed with ${label}`;

    // Use pure dub-only stem only in untouched Exact Clean Voice mode (no stems, no mastering).
    const useMixedMaster = Boolean(
      project.mix_qa?.preserve_background_stems ||
        project.mix_qa?.bed_source === "ai_stems" ||
        project.mix_qa?.advanced_filters ||
        (project.mix_qa?.eq_match_strength ?? 0) > 0 ||
        (project.original_duck_volume ?? 0) > 0.001 ||
        project.mix_qa?.vocal_suppress_bed
    );
    const base = useMixedMaster
      ? project.dubbed_audio_url || project.dub_only_audio_url
      : project.dub_only_audio_url || project.dubbed_audio_url;
    const segSig = project.segments.map((s) => `${s.beta_cache_key || ""}:${s.dub_text.length}`).join("|");
    const mixSig = [
      project.mix_qa?.revision ?? "",
      project.mix_qa?.advanced_filters ? 1 : 0,
      project.mix_qa?.preserve_background_stems ? 1 : 0,
      project.mix_qa?.bed_source ?? "",
      project.mix_qa?.eq_match_strength ?? "",
      project.mix_qa?.vocal_suppress_bed ? 1 : 0,
      project.mix_qa?.dynamic_ducking ? 1 : 0,
      project.original_duck_volume ?? "",
      project.mix_qa?.loudness_gain_db ?? "",
      project.mix_qa?.master_rms_dbfs ?? "",
      project.mix_qa?.master_peak_dbfs ?? "",
      project.mix_qa?.max_shift_ms ?? "",
      project.mix_qa?.overflow_segments ?? "",
    ].join("-");
    const fullSig = `${mixSig}_${segSig}`;
    let sigHash = 0x811c9dc5;
    for (let i = 0; i < fullSig.length; i++) {
      sigHash ^= fullSig.charCodeAt(i);
      sigHash = Math.imul(sigHash, 0x01000193);
    }
    return {
      dubModelLabel: label,
      dubModelTitle: title,
      dubTrackBase: base,
      dubTrackSrc: base ? `${base}?v=${(sigHash >>> 0).toString(16)}_${fullSig.length}` : null,
    };
  }, [
    project.segments,
    project.default_tts_model,
    project.mix_qa,
    project.original_duck_volume,
    project.dubbed_audio_url,
    project.dub_only_audio_url,
  ]);

  const safeDuration = Math.max(1000, project.duration_ms);

  const resumeAudioGraphIfNeeded = useCallback(async () => {
    const ctx = graphRef.current?.ctx;
    if (!ctx) return;
    if (ctx.state === "suspended" || (ctx.state as string) === "interrupted") {
      try {
        await ctx.resume();
        setAudioCtxBlocked(ctx.state !== "running");
      } catch {
        setAudioCtxBlocked(true);
      }
    } else {
      setAudioCtxBlocked(false);
    }
  }, []);

  const crossOriginMode = (() => {
    try {
      const target = dubTrackBase || project.video_url;
      if (!target) return "anonymous" as const;
      const origin = new URL(target, window.location.href).origin;
      return origin === window.location.origin ? ("anonymous" as const) : ("use-credentials" as const);
    } catch {
      return "anonymous" as const;
    }
  })();

  const syncDubToVideo = useCallback(
    async (wantPlay: boolean, expectedToken = reloadTokenRef.current) => {
      const a = dubAudioRef.current;
      const v = videoRef.current;
      if (!a || !v || !dubTrackSrc) return;
      if (expectedToken !== reloadTokenRef.current) return;

      if (!wantPlay) {
        if (!a.paused) a.pause();
        return;
      }

      if (reloadInFlightRef.current || a.readyState < 2) return;
      if (!a.paused || playInFlightRef.current) return;

      playInFlightRef.current = true;
      try {
        await resumeAudioGraphIfNeeded();
        if (expectedToken !== reloadTokenRef.current || v.paused || v.ended) return;

        if (!a.seeking && Math.abs(a.currentTime - v.currentTime) > 0.05) {
          try {
            a.currentTime = v.currentTime;
          } catch {
            // ignore transient seek before ready
          }
        }

        a.playbackRate = v.playbackRate;
        await a.play();
        if (expectedToken === reloadTokenRef.current) {
          setMediaError(null);
        }
      } catch (err: unknown) {
        const name = err instanceof Error ? err.name : "error";
        const superseded = expectedToken !== reloadTokenRef.current || v.paused;
        if (name === "AbortError" && superseded) return;
        setMediaError(
          name === "NotAllowedError"
            ? "Browser blocked dubbed audio autoplay. Click Retry Audio to resume."
            : "Dubbed audio couldn't start playing. Click Retry Audio or switch to Original."
        );
      } finally {
        playInFlightRef.current = false;
      }
    },
    [dubTrackSrc, resumeAudioGraphIfNeeded]
  );

  // Imperative reload with generation token fixes stale readyState >= 1 race across live mixes/re-dubs
  useEffect(() => {
    const a = dubAudioRef.current;
    const v = videoRef.current;
    if (!a || !v) return;

    const token = ++reloadTokenRef.current;
    waitingOnAudioRef.current = false;
    setBuffering(false);
    setRetrying(false);
    setMediaError(null);

    if (!dubTrackSrc) {
      reloadInFlightRef.current = false;
      a.pause();
      a.removeAttribute("src");
      a.load();
      return;
    }

    reloadInFlightRef.current = true;
    a.pause();
    a.crossOrigin = crossOriginMode;
    a.src = dubTrackSrc;
    a.load(); // Synchronously resets readyState to 0

    const onCanPlay = () => {
      if (token !== reloadTokenRef.current) return;
      reloadInFlightRef.current = false;
      try {
        a.currentTime = v.currentTime;
      } catch {
        // ignore seek before ready
      }
      if (!v.paused && !v.ended) {
        void syncDubToVideo(true, token);
      }
    };

    const onMediaError = () => {
      if (token !== reloadTokenRef.current) return;
      reloadInFlightRef.current = false;
      setBuffering(false);
      const code = a.error?.code;
      const reason =
        code === 2
          ? "Network issue while loading dubbed audio."
          : code === 3
          ? "Browser could not decode the dubbed audio track."
          : code === 4
          ? "Dubbed audio track is unavailable or unsupported."
          : "Dubbed audio track failed to load.";
      setMediaError(reason);
    };

    a.addEventListener("canplay", onCanPlay, { once: true });
    a.addEventListener("error", onMediaError, { once: true });
    return () => {
      a.removeEventListener("canplay", onCanPlay);
      a.removeEventListener("error", onMediaError);
    };
  }, [dubTrackSrc, crossOriginMode, syncDubToVideo]);

  // Lazily create Web Audio stereo panning graph only when needed (L/R split)
  const ensureAudioGraph = useCallback((): AudioGraph | null => {
    if (graphRef.current) return graphRef.current;
    const v = videoRef.current;
    const a = dubAudioRef.current;
    if (!v || !a) return null;
    try {
      const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      const ctx = new AudioCtx();
      ctx.onstatechange = () => {
        if (ctx.state === "running") {
          setAudioCtxBlocked(false);
        } else if (ctx.state === "suspended" || (ctx.state as string) === "interrupted") {
          setAudioCtxBlocked(true);
        }
      };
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

  // Close Web Audio context and cleanup any pending retry listeners on unmount
  useEffect(() => {
    return () => {
      if (clickTimerRef.current !== null) {
        window.clearTimeout(clickTimerRef.current);
        clickTimerRef.current = null;
      }
      retryCleanupRef.current?.();
      retryCleanupRef.current = null;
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
    const a = dubAudioRef.current;
    if (a && a.readyState >= 1 && !reloadInFlightRef.current) {
      try {
        a.currentTime = sec;
      } catch {
        // ignore seek before ready
      }
    }
    setCurMs(seekMs);
    onSeekHandled();
  }, [seekMs, onSeekHandled]);

  // Pause video + dubbed audio when a segment preview starts or tab changes
  useEffect(() => {
    if (pauseSignal <= 0) return;
    waitingOnAudioRef.current = false;
    setBuffering(false);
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
      // Keep HTML elements unmuted at unity gain so browsers don't stall Web Audio source nodes
      v.muted = false;
      a.muted = false;
      v.volume = 1.0;
      a.volume = 1.0;
      const now = graph.ctx.currentTime;
      graph.origGain.gain.setTargetAtTime(wantOrig, now, 0.015);
      graph.dubGain.gain.setTargetAtTime(wantDub, now, 0.015);
      graph.origPan.pan.setTargetAtTime(wantOrigPan, now, 0.015);
      graph.dubPan.pan.setTargetAtTime(wantDubPan, now, 0.015);
      if (playing) {
        void resumeAudioGraphIfNeeded();
      }
    } else {
      v.muted = wantOrig === 0;
      v.volume = wantOrig;
      a.muted = wantDub === 0;
      a.volume = wantDub;
    }
  }, [trackMode, origVol, dubVol, panMode, ensureAudioGraph, playing, resumeAudioGraphIfNeeded]);

  const togglePlay = async () => {
    const v = videoRef.current;
    if (!v) return;
    setMediaError(null);
    if (waitingOnAudioRef.current) {
      waitingOnAudioRef.current = false;
      setBuffering(false);
      v.pause();
      void syncDubToVideo(false);
      setPlaying(false);
      return;
    }
    if (v.paused) {
      onPlaybackStart();
      await resumeAudioGraphIfNeeded();
      try {
        await v.play(); // Triggers <video onPlay>, which invokes syncDubToVideo(true) once
      } catch (err: unknown) {
        const name = err instanceof Error ? err.name : "error";
        if (name !== "AbortError") {
          setPlaying(false);
          setMediaError("Playback couldn't start. Click Retry Audio or press Play again.");
        }
      }
    } else {
      v.pause(); // Triggers <video onPause>, which pauses dubAudioRef
    }
  };

  const retryDubAudio = async () => {
    const a = dubAudioRef.current;
    const v = videoRef.current;
    if (!a || !v || !dubTrackSrc || retrying) return;
    setMediaError(null);
    setRetrying(true);
    await resumeAudioGraphIfNeeded();
    if (a.error || a.readyState < 2) {
      retryCleanupRef.current?.();
      const token = ++reloadTokenRef.current;
      reloadInFlightRef.current = true;
      a.crossOrigin = crossOriginMode;
      a.src = `${dubTrackSrc}&retry=${Date.now()}`;
      a.load();
      const onRetryCanPlay = () => {
        if (token !== reloadTokenRef.current) return;
        reloadInFlightRef.current = false;
        setRetrying(false);
        retryCleanupRef.current = null;
        void syncDubToVideo(!v.paused, token);
      };
      const onRetryError = () => {
        if (token !== reloadTokenRef.current) return;
        reloadInFlightRef.current = false;
        setRetrying(false);
        retryCleanupRef.current = null;
        setMediaError("Dubbed audio track still failed to load. You can switch to Original Audio.");
      };
      a.addEventListener("canplay", onRetryCanPlay, { once: true });
      a.addEventListener("error", onRetryError, { once: true });
      retryCleanupRef.current = () => {
        a.removeEventListener("canplay", onRetryCanPlay);
        a.removeEventListener("error", onRetryError);
      };
    } else {
      try {
        await syncDubToVideo(!v.paused);
      } finally {
        setRetrying(false);
      }
    }
  };

  const handleTimeUpdate = () => {
    const v = videoRef.current;
    const a = dubAudioRef.current;
    if (!v) return;
    const ms = Math.round(v.currentTime * 1000);
    setCurMs(ms);
    onTimeUpdateMs(ms);
    if (!a || v.paused || reloadInFlightRef.current || a.seeking || a.readyState < 2) {
      return;
    }
    const audioHasRemaining = !a.ended && (!Number.isFinite(a.duration) || v.currentTime < a.duration - 0.05);
    if (a.paused && audioHasRemaining && !playInFlightRef.current && !mediaError) {
      void syncDubToVideo(true);
      return;
    }
    if (audioHasRemaining && Math.abs(a.currentTime - v.currentTime) > 0.12) {
      try {
        a.currentTime = v.currentTime;
      } catch {
        // ignore transient seek
      }
    }
  };

  const subText = activeSegment
    ? trackMode === "original"
      ? activeSegment.source_text
      : activeSegment.dub_text
    : "";

  const handlePanClick = (mode: PanMode) => {
    setPanMode(mode);
    if (mode !== "center") {
      const g = ensureAudioGraph();
      if (g?.ctx.state === "suspended") {
        g.ctx.resume().catch(() => {});
      }
    }
  };

  useEffect(() => {
    const onFs = () => setIsFullscreen(document.fullscreenElement === playerBoxRef.current);
    document.addEventListener("fullscreenchange", onFs);
    return () => document.removeEventListener("fullscreenchange", onFs);
  }, []);

  const toggleFullscreen = useCallback(async () => {
    const box = playerBoxRef.current;
    if (!box) return;
    try {
      if (document.fullscreenElement === box) await document.exitFullscreen();
      else await box.requestFullscreen();
    } catch {
      const v = videoRef.current;
      if (v && v.requestFullscreen) void v.requestFullscreen().catch(() => {});
    }
  }, []);

  return (
    <div
      ref={playerBoxRef}
      className={`studio-card flex w-full min-w-0 max-w-full flex-col overflow-hidden ${
        isFullscreen ? "h-screen w-screen rounded-none border-0 bg-[#101223]" : ""
      }`}
    >
      {/* Audio Track Switcher Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/[0.08] bg-[#16182D] px-3.5 py-2.5">
        <div
          role="group"
          aria-label="Audio track selection"
          className="inline-flex min-w-0 max-w-full flex-wrap items-center gap-0.5 rounded-lg bg-[#101223] p-0.5 ring-1 ring-white/[0.08]"
        >
          <button
            type="button"
            aria-pressed={trackMode === "original"}
            onClick={() => setTrackMode("original")}
            className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-medium transition ${
              trackMode === "original"
                ? "bg-[#232746] text-[#E4E6F2] shadow-sm"
                : "text-[#8E93B8] hover:text-[#B8BCD4]"
            }`}
          >
            {trackMode === "original" && (
              <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-[#8196F8]" />
            )}
            <span>{t("player.original")}</span>
          </button>
          <button
            type="button"
            aria-pressed={trackMode === "dubbed"}
            onClick={() => setTrackMode("dubbed")}
            title={dubModelTitle}
            className={`inline-flex max-w-full items-center gap-1.5 truncate rounded-md px-2.5 py-1 text-xs font-medium transition ${
              trackMode === "dubbed"
                ? "bg-[#232746] text-[#E4E6F2] shadow-sm"
                : "text-[#8E93B8] hover:text-[#B8BCD4]"
            }`}
          >
            {trackMode === "dubbed" && (
              <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-[#E96C2F]" />
            )}
            <span className="truncate">{t("player.dubbed", { model: dubModelLabel })}</span>
          </button>
          <button
            type="button"
            aria-pressed={trackMode === "both"}
            onClick={() => setTrackMode("both")}
            className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-medium transition ${
              trackMode === "both"
                ? "bg-[#232746] text-[#E4E6F2] shadow-sm"
                : "text-[#8E93B8] hover:text-[#B8BCD4]"
            }`}
          >
            {trackMode === "both" && (
              <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-[#FFB053]" />
            )}
            <span>{t("player.sideBySide")}</span>
          </button>
        </div>

        <button
          type="button"
          aria-pressed={showSubs}
          onClick={() => setShowSubs((s) => !s)}
          className={`inline-flex shrink-0 items-center gap-1.5 rounded-lg border px-2.5 py-1 text-xs font-medium transition ${
            showSubs
              ? "border-white/[0.11] bg-[#1C1F38] text-[#E4E6F2]"
              : "border-white/[0.08] bg-transparent text-[#8E93B8] hover:bg-[#1C1F38]/70 hover:text-[#E4E6F2]"
          }`}
        >
          <span
            className={`h-1.5 w-1.5 shrink-0 rounded-full ${
              showSubs ? "bg-[#FFB053]" : "bg-[#8E93B8]/45"
            }`}
          />
          <Subtitles className="h-3.5 w-3.5" />
          {t("player.liveSubs")}
        </button>
      </div>

      {/* Video Stage */}
      <div
        className={`relative flex w-full items-center justify-center bg-[#101223] ${
          isFullscreen ? "min-h-0 flex-1" : "aspect-video max-h-[50vh]"
        }`}
        onClick={(e) => {
          if (e.detail > 1) {
            if (clickTimerRef.current !== null) {
              window.clearTimeout(clickTimerRef.current);
              clickTimerRef.current = null;
            }
            return;
          }
          if (clickTimerRef.current !== null) window.clearTimeout(clickTimerRef.current);
          clickTimerRef.current = window.setTimeout(() => {
            clickTimerRef.current = null;
            void togglePlay();
          }, 180);
        }}
        onDoubleClick={() => {
          if (clickTimerRef.current !== null) {
            window.clearTimeout(clickTimerRef.current);
            clickTimerRef.current = null;
          }
          void toggleFullscreen();
        }}
      >
        <video
          ref={videoRef}
          src={
            project.video_url
              ? `${project.video_url}${project.video_url.includes("?") ? "&" : "?"}v=${project.duration_ms ?? 0}_${project.width ?? 0}x${project.height ?? 0}`
              : undefined
          }
          preload="auto"
          crossOrigin={crossOriginMode}
          className="h-full w-full cursor-pointer object-contain [transform:translateZ(0)]"
          onTimeUpdate={handleTimeUpdate}
          onPlay={() => {
            onPlaybackStart();
            setPlaying(true);
            void syncDubToVideo(true);
          }}
          onPause={() => {
            if (waitingOnAudioRef.current) return;
            setPlaying(false);
            void syncDubToVideo(false);
          }}
          onWaiting={() => void syncDubToVideo(false)}
          onPlaying={() => void syncDubToVideo(true)}
          onSeeked={() => {
            const a = dubAudioRef.current;
            const v = videoRef.current;
            if (a && v && a.readyState >= 1 && !reloadInFlightRef.current) {
              try {
                a.currentTime = v.currentTime;
              } catch {
                // ignore seek before ready
              }
            }
          }}
          onRateChange={() => {
            if (dubAudioRef.current && videoRef.current) {
              dubAudioRef.current.playbackRate = videoRef.current.playbackRate;
            }
          }}
          onEnded={() => {
            waitingOnAudioRef.current = false;
            setBuffering(false);
            void syncDubToVideo(false);
            setPlaying(false);
          }}
          onError={() => setMediaError("Video stream failed to load.")}
        />
        <audio
          ref={dubAudioRef}
          crossOrigin={crossOriginMode}
          preload="auto"
          onWaiting={() => {
            const v = videoRef.current;
            const a = dubAudioRef.current;
            if (!v || !a || a.ended || reloadInFlightRef.current) return;
            // Only pause video when audio actually lacks buffered frames (never on transient network hiccups)
            if (a.readyState < 3 && !v.paused) {
              waitingOnAudioRef.current = true;
              setBuffering(true);
              v.pause();
            }
          }}
          onProgress={() => {
            const v = videoRef.current;
            const a = dubAudioRef.current;
            if (!waitingOnAudioRef.current || reloadInFlightRef.current || !v || !a) return;
            if (a.readyState >= 3) {
              waitingOnAudioRef.current = false;
              setBuffering(false);
              if (v.paused && !v.ended) {
                try {
                  if (Math.abs(a.currentTime - v.currentTime) > 0.05) {
                    a.currentTime = v.currentTime;
                  }
                } catch {
                  // ignore transient seek
                }
                void v.play().catch(() => {
                  setPlaying(false);
                });
              }
            }
          }}
          onCanPlayThrough={() => {
            const v = videoRef.current;
            const a = dubAudioRef.current;
            if (!waitingOnAudioRef.current || reloadInFlightRef.current || !v || !a) return;
            waitingOnAudioRef.current = false;
            setBuffering(false);
            if (v.paused && !v.ended) {
              try {
                if (Math.abs(a.currentTime - v.currentTime) > 0.05) {
                  a.currentTime = v.currentTime;
                }
              } catch {
                // ignore transient seek
              }
              void v.play().catch(() => {
                setPlaying(false);
              });
            }
          }}
          onCanPlay={() => {
            const v = videoRef.current;
            const a = dubAudioRef.current;
            if (!waitingOnAudioRef.current || reloadInFlightRef.current || !v || !a) return;
            waitingOnAudioRef.current = false;
            setBuffering(false);
            if (v.paused && !v.ended) {
              try {
                if (Math.abs(a.currentTime - v.currentTime) > 0.05) {
                  a.currentTime = v.currentTime;
                }
              } catch {
                // ignore transient seek
              }
              void v.play().catch(() => {
                setPlaying(false);
              });
            }
          }}
          onPlaying={() => {
            const v = videoRef.current;
            if (!waitingOnAudioRef.current || reloadInFlightRef.current || !v) return;
            waitingOnAudioRef.current = false;
            setBuffering(false);
            if (v.paused && !v.ended) {
              void v.play().catch(() => {
                setPlaying(false);
              });
            }
          }}
          onEnded={() => {
            waitingOnAudioRef.current = false;
            setBuffering(false);
            const a = dubAudioRef.current;
            if (a && !a.paused) a.pause();
          }}
        />
        {(mediaError || audioCtxBlocked) && (
          <div
            role="alert"
            onClick={(e) => e.stopPropagation()}
            className="absolute inset-x-3 top-3 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[#FFB053]/35 bg-[#16182D]/95 px-3 py-2 text-xs text-[#FFE0B5] shadow-lg"
          >
            <span className="min-w-0 flex-1">{mediaError || "Browser suspended audio output. Click Retry Audio to resume sound."}</span>
            <div className="flex shrink-0 items-center gap-1.5">
              <button
                type="button"
                disabled={retrying}
                onClick={() => void retryDubAudio()}
                className="inline-flex min-h-[26px] items-center gap-1.5 rounded-lg bg-[#FFB053] px-2.5 py-1 text-[11px] font-semibold text-[#131313] transition hover:brightness-105 disabled:opacity-60"
              >
                {retrying && <Loader2 className="h-3 w-3 motion-safe:animate-spin" />}
                <span>Retry Audio</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setMediaError(null);
                  setAudioCtxBlocked(false);
                }}
                aria-label="Dismiss audio alert"
                className="flex h-7 w-7 items-center justify-center rounded-lg text-[#FFE0B5]/80 transition hover:bg-white/[0.08] hover:text-white"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>
        )}

        {/* Live Subtitle Overlay */}
        {showSubs && subText && (
          <div className="pointer-events-none absolute inset-x-4 bottom-3.5 flex justify-center">
            <div className="max-w-[90%] rounded-lg border border-white/[0.10] bg-[#101223]/[0.92] px-4 py-2 text-center text-sm font-medium leading-relaxed text-[#E4E6F2] shadow-lg">
              {subText}
            </div>
          </div>
        )}
      </div>

      {/* Transport Bar (dir=ltr keeps seek progress aligned with range thumb & timecode order in RTL) */}
      <div dir="ltr" className="flex items-center gap-3 border-t border-white/[0.08] bg-[#16182D] px-3.5 py-2.5">
        <button
          type="button"
          onClick={togglePlay}
          title={buffering ? "Buffering dubbed audio..." : playing ? "Pause (Space · J/L ±5s)" : "Play (Space · J/L ±5s)"}
          aria-label={buffering ? "Buffering audio" : playing ? "Pause video" : "Play video"}
          className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[#E4E6F2]/[0.92] text-[#101223] transition hover:bg-[#E4E6F2]"
        >
          {buffering ? (
            <Loader2 className="h-4 w-4 motion-safe:animate-spin" />
          ) : playing ? (
            <Pause className="h-4 w-4 fill-current" />
          ) : (
            <Play className="ms-0.5 h-4 w-4 fill-current" />
          )}
        </button>

        <div className="font-mono-num shrink-0 text-xs">
          <span className="text-[#E4E6F2]">{formatTimecodeMs(curMs, true)}</span>
          <span className="mx-1 text-[#8E93B8]/60">/</span>
          <span className="text-[#8E93B8]">{formatTimecodeMs(project.duration_ms, true)}</span>
        </div>

        <input
          type="range"
          aria-label="Seek timeline"
          aria-valuetext={`${formatTimecodeMs(curMs, true)} of ${formatTimecodeMs(project.duration_ms, true)}`}
          min={0}
          max={safeDuration}
          value={curMs}
          onChange={(e) => {
            const ms = Number(e.target.value);
            const sec = ms / 1000;
            if (videoRef.current) videoRef.current.currentTime = sec;
            const a = dubAudioRef.current;
            if (a && a.readyState >= 1 && !reloadInFlightRef.current) {
              try {
                a.currentTime = sec;
              } catch {
                // ignore seek before ready
              }
            }
            setCurMs(ms);
            onTimeUpdateMs(ms);
          }}
          className="studio-range min-w-0 flex-1"
          style={{
            background: `linear-gradient(to right, #e96c2f ${Math.min(100, Math.max(0, (curMs / safeDuration) * 100))}%, rgba(180,183,214,0.18) ${Math.min(100, Math.max(0, (curMs / safeDuration) * 100))}%)`,
          }}
        />

        <span
          aria-hidden="true"
          title={trackMode === "original" ? "Playing original audio" : trackMode === "dubbed" ? "Playing dubbed audio" : "Side-by-side stereo mix"}
          className="shrink-0 opacity-75"
        >
          {trackMode === "original" ? (
            <Volume2 className="h-4 w-4 text-[#8196F8]" />
          ) : trackMode === "dubbed" ? (
            <Volume2 className="h-4 w-4 text-[#E96C2F]" />
          ) : (
            <Headphones className="h-4 w-4 text-[#FFB053]" />
          )}
        </span>

        <button
          type="button"
          onClick={() => void toggleFullscreen()}
          title={isFullscreen ? "Exit fullscreen" : "Fullscreen"}
          aria-label={isFullscreen ? "Exit fullscreen" : "Enter fullscreen"}
          className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-[#B8BCD4] transition hover:bg-white/[0.06] hover:text-white"
        >
          {isFullscreen ? <Minimize2 className="h-3.5 w-3.5" /> : <Maximize2 className="h-3.5 w-3.5" />}
        </button>
      </div>

      {/* Animated Side-by-Side Audio Mixer & L/R Stereo Split */}
      <div
        className="accordion-grid"
        data-open={trackMode === "both" ? "true" : "false"}
        aria-hidden={trackMode !== "both"}
      >
        <div
          className="accordion-inner"
          ref={(el) => {
            if (el) el.inert = trackMode !== "both";
          }}
        >
          <div className="space-y-3 border-t border-white/[0.08] bg-[#121428] px-3.5 py-3">
            <div className="grid gap-3 sm:grid-cols-2">
              {/* Original Volume */}
              <label className="flex flex-col gap-1.5 text-[11px]">
                <span className="flex items-center justify-between">
                  <span className="flex items-center gap-1.5 font-semibold text-[#8196F8]">
                    {origVol === 0 ? <VolumeX className="h-3.5 w-3.5" /> : <Volume2 className="h-3.5 w-3.5" />}
                    {t("player.origVol")}
                  </span>
                  <span className="font-mono-num font-semibold text-[#E4E6F2]">
                    {Math.round(origVol * 100)}%
                  </span>
                </span>
                <input
                  type="range"
                  aria-valuetext={`${Math.round(origVol * 100)}%`}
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
                    {t("player.dubVol")}
                  </span>
                  <span className="font-mono-num font-semibold text-[#E4E6F2]">
                    {Math.round(dubVol * 100)}%
                  </span>
                </span>
                <input
                  type="range"
                  aria-valuetext={`${Math.round(dubVol * 100)}%`}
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
            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-white/[0.09] pt-2.5">
              <span className="flex items-center gap-1.5 font-mono-num text-[11px] font-semibold uppercase tracking-wide text-[#FFB053]">
                <Headphones className="h-3.5 w-3.5" />
                {t("player.stereoSplit")}
              </span>
              <div
                role="group"
                aria-label={t("player.stereoSplit")}
                className="flex flex-wrap items-center gap-1.5"
              >
                {[
                  { id: "center" as const, label: t("player.centerMix") },
                  { id: "orig_l_dub_r" as const, label: t("player.origLDubR") },
                  { id: "dub_l_orig_r" as const, label: t("player.dubLOrigR") },
                ].map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    aria-pressed={panMode === opt.id}
                    onClick={() => handlePanClick(opt.id)}
                    className={`min-h-[36px] rounded-lg border px-2.5 py-1 text-[11px] font-semibold transition sm:min-h-[28px] ${
                      panMode === opt.id
                        ? "border-[#FFB053]/45 bg-[#FFB053]/[0.14] text-[#FFB053]"
                        : "border-white/[0.09] bg-[#1C1F38] text-[#8E93B8] hover:border-white/[0.16] hover:text-[#E4E6F2]"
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
