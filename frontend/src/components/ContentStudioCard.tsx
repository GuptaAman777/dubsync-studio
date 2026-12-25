import { useState } from "react";
import { Check, Clapperboard, Download, Loader2, RefreshCw } from "lucide-react";
import type { Project } from "../types";

interface ContentStudioCardProps {
  project: Project;
  onStart: (opts: { voice_cloning: boolean; num_speakers: number }) => Promise<void>;
  onVideoPlay?: () => void;
}

export function ContentStudioCard({ project, onStart, onVideoPlay }: ContentStudioCardProps) {
  const [voiceCloning, setVoiceCloning] = useState(true);
  const [starting, setStarting] = useState(false);

  const csStatus = project.cs_status || "";
  const isBusy = starting || csStatus === "processing";
  const pct = project.cs_progress_pct ?? 0;

  const handleRun = async () => {
    setStarting(true);
    try {
      await onStart({ voice_cloning: voiceCloning, num_speakers: 1 });
    } finally {
      setStarting(false);
    }
  };

  return (
    <div className="pixel-card space-y-3 p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2.5">
          <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-[4px] border-2 border-[#131313] bg-[#8196F8]">
            <Clapperboard className="h-4 w-4 text-[#131313]" />
          </div>
          <div>
            <div className="font-pixel text-[9px] uppercase text-[#FFB053]">
              6TH PRODUCT · OPT-IN BENCHMARK
            </div>
            <h4 className="text-xs font-bold text-[#FBFAFA]">
              Sarvam Content Studio Dubbing
            </h4>
          </div>
        </div>

        {csStatus === "completed" && (
          <span className="font-pixel rounded-[3px] border border-[#6FD39C] bg-[#13262B] px-1.5 py-0.5 text-[8px] uppercase text-[#6FD39C]">
            READY
          </span>
        )}
      </div>

      {csStatus === "" && (
        <div className="space-y-3">
          <p className="text-[11px] leading-relaxed text-[#A6A9C8]">
            Run this exact clip through Sarvam&apos;s managed <strong className="text-[#F1F1F7]">Content Studio</strong>{" "}
            Dubbing API to compare side-by-side against DubSync&apos;s custom 5-product dub. Keeps{" "}
            <code>editor_flow=false</code> so it won&apos;t double-bill credits.
          </p>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <button
              type="button"
              role="checkbox"
              aria-checked={voiceCloning}
              onClick={() => setVoiceCloning((v) => !v)}
              className="flex items-center gap-2 text-xs font-medium text-[#F1F1F7]"
            >
              <span
                className={`flex h-4 w-4 items-center justify-center rounded-[2px] border ${
                  voiceCloning
                    ? "border-[#131313] bg-[#E96C2F] text-[#131313]"
                    : "border-[#A6A9C8]/60 bg-[#0E0F26]"
                }`}
              >
                {voiceCloning && <Check className="h-3 w-3 stroke-[3]" />}
              </span>
              Voice cloning
            </button>

            <button
              type="button"
              disabled={isBusy}
              onClick={handleRun}
              className="pixel-btn-sec flex items-center gap-1.5 px-3.5 py-1.5 text-xs hover:border-[#8196F8] disabled:opacity-50"
            >
              {isBusy ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin text-[#E96C2F]" />
              ) : (
                <Clapperboard className="h-3.5 w-3.5 text-[#8196F8]" />
              )}
              Compare with Content Studio
            </button>
          </div>
        </div>
      )}

      {csStatus === "processing" && (
        <div className="space-y-2">
          <div className="flex items-center justify-between text-xs">
            <span className="flex items-center gap-1.5 font-medium text-[#F1F1F7]">
              <Loader2 className="h-3.5 w-3.5 animate-spin text-[#E96C2F]" />
              {project.cs_progress_step || "Processing on Content Studio..."}
            </span>
            <span className="font-mono text-xs font-bold text-[#FFB053]">{pct}%</span>
          </div>
          <div className="h-2.5 w-full overflow-hidden rounded-[2px] border border-[#2A2D55] bg-[#0E0F26]">
            <div
              className="h-full bg-[#8196F8] transition-all duration-300"
              style={{ width: `${Math.max(5, pct)}%` }}
            />
          </div>
        </div>
      )}

      {csStatus === "error" && (
        <div className="space-y-2.5">
          <div className="rounded-[4px] border-2 border-[#FF8A80] bg-[#2D1622] px-3 py-2 text-xs text-[#FF8A80]">
            {project.cs_error_message || "Content Studio dubbing failed."}
          </div>
          <button
            type="button"
            disabled={isBusy}
            onClick={handleRun}
            className="pixel-btn-sec flex items-center gap-1.5 px-3 py-1 text-xs"
          >
            <RefreshCw className="h-3 w-3" />
            Retry Content Studio
          </button>
        </div>
      )}

      {csStatus === "completed" && project.cs_video_url && (
        <div className="space-y-2.5">
          <video
            src={project.cs_video_url}
            controls
            onPlay={onVideoPlay}
            className="aspect-video w-full rounded-[4px] border-2 border-[#2A2D55] bg-[#0E0F26]"
          />
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              {project.cs_mp4_url && (
                <a
                  href={project.cs_mp4_url}
                  download
                  className="pixel-btn-pri flex items-center gap-1.5 px-3 py-1 text-[11px]"
                >
                  <Download className="h-3 w-3" />
                  CS MP4
                </a>
              )}
              {project.cs_srt_url && (
                <a
                  href={project.cs_srt_url}
                  download
                  className="pixel-btn-sec flex items-center gap-1.5 px-3 py-1 text-[11px]"
                >
                  <Download className="h-3 w-3" />
                  CS SRT
                </a>
              )}
            </div>
            <button
              type="button"
              disabled={isBusy}
              onClick={handleRun}
              className="flex items-center gap-1 text-[11px] font-medium text-[#A6A9C8] hover:text-[#F1F1F7]"
            >
              <RefreshCw className="h-3 w-3" />
              Re-run
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
