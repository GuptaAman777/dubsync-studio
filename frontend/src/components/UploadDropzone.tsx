import React, { useRef, useState } from "react";
import { CheckCircle2, Film, Loader2, Sparkles, UploadCloud } from "lucide-react";
import type { Project } from "../types";

const PIPELINE_STEPS = [
  { key: "Extract", label: "Extract Audio", sub: "FFmpeg" },
  { key: "Transcribing", label: "Transcribe", sub: "Saaras v4" },
  { key: "Prosody", label: "Prosody DSP", sub: "0 Credits" },
  { key: "Localizing", label: "Localize", sub: "Sarvam 105B" },
  { key: "Dubbing", label: "Expressive Dub", sub: "bulbul:v4-pro" },
  { key: "Muxing", label: "Mux Video", sub: "-c:v copy" },
];

interface UploadDropzoneProps {
  project: Project | null;
  uploading: boolean;
  onUpload: (file: File) => void;
  onStartDub: () => void;
}

export function UploadDropzone({
  project,
  uploading,
  onUpload,
  onStartDub,
}: UploadDropzoneProps) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [dragging, setDragging] = useState(false);

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    setDragging(false);
    const file = e.dataTransfer.files?.[0];
    if (file) onUpload(file);
  };

  const isProcessing = project?.status === "processing";
  const activePct = project?.progress_pct ?? 0;
  const activeStepIdx = Math.min(
    PIPELINE_STEPS.length - 1,
    Math.floor((activePct / 100) * PIPELINE_STEPS.length)
  );

  return (
    <div className="mx-auto max-w-4xl space-y-6 py-8">
      <div
        onDragOver={(e) => {
          e.preventDefault();
          setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={handleDrop}
        onClick={() => !uploading && !isProcessing && inputRef.current?.click()}
        className={`cursor-pointer rounded-2xl border-2 border-dashed p-10 text-center transition ${
          dragging
            ? "border-[#FF6B2B] bg-[#FF6B2B]/10"
            : "border-[#252D47] bg-[#131726]/80 hover:border-[#FF6B2B]/60 hover:bg-[#131726]"
        }`}
      >
        <input
          ref={inputRef}
          type="file"
          accept=".mp4,.mov,.mkv,.webm,video/*"
          className="hidden"
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (f) onUpload(f);
          }}
        />
        <div className="mx-auto mb-4 flex h-14 w-14 items-center justify-center rounded-2xl bg-[#FF6B2B]/15 text-[#FF6B2B]">
          {uploading ? (
            <Loader2 className="h-7 w-7 animate-spin" />
          ) : (
            <UploadCloud className="h-7 w-7" />
          )}
        </div>
        <h2 className="text-xl font-bold text-white">
          {project ? project.title : "Drop a creator video to start dubbing"}
        </h2>
        <p className="mt-1.5 text-sm text-slate-400">
          Supports MP4, MOV, MKV, and WebM. Audio track is extracted locally via FFmpeg.
        </p>

        {project && (
          <div className="mt-4 inline-flex items-center gap-3 rounded-full border border-[#252D47] bg-[#0A0C14] px-4 py-1.5 text-xs text-slate-300">
            <Film className="h-3.5 w-3.5 text-[#38BDF8]" />
            <span>{(project.duration_ms / 1000).toFixed(1)}s</span>
            <span className="text-slate-600">•</span>
            <span>
              {project.width}×{project.height}
            </span>
            <span className="text-slate-600">•</span>
            <span>{project.audio_sample_rate} Hz</span>
          </div>
        )}
      </div>

      {project && project.status === "uploaded" && (
        <div className="flex justify-center">
          <button
            onClick={onStartDub}
            className="flex items-center gap-2 rounded-xl bg-gradient-to-r from-[#FF6B2B] to-[#F2541B] px-7 py-3 text-sm font-bold text-white shadow-lg shadow-[#FF6B2B]/25 transition hover:brightness-110"
          >
            <Sparkles className="h-4 w-4" />
            Auto-Dub Video with bulbul:v4-pro
          </button>
        </div>
      )}

      {project?.status === "error" && (
        <div className="rounded-xl border border-red-500/40 bg-red-500/10 p-4 text-sm text-red-300">
          <strong>Pipeline error:</strong> {project.error_message || "Unknown failure"}
        </div>
      )}

      {(isProcessing || project?.status === "completed") && (
        <div className="rounded-2xl border border-[#252D47] bg-[#131726] p-5">
          <div className="mb-3 flex items-center justify-between text-xs">
            <span className="font-semibold text-white">
              {project?.progress_step || "Processing..."}
            </span>
            <span className="font-mono text-[#FF8A54]">{activePct}%</span>
          </div>
          <div className="mb-5 h-2 w-full overflow-hidden rounded-full bg-[#0A0C14]">
            <div
              className="h-full rounded-full bg-gradient-to-r from-[#38BDF8] via-[#FF6B2B] to-[#FF8A54] transition-all duration-300"
              style={{ width: `${activePct}%` }}
            />
          </div>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6">
            {PIPELINE_STEPS.map((st, idx) => {
              const done = project?.status === "completed" || idx < activeStepIdx;
              const active = isProcessing && idx === activeStepIdx;
              return (
                <div
                  key={st.key}
                  className={`rounded-xl border p-2.5 text-center transition ${
                    done
                      ? "border-emerald-500/40 bg-emerald-500/10"
                      : active
                      ? "border-[#FF6B2B]/60 bg-[#FF6B2B]/15"
                      : "border-[#252D47] bg-[#0A0C14]/60 opacity-60"
                  }`}
                >
                  <div className="mb-1 flex justify-center">
                    {done ? (
                      <CheckCircle2 className="h-4 w-4 text-emerald-400" />
                    ) : active ? (
                      <Loader2 className="h-4 w-4 animate-spin text-[#FF6B2B]" />
                    ) : (
                      <span className="h-4 w-4 rounded-full border border-slate-600" />
                    )}
                  </div>
                  <div className="text-[11px] font-semibold text-slate-100">{st.label}</div>
                  <div className="text-[10px] text-slate-400">{st.sub}</div>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
