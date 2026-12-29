import React, { Suspense, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  ArrowLeft,
  ArrowRight,
  Clapperboard,
  Download,
  Film,
  Link2,
  Loader2,
  Scissors,
  Trash2,
  Upload,
  X,
} from "lucide-react";
import { useI18n } from "../i18n";
import { formatTimecodeMs } from "../utils/time";
import type { SampleVideoInfo, UploadProgress, UrlImportProgress } from "../api/client";
import type { Project, ProjectSummary } from "../types";
import { PixelIcon } from "./PixelIcon";
import type { DemoStepId } from "./DemoVideoPlayer";
import { useDialogFocusTrap } from "./Modal";

const DemoVideoPlayer = React.lazy(() =>
  import("./DemoVideoPlayer").then((m) => ({ default: m.DemoVideoPlayer }))
);

const SAVED_DATE_FMT = new Intl.DateTimeFormat(undefined, {
  month: "short",
  day: "numeric",
  hour: "numeric",
  minute: "2-digit",
});

interface QuickStepItem {
  no: string;
  title: string;
  desc: string;
  bg: string;
  accent: string;
  icon: "upload" | "mic" | "film";
  intro: string;
  highlights: Array<{ heading: string; body: string }>;
  tips: string[];
  demoStepId?: DemoStepId;
  demoVideoUrl?: string;
}

const QUICK_STEPS: QuickStepItem[] = [
  {
    no: "STEP 1",
    demoStepId: "step1",
    title: "Upload your clip",
    desc: "Drop any MP4, MOV, MKV or WebM. Audio is split locally via FFmpeg (0 credits).",
    bg: "#3133A3",
    accent: "#8196F8",
    icon: "upload",
    intro:
 "Start with any short creator clip, reel, explainer, or talking-head video. Nothing gets overwritten and no Sarvam credits are touched until you actually click Auto-Dub.",
    highlights: [
      {
        heading: "Which videos work best?",
        body: "MP4, MOV, MKV, or WebM files with a clear audio track. Clean speech with light background music gives Saaras much cleaner word timing than loud club music or heavy crowd noise.",
      },
      {
        heading: "Pick language & voice after upload",
        body: "Once your file drops in, it opens in its own saved tab and the Target & Voice bar pops up right above the clip. Choose your target language (11 Indian languages), speaking style, and a PRO, FLASH, or Classic V3 voice.",
      },
      {
        heading: "0 credits to extract audio",
        body: "FFmpeg splits your video into a 16 kHz track for speech recognition and a full-quality original bed for final mixing. All of this runs on the server itself—zero API calls spent.",
      },
      {
        heading: "TRY IT safely first (DRY RUN vs LIVE)",
        body: "When a hosted Sarvam key is active, dubbing runs LIVE right away. Otherwise DubSync runs in DRY RUN mode using local mocks—or paste your own Sarvam API key in Settings (encrypted privately per session).",
      },
    ],
    tips: [
 "Hosted demo limits clips to 50 MB / 2 min (120s) by default and wipes session data automatically when you leave. Running locally has no limits (0 = Unlimited).",
 "Press the + button on the tab bar any time to open a fresh Home tab and keep multiple videos going side-by-side.",
 "Under the hood, Auto-Dub runs the full 6-product Sarvam stack: saaras:v4 → mayura:v1 / sarvam-translate:v1 → sarvam-prism → sarvam-105b → bulbul (+ opt-in Content Studio).",
    ],
  },
  {
    no: "STEP 2",
    demoStepId: "step2",
    title: "Fix just 1 line",
    desc: "Open any segment, edit native script & emotion tags, and re-dub only that line.",
    bg: "#FFB053",
    accent: "#FFB053",
    icon: "mic",
    intro:
 "Normal auto-dubbers make you redo the whole video just because one sentence sounded flat or mispronounced a name. Here, every single line stays cached—you only pay to re-dub the exact line you tweak.",
    highlights: [
      {
        heading: "Expand only the line you care about",
        body: "The Timeline starts collapsed so you can scan all lines easily. Click the timestamp badge to jump the video straight there, hit the quick play button to preview that line, or click the row to open full editing controls.",
      },
      {
        heading: "Edit native script & check the draft",
        body: "Always keep Indic words in their native script (Hindi in Devanagari, Telugu in Telugu script, etc.) for crisp pronunciation, and keep short tech words like RTX 5090 or GPU natural. Whenever Mayura drafted the line first, you can compare it right under the original transcript.",
      },
      {
        heading: "See real emotion scores from Sarvam Prism",
        body: "Instead of blind guessing, Sarvam Prism scores every segment and shows calibrated probabilities (like PRISM 84% · happy). That helps you spot when a funny or angry line needs a stronger tag or when a calm line should stay neutral.",
      },
      {
        heading: "PRO tags vs FLASH / V3 safety",
        body: "Emotion tags (<happy>, <angry>, <whisper>, <shout>, etc.) and sound tags ([LAUGH], [SIGH], [CRY], [COUGH]) work only on bulbul:v4-pro. On FLASH or Classic V3 voices, tag controls stay hidden and extra tags are stripped automatically so the voice never reads them aloud.",
      },
    ],
    tips: [
 "Seeing a 'Tighten text' warning? That means the dubbed sentence ran longer than the original slot (even at 1.25× speed). Cut 2–3 extra words and hit Re-Dub Line.",
 "Tweak Pace, Pitch, and Loudness in small steps—small nudges sound way more natural than extreme sliders.",
 "Spot a weird pronunciation, clipping, or abrupt cutoff? Click Flag on that line to save it with a clean $SARVAM_API_KEY cURL repro for FEEDBACK.md.",
    ],
  },
  {
    no: "STEP 3",
    demoStepId: "step3",
    title: "Compare & export",
    desc: "Test Pro vs. Flash baseline, tune background ducking %, and download MP4, WAV & SRT.",
    bg: "#8196F8",
    accent: "#8196F8",
    icon: "film",
    intro:
 "Once your lines sound right, listen closely against the original clip, mix in just enough room ambience, and export crisp lossless files ready to upload anywhere.",
    highlights: [
      {
        heading: "Three player modes (zero double audio)",
        body: "Original Audio plays only your raw video. Dubbed plays only the pure dubbed voice (original is cleanly muted so nothing clashes). Side-by-Side unlocks separate volume sliders for both tracks plus Left/Right ear panning—great for checking sync with headphones!",
      },
      {
        heading: "A/B compare Pro vs. Flash on 1 line",
        body: "Inside any expanded segment row, click A/B Baseline to generate a fast bulbul:v4-flash (or v3) take for just that single sentence. Toggle between Pro and Baseline to check whether expressive tags really improved the delivery before burning credits on more clips.",
      },
      {
        heading: "Tune ducking % & rebuild for 0 credits",
        body: "Open Export to control how softly the original background audio sits underneath the new voice (ducking %). Changing ducking or switching between Dubbed and Bilingual SRT rebuilds from cached WAVs locally—it costs 0 Sarvam credits.",
      },
      {
        heading: "Lossless MP4, WAV & SRT downloads",
        body: "DubSync muxes your new audio track using FFmpeg -c:v copy, so your original video quality is never re-encoded or degraded. Download the final MP4, the master WAV stem, and clean subtitle SRTs (tags automatically stripped).",
      },
    ],
    tips: [
 "Open Beta X-Ray in the top bar anytime to inspect Mean TTFA, p95 latency, RTF, clipping/cutoff flags, and exact live vs. cache credit counts.",
 "Need to report Sarvam model quirks? Export FEEDBACK.md right from Beta X-Ray—your API key is always masked as $SARVAM_API_KEY.",
 "Remember on the hosted demo: export your MP4, WAV, and SRT before closing the tab or ending your session.",
    ],
  },
];

interface UploadDropzoneProps {
  project: Project | null;
  savedProjects?: ProjectSummary[];
  limits?: { max_upload_mb: number; max_video_duration_sec: number; session_ttl_hours: number };
  sessionWipeOnClose?: boolean;
  ttsModel?: string;
  uploading: boolean;
  uploadProgress?: UploadProgress | null;
  sampleVideo?: SampleVideoInfo | null;
  loadingSample?: boolean;
  importingUrl?: boolean;
  urlProgress?: UrlImportProgress | null;
  onUpload: (file: File) => void;
  onUseSample?: () => void;
  onImportUrl?: (url: string) => Promise<void> | void;
  onTrim?: (startMs: number, endMs: number) => Promise<void>;
  onStartDub: () => void;
  onOpenProject?: (id: string) => void;
  onOpenAllSaved?: () => void;
  onDeleteProject?: (id: string) => void;
  onCancelUpload?: () => void;
  onCancelUrlImport?: () => void;
  onRetryDub?: () => void;
  isLiveMode?: boolean;
}

function formatUploadBytes(bytes: number): string {
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function formatUploadSpeed(bytesPerSec: number): string {
  if (bytesPerSec < 1024 * 1024) return `${(bytesPerSec / 1024).toFixed(0)} KB/s`;
  return `${(bytesPerSec / (1024 * 1024)).toFixed(2)} MB/s`;
}

function formatEta(seconds: number): string {
  const s = Math.max(1, Math.ceil(seconds));
  if (s < 60) return `~${s}s left`;
  const m = Math.floor(s / 60);
  const rem = s % 60;
  return `~${m}m ${rem}s left`;
}

export function UploadDropzone({
  project,
  savedProjects = [],
  limits,
  sessionWipeOnClose = false,
  ttsModel = "bulbul:v4-pro",
  uploading,
  uploadProgress = null,
  sampleVideo = null,
  loadingSample = false,
  importingUrl = false,
  urlProgress = null,
  onUpload,
  onUseSample,
  onImportUrl,
  onTrim,
  onStartDub,
  onOpenProject,
  onOpenAllSaved,
  onDeleteProject,
  onCancelUpload,
  onCancelUrlImport,
  onRetryDub,
  isLiveMode = false,
}: UploadDropzoneProps) {
  const inputRef = useRef<HTMLInputElement>(null);
  const trimVideoRef = useRef<HTMLVideoElement>(null);
  const stepModalRef = useRef<HTMLDivElement>(null);
  const [dragging, setDragging] = useState(false);
  const [dropError, setDropError] = useState<string | null>(null);
  const [importUrl, setImportUrl] = useState("");
  const [urlError, setUrlError] = useState<string | null>(null);
  const [trimStartSec, setTrimStartSec] = useState(0);
  const [trimEndSec, setTrimEndSec] = useState(0);
  const [trimming, setTrimming] = useState(false);
  const [trimError, setTrimError] = useState<string | null>(null);

  useEffect(() => {
    if (project?.duration_ms) {
      setTrimStartSec(0);
      setTrimEndSec(Math.round((project.duration_ms / 1000) * 10) / 10);
      setTrimError(null);
    }
  }, [project?.id, project?.duration_ms]);
  const [activeStepModal, setActiveStepModal] = useState<number | null>(null);
  const [closingStepModal, setClosingStepModal] = useState(false);
  const closeTimerRef = useRef<number | null>(null);

  const openStepModal = (idx: number) => {
    if (closeTimerRef.current) {
      window.clearTimeout(closeTimerRef.current);
      closeTimerRef.current = null;
    }
    setClosingStepModal(false);
    setActiveStepModal(idx);
  };

  const closeStepModal = () => {
    if (activeStepModal === null || closingStepModal) return;
    setClosingStepModal(true);
    closeTimerRef.current = window.setTimeout(() => {
      setActiveStepModal(null);
      setClosingStepModal(false);
      closeTimerRef.current = null;
    }, 190);
  };

  useDialogFocusTrap(activeStepModal !== null, stepModalRef, closeStepModal, {
    ignoreArrowInsideInputs: true,
  });

  useEffect(() => {
    if (activeStepModal === null) return;
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.tagName === "SELECT" ||
          target.isContentEditable)
      ) {
        return;
      }
      const isRtl = document.documentElement.dir === "rtl";
      const nextKey = isRtl ? "ArrowLeft" : "ArrowRight";
      const prevKey = isRtl ? "ArrowRight" : "ArrowLeft";
      if (e.key === nextKey) {
        setActiveStepModal((i) => (i === null ? 0 : Math.min(QUICK_STEPS.length - 1, i + 1)));
      } else if (e.key === prevKey) {
        setActiveStepModal((i) => (i === null ? 0 : Math.max(0, i - 1)));
      }
    };
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("keydown", onKey);
    };
  }, [activeStepModal, closingStepModal]);

  useEffect(() => {
    return () => {
      if (closeTimerRef.current) window.clearTimeout(closeTimerRef.current);
    };
  }, []);

  const validateAndUpload = (file: File) => {
    const allowedExt = /\.(mp4|mov|mkv|webm|m4v|avi)$/i;
    const okType = file.type.startsWith("video/") || allowedExt.test(file.name);
    if (!okType) {
      setDropError("Unsupported file type. Please choose an .mp4, .mov, .mkv, or .webm video.");
      return;
    }
    const maxMb = limits?.max_upload_mb ?? 0;
    if (maxMb > 0 && file.size > maxMb * 1024 * 1024) {
      setDropError(`File exceeds the ${maxMb} MB upload limit (${formatUploadBytes(file.size)}).`);
      return;
    }
    setDropError(null);
    onUpload(file);
  };

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    setDragging(false);
    if (uploading || project?.status === "processing") return;
    const file = e.dataTransfer.files?.[0];
    if (file) validateAndUpload(file);
  };

  const handleUrlSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!onImportUrl || importingUrl || uploading) return;
    const trimmed = importUrl.trim();
    if (!trimmed) {
      setUrlError(t("drop.urlErrEmpty"));
      return;
    }
    if (!/^https?:\/\//i.test(trimmed)) {
      setUrlError(t("drop.urlErrScheme"));
      return;
    }
    try {
      const parsed = new URL(trimmed);
      if (
        (parsed.protocol !== "http:" && parsed.protocol !== "https:") ||
        !parsed.hostname ||
        (parsed.hostname !== "localhost" && !parsed.hostname.includes("."))
      ) {
        setUrlError(t("drop.urlErrInvalid"));
        return;
      }
    } catch {
      setUrlError(t("drop.urlErrInvalid"));
      return;
    }
    setUrlError(null);
    try {
      await onImportUrl(trimmed);
      setImportUrl("");
    } catch (err) {
      setUrlError(err instanceof Error ? err.message : "Failed to import video from URL.");
    }
  };

  const handleApplyTrim = async () => {
    if (!onTrim || !project) return;
    const maxSec = project.duration_ms / 1000;
    const s = Math.max(0, Number(trimStartSec));
    const e = Math.min(maxSec, Number(trimEndSec));
    if (e - s < 0.3) {
      setTrimError("Keep at least 0.3 seconds between Start and End.");
      return;
    }
    setTrimError(null);
    setTrimming(true);
    try {
      await onTrim(Math.round(s * 1000), Math.round(e * 1000));
    } catch (err) {
      setTrimError(err instanceof Error ? err.message : "Trim failed");
    } finally {
      setTrimming(false);
    }
  };

  const { t } = useI18n();
  const activeTtsModel = ttsModel || project?.default_tts_model || "bulbul:v4-pro";
  const isProcessing = project?.status === "processing";

  return (
    <div className={`mx-auto max-w-5xl ${project ? "space-y-4 py-2" : "space-y-8 py-6"}`}>
      {/* Clean Production Hero */}
      {!project && (
        <section className="space-y-2.5 text-center">
          <h2 className="mx-auto max-w-3xl text-[28px] font-semibold leading-[1.15] tracking-[-0.025em] text-ink sm:text-[36px]">
            {t("drop.heroTitle")}
          </h2>
          <p className="mx-auto max-w-xl text-[15px] leading-relaxed text-mute">
            {t("drop.heroTagline")}
          </p>
        </section>
      )}

      {/* Main Upload Card (Home) — switches to a compact clip bar once a video is already uploaded */}
      {project ? (
        <div
          onDragOver={(e) => {
            e.preventDefault();
            if (!uploading && !isProcessing) setDragging(true);
          }}
          onDragLeave={(e) => {
            if (!e.currentTarget.contains(e.relatedTarget as Node)) {
              setDragging(false);
            }
          }}
          onDrop={handleDrop}
          className={`studio-card mx-auto max-w-3xl px-4 py-3 transition ${
            dragging ? "border-sig-or bg-sig-or/[0.08]" : ""
          }`}
        >
          <input
            ref={inputRef}
            type="file"
            accept=".mp4,.mov,.mkv,.webm,video/*"
            className="hidden"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) validateAndUpload(f);
              e.target.value = "";
            }}
          />
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex min-w-0 flex-1 items-center gap-3">
              <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-sig-ind/30 bg-sig-ind/[0.12] text-sig-ind-ink">
                {uploading ? (
                  <Loader2 className="h-4 w-4 motion-safe:animate-spin text-sig-am-ink" />
                ) : (
                  <Film className="h-4 w-4" />
                )}
              </div>
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2">
                  <h3 dir="auto" className="truncate text-sm font-semibold text-ink">
                    {project.title}
                  </h3>
                  {project.status === "uploaded" && (
                    <span className="font-mono-num shrink-0 rounded bg-sig-am/[0.14] px-1.5 py-0.5 text-[11px] font-semibold uppercase text-sig-am-ink">
                      {t("drop.readyToDub")}
                    </span>
                  )}
                </div>
                <div className="font-mono-num mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-mute">
                  <span>{formatTimecodeMs(project.duration_ms, true)}</span>
                  <span aria-hidden="true">·</span>
                  <span>{project.width}×{project.height}</span>
                  <span aria-hidden="true">·</span>
                  <span>{project.audio_sample_rate} Hz</span>
                </div>
              </div>
            </div>
            <button
              type="button"
              disabled={uploading || isProcessing}
              onClick={() => inputRef.current?.click()}
              className="studio-btn studio-btn-secondary h-8 shrink-0 gap-1.5 px-3 text-xs disabled:opacity-50"
            >
              <Upload className="h-3.5 w-3.5" />
              <span>Replace clip</span>
            </button>
          </div>
          {dropError && (
            <div
              role="alert"
              className="mt-3 rounded-lg border border-sig-no/50 bg-sig-no/10 px-3 py-2 text-xs text-sig-no-ink"
            >
              {dropError}
            </div>
          )}
          {uploading && uploadProgress && (
            <div className="mt-3 space-y-1.5 rounded-lg border border-sig-or/50 bg-canvas p-3">
              <div className="flex items-center justify-between gap-2 text-xs">
                <span className="truncate font-semibold text-ink">
                  {uploadProgress.finalizing ? t("drop.probingVideo") : uploadProgress.fileName}
                </span>
                <span className="font-mono-num shrink-0 text-[11px] text-sig-am-ink">
                  {uploadProgress.finalizing ? "100%" : `${uploadProgress.pct}%`}
                </span>
              </div>
              <div className="h-2 w-full overflow-hidden rounded border border-hair/[0.09] bg-inset">
                <div
                  className="h-full origin-left bg-gradient-to-r from-sig-or to-sig-am transition-transform duration-150 rtl:origin-right"
                  style={{ transform: `scaleX(${Math.max(0.02, uploadProgress.pct / 100)})` }}
                />
              </div>
            </div>
          )}
        </div>
      ) : (
      <div
        onDragOver={(e) => {
          e.preventDefault();
          if (!uploading && !isProcessing) setDragging(true);
        }}
        onDragLeave={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget as Node)) {
            setDragging(false);
          }
        }}
        onDrop={handleDrop}
        className={`mx-auto max-w-3xl rounded-2xl border-2 border-dashed p-6 text-center transition sm:p-12 ${
          dragging
            ? "border-sig-or bg-sig-or/[0.10] shadow-[0_0_40px_-8px_rgba(233,108,47,0.45)]"
            : "border-sig-ind/40 bg-panel/90 hover:border-sig-or/70 hover:bg-elevated/70"
        }`}
      >
        <input
          ref={inputRef}
          type="file"
          accept=".mp4,.mov,.mkv,.webm,video/*"
          className="hidden"
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (f) validateAndUpload(f);
            e.target.value = "";
          }}
        />
        <div
          onClick={() => {
            if (!uploading && !isProcessing) inputRef.current?.click();
          }}
          className="mx-auto block w-full max-w-lg cursor-pointer rounded-xl text-center"
        >
          <div
            className={`mx-auto mb-5 flex h-14 w-14 items-center justify-center rounded-2xl border transition ${
              dragging
                ? "scale-105 border-sig-or bg-sig-or/25 text-sig-am-ink"
                : "border-sig-or/35 bg-sig-or/[0.14] text-sig-am-ink"
            }`}
          >
            {uploading ? (
              <Loader2 className="h-7 w-7 motion-safe:animate-spin text-sig-am-ink" />
            ) : (
              <Upload className="h-7 w-7" />
            )}
          </div>
          <h3 className="text-[22px] font-semibold leading-[1.2] tracking-[-0.02em] text-ink sm:text-[24px]">
            {dragging ? "Release to upload your video" : t("drop.title")}
          </h3>
          <p className="mx-auto mt-2 max-w-md text-sm text-mute">{t("drop.subtitle")}</p>
        </div>

        {dropError && (
          <div
            role="alert"
            className="mx-auto mt-4 max-w-md rounded-lg border border-sig-no/50 bg-sig-no/10 px-3 py-2 text-xs text-sig-no-ink"
          >
            {dropError}
          </div>
        )}

        {!project && !uploading && (
          <div
            onClick={(e) => e.stopPropagation()}
            className="mt-6 flex flex-wrap items-center justify-center gap-2.5"
          >
            <button
              type="button"
              onClick={() => inputRef.current?.click()}
              className="studio-btn studio-btn-primary inline-flex items-center gap-2 px-5 py-2.5 text-sm font-semibold"
            >
              <Upload className="h-4 w-4" />
              <span>{t("drop.chooseFile")}</span>
            </button>
            {sampleVideo?.available && onUseSample && (
              <>
                <button
                  type="button"
                  onClick={onUseSample}
                  disabled={loadingSample}
                  className="studio-btn studio-btn-ghost inline-flex items-center gap-2 px-4 py-2.5 text-xs font-semibold disabled:opacity-60"
                >
                  {loadingSample ? (
                    <Loader2 className="h-3.5 w-3.5 motion-safe:animate-spin text-sig-am-ink" />
                  ) : (
                    <Film className="h-3.5 w-3.5 text-sig-am-ink" />
                  )}
                  <span>
                    {loadingSample
                      ? t("drop.sampleLoading")
                      : t("drop.sampleTry", {
                          sec: Math.round(sampleVideo.duration_sec ?? 0),
                          size: formatUploadBytes(sampleVideo.size_bytes ?? 0),
                        })}
                  </span>
                </button>
                <a
                  href="/api/sample-video/download"
                  download={sampleVideo.filename || "sample_test_video.mp4"}
                  title={t("drop.sampleDownloadTitle")}
                  aria-label={t("drop.sampleDownloadTitle")}
                  className="inline-flex h-10 w-10 items-center justify-center rounded-lg border border-hair/[0.09] bg-canvas text-mute transition hover:border-hair/[0.18] hover:text-ink"
                >
                  <Download className="h-4 w-4" />
                </a>
              </>
            )}
          </div>
        )}

        {uploading && uploadProgress && (
          <div
            onClick={(e) => e.stopPropagation()}
            className="mx-auto mt-5 w-full max-w-md space-y-2 rounded-lg border border-sig-or bg-canvas p-3.5 text-start"
          >
            <div className="flex items-center justify-between gap-2 text-xs">
              <span className="truncate font-semibold text-ink">
                {uploadProgress.finalizing ? t("drop.probingVideo") : uploadProgress.fileName}
              </span>
              <span className="font-mono-num shrink-0 text-[11px] tabular-nums text-sig-am-ink">
                {uploadProgress.finalizing ? "100%" : `${uploadProgress.pct}%`}
              </span>
            </div>
            <div
              role="progressbar"
              aria-label="Video upload progress"
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={uploadProgress.pct}
              className="h-3 w-full overflow-hidden rounded-md border border-hair/[0.09] bg-inset"
            >
              <div
                className="h-full origin-left bg-gradient-to-r from-sig-or to-sig-am transition-transform duration-150 rtl:origin-right"
                style={{ transform: `scaleX(${Math.max(0.02, uploadProgress.pct / 100)})` }}
              />
            </div>
            <div className="font-mono-num flex flex-wrap items-center justify-between gap-x-3 gap-y-1 text-[11px] text-mute">
              <span>
                {formatUploadBytes(uploadProgress.loaded)} / {formatUploadBytes(uploadProgress.total)}
              </span>
              <span className="text-sig-ok-ink">
                {uploadProgress.bytesPerSec > 0 ? `↑ ${formatUploadSpeed(uploadProgress.bytesPerSec)}` : "↑ Calculating..."}
              </span>
              <span>
                {uploadProgress.finalizing
                  ? "Finalizing..."
                  : uploadProgress.etaSec !== null && uploadProgress.etaSec > 0
                  ? formatEta(uploadProgress.etaSec)
                  : "Starting..."}
              </span>
            </div>
            {onCancelUpload && !uploadProgress.finalizing && (
              <div className="flex justify-end pt-1">
                <button
                  type="button"
                  onClick={onCancelUpload}
                  className="inline-flex min-h-[28px] items-center gap-1 rounded-md border border-hair/[0.12] bg-inset px-2.5 py-1 text-[11px] font-semibold text-ink-2 transition hover:border-sig-no/45 hover:text-sig-no-ink"
                >
                  <X className="h-3 w-3" />
                  <span>Cancel upload</span>
                </button>
              </div>
            )}
          </div>
        )}

        {limits && !project && (limits.max_upload_mb > 0 || limits.max_video_duration_sec > 0 || sessionWipeOnClose || limits.session_ttl_hours > 0) && (
          <div className="mt-4 inline-flex flex-wrap items-center justify-center gap-2 rounded-full border border-hair/[0.09] bg-canvas px-3.5 py-1 text-[11px] text-mute">
            {limits.max_upload_mb > 0 && (
              <span>{t("drop.maxSize", { mb: limits.max_upload_mb })}</span>
            )}
            {limits.max_upload_mb > 0 && limits.max_video_duration_sec > 0 && (
              <span className="text-hair/25">·</span>
            )}
            {limits.max_video_duration_sec > 0 && (
              <span>{t("drop.maxDur", { sec: limits.max_video_duration_sec })}</span>
            )}
            {(limits.max_upload_mb > 0 || limits.max_video_duration_sec > 0) && (sessionWipeOnClose || limits.session_ttl_hours > 0) && (
              <span className="text-hair/25">·</span>
            )}
            {sessionWipeOnClose ? (
              <span>{t("drop.wipesAfterSession")}</span>
            ) : (
              limits.session_ttl_hours > 0 && (
                <span>{t("drop.autoClean", { hours: limits.session_ttl_hours })}</span>
              )
            )}
          </div>
        )}

      </div>
      )}

      {!project && !uploading && onImportUrl && (
        <form
          onSubmit={handleUrlSubmit}
          noValidate
          className="studio-card mx-auto w-full max-w-3xl space-y-2.5 px-4 py-3.5 sm:px-5"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <label
              htmlFor="dubsync-import-url"
              className="font-mono-num flex items-center gap-1.5 text-[11px] uppercase text-sig-ind-ink"
            >
              <Link2 className="h-3.5 w-3.5 text-sig-am-ink" />
              {t("drop.urlHeading")}
            </label>
            <span className="font-mono-num text-[11px] text-mute">
              YouTube · IG · X · TikTok · MP4
              {limits?.max_upload_mb ? ` · Max ${limits.max_upload_mb} MB` : ""}
              {limits?.max_video_duration_sec ? ` · ${limits.max_video_duration_sec}s` : ""}
            </span>
          </div>
          <div className="flex flex-col gap-2 sm:flex-row">
            <input
              id="dubsync-import-url"
              type="url"
              inputMode="url"
              placeholder={t("drop.urlPlaceholder")}
              value={importUrl}
              disabled={importingUrl}
              onChange={(e) => {
                setImportUrl(e.target.value);
                if (urlError) setUrlError(null);
              }}
              className="pixel-select flex-1 bg-canvas px-3 py-2 text-xs text-ink placeholder:text-mute disabled:opacity-60"
            />
            <button
              type="submit"
              disabled={importingUrl || !importUrl.trim()}
              className="studio-btn studio-btn-ghost inline-flex shrink-0 items-center justify-center gap-2 whitespace-nowrap px-4 py-2 text-xs font-semibold disabled:opacity-50"
            >
              {importingUrl ? (
                <>
                  <Loader2 className="h-3.5 w-3.5 motion-safe:animate-spin text-sig-am-ink" />
                  <span>{t("drop.urlImporting")}</span>
                </>
              ) : (
                <>
                  <Link2 className="h-3.5 w-3.5 text-sig-am-ink" />
                  <span>{t("drop.urlImportBtn")}</span>
                </>
              )}
            </button>
          </div>
          {importingUrl && urlProgress && (
            <div className="space-y-2 rounded-lg border border-sig-or bg-canvas p-3 text-start">
              <div className="flex items-center justify-between gap-2 text-xs">
                <span className="flex min-w-0 items-center gap-2 font-semibold text-ink">
                  <Loader2 className="h-3.5 w-3.5 shrink-0 motion-safe:animate-spin text-sig-am-ink" />
                  <span className="truncate">{urlProgress.label}</span>
                </span>
                <span className="font-mono-num shrink-0 text-[11px] tabular-nums text-sig-am-ink">
                  {Math.max(0, Math.min(100, Math.round(urlProgress.pct)))}%
                </span>
              </div>
              <div
                role="progressbar"
                aria-label="URL video import progress"
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={Math.round(urlProgress.pct)}
                className="h-3 w-full overflow-hidden rounded-md border border-hair/[0.09] bg-inset"
              >
                <div
                  className="h-full origin-left bg-gradient-to-r from-sig-or to-sig-am transition-transform duration-150 rtl:origin-right"
                  style={{ transform: `scaleX(${Math.max(0.03, urlProgress.pct / 100)})` }}
                />
              </div>
              <div className="font-mono-num flex flex-wrap items-center justify-between gap-x-3 gap-y-1 text-[11px] text-mute">
                <span className="truncate">
                  {urlProgress.title ? urlProgress.title : `Step: ${urlProgress.phase.toUpperCase()}`}
                </span>
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                  {urlProgress.downloadedBytes !== undefined && urlProgress.downloadedBytes > 0 && (
                    <span>
                      {formatUploadBytes(urlProgress.downloadedBytes)}
                      {urlProgress.totalBytes && urlProgress.totalBytes > 0
                        ? ` / ${formatUploadBytes(urlProgress.totalBytes)}`
                        : ""}
                    </span>
                  )}
                  {urlProgress.speedBps !== undefined && urlProgress.speedBps > 0 && (
                    <span className="text-sig-ok-ink">↓ {formatUploadSpeed(urlProgress.speedBps)}</span>
                  )}
                  {urlProgress.etaSec !== undefined &&
                    urlProgress.etaSec !== null &&
                    urlProgress.etaSec > 0 && <span>{formatEta(urlProgress.etaSec)}</span>}
                </div>
              </div>
              {onCancelUrlImport && (
                <div className="flex justify-end pt-1">
                  <button
                    type="button"
                    onClick={onCancelUrlImport}
                    className="inline-flex min-h-[28px] items-center gap-1 rounded-md border border-hair/[0.12] bg-inset px-2.5 py-1 text-[11px] font-semibold text-ink-2 transition hover:border-sig-no/45 hover:text-sig-no-ink"
                  >
                    <X className="h-3 w-3" />
                    <span>Cancel import</span>
                  </button>
                </div>
              )}
            </div>
          )}
          {urlError && (
            <div role="alert" className="rounded-lg border border-sig-no bg-sig-no/10 px-2.5 py-1.5 text-[11px] text-sig-no-ink">
              {urlError}
            </div>
          )}
        </form>
      )}

      {project && project.status === "uploaded" && (
        <div className="space-y-4">
          {onTrim && project.duration_ms > 500 && (
            <div className="studio-card mx-auto max-w-xl space-y-2.5 p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-mono-num flex items-center gap-1.5 text-[11px] uppercase text-sig-ok-ink">
                  <Scissors className="h-3.5 w-3.5" />
                  {t("drop.trimTitle")}
                </span>
                <span className="font-mono-num text-[11px] text-mute">
                  {formatTimecodeMs(Math.max(0, trimEndSec - trimStartSec) * 1000, true)} / {formatTimecodeMs(project.duration_ms, true)}
                </span>
              </div>
              {project.video_url && (
                <div className="space-y-2">
                  <video
                    ref={trimVideoRef}
                    src={project.video_url}
                    controls
                    preload="metadata"
                    className="aspect-video max-h-[220px] w-full rounded-lg border border-hair/[0.08] bg-[#101223] object-contain"
                  />
                  <div className="flex flex-wrap items-center justify-center gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        const sec = trimVideoRef.current?.currentTime;
                        if (typeof sec === "number" && Number.isFinite(sec)) {
                          const maxStart = Math.max(0, trimEndSec - 0.3);
                          setTrimStartSec(Number(Math.min(maxStart, Math.max(0, sec)).toFixed(1)));
                        }
                      }}
                      className="studio-btn studio-btn-secondary h-7 px-2.5 text-[11px]"
                    >
                      Set start to playhead
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        const sec = trimVideoRef.current?.currentTime;
                        if (typeof sec === "number" && Number.isFinite(sec)) {
                          const maxEnd = project.duration_ms / 1000;
                          const minEnd = Math.min(maxEnd, trimStartSec + 0.3);
                          setTrimEndSec(Number(Math.max(minEnd, Math.min(maxEnd, sec)).toFixed(1)));
                        }
                      }}
                      className="studio-btn studio-btn-secondary h-7 px-2.5 text-[11px]"
                    >
                      Set end to playhead
                    </button>
                  </div>
                </div>
              )}
              {trimError && (
                <div className="rounded-lg border border-sig-no bg-sig-no/10 px-2.5 py-1 text-[11px] text-sig-no-ink">
                  {trimError}
                </div>
              )}
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-[1fr_1fr_auto] sm:items-end">
                <label className="flex flex-col gap-1 text-[11px] text-mute">
                  {t("drop.trimStart")}
                  <input
                    type="number"
                    min={0}
                    max={Math.max(0, project.duration_ms / 1000 - 0.3)}
                    step={0.1}
                    value={trimStartSec}
                    onChange={(e) => setTrimStartSec(Number(e.target.value))}
                    className="pixel-select font-mono-num px-2.5 py-1.5 text-xs text-ink"
                  />
                </label>
                <label className="flex flex-col gap-1 text-[11px] text-mute">
                  {t("drop.trimEnd")}
                  <input
                    type="number"
                    min={0.3}
                    max={project.duration_ms / 1000}
                    step={0.1}
                    value={trimEndSec}
                    onChange={(e) => setTrimEndSec(Number(e.target.value))}
                    className="pixel-select font-mono-num px-2.5 py-1.5 text-xs text-ink"
                  />
                </label>
                <button
                  type="button"
                  disabled={trimming || (trimStartSec <= 0.05 && trimEndSec >= project.duration_ms / 1000 - 0.05)}
                  onClick={handleApplyTrim}
                  className="studio-btn studio-btn-ghost col-span-2 flex items-center justify-center gap-1.5 px-4 py-1.5 text-xs disabled:opacity-45 sm:col-span-1"
                >
                  {trimming ? <Loader2 className="h-3.5 w-3.5 motion-safe:animate-spin" /> : <Scissors className="h-3.5 w-3.5" />}
                  {trimming ? t("drop.trimming") : t("drop.trimApply")}
                </button>
              </div>
            </div>
          )}

          <div className="flex justify-center">
            <button
              type="button"
              onClick={onStartDub}
              className="studio-btn studio-btn-primary flex items-center gap-2 px-7 py-3 text-sm"
            >
              <span>{t("drop.autoDubBtn", { model: activeTtsModel })}</span>
              <span className="font-mono-num rounded border border-current/30 px-1.5 py-0.5 text-[11px] font-semibold leading-none">
                {isLiveMode ? "LIVE" : "0 cr"}
              </span>
              <ArrowRight className="h-4 w-4 rtl:rotate-180" />
            </button>
          </div>
        </div>
      )}

      {project?.status === "error" && (
        <div
          role="alert"
          className="mx-auto flex max-w-3xl flex-wrap items-center justify-between gap-3 rounded-lg border border-sig-no bg-sig-no/10 p-4 text-sm text-sig-no-ink"
        >
          <div className="min-w-0 flex-1">
            <strong>{t("drop.pipelineError")}</strong>{" "}
            <span>{project.error_message || "Unknown failure"}</span>
          </div>
          {onRetryDub && (
            <button
              type="button"
              onClick={onRetryDub}
              className="studio-btn studio-btn-primary inline-flex shrink-0 items-center gap-1.5 px-4 py-1.5 text-xs font-semibold"
            >
              <span>Retry Auto-Dub</span>
              <span className="font-mono-num rounded border border-current/30 px-1.5 py-0.5 text-[11px] leading-none">
                {isLiveMode ? "LIVE" : "0 cr"}
              </span>
            </button>
          )}
        </div>
      )}

      {/* Saved Videos Library */}
      {!project && savedProjects.length > 0 && onOpenProject && (
        <section className="space-y-2.5 sm:space-y-4">
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-2.5">
              <h3 className="text-base font-semibold tracking-[-0.015em] text-ink sm:text-lg">
                {t("drop.savedVideos")}
              </h3>
              <span className="font-mono-num rounded-md bg-hair/[0.06] px-2 py-0.5 text-[11px] font-medium text-ink-2">
                {savedProjects.length}
              </span>
            </div>
            {savedProjects.length > 4 && onOpenAllSaved && (
              <button
                type="button"
                onClick={onOpenAllSaved}
                aria-label={`View all ${savedProjects.length} saved videos`}
                title="Open all saved videos in a new tab"
                className={`group h-8 items-center gap-1.5 rounded-lg border border-hair/[0.09] bg-panel px-3 text-xs font-medium text-ink-2 transition hover:border-hair/[0.16] hover:bg-inset hover:text-ink ${
                  savedProjects.length > 6 ? "inline-flex" : "inline-flex sm:hidden"
                }`}
              >
                <span>{t("drop.viewAll")}</span>
                <ArrowRight className="h-3.5 w-3.5 text-sig-am-ink transition-transform group-hover:translate-x-0.5 rtl:rotate-180 rtl:group-hover:-translate-x-0.5" />
              </button>
            )}
          </div>
          <div className="grid gap-2 sm:grid-cols-2 sm:gap-3.5 lg:grid-cols-3">
            {savedProjects.slice(0, 6).map((p, idx) => {
              const dt = new Date(p.created_at);
              const shortDate = Number.isFinite(dt.getTime()) ? SAVED_DATE_FMT.format(dt) : "";
              const statusMeta =
                p.status === "completed"
                  ? { dot: "bg-sig-ok", text: "text-sig-ok-ink", label: t("status.completed") }
                  : p.status === "processing"
                  ? { dot: "bg-sig-or", text: "text-sig-am-ink", label: t("status.processing") }
                  : p.status === "awaiting_voices"
                  ? { dot: "bg-sig-am", text: "text-sig-am-ink", label: t("status.awaitingVoices") }
                  : p.status === "error"
                  ? { dot: "bg-sig-no", text: "text-sig-no-ink", label: t("status.error") }
                  : { dot: "bg-sig-ind", text: "text-ink-2", label: t("status.uploaded") };

              return (
                <div
                  key={p.id}
                  className={`group relative rounded-xl border border-hair/[0.09] bg-panel px-3 py-2 text-start transition hover:border-hair/[0.16] hover:bg-inset sm:flex-col sm:p-4 ${
                    idx >= 4 ? "hidden sm:flex" : "flex"
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => onOpenProject(p.id)}
                    className="flex min-w-0 flex-1 flex-col gap-1 rounded text-start focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sig-ind sm:gap-0"
                  >
                    {/* Mobile: dot + single-line title | Desktop: lang badge + status */}
                    <div className="flex min-w-0 items-center gap-2 pe-10 sm:mb-3">
                      <span
                        title={statusMeta.label}
                        className={`h-1.5 w-1.5 shrink-0 rounded-full sm:hidden ${statusMeta.dot}`}
                      />
                      <h4 dir="auto" className="min-w-0 flex-1 truncate text-[13px] font-semibold leading-tight text-ink sm:hidden">
                        {p.title}
                      </h4>
                      <span className="font-mono-num hidden shrink-0 rounded bg-hair/[0.06] px-1.5 py-0.5 text-[11px] font-medium uppercase tracking-wide text-sig-ind-ink sm:inline-block">
                        {p.target_language}
                      </span>
                      <span className={`hidden items-center gap-1.5 truncate text-[11px] font-medium sm:inline-flex ${statusMeta.text}`}>
                        <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${statusMeta.dot}`} />
                        {statusMeta.label}
                      </span>
                    </div>

                    {/* Desktop 2-line title */}
                    <h4 dir="auto" className="mb-4 hidden line-clamp-2 min-h-[2.75rem] text-[14px] font-semibold leading-[1.4] text-ink group-hover:text-ink sm:block">
                      {p.title}
                    </h4>

                    {/* Meta row */}
                    <div className="flex min-w-0 items-center justify-between gap-2 text-[11px] sm:mt-auto sm:border-t sm:border-hair/[0.06] sm:pt-2.5">
                      <div className="font-mono-num flex min-w-0 items-center gap-1.5 truncate text-mute">
                        <span className="shrink-0 rounded bg-hair/[0.06] px-1 py-px text-[11px] font-medium uppercase tracking-wide text-sig-ind-ink sm:hidden">
                          {p.target_language}
                        </span>
                        <span className="text-ink-2">{formatTimecodeMs(p.duration_ms, true)}</span>
                        {shortDate && (
                          <>
                            <span className="text-hair/25">·</span>
                            <span className="truncate">{shortDate}</span>
                          </>
                        )}
                      </div>
                      <span className="inline-flex shrink-0 items-center gap-1 text-[11px] font-medium text-sig-am-ink">
                        {t("common.open")}
                        <ArrowRight className="h-3 w-3 transition-transform group-hover:translate-x-0.5 rtl:rotate-180 rtl:group-hover:-translate-x-0.5" />
                      </span>
                    </div>
                  </button>

                  {onDeleteProject && (
                    <button
                      type="button"
                      onClick={() => onDeleteProject(p.id)}
                      title={t("drop.deleteTitle")}
                      aria-label={`Delete ${p.title}`}
                      className="absolute end-2 top-1.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-lg border border-transparent text-mute opacity-70 transition before:absolute before:-inset-2 before:content-[''] hover:border-sig-no/30 hover:bg-sig-no/10 hover:text-sig-no-ink hover:opacity-100 sm:end-3.5 sm:top-3.5 sm:h-7 sm:w-7"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        </section>
      )}

      {/* 3-Step Workflow Cards */}
      {!project && (
        <section className="space-y-4">
          <div>
            <h3 className="text-xl font-semibold tracking-[-0.02em] text-ink">
              {t("drop.howItWorks")}
            </h3>
            <p className="text-sm text-mute">{t("drop.howItWorksSub")}</p>
          </div>
          <div className="grid gap-4 md:grid-cols-3">
            {QUICK_STEPS.map((step, idx) => {
              const title =
                idx === 0
                  ? t("drop.step1Title")
                  : idx === 1
                  ? t("drop.step2Title")
                  : t("drop.step3Title");
              const desc =
                idx === 0
                  ? t("drop.step1Desc")
                  : idx === 1
                  ? t("drop.step2Desc")
                  : t("drop.step3Desc");
              return (
              <button
                key={step.no}
                type="button"
                onClick={() => openStepModal(idx)}
                className="studio-card group flex flex-col gap-3 p-5 text-start transition-[border-color,background-color,box-shadow] duration-150 hover:border-sig-am hover:bg-elevated/70"
              >
                <div className="flex w-full items-center justify-between gap-2">
                  <div className="flex items-center gap-3">
                    <div
                      className="flex h-11 w-11 shrink-0 items-center justify-center rounded-lg border border-hair/[0.10] transition-transform duration-150 group-hover:scale-105"
                      style={{ backgroundColor: step.bg }}
                    >
                      <PixelIcon kind={step.icon} animated className="h-6 w-6" />
                    </div>
                    <span className="font-mono-num text-[13px] text-sig-or-ink">{step.no}</span>
                  </div>
                  <ArrowRight className="h-4 w-4 shrink-0 text-mute transition-transform duration-150 group-hover:translate-x-0.5 group-hover:text-sig-am-ink rtl:rotate-180 rtl:group-hover:-translate-x-0.5" />
                </div>
                <h4 className="text-[17px] font-semibold text-ink">{title}</h4>
                <p className="flex-1 text-[13px] leading-relaxed text-mute">{desc}</p>
                <span className="font-mono-num mt-1 text-[11px] uppercase text-sig-am-ink transition-colors group-hover:text-sig-am-soft">
                  {t("drop.stepGuideCta")}
                </span>
              </button>
              );
            })}
          </div>
        </section>
      )}

      {/* Expanded Step Guide Modal (portaled to body so ancestor transforms never trap position:fixed) */}
      {activeStepModal !== null && (() => {
        const step = QUICK_STEPS[activeStepModal];
        return createPortal(
          <div
            onMouseDown={(e) => {
              if (e.target === e.currentTarget) closeStepModal();
            }}
            className={`fixed inset-0 z-50 flex items-end justify-center bg-scrim/[0.78] p-0 backdrop-blur-[2px] sm:items-center sm:p-4 ${
              closingStepModal ? "step-backdrop-out" : "step-backdrop-in"
            }`}
          >
            <div
              ref={stepModalRef}
              role="dialog"
              aria-modal="true"
              aria-label={`${step.no}: ${step.title}`}
              className={`studio-card border-hair/[0.10] shadow-[var(--shadow-modal)] flex max-h-[92dvh] w-full max-w-5xl flex-col overflow-hidden rounded-b-none rounded-t-2xl sm:max-h-[90dvh] sm:rounded-[12px] ${
                closingStepModal ? "step-scale-out" : "step-scale-in"
              }`}
            >
              {/* Mobile sheet handle */}
              <div
                aria-hidden="true"
                className="mx-auto mt-2.5 h-1 w-10 shrink-0 rounded-full bg-hair/[0.22] sm:hidden"
              />

              {/* Header */}
              <div className="flex shrink-0 items-center justify-between gap-3 border-b border-hair/[0.09] bg-chrome px-4 py-3 sm:gap-4 sm:px-6 sm:py-4">
                <div className="flex min-w-0 items-center gap-3 sm:gap-3.5">
                  <div
                    className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border border-hair/[0.10] sm:h-11 sm:w-11"
                    style={{ backgroundColor: step.bg }}
                  >
                    <PixelIcon kind={step.icon} className="h-5 w-5 sm:h-6 sm:w-6" />
                  </div>
                  <div className="min-w-0">
                    <h3 className="truncate text-base font-bold text-ink sm:text-lg">{step.title}</h3>
                    <div className="font-mono-num text-[11px] text-mute">
                      Step {activeStepModal + 1} / {QUICK_STEPS.length}
                    </div>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={closeStepModal}
                  aria-label="Close guide"
                  className="flex h-11 w-11 shrink-0 items-center justify-center rounded-lg border border-hair/[0.09] bg-canvas text-mute transition hover:border-hair/[0.18] hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sig-ind sm:h-8 sm:w-8"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>

              {/* Body: Video first on mobile, side-by-side sticky right on lg+ */}
              <div className="grid min-h-0 flex-1 grid-cols-1 content-start gap-5 overflow-y-auto overflow-x-hidden px-4 py-4 sm:gap-6 sm:p-6 lg:grid-cols-[minmax(0,1.25fr)_minmax(0,0.9fr)]">
                {/* Guide Content */}
                <div className="min-w-0 space-y-3.5 sm:space-y-4">
                  <p className="rounded-lg border border-hair/[0.09] bg-canvas p-3 text-sm leading-relaxed text-ink sm:p-3.5">
                    {step.intro}
                  </p>

                  <div className="space-y-2.5 sm:space-y-3">
                    {step.highlights.map((item) => (
                      <div
                        key={item.heading}
                        className="rounded-lg border border-hair/[0.09] bg-canvas/70 p-3 sm:p-3.5"
                      >
                        <div className="flex items-center gap-2 text-sm font-semibold text-ink">
                          <span
                            className="inline-block h-2 w-2 shrink-0 rounded-full"
                            style={{ backgroundColor: step.accent }}
                          />
                          <span className="min-w-0 break-words">{item.heading}</span>
                        </div>
                        <p className="mt-1.5 text-xs leading-relaxed text-mute">{item.body}</p>
                      </div>
                    ))}
                  </div>

                  <div className="rounded-lg border border-sig-ok/25 bg-sig-ok/[0.07] p-3 sm:p-3.5">
                    <div className="font-mono-num mb-2 text-[11px] uppercase text-sig-ok-ink">
                      Quick tips to keep in mind
                    </div>
                    <ul className="space-y-1.5 text-xs leading-relaxed text-ink/90">
                      {step.tips.map((tip) => (
                        <li key={tip} className="flex items-start gap-2">
                          <span className="mt-1.5 inline-block h-1.5 w-1.5 shrink-0 rounded-full bg-sig-ok" />
                          <span className="min-w-0 break-words">{tip}</span>
                        </li>
                      ))}
                    </ul>
                  </div>
                </div>

                {/* Walkthrough Clip — shown first on mobile so users see the demo immediately */}
                <div className="order-first flex min-w-0 flex-col gap-2.5 sm:gap-3 lg:order-last lg:sticky lg:top-0 lg:self-start">
                  <div className="font-mono-num text-[11px] uppercase text-mute">
                    Walkthrough Clip · {step.no}
                  </div>
                  {step.demoStepId ? (
                    <Suspense
                      fallback={
                        <div className="flex aspect-video w-full items-center justify-center rounded-lg border border-hair/[0.09] bg-canvas text-xs text-mute">
                          Loading walkthrough…
                        </div>
                      }
                    >
                      <DemoVideoPlayer stepId={step.demoStepId} title={step.title} />
                    </Suspense>
                  ) : step.demoVideoUrl ? (
                    <div className="overflow-hidden rounded-lg border border-hair/[0.10] bg-canvas">
                      <video
                        src={step.demoVideoUrl}
                        controls
                        playsInline
                        className="aspect-video w-full bg-canvas"
                      />
                    </div>
                  ) : (
                    <div className="flex aspect-video w-full flex-col items-center justify-center gap-3 rounded-lg border border-dashed border-hair/[0.09] bg-canvas p-6 text-center">
                      <div className="flex h-12 w-12 items-center justify-center rounded-lg border border-hair/[0.09] bg-inset text-sig-am-ink">
                        <Clapperboard className="h-6 w-6" />
                      </div>
                      <div className="font-mono-num text-sm uppercase tracking-wide text-ink">
                        {t("drop.demoSoon")}
                      </div>
                      <p className="max-w-xs text-xs leading-relaxed text-mute">
                        A short clip showing <strong className="text-ink">{step.title}</strong>{" "}
                        in action will appear right here soon.
                      </p>
                    </div>
                  )}
                </div>
              </div>

              {/* Footer Step Navigation */}
              <div className="grid shrink-0 grid-cols-[1fr_auto_1fr] items-center gap-2 border-t border-hair/[0.08] bg-chrome px-3.5 pt-2.5 pb-[max(0.75rem,env(safe-area-inset-bottom))] sm:gap-3 sm:px-6 sm:py-3">
                <div className="justify-self-start">
                  {activeStepModal > 0 && (
                    <button
                      type="button"
                      onClick={() => setActiveStepModal(Math.max(0, activeStepModal - 1))}
                      aria-label="Previous step"
                      className="studio-btn studio-btn-ghost h-10 shrink-0 whitespace-nowrap px-2.5 text-xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sig-ind sm:h-8 sm:px-3.5"
                    >
                      <ArrowLeft className="h-3.5 w-3.5 rtl:rotate-180" />
                      <span className="hidden min-[400px]:inline">Prev step</span>
                    </button>
                  )}
                </div>
                <div className="flex items-center justify-self-center sm:gap-0.5">
                  {QUICK_STEPS.map((s, i) => (
                    <button
                      key={s.no}
                      type="button"
                      onClick={() => setActiveStepModal(i)}
                      aria-label={`Jump to ${s.no}`}
                      className="group flex min-h-[36px] min-w-[26px] items-center justify-center rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sig-ind sm:min-h-[32px] sm:min-w-[32px]"
                    >
                      <span
                        className={`block h-2 rounded-full transition-[width,background-color] duration-200 ease-out ${
                          i === activeStepModal ? "w-5 bg-sig-or/90 sm:w-6" : "w-2 bg-hair/[0.16] group-hover:bg-hair/[0.32]"
                        }`}
                      />
                    </button>
                  ))}
                </div>
                <div className="justify-self-end">
                  {activeStepModal === QUICK_STEPS.length - 1 ? (
                    <button
                      type="button"
                      onClick={closeStepModal}
                      className="studio-btn studio-btn-secondary h-10 shrink-0 whitespace-nowrap px-3 text-xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sig-ind sm:h-8 sm:px-3.5"
                    >
                      <span>Close</span>
                      <X className="h-3.5 w-3.5" />
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setActiveStepModal(Math.min(QUICK_STEPS.length - 1, activeStepModal + 1))}
                      className="studio-btn studio-btn-primary h-10 shrink-0 whitespace-nowrap px-3 text-xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sig-ind sm:h-8 sm:px-3.5"
                    >
                      <span>{t("drop.nextStep")}</span>
                      <ArrowRight className="h-3.5 w-3.5 rtl:rotate-180" />
                    </button>
                  )}
                </div>
              </div>
            </div>
          </div>,
          document.body
        );
      })()}
    </div>
  );
}
