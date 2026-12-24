import { useEffect, useRef, useState } from "react";
import { Pause, Play, Subtitles, Volume2, VolumeX } from "lucide-react";
import type { Project, Segment } from "../types";

type TrackMode = "original" | "dubbed" | "both";

interface DualVideoPlayerProps {
  project: Project;
  seekMs: number | null;
  onSeekHandled: () => void;
  onTimeUpdateMs: (ms: number) => void;
  activeSegment: Segment | null;
}

export function DualVideoPlayer({
  project,
  seekMs,
  onSeekHandled,
  onTimeUpdateMs,
  activeSegment,
}: DualVideoPlayerProps) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const dubAudioRef = useRef<HTMLAudioElement>(null);
  const [trackMode, setTrackMode] = useState<TrackMode>("dubbed");
  const [playing, setPlaying] = useState(false);
  const [showSubs, setShowSubs] = useState(true);
  const [curMs, setCurMs] = useState(0);

  // Sync seek commands from segment clicks
  useEffect(() => {
    if (seekMs === null) return;
    const sec = seekMs / 1000;
    if (videoRef.current) videoRef.current.currentTime = sec;
    if (dubAudioRef.current) dubAudioRef.current.currentTime = sec;
    setCurMs(seekMs);
    onSeekHandled();
  }, [seekMs, onSeekHandled]);

  // Apply track mute/volume state instantly
  useEffect(() => {
    const v = videoRef.current;
    const a = dubAudioRef.current;
    if (!v || !a) return;
    if (trackMode === "original") {
      v.muted = false;
      v.volume = 1.0;
      a.muted = true;
    } else if (trackMode === "dubbed") {
      v.muted = true;
      a.muted = false;
      a.volume = 1.0;
    } else {
      v.muted = false;
      v.volume = 0.28;
      a.muted = false;
      a.volume = 0.95;
    }
  }, [trackMode]);

  const togglePlay = async () => {
    const v = videoRef.current;
    const a = dubAudioRef.current;
    if (!v) return;
    if (v.paused) {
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

  return (
    <div className="overflow-hidden rounded-2xl border border-[#252D47] bg-[#131726]">
      {/* Audio Track Switcher Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#252D47] bg-[#0F1320] px-4 py-2.5">
        <div className="flex items-center gap-1 rounded-xl bg-[#0A0C14] p-1">
          <button
            onClick={() => setTrackMode("original")}
            className={`rounded-lg px-3 py-1 text-xs font-semibold transition ${
              trackMode === "original"
                ? "bg-[#38BDF8] text-[#0A0C14]"
                : "text-slate-400 hover:text-white"
            }`}
          >
            Original Audio
          </button>
          <button
            onClick={() => setTrackMode("dubbed")}
            className={`rounded-lg px-3 py-1 text-xs font-semibold transition ${
              trackMode === "dubbed"
                ? "bg-[#FF6B2B] text-white"
                : "text-slate-400 hover:text-white"
            }`}
          >
            Dubbed (bulbul:v4-pro)
          </button>
          <button
            onClick={() => setTrackMode("both")}
            className={`rounded-lg px-3 py-1 text-xs font-semibold transition ${
              trackMode === "both"
                ? "bg-slate-200 text-[#0A0C14]"
                : "text-slate-400 hover:text-white"
            }`}
          >
            Side-by-Side
          </button>
        </div>

        <button
          onClick={() => setShowSubs((s) => !s)}
          className={`flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-xs font-medium transition ${
            showSubs
              ? "border-[#FF6B2B]/50 bg-[#FF6B2B]/15 text-[#FF8A54]"
              : "border-[#252D47] text-slate-400"
          }`}
        >
          <Subtitles className="h-3.5 w-3.5" />
          Live Subs
        </button>
      </div>

      {/* Video Stage */}
      <div className="relative aspect-video bg-black" onClick={togglePlay}>
        <video
          ref={videoRef}
          src={project.video_url}
          className="h-full w-full cursor-pointer object-contain"
          onTimeUpdate={handleTimeUpdate}
          onPlay={() => {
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
        {project.dubbed_audio_url && (
          <audio
            ref={dubAudioRef}
            src={`${project.dubbed_audio_url}?v=${project.segments.map((s) => s.beta_cache_key).join("")}`}
            preload="auto"
          />
        )}

        {/* Live Subtitle Overlay */}
        {showSubs && subText && (
          <div className="pointer-events-none absolute inset-x-4 bottom-5 flex justify-center">
            <div className="max-w-[90%] rounded-xl bg-black/75 px-4 py-2 text-center text-sm font-medium text-white shadow-xl backdrop-blur-sm">
              {subText}
            </div>
          </div>
        )}
      </div>

      {/* Transport Bar */}
      <div className="flex items-center gap-3 px-4 py-2.5">
        <button
          onClick={togglePlay}
          className="flex h-8 w-8 items-center justify-center rounded-lg bg-[#1B2136] text-white transition hover:bg-[#FF6B2B]"
        >
          {playing ? <Pause className="h-4 w-4" /> : <Play className="h-4 w-4" />}
        </button>

        <span className="w-10 font-mono text-[11px] text-slate-400">{fmtTime(curMs)}</span>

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

        <span className="w-10 text-right font-mono text-[11px] text-slate-400">
          {fmtTime(project.duration_ms)}
        </span>

        {trackMode === "original" ? (
          <Volume2 className="h-4 w-4 text-[#38BDF8]" />
        ) : trackMode === "dubbed" ? (
          <Volume2 className="h-4 w-4 text-[#FF6B2B]" />
        ) : (
          <VolumeX className="h-4 w-4 text-slate-400" />
        )}
      </div>
    </div>
  );
}
