import React, { useRef, useState } from "react";
import { ArrowRight, CheckCircle2, Film, Loader2 } from "lucide-react";
import type { Project, ProjectSummary } from "../types";
import { PixelIcon } from "./PixelIcon";

const PIPELINE_STEPS = [
  { key: "Extract", label: "Extract Audio", sub: "FFmpeg" },
  { key: "Transcribing", label: "Transcribe", sub: "Saaras v4" },
  { key: "Prosody", label: "Prosody DSP", sub: "0 Credits" },
  { key: "Localizing", label: "Localize", sub: "Sarvam 105B" },
  { key: "Dubbing", label: "Expressive Dub", sub: "bulbul:v4-pro" },
  { key: "Muxing", label: "Mux Video", sub: "-c:v copy" },
];

const QUICK_STEPS = [
  {
    no: "STEP 1",
    title: "Upload your clip",
    desc: "MP4, MOV, MKV or WebM. Audio is extracted locally via FFmpeg with zero credits spent.",
    bg: "#3133A3",
    icon: "upload" as const,
  },
  {
    no: "STEP 2",
    title: "Direct every line",
    desc: "Expand any segment, edit native script & tags, and re-dub only 1 line.",
    bg: "#FFB053",
    icon: "mic" as const,
  },
  {
    no: "STEP 3",
    title: "A/B & export lossless",
    desc: "Compare against bulbul:v4-flash baseline, tune ducking %, and export MP4, WAV & SRT.",
    bg: "#8196F8",
    icon: "film" as const,
  },
];

interface UploadDropzoneProps {
  project: Project | null;
  savedProjects?: ProjectSummary[];
  uploading: boolean;
  onUpload: (file: File) => void;
  onStartDub: () => void;
  onOpenProject?: (id: string) => void;
}

export function UploadDropzone({
  project,
  savedProjects = [],
  uploading,
  onUpload,
  onStartDub,
  onOpenProject,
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
    <div className="mx-auto max-w-5xl space-y-8 py-4">
      {/* Main Upload Card */}
      <div
        onDragOver={(e) => {
          e.preventDefault();
          setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={handleDrop}
        onClick={() => !uploading && !isProcessing && inputRef.current?.click()}
        className={`cursor-pointer rounded-[6px] border-2 p-9 text-center transition ${
          dragging
            ? "border-[#E96C2F] bg-[#211B3F] shadow-[4px_4px_0_#E96C2F]"
            : "border-[#F1F1F7] bg-[#181A3A] shadow-[4px_4px_0_#F1F1F7] hover:bg-[#1D2047]"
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
            e.target.value = "";
          }}
        />
        <div className="mx-auto mb-4 flex h-[54px] w-[54px] items-center justify-center rounded-[4px] border-2 border-[#131313] bg-[#E96C2F] shadow-[3px_3px_0_#131313]">
          {uploading ? (
            <Loader2 className="h-7 w-7 animate-spin text-[#131313]" />
          ) : (
            <PixelIcon kind="upload" className="h-7 w-7" />
          )}
        </div>
        <div className="font-pixel mb-2 text-[11px] uppercase text-[#FFB053]">
          {project ? "READY TO DUB" : "SPECIAL TRACK · EARLY PREVIEW"}
        </div>
        <h2 className="text-[26px] font-semibold leading-[1.15] tracking-[-0.02em] text-[#F1F1F7]">
          {project ? project.title : "Drop a creator video to start dubbing"}
        </h2>
        <p className="mx-auto mt-2 max-w-xl text-sm text-[#A6A9C8]">
          Supports MP4, MOV, MKV, and WebM. Powered by{" "}
          <span className="font-medium text-[#F1F1F7]">saaras:v4</span> ·{" "}
          <span className="font-medium text-[#F1F1F7]">sarvam-105b</span> ·{" "}
          <span className="font-medium text-[#E96C2F]">bulbul:v4-pro</span>.
        </p>

        {project && (
          <div className="mt-5 inline-flex items-center gap-3 rounded-full border-2 border-[#F1F1F7] bg-[#0E0F26] px-4 py-1.5 text-xs font-medium text-[#F1F1F7]">
            <Film className="h-3.5 w-3.5 text-[#8196F8]" />
            <span className="font-mono font-bold tabular-nums">
              {(project.duration_ms / 1000).toFixed(1)}s
            </span>
            <span className="text-[#A6A9C8]">•</span>
            <span>
              {project.width}×{project.height}
            </span>
            <span className="text-[#A6A9C8]">•</span>
            <span>{project.audio_sample_rate} Hz</span>
          </div>
        )}
      </div>

      {project && project.status === "uploaded" && (
        <div className="flex justify-center">
          <button
            onClick={onStartDub}
            className="pixel-btn-pri flex items-center gap-2 px-7 py-3 text-sm"
          >
            Auto-Dub Video with bulbul:v4-pro
            <ArrowRight className="h-4 w-4" />
          </button>
        </div>
      )}

      {project?.status === "error" && (
        <div className="rounded-[6px] border-2 border-[#FF8A80] bg-[#2D1622] p-4 text-sm text-[#FF8A80] shadow-[4px_4px_0_#FF8A80]">
          <strong>Pipeline error:</strong> {project.error_message || "Unknown failure"}
        </div>
      )}

      {(isProcessing || project?.status === "completed") && (
        <div className="pixel-card-beta p-5">
          <div className="mb-3 flex items-center justify-between text-xs">
            <span className="font-semibold text-[#F1F1F7]">
              {project?.progress_step || "Processing..."}
            </span>
            <span className="font-mono text-sm font-bold text-[#E96C2F]">{activePct}%</span>
          </div>
          <div className="mb-5 h-3 w-full overflow-hidden rounded-[2px] border border-[#F1F1F7]/50 bg-[#0E0F26]">
            <div
              className="h-full bg-[#E96C2F] transition-all duration-300"
              style={{ width: `${activePct}%` }}
            />
          </div>
          <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 lg:grid-cols-6">
            {PIPELINE_STEPS.map((st, idx) => {
              const done = project?.status === "completed" || idx < activeStepIdx;
              const active = isProcessing && idx === activeStepIdx;
              return (
                <div
                  key={st.key}
                  className={`rounded-[4px] border-2 p-2.5 text-center transition ${
                    done
                      ? "border-[#6FD39C] bg-[#13262B]"
                      : active
                      ? "border-[#E96C2F] bg-[#211B3F]"
                      : "border-[#2A2D55] bg-[#0E0F26] opacity-65"
                  }`}
                >
                  <div className="mb-1 flex justify-center">
                    {done ? (
                      <CheckCircle2 className="h-4 w-4 text-[#6FD39C]" />
                    ) : active ? (
                      <Loader2 className="h-4 w-4 animate-spin text-[#E96C2F]" />
                    ) : (
                      <span className="h-4 w-4 rounded-[2px] border-2 border-[#A6A9C8]/50" />
                    )}
                  </div>
                  <div className="text-[11px] font-semibold text-[#F1F1F7]">{st.label}</div>
                  <div className="font-pixel mt-0.5 text-[9px] text-[#A6A9C8]">{st.sub}</div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Saved Videos Library (reopen any project in its own tab) */}
      {!project && savedProjects.length > 0 && onOpenProject && (
        <section className="space-y-3">
          <div className="flex items-center gap-2.5">
            <h3 className="text-xl font-semibold tracking-[-0.02em] text-[#F1F1F7]">
              Saved Videos
            </h3>
            <span className="font-pixel rounded-[4px] border border-[#2A2D55] bg-[#22255A] px-2 py-0.5 text-[10px] text-[#6FD39C]">
              {savedProjects.length}
            </span>
          </div>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {savedProjects.map((p) => (
              <button
                key={p.id}
                type="button"
                onClick={() => onOpenProject(p.id)}
                className="pixel-card flex flex-col gap-2 p-4 text-left transition hover:-translate-y-0.5 hover:bg-[#211B3F]"
              >
                <div className="flex w-full items-center justify-between gap-2">
                  <span className="font-pixel rounded-[3px] border border-[#2A2D55] bg-[#0E0F26] px-1.5 py-0.5 text-[8px] uppercase text-[#8196F8]">
                    {p.target_language}
                  </span>
                  <span
                    className={`font-pixel rounded-full border px-2 py-0.5 text-[8px] uppercase ${
                      p.status === "completed"
                        ? "border-[#6FD39C] bg-[#13262B] text-[#6FD39C]"
                        : p.status === "processing"
                        ? "border-[#E96C2F] bg-[#211B3F] text-[#FFB053]"
                        : p.status === "error"
                        ? "border-[#FF8A80] bg-[#2D1622] text-[#FF8A80]"
                        : "border-[#8196F8] bg-[#22255A] text-[#F1F1F7]"
                    }`}
                  >
                    {p.status}
                  </span>
                </div>
                <div className="truncate text-sm font-bold text-[#F1F1F7]">{p.title}</div>
                <div className="flex items-center justify-between text-[11px] text-[#A6A9C8]">
                  <span className="font-mono tabular-nums">
                    {(p.duration_ms / 1000).toFixed(1)}s
                  </span>
                  <span className="font-semibold text-[#FFB053]">Open tab →</span>
                </div>
              </button>
            ))}
          </div>
        </section>
      )}

      {/* 3-Step Workflow Cards */}
      {!project && (
        <section className="space-y-4">
          <div>
            <h3 className="text-xl font-semibold tracking-[-0.02em] text-[#F1F1F7]">
              How it works
            </h3>
            <p className="text-sm text-[#A6A9C8]">
              Three quick steps from raw creator video to expressive multi-language dub.
            </p>
          </div>
          <div className="grid gap-4 md:grid-cols-3">
            {QUICK_STEPS.map((step) => (
              <div key={step.no} className="pixel-card flex flex-col gap-3 p-5">
                <div className="flex items-center gap-3">
                  <div
                    className="flex h-11 w-11 shrink-0 items-center justify-center rounded-[4px] border-2 border-[#131313]"
                    style={{ backgroundColor: step.bg }}
                  >
                    <PixelIcon kind={step.icon} className="h-6 w-6" />
                  </div>
                  <span className="font-pixel text-[13px] text-[#E96C2F]">{step.no}</span>
                </div>
                <h4 className="text-[17px] font-semibold text-[#F1F1F7]">{step.title}</h4>
                <p className="text-[13px] leading-relaxed text-[#A6A9C8]">{step.desc}</p>
              </div>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}
