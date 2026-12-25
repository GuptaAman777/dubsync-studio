import React, { useRef, useState } from "react";
import { ArrowRight, CheckCircle2, Film, Loader2, Trash2 } from "lucide-react";
import type { Project, ProjectSummary } from "../types";
import { PixelIcon } from "./PixelIcon";

function getPipelineSteps(
  sttModel: string,
  translateModel: string,
  emotionEngine: string,
  llmModel: string,
  ttsModel: string
) {
  const dubLabel =
    ttsModel === "bulbul:v4-pro"
      ? "Expressive Dub"
      : ttsModel === "bulbul:v4-flash"
      ? "Fast Dub"
      : "Classic Dub";
  return [
    { key: "Extracting", label: "Extract Audio", sub: "FFmpeg" },
    { key: "Transcribing", label: "Transcribe", sub: sttModel },
    {
      key: "Translating",
      label: translateModel === "sarvam-105b" ? "Prosody DSP" : "Translate",
      sub: translateModel === "sarvam-105b" ? "0 Credits" : translateModel,
    },
    {
      key: "Scoring",
      label: "Emotions",
      sub: emotionEngine === "sarvam-prism" ? "sarvam-prism" : "Prosody + LLM",
    },
    { key: "Localizing", label: "Localize", sub: llmModel },
    { key: "Dubbing", label: dubLabel, sub: ttsModel },
    { key: "Muxing", label: "Mux Video", sub: "-c:v copy" },
  ];
}

const QUICK_STEPS = [
  {
    no: "STEP 1",
    title: "Upload your clip",
    desc: "Drop any MP4, MOV, MKV or WebM. Audio is split locally via FFmpeg (0 credits).",
    bg: "#3133A3",
    icon: "upload" as const,
  },
  {
    no: "STEP 2",
    title: "Fix just 1 line",
    desc: "Open any segment, edit native script & emotion tags, and re-dub only that line.",
    bg: "#FFB053",
    icon: "mic" as const,
  },
  {
    no: "STEP 3",
    title: "Compare & export",
    desc: "Test Pro vs. Flash baseline, tune background ducking %, and download MP4, WAV & SRT.",
    bg: "#8196F8",
    icon: "film" as const,
  },
];

const TRACKER_DONE = [
  "5-product Sarvam stack: saaras:v4 → mayura:v1 → sarvam-prism → sarvam-105b → bulbul",
  "Calibrated emotion confidence & sound-cue gating via Sarvam Prism (POST /v2/systemone)",
  "Single-line edit & re-dub + bulbul:v4-flash A/B compare (unchanged lines stay cached)",
  "Persistent video tabs, collapsible timeline & lossless -c:v copy MP4 / WAV / SRT export",
  "Beta X-Ray QA drawer (TTFA, RTF, clipping/cutoff checks) + encrypted BYOK on Railway",
];

const TRACKER_NEXT = [
  "Keep voice, tone & pacing consistent across longer videos",
  "Auto-tighten Hindi/regional scripts to reduce 1.25× speed-up overflows",
  "Build a custom emotion-judging algorithm (beyond simple audio heuristics)",
];

interface UploadDropzoneProps {
  project: Project | null;
  savedProjects?: ProjectSummary[];
  limits?: { max_upload_mb: number; max_video_duration_sec: number; session_ttl_hours: number };
  sttModel?: string;
  translateModel?: string;
  emotionEngine?: string;
  llmModel?: string;
  ttsModel?: string;
  uploading: boolean;
  onUpload: (file: File) => void;
  onStartDub: () => void;
  onOpenProject?: (id: string) => void;
  onDeleteProject?: (id: string) => void;
}

export function UploadDropzone({
  project,
  savedProjects = [],
  limits,
  sttModel = "saaras:v4",
  translateModel = "mayura:v1",
  emotionEngine = "sarvam-prism",
  llmModel = "sarvam-105b",
  ttsModel = "bulbul:v4-pro",
  uploading,
  onUpload,
  onStartDub,
  onOpenProject,
  onDeleteProject,
}: UploadDropzoneProps) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [dragging, setDragging] = useState(false);

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    setDragging(false);
    const file = e.dataTransfer.files?.[0];
    if (file) onUpload(file);
  };

  const activeTtsModel = ttsModel || project?.default_tts_model || "bulbul:v4-pro";
  const pipelineSteps = getPipelineSteps(sttModel, translateModel, emotionEngine, llmModel, activeTtsModel);
  const isProcessing = project?.status === "processing";
  const activePct = project?.progress_pct ?? 0;
  const stepText = project?.progress_step || "";
  const matchedStepIdx = pipelineSteps.findIndex((s) => stepText.startsWith(s.key));
  const activeStepIdx =
    matchedStepIdx >= 0
      ? matchedStepIdx
      : Math.min(
          pipelineSteps.length - 1,
          Math.floor((activePct / 100) * pipelineSteps.length)
        );
  const totalItems = TRACKER_DONE.length + TRACKER_NEXT.length;
  const donePct = Math.round((TRACKER_DONE.length / totalItems) * 100);

  return (
    <div className="mx-auto max-w-5xl space-y-7 py-4">
      {/* Clear Plain-English Hero / Problem -> Solution */}
      {!project && (
        <section className="space-y-3 text-center">
          <div className="font-pixel inline-flex items-center gap-2 rounded-[4px] border border-[#2A2D55] bg-[#181A3A] px-2.5 py-1 text-[10px] uppercase text-[#FFB053]">
            <span className="inline-block h-2 w-2 bg-[#E96C2F]" />
            CHECKPOINT 1 · AI VIDEO DUBBING STUDIO
          </div>
          <h2 className="mx-auto max-w-3xl text-[26px] font-semibold leading-[1.15] tracking-[-0.02em] text-[#FBFAFA] sm:text-[32px]">
            Dub your videos into 11 Indian languages without sounding robotic.
          </h2>
          <p className="mx-auto max-w-2xl text-sm leading-relaxed text-[#A6A9C8]">
            Normal auto-dubbers kill your energy and make you redo the whole video for one bad
            line. <strong className="text-[#F1F1F7]">DubSync Studio</strong> listens to your
            original vibe, translates naturally, lets you re-dub just{" "}
            <strong className="text-[#FFB053]">1 line</strong>, and exports lossless video.
          </p>
          <div className="flex flex-wrap items-center justify-center gap-2 pt-1 text-[11px]">
            <span className="rounded-full border border-[#2A2D55] bg-[#22255A] px-3 py-1 text-[#F1F1F7]">
              Flat voice →{" "}
              <strong className="text-[#E96C2F]">
                {activeTtsModel}
                {activeTtsModel === "bulbul:v4-pro" ? " tags" : " voice"}
              </strong>
            </span>
            <span className="rounded-full border border-[#2A2D55] bg-[#22255A] px-3 py-1 text-[#F1F1F7]">
              Redo whole clip → <strong className="text-[#FFB053]">1-line re-dub</strong>
            </span>
            <span className="rounded-full border border-[#2A2D55] bg-[#22255A] px-3 py-1 text-[#F1F1F7]">
              Shared keys → <strong className="text-[#6FD39C]">encrypted private sessions</strong>
            </span>
          </div>
        </section>
      )}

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
          {project ? "READY TO DUB" : "TRY IT · NO KEY NEEDED FOR DEMO"}
        </div>
        <h3 className="text-[22px] font-semibold leading-[1.2] tracking-[-0.02em] text-[#F1F1F7]">
          {project ? project.title : "Drop a creator video to start dubbing"}
        </h3>
        <p className="mx-auto mt-1.5 max-w-xl text-sm text-[#A6A9C8]">
          Supports MP4, MOV, MKV, and WebM. Without your own API key, it runs safely in{" "}
          <span className="font-medium text-[#6FD39C]">DRY RUN</span> mode (0 credits).
        </p>

        {limits && !project && (limits.max_upload_mb > 0 || limits.max_video_duration_sec > 0 || limits.session_ttl_hours > 0) && (
          <div className="mt-4 inline-flex flex-wrap items-center justify-center gap-2 rounded-full border border-[#2A2D55] bg-[#0E0F26] px-3.5 py-1 text-[11px] text-[#A6A9C8]">
            {limits.max_upload_mb > 0 && (
              <span>Max <strong className="text-[#F1F1F7]">{limits.max_upload_mb} MB</strong></span>
            )}
            {limits.max_upload_mb > 0 && limits.max_video_duration_sec > 0 && (
              <span className="text-[#2A2D55]">·</span>
            )}
            {limits.max_video_duration_sec > 0 && (
              <span>Max <strong className="text-[#F1F1F7]">{limits.max_video_duration_sec}s</strong></span>
            )}
            {(limits.max_upload_mb > 0 || limits.max_video_duration_sec > 0) && limits.session_ttl_hours > 0 && (
              <span className="text-[#2A2D55]">·</span>
            )}
            {limits.session_ttl_hours > 0 && (
              <span>Auto-cleans after <strong className="text-[#FFB053]">{limits.session_ttl_hours}h</strong></span>
            )}
          </div>
        )}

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
            Auto-Dub Video with {activeTtsModel}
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
          <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4 lg:grid-cols-7">
            {pipelineSteps.map((st, idx) => {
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

      {/* Saved Videos Library */}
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
              <div
                key={p.id}
                className="pixel-card flex flex-col gap-2 p-4 text-left transition hover:-translate-y-0.5 hover:bg-[#211B3F]"
              >
                <div className="flex w-full items-center justify-between gap-2">
                  <span className="font-pixel rounded-[3px] border border-[#2A2D55] bg-[#0E0F26] px-1.5 py-0.5 text-[8px] uppercase text-[#8196F8]">
                    {p.target_language}
                  </span>
                  <div className="flex items-center gap-1.5">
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
                    {onDeleteProject && (
                      <button
                        type="button"
                        onClick={() => onDeleteProject(p.id)}
                        title="Delete video & free disk space"
                        aria-label={`Delete ${p.title}`}
                        className="flex h-6 w-6 items-center justify-center rounded-[4px] border border-[#2A2D55] bg-[#0E0F26] text-[#A6A9C8] transition hover:border-[#FF8A80] hover:text-[#FF8A80]"
                      >
                        <Trash2 className="h-3 w-3" />
                      </button>
                    )}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => onOpenProject(p.id)}
                  className="flex flex-1 flex-col gap-2 text-left"
                >
                  <div className="truncate text-sm font-bold text-[#F1F1F7]">{p.title}</div>
                  <div className="flex items-center justify-between text-[11px] text-[#A6A9C8]">
                    <span className="font-mono tabular-nums">
                      {(p.duration_ms / 1000).toFixed(1)}s
                    </span>
                    <span className="font-semibold text-[#FFB053]">Open tab →</span>
                  </div>
                </button>
              </div>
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
              Three simple steps from raw creator video to expressive dubbed clip.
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

      {/* Checkpoint 1 Build Tracker */}
      {!project && (
        <section className="pixel-card p-6">
          <div className="mb-4 flex flex-wrap items-center justify-between gap-3 border-b border-[#2A2D55] pb-4">
            <div>
              <div className="font-pixel text-[10px] uppercase text-[#E96C2F]">
                CHECKPOINT 1 · BUILD TRACKER
              </div>
              <h3 className="mt-0.5 text-lg font-semibold text-[#F1F1F7]">
                What&apos;s done &amp; what&apos;s coming next
              </h3>
            </div>
            <div className="flex items-center gap-3">
              <div className="h-2.5 w-28 overflow-hidden rounded-[2px] border border-[#2A2D55] bg-[#0E0F26]">
                <div className="h-full bg-[#6FD39C]" style={{ width: `${donePct}%` }} />
              </div>
              <span className="font-pixel text-[11px] text-[#6FD39C]">
                {TRACKER_DONE.length}/{totalItems} DONE
              </span>
            </div>
          </div>

          <div className="grid gap-5 md:grid-cols-2">
            <div className="space-y-2.5">
              <div className="font-pixel text-[10px] uppercase text-[#6FD39C]">
                Added in Checkpoint 1
              </div>
              <ul className="space-y-2">
                {TRACKER_DONE.map((item) => (
                  <li key={item} className="flex items-start gap-2.5 text-xs text-[#F1F1F7]">
                    <span className="mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded-[2px] border border-[#131313] bg-[#6FD39C] text-[10px] font-bold text-[#131313]">
                      ✓
                    </span>
                    <span className="leading-relaxed">{item}</span>
                  </li>
                ))}
              </ul>
            </div>

            <div className="space-y-2.5">
              <div className="font-pixel text-[10px] uppercase text-[#FFB053]">
                Next to Build
              </div>
              <ul className="space-y-2">
                {TRACKER_NEXT.map((item) => (
                  <li key={item} className="flex items-start gap-2.5 text-xs text-[#A6A9C8]">
                    <span className="mt-0.5 h-4 w-4 shrink-0 rounded-[2px] border-2 border-[#FFB053]/70 bg-[#0E0F26]" />
                    <span className="leading-relaxed">{item}</span>
                  </li>
                ))}
              </ul>
              <p className="rounded-[4px] border border-[#2A2D55] bg-[#0E0F26] px-3 py-2 text-[11px] text-[#A6A9C8]">
                (Brainstorming more ideas to make it better hahah. Hook me up at Discord{" "}
                <span className="font-semibold text-[#FFB053]">@katowhy</span>)
              </p>
            </div>
          </div>
        </section>
      )}
    </div>
  );
}
