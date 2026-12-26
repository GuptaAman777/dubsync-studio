import React, { useEffect, useRef, useState } from "react";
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
  X,
} from "lucide-react";
import { useI18n } from "../i18n";
import type { SampleVideoInfo, UploadProgress, UrlImportProgress } from "../api/client";
import type { Project, ProjectSummary } from "../types";
import { PixelIcon } from "./PixelIcon";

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
  demoVideoUrl?: string;
}

const QUICK_STEPS: QuickStepItem[] = [
  {
    no: "STEP 1",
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
      "Hosted Railway demo limits clips to 50 MB / 2 min (120s) and wipes session data automatically when you leave. Running locally has no limits (0 = Unlimited).",
      "Press the + button on the tab bar any time to open a fresh Home tab and keep multiple videos going side-by-side.",
      "Under the hood, Auto-Dub runs the full 5-product Sarvam stack: saaras:v4 → mayura:v1 / sarvam-translate:v1 → sarvam-prism → sarvam-105b → bulbul.",
    ],
  },
  {
    no: "STEP 2",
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

interface CheckpointNextItem {
  text: string;
  status: "open" | "carried" | "done_in_next";
  badge?: string;
}

interface CheckpointRecord {
  id: string;
  label: string;
  title: string;
  subtitle: string;
  current?: boolean;
  stackLabel: string;
  done: string[];
  next: CheckpointNextItem[];
  note?: string;
}

const CHECKPOINTS: CheckpointRecord[] = [
  {
    id: "cp1",
    label: "CHECKPOINT 1",
    title: "Foundation & Core Studio",
    subtitle: "First end-to-end dubbing loop, single-line edits, QA drawer & encrypted hosting.",
    stackLabel: "3× Sarvam",
    done: [
      "End-to-end dubbing flow: saaras:v4 → local DSP → sarvam-105b → bulbul:v4-pro",
      "Single-line edit & re-dub + bulbul:v4-flash A/B compare (unchanged lines stay cached)",
      "Persistent video tabs, collapsible timeline & lossless -c:v copy MP4 / WAV / SRT export",
      "Beta X-Ray QA drawer (TTFA, RTF, clipping/cutoff checks) + sanitized FEEDBACK.md",
      "Encrypted per-user sessions & BYOK (Fernet AES + HMAC) live on Railway",
    ],
    next: [
      {
        text: "Keep voice, tone & pacing consistent across longer videos",
        status: "carried",
        badge: "→ CP2",
      },
      {
        text: "Auto-tighten Hindi/regional scripts to reduce 1.25× speed-up overflows",
        status: "carried",
        badge: "→ CP2",
      },
      {
        text: "Build a custom emotion-judging algorithm (beyond simple audio heuristics)",
        status: "done_in_next",
        badge: "✓ CP2 (Prism)",
      },
    ],
  },
  {
    id: "cp2",
    label: "CHECKPOINT 2",
    title: "6-Product Stack, Audio Mastering & Live Hosting",
    subtitle: "Content Studio benchmark, Live Tone & Mix, FIR EQ mastering, Trim Clip, 24/24 UI locales, hosted live key & bug fixes.",
    current: true,
    stackLabel: "6× Sarvam",
    done: [
      "Upgraded to 6 Sarvam products: saaras:v4 → mayura:v1 / sarvam-translate:v1 → sarvam-prism → sarvam-105b → bulbul (v4-pro / v4-flash / v3) + opt-in Content Studio",
      "Added Content Studio Dubbing benchmark (Audio Only vs Full Video, 50% promo cost calc, Sync Status recovery, 23 source / 12 target languages) & fixed csPauseSignal self-pause bug",
      "Added Live Tone & Mix panel below player: instant zero-credit audio-only remix, 3-pass FIR EQ mic & room match, dynamic speech ducking & Cut Ghost Voice",
      "Collision-free elastic audio scheduler (0 OVERLAPS), dead-air reclamation, per-segment Loudness slider & zero-credit Trim Clip controls",
      "XHR upload progress bar (EMA speed & ETA), bundled 73.7s sample test reel (Try Sample Video + Download) & 24/24 UI locales at 100% key parity (255/255 keys, RTL for ur/ks/sd)",
      "Auto-routes non-Mayura source languages (all 23 Indian languages detected by Saaras) to sarvam-translate:v1 + full language names in LLM prompts",
      "Calibrated emotion confidence & sound-cue gating via Sarvam Prism (POST /v2/systemone) + local_dsp zero-credit fallback & Mayura draft view",
      "Hosted live key mode on Railway (50 MB / 120s, 100-call session cap), automatic session-end wipe (sendBeacon + grace window) & password-gated admin cap Unlock / Lock",
      "Fixed LLM JSON repair + retry/fallback, [current_step] error context, multi-user cache-key scoping, WAV MemoryError, translation direction/native-script rules & 36+ passing backend tests",
      "Fixed sidebar-to-footer empty gap (removed mt-12, stretching aside), matched footer background (#131438) to theme, framed PixelSelect dropdowns & refreshed all v2 README screenshots",
    ],
    next: [
      {
        text: "Keep voice, tone & pacing even more consistent across longer 2+ min multi-speaker videos",
        status: "open",
        badge: "FROM CP1",
      },
      {
        text: "Add global / per-IP spend cap guard for public hosted live keys",
        status: "open",
      },
      {
        text: "Optimise the studio properly for mobile webview (touch layout, drawers & player)",
        status: "open",
      },
      {
        text: "Search for a lightweight model—or train one from scratch on past data—to judge voice emotion properly",
        status: "open",
      },
      {
        text: "Record & drop in the 3 walkthrough clips for the 'Demo Video SOON' step slots",
        status: "open",
      },
      {
        text: "Add 'Use Compare Take' button to promote a winning A/B test take into export",
        status: "open",
      },
    ],
    note: "(Brainstorming more ideas to make it better hahah. Hook me up at Discord @katowhy)",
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
  onDeleteProject?: (id: string) => void;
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
  onDeleteProject,
}: UploadDropzoneProps) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [dragging, setDragging] = useState(false);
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
  const [activeCpModal, setActiveCpModal] = useState<number | null>(null);
  const [closingCpModal, setClosingCpModal] = useState(false);
  const cpCloseTimerRef = useRef<number | null>(null);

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

  const openCpModal = (idx: number) => {
    if (cpCloseTimerRef.current) {
      window.clearTimeout(cpCloseTimerRef.current);
      cpCloseTimerRef.current = null;
    }
    setClosingCpModal(false);
    setActiveCpModal(idx);
  };

  const closeCpModal = () => {
    if (activeCpModal === null || closingCpModal) return;
    setClosingCpModal(true);
    cpCloseTimerRef.current = window.setTimeout(() => {
      setActiveCpModal(null);
      setClosingCpModal(false);
      cpCloseTimerRef.current = null;
    }, 190);
  };

  useEffect(() => {
    if (activeStepModal === null && activeCpModal === null) return;
    const onKey = (e: KeyboardEvent) => {
      if (activeCpModal !== null) {
        if (e.key === "Escape") closeCpModal();
        else if (e.key === "ArrowRight") setActiveCpModal((i) => (i === null ? 0 : (i + 1) % CHECKPOINTS.length));
        else if (e.key === "ArrowLeft") setActiveCpModal((i) => (i === null ? 0 : (i - 1 + CHECKPOINTS.length) % CHECKPOINTS.length));
        return;
      }
      if (e.key === "Escape") closeStepModal();
      else if (e.key === "ArrowRight") setActiveStepModal((i) => (i === null ? 0 : (i + 1) % QUICK_STEPS.length));
      else if (e.key === "ArrowLeft") setActiveStepModal((i) => (i === null ? 0 : (i - 1 + QUICK_STEPS.length) % QUICK_STEPS.length));
    };
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    document.addEventListener("keydown", onKey);
    return () => {
      document.body.style.overflow = prevOverflow;
      document.removeEventListener("keydown", onKey);
    };
  }, [activeStepModal, closingStepModal, activeCpModal, closingCpModal]);

  useEffect(() => {
    return () => {
      if (closeTimerRef.current) window.clearTimeout(closeTimerRef.current);
      if (cpCloseTimerRef.current) window.clearTimeout(cpCloseTimerRef.current);
    };
  }, []);

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    setDragging(false);
    if (uploading || project?.status === "processing") return;
    const file = e.dataTransfer.files?.[0];
    if (file) onUpload(file);
  };

  const handleUrlSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!onImportUrl || importingUrl || uploading) return;
    const trimmed = importUrl.trim();
    if (!trimmed) {
      setUrlError("Paste a video URL (https://...) first.");
      return;
    }
    if (!/^https?:\/\//i.test(trimmed)) {
      setUrlError("URL must start with http:// or https://");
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
    <div className="mx-auto max-w-5xl space-y-7 py-4">
      {/* Clear Plain-English Hero / Problem -> Solution */}
      {!project && (
        <section className="space-y-3 text-center">
          <div className="font-pixel inline-flex items-center gap-2 rounded-[4px] border border-[#2A2D55] bg-[#181A3A] px-2.5 py-1 text-[10px] uppercase text-[#FFB053]">
            <span className="inline-block h-2 w-2 bg-[#E96C2F]" />
            {t("drop.heroBadge")}
          </div>
          <h2 className="mx-auto max-w-3xl text-[26px] font-semibold leading-[1.15] tracking-[-0.02em] text-[#FBFAFA] sm:text-[32px]">
            {t("drop.heroTitle")}
          </h2>
          <p className="mx-auto max-w-2xl text-sm leading-relaxed text-[#A6A9C8]">
            {t("drop.heroTagline")}
          </p>
          <div className="flex flex-wrap items-center justify-center gap-2 pt-1 text-[11px]">
            <span className="rounded-full border border-[#2A2D55] bg-[#22255A] px-3 py-1 text-[#F1F1F7]">
              {t("drop.chipFlat")}{" "}
              <strong className="text-[#E96C2F]">
                {activeTtsModel}
                {activeTtsModel === "bulbul:v4-pro" ? " tags" : " voice"}
              </strong>
            </span>
            <span className="rounded-full border border-[#2A2D55] bg-[#22255A] px-3 py-1 text-[#F1F1F7]">
              {t("drop.chipRedo")} <strong className="text-[#FFB053]">{t("drop.chipRedoVal")}</strong>
            </span>
            <span className="rounded-full border border-[#2A2D55] bg-[#22255A] px-3 py-1 text-[#F1F1F7]">
              {t("drop.chipKeys")} <strong className="text-[#6FD39C]">{t("drop.chipKeysVal")}</strong>
            </span>
          </div>
        </section>
      )}

      {/* Main Upload Card */}
      <div
        role="button"
        tabIndex={uploading || isProcessing ? -1 : 0}
        aria-label={project ? project.title : t("drop.title")}
        onKeyDown={(e) => {
          if ((e.key === "Enter" || e.key === " ") && !uploading && !isProcessing) {
            e.preventDefault();
            inputRef.current?.click();
          }
        }}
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
        onClick={() => !uploading && !isProcessing && inputRef.current?.click()}
        className={`cursor-pointer rounded-[6px] border-2 p-6 text-center transition sm:p-9 ${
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
          {project ? t("drop.readyToDub") : t("drop.tryIt")}
        </div>
        <h3 className="text-[22px] font-semibold leading-[1.2] tracking-[-0.02em] text-[#F1F1F7]">
          {project ? project.title : t("drop.title")}
        </h3>
        <p className="mx-auto mt-1.5 max-w-xl text-sm text-[#A6A9C8]">
          {t("drop.subtitle")}
        </p>

        {uploading && uploadProgress && (
          <div
            onClick={(e) => e.stopPropagation()}
            className="mx-auto mt-5 w-full max-w-md space-y-2 rounded-[6px] border-2 border-[#E96C2F] bg-[#0E0F26] p-3.5 text-left shadow-[3px_3px_0_#131313]"
          >
            <div className="flex items-center justify-between gap-2 text-xs">
              <span className="truncate font-semibold text-[#F1F1F7]">
                {uploadProgress.finalizing ? t("drop.probingVideo") : uploadProgress.fileName}
              </span>
              <span className="font-pixel shrink-0 text-[10px] tabular-nums text-[#FFB053]">
                {uploadProgress.finalizing ? "100%" : `${uploadProgress.pct}%`}
              </span>
            </div>
            <div
              role="progressbar"
              aria-label="Video upload progress"
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={uploadProgress.pct}
              className="h-3 w-full overflow-hidden rounded-[3px] border border-[#2A2D55] bg-[#181A3A]"
            >
              <div
                className="h-full bg-gradient-to-r from-[#E96C2F] to-[#FFB053] transition-[width] duration-150"
                style={{ width: `${Math.max(uploadProgress.pct, 2)}%` }}
              />
            </div>
            <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 font-mono text-[11px] tabular-nums text-[#A6A9C8]">
              <span>
                {formatUploadBytes(uploadProgress.loaded)} / {formatUploadBytes(uploadProgress.total)}
              </span>
              <span className="text-[#6FD39C]">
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
          </div>
        )}

        {limits && !project && (limits.max_upload_mb > 0 || limits.max_video_duration_sec > 0 || sessionWipeOnClose || limits.session_ttl_hours > 0) && (
          <div className="mt-4 inline-flex flex-wrap items-center justify-center gap-2 rounded-full border border-[#2A2D55] bg-[#0E0F26] px-3.5 py-1 text-[11px] text-[#A6A9C8]">
            {limits.max_upload_mb > 0 && (
              <span>{t("drop.maxSize", { mb: limits.max_upload_mb })}</span>
            )}
            {limits.max_upload_mb > 0 && limits.max_video_duration_sec > 0 && (
              <span className="text-[#2A2D55]">·</span>
            )}
            {limits.max_video_duration_sec > 0 && (
              <span>{t("drop.maxDur", { sec: limits.max_video_duration_sec })}</span>
            )}
            {(limits.max_upload_mb > 0 || limits.max_video_duration_sec > 0) && (sessionWipeOnClose || limits.session_ttl_hours > 0) && (
              <span className="text-[#2A2D55]">·</span>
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

        {!project && !uploading && sampleVideo?.available && onUseSample && (
          <div
            onClick={(e) => e.stopPropagation()}
            className="mt-4 flex flex-wrap items-center justify-center gap-2"
          >
            <button
              type="button"
              onClick={onUseSample}
              disabled={loadingSample}
              className="pixel-btn-sec inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold disabled:opacity-60"
            >
              {loadingSample ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin text-[#FFB053]" />
              ) : (
                <Film className="h-3.5 w-3.5 text-[#FFB053]" />
              )}
              <span>
                {loadingSample
                  ? "Loading sample reel..."
                  : t("drop.sampleTry", {
                      sec: Math.round(sampleVideo.duration_sec ?? 0),
                      size: formatUploadBytes(sampleVideo.size_bytes ?? 0),
                    })}
              </span>
            </button>
            <a
              href="/api/sample-video/download"
              download={sampleVideo.filename || "sample_test_video.mp4"}
              title="Download sample video to test drag-and-drop upload speed"
              className="inline-flex items-center gap-1.5 rounded-full border-2 border-[#2A2D55] bg-[#0E0F26] px-3 py-2 text-[11px] font-semibold text-[#A6A9C8] transition hover:border-[#F1F1F7] hover:text-[#F1F1F7]"
            >
              <Download className="h-3.5 w-3.5" />
              {t("drop.sampleDownload")}
            </a>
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

      {!project && !uploading && onImportUrl && (
        <form
          onSubmit={handleUrlSubmit}
          className="pixel-card mx-auto w-full max-w-3xl space-y-2.5 px-4 py-3.5 sm:px-5"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <label
              htmlFor="dubsync-import-url"
              className="font-pixel flex items-center gap-1.5 text-[9px] uppercase text-[#8196F8]"
            >
              <Link2 className="h-3.5 w-3.5 text-[#FFB053]" />
              Or Import From Video URL
            </label>
            <span className="text-[10px] text-[#A6A9C8]">
              YouTube · Instagram · X · TikTok · direct MP4 &amp; more (yt-dlp)
            </span>
          </div>
          <div className="flex flex-col gap-2 sm:flex-row">
            <input
              id="dubsync-import-url"
              type="url"
              inputMode="url"
              placeholder="https://www.youtube.com/watch?v=... or direct .mp4 URL"
              value={importUrl}
              disabled={importingUrl}
              onChange={(e) => {
                setImportUrl(e.target.value);
                if (urlError) setUrlError(null);
              }}
              className="pixel-select flex-1 bg-[#0E0F26] px-3 py-2 text-xs text-[#F1F1F7] placeholder:text-[#A6A9C8]/50 disabled:opacity-60"
            />
            <button
              type="submit"
              disabled={importingUrl || !importUrl.trim()}
              className="pixel-btn-sec inline-flex shrink-0 items-center justify-center gap-2 whitespace-nowrap px-4 py-2 text-xs font-semibold disabled:opacity-50"
            >
              {importingUrl ? (
                <>
                  <Loader2 className="h-3.5 w-3.5 animate-spin text-[#FFB053]" />
                  <span>Importing...</span>
                </>
              ) : (
                <>
                  <Link2 className="h-3.5 w-3.5 text-[#FFB053]" />
                  <span>Import URL</span>
                </>
              )}
            </button>
          </div>
          {importingUrl && urlProgress && (
            <div className="space-y-2 rounded-[6px] border-2 border-[#E96C2F] bg-[#0E0F26] p-3 text-left shadow-[3px_3px_0_#131313]">
              <div className="flex items-center justify-between gap-2 text-xs">
                <span className="flex min-w-0 items-center gap-2 font-semibold text-[#F1F1F7]">
                  <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-[#FFB053]" />
                  <span className="truncate">{urlProgress.label}</span>
                </span>
                <span className="font-pixel shrink-0 text-[10px] tabular-nums text-[#FFB053]">
                  {Math.max(0, Math.min(100, Math.round(urlProgress.pct)))}%
                </span>
              </div>
              <div
                role="progressbar"
                aria-label="URL video import progress"
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={Math.round(urlProgress.pct)}
                className="h-3 w-full overflow-hidden rounded-[3px] border border-[#2A2D55] bg-[#181A3A]"
              >
                <div
                  className="h-full bg-gradient-to-r from-[#E96C2F] to-[#FFB053] transition-[width] duration-150"
                  style={{ width: `${Math.max(urlProgress.pct, 3)}%` }}
                />
              </div>
              <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 font-mono text-[11px] tabular-nums text-[#A6A9C8]">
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
                    <span className="text-[#6FD39C]">↓ {formatUploadSpeed(urlProgress.speedBps)}</span>
                  )}
                  {urlProgress.etaSec !== undefined &&
                    urlProgress.etaSec !== null &&
                    urlProgress.etaSec > 0 && <span>{formatEta(urlProgress.etaSec)}</span>}
                </div>
              </div>
            </div>
          )}
          {urlError && (
            <div className="rounded-[4px] border border-[#FF8A80] bg-[#2D1622] px-2.5 py-1.5 text-[11px] text-[#FF8A80]">
              {urlError}
            </div>
          )}
        </form>
      )}

      {project && project.status === "uploaded" && (
        <div className="space-y-4">
          {onTrim && project.duration_ms > 500 && (
            <div className="pixel-card mx-auto max-w-xl space-y-2.5 p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-pixel flex items-center gap-1.5 text-[9px] uppercase text-[#6FD39C]">
                  <Scissors className="h-3.5 w-3.5" />
                  {t("drop.trimTitle")}
                </span>
                <span className="font-mono text-[11px] tabular-nums text-[#A6A9C8]">
                  {Math.max(0, trimEndSec - trimStartSec).toFixed(1)}s / {(project.duration_ms / 1000).toFixed(1)}s
                </span>
              </div>
              {trimError && (
                <div className="rounded-[4px] border border-[#FF8A80] bg-[#2D1622] px-2.5 py-1 text-[11px] text-[#FF8A80]">
                  {trimError}
                </div>
              )}
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-[1fr_1fr_auto] sm:items-end">
                <label className="flex flex-col gap-1 text-[11px] text-[#A6A9C8]">
                  {t("drop.trimStart")}
                  <input
                    type="number"
                    min={0}
                    max={Math.max(0, project.duration_ms / 1000 - 0.3)}
                    step={0.1}
                    value={trimStartSec}
                    onChange={(e) => setTrimStartSec(Number(e.target.value))}
                    className="pixel-select px-2.5 py-1.5 font-mono text-xs text-[#F1F1F7]"
                  />
                </label>
                <label className="flex flex-col gap-1 text-[11px] text-[#A6A9C8]">
                  {t("drop.trimEnd")}
                  <input
                    type="number"
                    min={0.3}
                    max={project.duration_ms / 1000}
                    step={0.1}
                    value={trimEndSec}
                    onChange={(e) => setTrimEndSec(Number(e.target.value))}
                    className="pixel-select px-2.5 py-1.5 font-mono text-xs text-[#F1F1F7]"
                  />
                </label>
                <button
                  type="button"
                  disabled={trimming || (trimStartSec <= 0.05 && trimEndSec >= project.duration_ms / 1000 - 0.05)}
                  onClick={handleApplyTrim}
                  className="pixel-btn-sec col-span-2 flex items-center justify-center gap-1.5 px-4 py-1.5 text-xs disabled:opacity-45 sm:col-span-1"
                >
                  {trimming ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Scissors className="h-3.5 w-3.5" />}
                  {trimming ? t("drop.trimming") : t("drop.trimApply")}
                </button>
              </div>
            </div>
          )}

          <div className="flex justify-center">
            <button
              onClick={onStartDub}
              className="pixel-btn-pri flex items-center gap-2 px-7 py-3 text-sm"
            >
              {t("drop.autoDubBtn", { model: activeTtsModel })}
              <ArrowRight className="h-4 w-4" />
            </button>
          </div>
        </div>
      )}

      {project?.status === "error" && (
        <div className="rounded-[6px] border-2 border-[#FF8A80] bg-[#2D1622] p-4 text-sm text-[#FF8A80] shadow-[4px_4px_0_#FF8A80]">
          <strong>{t("drop.pipelineError")}</strong> {project.error_message || "Unknown failure"}
        </div>
      )}

      {/* Saved Videos Library */}
      {!project && savedProjects.length > 0 && onOpenProject && (
        <section className="space-y-3">
          <div className="flex items-center gap-2.5">
            <h3 className="text-xl font-semibold tracking-[-0.02em] text-[#F1F1F7]">
              {t("drop.savedVideos")}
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
                      {p.status === "completed"
                        ? t("drop.status.completed")
                        : p.status === "processing"
                        ? t("drop.status.processing")
                        : p.status === "error"
                        ? t("drop.status.error")
                        : t("drop.status.uploaded")}
                    </span>
                    {onDeleteProject && (
                      <button
                        type="button"
                        onClick={() => onDeleteProject(p.id)}
                        title={t("drop.deleteTitle")}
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
                    <span className="font-semibold text-[#FFB053]">{t("drop.openTab")}</span>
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
              {t("drop.howItWorks")}
            </h3>
            <p className="text-sm text-[#A6A9C8]">{t("drop.howItWorksSub")}</p>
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
                className="pixel-card group flex flex-col gap-3 p-5 text-left transition-all duration-150 hover:-translate-y-1 hover:border-[#FFB053] hover:shadow-[6px_6px_0_#FFB053] active:translate-y-0 active:shadow-[3px_3px_0_#F1F1F7]"
              >
                <div className="flex w-full items-center justify-between gap-2">
                  <div className="flex items-center gap-3">
                    <div
                      className="flex h-11 w-11 shrink-0 items-center justify-center rounded-[4px] border-2 border-[#131313] transition-transform duration-150 group-hover:scale-105"
                      style={{ backgroundColor: step.bg }}
                    >
                      <PixelIcon kind={step.icon} className="h-6 w-6" />
                    </div>
                    <span className="font-pixel text-[13px] text-[#E96C2F]">{step.no}</span>
                  </div>
                  <ArrowRight className="h-4 w-4 shrink-0 text-[#A6A9C8] transition-transform duration-150 group-hover:translate-x-0.5 group-hover:text-[#FFB053]" />
                </div>
                <h4 className="text-[17px] font-semibold text-[#F1F1F7]">{title}</h4>
                <p className="flex-1 text-[13px] leading-relaxed text-[#A6A9C8]">{desc}</p>
                <span className="font-pixel mt-1 text-[9px] uppercase text-[#FFB053]/85 transition-colors group-hover:text-[#FFB053]">
                  {t("drop.stepGuideCta")}
                </span>
              </button>
              );
            })}
          </div>
        </section>
      )}

      {/* Expanded Step Guide Modal (scale up on open, scale down on close) */}
      {activeStepModal !== null && (() => {
        const step = QUICK_STEPS[activeStepModal];
        return (
          <div
            role="dialog"
            aria-modal="true"
            aria-label={`${step.no}: ${step.title}`}
            onMouseDown={(e) => {
              if (e.target === e.currentTarget) closeStepModal();
            }}
            className={`fixed inset-0 z-50 flex items-center justify-center bg-[#0E0F26]/85 p-4 backdrop-blur-sm ${
              closingStepModal ? "step-backdrop-out" : "step-backdrop-in"
            }`}
          >
            <div
              className={`pixel-modal flex max-h-[88vh] w-full max-w-5xl flex-col overflow-hidden ${
                closingStepModal ? "step-scale-out" : "step-scale-in"
              }`}
            >
              {/* Header */}
              <div className="flex items-center justify-between gap-4 border-b-2 border-[#2A2D55] bg-[#1B1C4B] px-6 py-4">
                <div className="flex min-w-0 items-center gap-3.5">
                  <div
                    className="flex h-11 w-11 shrink-0 items-center justify-center rounded-[4px] border-2 border-[#131313] shadow-[2px_2px_0_#131313]"
                    style={{ backgroundColor: step.bg }}
                  >
                    <PixelIcon kind={step.icon} className="h-6 w-6" />
                  </div>
                  <div className="min-w-0">
                    <div className="font-pixel text-[10px] uppercase text-[#FFB053]">
                      {step.no} OF 03 · HOW IT WORKS
                    </div>
                    <h3 className="truncate text-lg font-bold text-[#FBFAFA]">{step.title}</h3>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={closeStepModal}
                  aria-label="Close guide"
                  className="rounded-[4px] border-2 border-[#2A2D55] bg-[#0E0F26] p-1.5 text-[#A6A9C8] transition hover:border-[#F1F1F7] hover:text-[#F1F1F7]"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>

              {/* Body: Detailed Indian English Guide (left) + Demo Video SOON Slot (right) */}
              <div className="grid flex-1 gap-6 overflow-y-auto p-6 lg:grid-cols-[minmax(0,1.25fr)_minmax(0,0.9fr)]">
                {/* Left Column — Detailed Guide */}
                <div className="space-y-4">
                  <p className="rounded-[6px] border border-[#2A2D55] bg-[#0E0F26] p-3.5 text-sm leading-relaxed text-[#F1F1F7]">
                    {step.intro}
                  </p>

                  <div className="space-y-3">
                    {step.highlights.map((item) => (
                      <div
                        key={item.heading}
                        className="rounded-[6px] border border-[#2A2D55] bg-[#0E0F26]/70 p-3.5"
                      >
                        <div className="flex items-center gap-2 text-sm font-semibold text-[#FBFAFA]">
                          <span
                            className="inline-block h-2.5 w-2.5 shrink-0 border border-[#131313]"
                            style={{ backgroundColor: step.accent }}
                          />
                          {item.heading}
                        </div>
                        <p className="mt-1.5 text-xs leading-relaxed text-[#A6A9C8]">{item.body}</p>
                      </div>
                    ))}
                  </div>

                  <div className="rounded-[6px] border border-[#6FD39C]/50 bg-[#13262B]/70 p-3.5">
                    <div className="font-pixel mb-2 text-[9px] uppercase text-[#6FD39C]">
                      Quick tips to keep in mind
                    </div>
                    <ul className="space-y-1.5 text-xs leading-relaxed text-[#F1F1F7]/90">
                      {step.tips.map((tip) => (
                        <li key={tip} className="flex items-start gap-2">
                          <span className="mt-1.5 inline-block h-1.5 w-1.5 shrink-0 bg-[#6FD39C]" />
                          <span>{tip}</span>
                        </li>
                      ))}
                    </ul>
                  </div>
                </div>

                {/* Right Column — Reserved Demo Video Slot */}
                <div className="flex flex-col gap-3 lg:sticky lg:top-0 lg:self-start">
                  <div className="font-pixel text-[10px] uppercase text-[#A6A9C8]">
                    Walkthrough Clip · {step.no}
                  </div>
                  {step.demoVideoUrl ? (
                    <div className="overflow-hidden rounded-[6px] border-2 border-[#F1F1F7] bg-[#0E0F26] shadow-[4px_4px_0_#F1F1F7]">
                      <video
                        src={step.demoVideoUrl}
                        controls
                        className="aspect-video w-full bg-[#0E0F26]"
                      />
                    </div>
                  ) : (
                    <div className="flex aspect-video w-full flex-col items-center justify-center gap-3 rounded-[6px] border-2 border-dashed border-[#2A2D55] bg-[#0E0F26] p-6 text-center">
                      <div className="flex h-12 w-12 items-center justify-center rounded-[6px] border-2 border-[#2A2D55] bg-[#181A3A] text-[#FFB053]">
                        <Clapperboard className="h-6 w-6" />
                      </div>
                      <div className="font-pixel text-sm uppercase tracking-wide text-[#F1F1F7]">
                        {t("drop.demoSoon")}
                      </div>
                      <p className="max-w-xs text-xs leading-relaxed text-[#A6A9C8]">
                        A short clip showing <strong className="text-[#F1F1F7]">{step.title}</strong>{" "}
                        in action will appear right here soon.
                      </p>
                    </div>
                  )}
                </div>
              </div>

              {/* Footer Step Navigation */}
              <div className="flex flex-wrap items-center justify-between gap-3 border-t-2 border-[#2A2D55] bg-[#1B1C4B] px-6 py-3">
                <button
                  type="button"
                  onClick={() =>
                    setActiveStepModal((activeStepModal - 1 + QUICK_STEPS.length) % QUICK_STEPS.length)
                  }
                  className="pixel-btn-sec flex items-center gap-1.5 px-4 py-1.5 text-xs"
                >
                  <ArrowLeft className="h-3.5 w-3.5" />
                  Prev step
                </button>
                <div className="flex items-center gap-2">
                  {QUICK_STEPS.map((s, i) => (
                    <button
                      key={s.no}
                      type="button"
                      onClick={() => setActiveStepModal(i)}
                      aria-label={`Jump to ${s.no}`}
                      className={`h-2.5 rounded-[2px] border border-[#131313] transition-all ${
                        i === activeStepModal ? "w-8 bg-[#E96C2F]" : "w-2.5 bg-[#2A2D55] hover:bg-[#A6A9C8]"
                      }`}
                    />
                  ))}
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setActiveStepModal((activeStepModal + 1) % QUICK_STEPS.length)}
                    className="pixel-btn-pri flex items-center gap-1.5 px-4 py-1.5 text-xs"
                  >
                    {t("drop.nextStep")}
                    <ArrowRight className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
            </div>
          </div>
        );
      })()}

      {/* Build Checkpoints — compact clickable cards that scale up into full changelog */}
      {!project && (
        <section className="space-y-4">
          <div className="flex flex-wrap items-end justify-between gap-2">
            <div>
              <h3 className="text-xl font-semibold tracking-[-0.02em] text-[#F1F1F7]">
                {t("cp.heading")}
              </h3>
              <p className="text-sm text-[#A6A9C8]">
                {t("cp.subtitle")}
              </p>
            </div>
            <span className="font-pixel rounded-[4px] border border-[#2A2D55] bg-[#181A3A] px-2 py-1 text-[9px] uppercase text-[#FFB053]">
              {t("cp.countBadge", { count: CHECKPOINTS.length })}
            </span>
          </div>

          <div className="grid gap-4 md:grid-cols-2">
            {CHECKPOINTS.map((cp, idx) => {
              const total = cp.done.length + cp.next.length;
              const pct = Math.round((cp.done.length / Math.max(1, total)) * 100);
              const carriedCount = cp.next.filter((n) => n.status === "carried").length;
              const openCount = cp.next.filter((n) => n.status === "open").length;
              const cpLabel = cp.id === "cp1" ? t("cp.cp1Label") : t("cp.cp2Label");
              const cpTitle = cp.id === "cp1" ? t("cp.cp1Title") : t("cp.cp2Title");
              const cpSubtitle = cp.id === "cp1" ? t("cp.cp1Subtitle") : t("cp.cp2Subtitle");
              return (
                <button
                  key={cp.id}
                  type="button"
                  onClick={() => openCpModal(idx)}
                  className={`${
                    cp.current ? "pixel-card-beta" : "pixel-card"
                  } group flex h-full flex-col gap-3 p-5 text-left transition-all duration-150 hover:-translate-y-1 active:translate-y-0`}
                >
                  <div className="flex w-full items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <span className="font-pixel text-[11px] uppercase text-[#E96C2F]">
                        {cpLabel}
                      </span>
                      {cp.current && (
                        <span className="font-pixel rounded-[3px] border border-[#131313] bg-[#E96C2F] px-1.5 py-0.5 text-[7.5px] uppercase text-[#131313]">
                          {t("cp.current")}
                        </span>
                      )}
                    </div>
                    <span className="font-pixel rounded-[3px] border border-[#2A2D55] bg-[#0E0F26] px-1.5 py-0.5 text-[8px] uppercase text-[#8196F8]">
                      {cp.stackLabel}
                    </span>
                  </div>

                  <div>
                    <h4 className="text-[17px] font-semibold text-[#F1F1F7]">{cpTitle}</h4>
                    <p className="mt-1 text-[13px] leading-relaxed text-[#A6A9C8]">{cpSubtitle}</p>
                  </div>

                  <div className="mt-auto w-full space-y-1.5 pt-2">
                    <div className="h-2.5 w-full overflow-hidden rounded-[2px] border border-[#2A2D55] bg-[#0E0F26]">
                      <div
                        className={`h-full ${cp.current ? "bg-[#E96C2F]" : "bg-[#6FD39C]"}`}
                        style={{ width: `${pct}%` }}
                      />
                    </div>
                    <div className="flex items-center justify-between text-[11px]">
                      <span className="font-pixel text-[9px] text-[#6FD39C]">
                        {t("cp.shipped", { count: cp.done.length })}
                        {carriedCount > 0 ? ` · ${t("cp.carried", { count: carriedCount })}` : ""}
                        {openCount > 0 ? ` · ${t("cp.nextCount", { count: openCount })}` : ""}
                      </span>
                      <span className="font-pixel text-[9px] uppercase text-[#FFB053]/90 transition-colors group-hover:text-[#FFB053]">
                        {t("cp.expand")}
                      </span>
                    </div>
                  </div>
                </button>
              );
            })}
          </div>
        </section>
      )}

      {/* Expanded Checkpoint Modal (scale up on open, scale down on close) */}
      {activeCpModal !== null && (() => {
        const cp = CHECKPOINTS[activeCpModal];
        const total = cp.done.length + cp.next.length;
        const pct = Math.round((cp.done.length / Math.max(1, total)) * 100);
        const cpLabel = cp.id === "cp1" ? t("cp.cp1Label") : t("cp.cp2Label");
        const cpTitle = cp.id === "cp1" ? t("cp.cp1Title") : t("cp.cp2Title");
        const cpSubtitle = cp.id === "cp1" ? t("cp.cp1Subtitle") : t("cp.cp2Subtitle");
        return (
          <div
            role="dialog"
            aria-modal="true"
            aria-label={`${cpLabel}: ${cpTitle}`}
            onMouseDown={(e) => {
              if (e.target === e.currentTarget) closeCpModal();
            }}
            className={`fixed inset-0 z-50 flex items-center justify-center bg-[#0E0F26]/85 p-4 backdrop-blur-sm ${
              closingCpModal ? "step-backdrop-out" : "step-backdrop-in"
            }`}
          >
            <div
              className={`pixel-modal flex max-h-[88vh] w-full max-w-5xl flex-col overflow-hidden ${
                closingCpModal ? "step-scale-out" : "step-scale-in"
              }`}
            >
              {/* Header */}
              <div className="flex items-center justify-between gap-4 border-b-2 border-[#2A2D55] bg-[#1B1C4B] px-6 py-4">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-pixel text-[10px] uppercase text-[#FFB053]">
                      {t("cp.buildTracker", { label: cpLabel })}
                    </span>
                    {cp.current && (
                      <span className="font-pixel rounded-[3px] border border-[#131313] bg-[#E96C2F] px-1.5 py-0.5 text-[8px] uppercase text-[#131313]">
                        {t("cp.current")}
                      </span>
                    )}
                    <span className="font-pixel rounded-[3px] border border-[#2A2D55] bg-[#0E0F26] px-1.5 py-0.5 text-[8px] uppercase text-[#8196F8]">
                      {cp.stackLabel}
                    </span>
                  </div>
                  <h3 className="mt-1 truncate text-lg font-bold text-[#FBFAFA]">{cpTitle}</h3>
                  <p className="mt-0.5 text-xs text-[#A6A9C8]">{cpSubtitle}</p>
                </div>
                <button
                  type="button"
                  onClick={closeCpModal}
                  aria-label="Close checkpoint"
                  className="shrink-0 rounded-[4px] border-2 border-[#2A2D55] bg-[#0E0F26] p-1.5 text-[#A6A9C8] transition hover:border-[#F1F1F7] hover:text-[#F1F1F7]"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>

              {/* Progress bar */}
              <div className="flex items-center gap-3 border-b border-[#2A2D55] bg-[#14153A] px-6 py-2.5">
                <div className="h-2.5 flex-1 overflow-hidden rounded-[2px] border border-[#2A2D55] bg-[#0E0F26]">
                  <div
                    className={`h-full ${cp.current ? "bg-[#E96C2F]" : "bg-[#6FD39C]"}`}
                    style={{ width: `${pct}%` }}
                  />
                </div>
                <span className="font-pixel shrink-0 text-[10px] text-[#6FD39C]">
                  {t("cp.doneRatio", { done: cp.done.length, total })}
                </span>
              </div>

              {/* Body */}
              <div className="grid flex-1 gap-6 overflow-y-auto p-6 md:grid-cols-2">
                {/* Shipped */}
                <div className="space-y-3">
                  <div className="font-pixel text-[10px] uppercase text-[#6FD39C]">
                    {t("cp.addedIn", { label: cpLabel })}
                  </div>
                  <ul className="space-y-2.5">
                    {cp.done.map((item) => (
                      <li
                        key={item}
                        className="flex items-start gap-2.5 rounded-[4px] border border-[#2A2D55] bg-[#0E0F26]/70 p-2.5 text-xs text-[#F1F1F7]"
                      >
                        <span className="mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded-[2px] border border-[#131313] bg-[#6FD39C] text-[10px] font-bold text-[#131313]">
                          ✓
                        </span>
                        <span className="leading-relaxed">{item}</span>
                      </li>
                    ))}
                  </ul>
                </div>

                {/* Next to Build / Carried Over */}
                <div className="space-y-3">
                  <div className="font-pixel text-[10px] uppercase text-[#FFB053]">
                    {cp.current ? t("cp.nextHeadingCurrent") : t("cp.nextHeadingPast")}
                  </div>
                  <ul className="space-y-2.5">
                    {cp.next.map((item) => {
                      const isStruck = item.status === "carried" || item.status === "done_in_next";
                      const isDoneNext = item.status === "done_in_next";
                      return (
                        <li
                          key={item.text}
                          className={`flex items-start gap-2.5 rounded-[4px] border p-2.5 text-xs ${
                            isDoneNext
                              ? "border-[#6FD39C]/50 bg-[#13262B]/60 text-[#A6A9C8]"
                              : isStruck
                              ? "border-[#2A2D55] bg-[#0E0F26]/40 text-[#A6A9C8]/75"
                              : "border-[#2A2D55] bg-[#0E0F26]/70 text-[#F1F1F7]"
                          }`}
                        >
                          <span
                            className={`mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded-[2px] text-[10px] font-bold ${
                              isDoneNext
                                ? "border border-[#131313] bg-[#6FD39C] text-[#131313]"
                                : isStruck
                                ? "border border-[#FFB053]/60 bg-[#3A2A12] text-[#FFB053]"
                                : "border-2 border-[#FFB053]/70 bg-[#0E0F26]"
                            }`}
                          >
                            {isDoneNext ? "✓" : isStruck ? "→" : ""}
                          </span>
                          <div className="min-w-0 flex-1 space-y-1">
                            <span
                              className={`block leading-relaxed ${
                                isStruck ? "line-through decoration-[#FFB053]/80 decoration-2" : ""
                              }`}
                            >
                              {item.text}
                            </span>
                            {item.badge && (
                              <span
                                className={`font-pixel inline-block rounded-[3px] border px-1.5 py-0.5 text-[7.5px] uppercase ${
                                  isDoneNext
                                    ? "border-[#6FD39C]/70 bg-[#13262B] text-[#6FD39C]"
                                    : item.status === "carried"
                                    ? "border-[#FFB053]/70 bg-[#3A2A12] text-[#FFB053]"
                                    : "border-[#8196F8]/70 bg-[#1B224D] text-[#A8B8FF]"
                                }`}
                              >
                                {item.badge}
                              </span>
                            )}
                          </div>
                        </li>
                      );
                    })}
                  </ul>
                  {cp.note && (
                    <p className="rounded-[4px] border border-[#2A2D55] bg-[#0E0F26] px-3 py-2 text-[11px] text-[#A6A9C8]">
                      {cp.note.split("@katowhy")[0]}
                      {cp.note.includes("@katowhy") && (
                        <>
                          <span className="font-semibold text-[#FFB053]">@katowhy</span>
                          {cp.note.split("@katowhy")[1]}
                        </>
                      )}
                    </p>
                  )}
                </div>
              </div>

              {/* Footer navigation */}
              <div className="flex flex-wrap items-center justify-between gap-3 border-t-2 border-[#2A2D55] bg-[#1B1C4B] px-6 py-3">
                <button
                  type="button"
                  onClick={() =>
                    setActiveCpModal((activeCpModal - 1 + CHECKPOINTS.length) % CHECKPOINTS.length)
                  }
                  className="pixel-btn-sec flex items-center gap-1.5 px-4 py-1.5 text-xs"
                >
                  <ArrowLeft className="h-3.5 w-3.5" />
                  {t("cp.prev")}
                </button>
                <div className="flex items-center gap-2">
                  {CHECKPOINTS.map((c, i) => (
                    <button
                      key={c.id}
                      type="button"
                      onClick={() => setActiveCpModal(i)}
                      aria-label={`Jump to ${c.label}`}
                      className={`h-2.5 rounded-[2px] border border-[#131313] transition-all ${
                        i === activeCpModal ? "w-8 bg-[#E96C2F]" : "w-2.5 bg-[#2A2D55] hover:bg-[#A6A9C8]"
                      }`}
                    />
                  ))}
                </div>
                <button
                  type="button"
                  onClick={() => setActiveCpModal((activeCpModal + 1) % CHECKPOINTS.length)}
                  className="pixel-btn-pri flex items-center gap-1.5 px-4 py-1.5 text-xs"
                >
                  {t("cp.next")}
                  <ArrowRight className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>
          </div>
        );
      })()}
    </div>
  );
}
