import { useCallback, useEffect, useRef, useState } from "react";

export function useClipPreview() {
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const tokenRef = useRef(0);
  const [playingKey, setPlayingKey] = useState<string | null>(null);
  const [previewError, setPreviewError] = useState<string | null>(null);

  const stop = useCallback(() => {
    tokenRef.current += 1;
    const el = audioRef.current;
    if (el) {
      el.pause();
      try {
        el.currentTime = 0;
      } catch {
        // ignore seek before ready
      }
    }
    setPlayingKey(null);
  }, []);

  const toggle = useCallback(
    async (key: string, url: string | null) => {
      if (!url) return;
      if (playingKey === key) {
        stop();
        return;
      }
      const token = ++tokenRef.current;
      setPreviewError(null);
      setPlayingKey(key);

      if (!audioRef.current) {
        audioRef.current = new Audio();
        audioRef.current.crossOrigin = "anonymous";
      }
      const el = audioRef.current;
      el.pause();
      el.src = url;
      el.load();

      el.onended = () => {
        if (token === tokenRef.current) setPlayingKey(null);
      };
      el.onerror = () => {
        if (token === tokenRef.current) {
          setPlayingKey(null);
          setPreviewError("Clip failed to load or decode. Try retrying or re-dubbing.");
        }
      };

      try {
        await el.play();
      } catch (err: unknown) {
        if (token !== tokenRef.current) return; // Superseded by a newer click
        setPlayingKey(null);
        const name = err instanceof Error ? err.name : "error";
        if (name !== "AbortError") {
          setPreviewError(`Preview blocked (${name}). Click Play to retry.`);
        }
      }
    },
    [playingKey, stop]
  );

  useEffect(() => {
    return () => {
      tokenRef.current += 1;
      const el = audioRef.current;
      if (el) {
        el.pause();
        el.src = "";
      }
    };
  }, []);

  return { playingKey, previewError, setPreviewError, toggle, stop };
}
