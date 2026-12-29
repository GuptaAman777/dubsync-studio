import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Maximize2, Minimize2, Pause, Play, RotateCcw, Volume2, VolumeX } from "lucide-react";
import { useI18n, type UiLang } from "../i18n";

export type DemoStepId = "step1" | "step2" | "step3";

interface DemoVoiceMeta {
  name: string;
  speaker: string;
  model: string;
  lang_code: string;
}

interface DemoManifest {
  fps: number;
  width: number;
  height: number;
  video_duration_sec: number;
  supported_audio_langs: string[];
  locale_fallbacks: Record<string, string>;
  voices: Record<string, DemoVoiceMeta>;
  steps: Record<
    string,
    {
      video: string;
      duration_sec: number;
      audio: Record<string, { duration_sec: number; speaker: string; model: string }>;
    }
  >;
}

const DEFAULT_FALLBACKS: Record<string, string> = {
  as: "bn",
  brx: "hi",
  doi: "hi",
  kok: "hi",
  ks: "hi",
  mai: "hi",
  mni: "en",
  ne: "hi",
  sa: "hi",
  sat: "hi",
  sd: "hi",
  ur: "hi",
};

const DEFAULT_SUPPORTED = new Set([
  "en",
  "hi",
  "hinglish",
  "bn",
  "ta",
  "te",
  "gu",
  "kn",
  "ml",
  "mr",
  "pa",
  "or",
]);

function formatSec(sec: number): string {
  const s = Math.max(0, Number.isFinite(sec) ? sec : 0);
  const m = Math.floor(s / 60);
  const r = Math.floor(s % 60);
  return `${m}:${String(r).padStart(2, "0")}`;
}

interface DemoVideoPlayerProps {
  stepId: DemoStepId;
  title: string;
}

export function DemoVideoPlayer({ stepId, title }: DemoVideoPlayerProps) {
  const { lang } = useI18n();
  const [manifest, setManifest] = useState<DemoManifest | null>(null);
  const [manualAudioLang, setManualAudioLang] = useState<string | null>(null);
  const [playing, setPlaying] = useState(false);
  const [muted, setMuted] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [videoDuration, setVideoDuration] = useState(19.5);
  const [audioDuration, setAudioDuration] = useState(0);
  const [playError, setPlayError] = useState<string | null>(null);

  const playerBoxRef = useRef<HTMLDivElement | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const reloadTokenRef = useRef(0);
  const prevStepIdRef = useRef<DemoStepId>(stepId);
  const holdAfterVideoRef = useRef(false);
  const wantPlayRef = useRef(false);
  const audioPlayInFlightRef = useRef(false);
  const lastSyncSeekAtRef = useRef(0);
  const mutedRef = useRef(muted);
  mutedRef.current = muted;
  const totalDurationRef = useRef(19.5);

  // Reset manual override when the global top-bar UI language changes
  useEffect(() => {
    setManualAudioLang(null);
  }, [lang]);

  useEffect(() => {
    let cancelled = false;
    fetch("/api/demos/manifest")
      .then((r) => (r.ok ? r.json() : null))
      .then((data: DemoManifest | null) => {
        if (!cancelled && data) setManifest(data);
      })
      .catch(() => {
        // Fallback defaults handle playback cleanly
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const { resolvedLang, isFallback } = useMemo(() => {
    const supported = manifest
      ? new Set(manifest.supported_audio_langs)
      : DEFAULT_SUPPORTED;
    const fallbacks = manifest?.locale_fallbacks ?? DEFAULT_FALLBACKS;
    const desired: string = manualAudioLang ?? (lang as UiLang);
    if (supported.has(desired)) {
      return { resolvedLang: desired, isFallback: false };
    }
    const mapped = fallbacks[desired] ?? "en";
    return {
      resolvedLang: supported.has(mapped) ? mapped : "en",
      isFallback: true,
    };
  }, [manifest, manualAudioLang, lang]);

  const videoSrc = `/api/demos/${stepId}.mp4`;
  const audioSrc = `/api/demos/${stepId}/audio/${resolvedLang}.mp3`;
  const totalDuration = Math.max(videoDuration, audioDuration, manifest?.steps?.[stepId]?.duration_sec ?? 19.5);
  totalDurationRef.current = totalDuration;
  const voiceInfo = manifest?.voices?.[resolvedLang];
  const langOptions = manifest?.supported_audio_langs ?? Array.from(DEFAULT_SUPPORTED);

  const pauseBoth = useCallback(() => {
    wantPlayRef.current = false;
    holdAfterVideoRef.current = false;
    videoRef.current?.pause();
    audioRef.current?.pause();
    setPlaying(false);
  }, []);

  // Reset cleanly only when switching walkthrough steps (skip redundant load on initial mount)
  useEffect(() => {
    if (prevStepIdRef.current === stepId) return;
    prevStepIdRef.current = stepId;
    pauseBoth();
    setCurrentTime(0);
    setAudioDuration(0);
    setVideoDuration(manifest?.steps?.[stepId]?.duration_sec ?? 19.5);
    setPlayError(null);
    lastSyncSeekAtRef.current = 0;
    const v = videoRef.current;
    if (v) {
      v.currentTime = 0;
      v.load();
    }
  }, [stepId, pauseBoth, manifest]);

  // Track fullscreen state cleanly
  useEffect(() => {
    const onFsChange = () => {
      setIsFullscreen(Boolean(document.fullscreenElement && document.fullscreenElement === playerBoxRef.current));
    };
    document.addEventListener("fullscreenchange", onFsChange);
    return () => document.removeEventListener("fullscreenchange", onFsChange);
  }, []);

  const toggleFullscreen = useCallback(async () => {
    const box = playerBoxRef.current;
    if (!box) return;
    try {
      if (document.fullscreenElement === box) {
        await document.exitFullscreen();
      } else {
        await box.requestFullscreen();
      }
    } catch {
      // Fallback for browsers blocking container fullscreen
      const v = videoRef.current;
      if (v && v.requestFullscreen) {
        void v.requestFullscreen().catch(() => {});
      }
    }
  }, []);

  // Imperative audio reload ONLY when language or step changes (never on mute or duration updates)
  useEffect(() => {
    const a = audioRef.current;
    if (!a) return;
    const token = ++reloadTokenRef.current;
    audioPlayInFlightRef.current = false;
    setPlayError(null);
    a.pause();
    a.src = audioSrc;
    a.muted = mutedRef.current;
    a.load();

    const onLoadedMeta = () => {
      if (token !== reloadTokenRef.current) return;
      if (Number.isFinite(a.duration) && a.duration > 0) {
        setAudioDuration(a.duration);
      }
    };
    const onCanPlay = () => {
      if (token !== reloadTokenRef.current) return;
      const v = videoRef.current;
      const targetTime = v ? v.currentTime : 0;
      if (Number.isFinite(a.duration) && a.duration > 0 && targetTime < a.duration - 0.05) {
        if (!a.seeking && Math.abs(a.currentTime - targetTime) > 0.15) {
          try {
            a.currentTime = targetTime;
            lastSyncSeekAtRef.current = performance.now();
          } catch {
            // ignore if not seekable yet
          }
        }
        if (wantPlayRef.current && a.paused && !audioPlayInFlightRef.current) {
          audioPlayInFlightRef.current = true;
          a.play()
            .catch((err) => {
              if (token === reloadTokenRef.current && err?.name !== "AbortError") {
                setPlayError("Audio could not start automatically. Click Play to retry.");
              }
            })
            .finally(() => {
              if (token === reloadTokenRef.current) audioPlayInFlightRef.current = false;
            });
        }
      }
    };
    const onAudioEnded = () => {
      if (token !== reloadTokenRef.current) return;
      if (holdAfterVideoRef.current) {
        holdAfterVideoRef.current = false;
        wantPlayRef.current = false;
        setPlaying(false);
        setCurrentTime(totalDurationRef.current);
      }
    };
    const onAudioError = () => {
      if (token !== reloadTokenRef.current) return;
      audioPlayInFlightRef.current = false;
      setPlayError("Demo voiceover track failed to load.");
    };

    a.addEventListener("loadedmetadata", onLoadedMeta);
    // Fire only once per source reload — re-running on every seek's canplay creates an infinite seeking loop
    a.addEventListener("canplay", onCanPlay, { once: true });
    a.addEventListener("ended", onAudioEnded);
    a.addEventListener("error", onAudioError);
    return () => {
      a.removeEventListener("loadedmetadata", onLoadedMeta);
      a.removeEventListener("canplay", onCanPlay);
      a.removeEventListener("ended", onAudioEnded);
      a.removeEventListener("error", onAudioError);
    };
  }, [audioSrc]);

  // Apply mute state immediately without reloading
  useEffect(() => {
    if (audioRef.current) audioRef.current.muted = muted;
  }, [muted]);

  // Full cleanup on unmount
  useEffect(() => {
    const v = videoRef.current;
    const a = audioRef.current;
    return () => {
      v?.pause();
      a?.pause();
      if (a) {
        a.removeAttribute("src");
        a.load();
      }
    };
  }, []);

  const handleTogglePlay = async () => {
    const v = videoRef.current;
    const a = audioRef.current;
    if (!v || !a) return;
    setPlayError(null);

    if (playing) {
      pauseBoth();
      return;
    }

    // Restart from 0 if we're at the end
    if (currentTime >= totalDuration - 0.15) {
      try {
        v.currentTime = 0;
        if (a.readyState >= 1) a.currentTime = 0;
      } catch {
        // ignore
      }
      setCurrentTime(0);
    }

    wantPlayRef.current = true;
    holdAfterVideoRef.current = false;
    setPlaying(true);

    try {
      await v.play();
    } catch (err) {
      if ((err as { name?: string })?.name !== "AbortError") {
        setPlayError("Video playback failed. Please try again.");
        setPlaying(false);
        wantPlayRef.current = false;
      }
      return;
    }

    if (a.readyState >= 2 && a.paused && !audioPlayInFlightRef.current && v.currentTime < (a.duration || Infinity) - 0.05) {
      audioPlayInFlightRef.current = true;
      try {
        if (!a.seeking && Math.abs(a.currentTime - v.currentTime) > 0.18) {
          a.currentTime = v.currentTime;
          lastSyncSeekAtRef.current = performance.now();
        }
        await a.play();
      } catch (err) {
        if ((err as { name?: string })?.name !== "AbortError") {
          setPlayError("Audio could not start. Click Play again or check browser mute.");
        }
      } finally {
        audioPlayInFlightRef.current = false;
      }
    }
  };

  const handleRestart = () => {
    const v = videoRef.current;
    const a = audioRef.current;
    holdAfterVideoRef.current = false;
    setPlayError(null);
    if (v) v.currentTime = 0;
    if (a && a.readyState >= 1) {
      try {
        a.currentTime = 0;
      } catch {
        // ignore
      }
    }
    setCurrentTime(0);
    if (!playing) void handleTogglePlay();
  };

  const handleSeek = (val: number) => {
    const v = videoRef.current;
    const a = audioRef.current;
    const clamped = Math.max(0, Math.min(totalDuration, val));
    setCurrentTime(clamped);
    holdAfterVideoRef.current = false;
    if (v && v.readyState >= 1) {
      v.currentTime = Math.min(clamped, v.duration || clamped);
    }
    if (a && a.readyState >= 1) {
      try {
        if (clamped < (a.duration || 0) - 0.05) {
          a.currentTime = clamped;
          if (wantPlayRef.current && a.paused && !audioPlayInFlightRef.current) {
            audioPlayInFlightRef.current = true;
            void a
              .play()
              .catch(() => {})
              .finally(() => {
                audioPlayInFlightRef.current = false;
              });
          }
        } else {
          a.pause();
        }
      } catch {
        // ignore
      }
    }
  };

  const handleVideoTimeUpdate = () => {
    const v = videoRef.current;
    const a = audioRef.current;
    if (!v || holdAfterVideoRef.current) return;
    setCurrentTime(v.currentTime);
    if (
      wantPlayRef.current &&
      !v.paused &&
      !v.seeking &&
      a &&
      !a.seeking &&
      a.readyState >= 2 &&
      v.currentTime < (a.duration || 0) - 0.1
    ) {
      const now = performance.now();
      if (Math.abs(a.currentTime - v.currentTime) > 0.35 && now - lastSyncSeekAtRef.current > 750) {
        lastSyncSeekAtRef.current = now;
        try {
          a.currentTime = v.currentTime;
        } catch {
          // ignore
        }
      }
      if (a.paused && !audioPlayInFlightRef.current && !playError) {
        audioPlayInFlightRef.current = true;
        a.play()
          .catch(() => {})
          .finally(() => {
            audioPlayInFlightRef.current = false;
          });
      }
    }
  };

  const handleVideoEnded = () => {
    const a = audioRef.current;
    // Some Indic voiceovers run ~1-2.5s longer than the 19.5s animation; hold final frame cleanly
    if (a && wantPlayRef.current && !a.paused && !a.ended && a.currentTime < (a.duration || 0) - 0.15) {
      holdAfterVideoRef.current = true;
      return;
    }
    wantPlayRef.current = false;
    holdAfterVideoRef.current = false;
    setPlaying(false);
    setCurrentTime(totalDuration);
  };

  return (
    <div className="space-y-2.5">
      <div
        ref={playerBoxRef}
        className={`flex flex-col overflow-hidden bg-scrim ${
          isFullscreen
            ? "h-screen w-screen"
            : "rounded-lg border border-hair/[0.10]"
        }`}
      >
        <div
          className={`relative w-full bg-scrim ${
            isFullscreen ? "min-h-0 flex-1" : "aspect-video"
          }`}
        >
          <video
            ref={videoRef}
            src={videoSrc}
            muted
            playsInline
            preload="auto"
            aria-label={`${title} walkthrough video`}
            onClick={() => void handleTogglePlay()}
            onDoubleClick={() => void toggleFullscreen()}
            onLoadedMetadata={(e) => {
              const d = e.currentTarget.duration;
              if (Number.isFinite(d) && d > 0) setVideoDuration(d);
            }}
            onWaiting={() => {
              const a = audioRef.current;
              if (a && !a.paused) a.pause();
            }}
            onPlaying={() => {
              const v = videoRef.current;
              const a = audioRef.current;
              if (
                wantPlayRef.current &&
                v &&
                a &&
                a.paused &&
                !audioPlayInFlightRef.current &&
                a.readyState >= 2 &&
                v.currentTime < (a.duration || 0) - 0.1
              ) {
                audioPlayInFlightRef.current = true;
                a.play()
                  .catch(() => {})
                  .finally(() => {
                    audioPlayInFlightRef.current = false;
                  });
              }
            }}
            onSeeked={() => {
              const v = videoRef.current;
              const a = audioRef.current;
              if (v && a && a.readyState >= 1 && !a.seeking && v.currentTime < (a.duration || 0) - 0.05) {
                if (Math.abs(a.currentTime - v.currentTime) > 0.12) {
                  lastSyncSeekAtRef.current = performance.now();
                  try {
                    a.currentTime = v.currentTime;
                  } catch {
                    // ignore
                  }
                }
              }
            }}
            onTimeUpdate={handleVideoTimeUpdate}
            onEnded={handleVideoEnded}
            onError={() => {
              wantPlayRef.current = false;
              setPlaying(false);
              setPlayError("Walkthrough video could not load. Check your connection and try again.");
            }}
            className="h-full w-full cursor-pointer object-contain [transform:translateZ(0)]"
          />
          <audio
            ref={audioRef}
            preload="auto"
            onTimeUpdate={(e) => {
              if (holdAfterVideoRef.current) {
                setCurrentTime(e.currentTarget.currentTime);
              }
            }}
          />

          {!playing && currentTime < 0.15 && (
            <button
              type="button"
              onClick={() => void handleTogglePlay()}
              aria-label={`Play ${title} walkthrough`}
              className="group absolute inset-0 flex items-center justify-center bg-scrim/40 transition hover:bg-scrim/25"
            >
              <span className="flex h-12 w-12 items-center justify-center rounded-full border border-hair/25 bg-sig-or text-sig-on-or shadow-[var(--shadow-modal)] transition group-hover:scale-105">
                <Play className="ms-0.5 h-5 w-5 fill-current" />
              </span>
            </button>
          )}
        </div>

        {/* Sleek Transport Bar (2-row on phones so seek bar stays full-width; 1-row on sm+) */}
        <div
          dir="ltr"
          className="flex flex-col gap-2 border-t border-hair/[0.08] bg-chrome px-2.5 py-2.5 sm:flex-row sm:items-center sm:gap-2 sm:px-3 sm:py-2"
        >
          <input
            type="range"
            min={0}
            max={totalDuration}
            step={0.05}
            value={Math.min(currentTime, totalDuration)}
            onChange={(e) => handleSeek(Number(e.target.value))}
            aria-label="Walkthrough seek bar"
            className="studio-range h-5 w-full min-w-0 touch-pan-x sm:order-3 sm:h-auto sm:flex-1"
          />

          <div className="flex items-center justify-between gap-2 sm:contents">
            <div className="flex min-w-0 items-center gap-1.5 sm:order-1 sm:gap-2">
              <button
                type="button"
                onClick={() => void handleTogglePlay()}
                aria-label={playing ? "Pause walkthrough" : "Play walkthrough"}
                className="flex h-9 w-9 shrink-0 items-center justify-center rounded-md bg-hair/[0.07] text-ink transition hover:bg-sig-or hover:text-sig-on-or focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sig-ind sm:h-8 sm:w-8"
              >
                {playing ? <Pause className="h-3.5 w-3.5" /> : <Play className="ms-0.5 h-3.5 w-3.5 fill-current" />}
              </button>

              <button
                type="button"
                onClick={handleRestart}
                title="Restart"
                aria-label="Restart walkthrough"
                className="flex h-9 w-9 shrink-0 items-center justify-center rounded-md text-mute transition hover:bg-hair/[0.06] hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sig-ind sm:h-8 sm:w-8"
              >
                <RotateCcw className="h-3.5 w-3.5" />
              </button>

              <span className="font-mono-num shrink-0 text-[11px] text-mute sm:hidden">
                {formatSec(currentTime)} / {formatSec(totalDuration)}
              </span>
            </div>

            <span className="font-mono-num hidden shrink-0 text-[11px] text-mute sm:order-4 sm:inline">
              {formatSec(currentTime)} / {formatSec(totalDuration)}
            </span>

            <div className="flex shrink-0 items-center gap-1.5 sm:order-5 sm:gap-2">
              <button
                type="button"
                onClick={() => setMuted((m) => !m)}
                aria-label={muted ? "Unmute walkthrough" : "Mute walkthrough"}
                className="flex h-9 w-9 shrink-0 items-center justify-center rounded-md text-ink-2 transition hover:bg-hair/[0.06] hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sig-ind sm:h-7 sm:w-7"
              >
                {muted ? <VolumeX className="h-4 w-4 text-sig-no-ink sm:h-3.5 sm:w-3.5" /> : <Volume2 className="h-4 w-4 sm:h-3.5 sm:w-3.5" />}
              </button>

              <button
                type="button"
                onClick={() => void toggleFullscreen()}
                title={isFullscreen ? "Exit fullscreen" : "Fullscreen"}
                aria-label={isFullscreen ? "Exit fullscreen" : "Enter fullscreen"}
                className="flex h-9 w-9 shrink-0 items-center justify-center rounded-md text-ink-2 transition hover:bg-hair/[0.06] hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sig-ind sm:h-7 sm:w-7"
              >
                {isFullscreen ? <Minimize2 className="h-4 w-4 sm:h-3.5 sm:w-3.5" /> : <Maximize2 className="h-4 w-4 sm:h-3.5 sm:w-3.5" />}
              </button>
            </div>
          </div>
        </div>
      </div>

      {/* Voiceover Language Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-hair/[0.08] bg-canvas px-3 py-2 text-[11px]">
        <div className="flex min-w-0 flex-1 items-center gap-2 text-ink-2">
          <span className="truncate">
            Voice:{" "}
            <strong className="font-semibold text-ink">
              {voiceInfo?.name ?? resolvedLang.toUpperCase()}
            </strong>
            {isFallback && (
              <span className="ms-1 text-sig-am-ink">(fallback for {lang.toUpperCase()})</span>
            )}
          </span>
        </div>

        <select
          value={resolvedLang}
          onChange={(e) => setManualAudioLang(e.target.value)}
          aria-label="Demo voiceover language"
          className="min-h-[34px] max-w-full shrink-0 rounded-md border border-hair/[0.09] bg-panel px-2.5 py-1.5 text-xs leading-normal text-ink outline-none focus-visible:ring-2 focus-visible:ring-sig-ind sm:min-h-[26px] sm:px-2 sm:py-0.5 sm:text-[11px]"
        >
          {langOptions.map((code) => (
            <option key={code} value={code}>
              {manifest?.voices?.[code]?.name ?? code.toUpperCase()}
            </option>
          ))}
        </select>
      </div>

      {playError && (
        <div role="alert" className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-sig-am/30 bg-sig-am/10 px-3 py-1.5 text-[11px] text-sig-am-soft">
          <span>{playError}</span>
          <button
            type="button"
            onClick={() => {
              setPlayError(null);
              videoRef.current?.load();
            }}
            className="rounded border border-sig-am/40 px-2 py-0.5 text-[11px] font-semibold text-sig-am-ink hover:bg-sig-am/15"
          >
            Retry
          </button>
        </div>
      )}
    </div>
  );
}
