import { useEffect, useRef, useState } from "react";
import { Pause, Play, Subtitles, Volume2, VolumeX } from "lucide-react";
import type { Project, Segment } from "../types";

type TrackMode = "original" | "dubbed" | "both";

interface DualVideoPlayerProps {
  project: Project;
  seekMs: number | null;
  pauseSignal: number;
  onPlaybackStart: () => void;
  onSeekHandled: () => void;
  onTimeUpdateMs: (ms: number) => void;
  activeSegment: Segment | null;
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

  // Pause video + dubbed audio when a segment preview starts or tab changes
  useEffect(() => {
    if (pauseSignal <= 0) return;
    videoRef.current?.pause();
    dubAudioRef.current?.pause();
    setPlaying(false);
  }, [pauseSignal]);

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
      onPlaybackStart();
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
    <div className="pixel-card overflow-hidden">
      {/* Audio Track Switcher Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b-2 border-[#2A2D55] bg-[#1B1C4B] px-3.5 py-2.5">
        <div className="flex items-center gap-1 rounded-full border border-[#2A2D55] bg-[#0E0F26] p-1">
          <button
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
            onClick={() => setTrackMode("dubbed")}
            className={`rounded-full px-3 py-1 text-xs font-bold transition ${
              trackMode === "dubbed"
                ? "bg-[#E96C2F] text-[#131313]"
                : "text-[#A6A9C8] hover:text-[#F1F1F7]"
            }`}
          >
            Dubbed (bulbul:v4-pro)
          </button>
          <button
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
          className="h-full w-full cursor-pointer object-contain"
          onTimeUpdate={handleTimeUpdate}
          onPlay={() => {
            onPlaybackStart();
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
            <div className="max-w-[90%] rounded-[6px] border-2 border-[#F1F1F7] bg-[#0E0F26]/90 px-4 py-2 text-center text-sm font-medium text-[#F1F1F7] shadow-[3px_3px_0_#131313]">
              {subText}
            </div>
          </div>
        )}
      </div>

      {/* Transport Bar */}
      <div className="flex items-center gap-3 border-t-2 border-[#2A2D55] bg-[#181A3A] px-4 py-2.5">
        <button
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
          <VolumeX className="h-4 w-4 shrink-0 text-[#A6A9C8]" />
        )}
      </div>
    </div>
  );
}
