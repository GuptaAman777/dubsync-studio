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
  Upload,
  X,
} from "lucide-react";
import { useI18n } from "../i18n";
import { formatTimecodeMs } from "../utils/time";
import type { SampleVideoInfo, UploadProgress, UrlImportProgress } from "../api/client";
import type { Project, ProjectSummary } from "../types";
import { PixelIcon } from "./PixelIcon";
import { DemoVideoPlayer, type DemoStepId } from "./DemoVideoPlayer";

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
 "Under the hood, Auto-Dub runs the full 5-product Sarvam stack: saaras:v4 → mayura:v1 / sarvam-translate:v1 → sarvam-prism → sarvam-105b → bulbul.",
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
 "Fixed sidebar-to-footer empty gap (removed mt-12, stretching aside), matched footer background (#121428) to theme, framed PixelSelect dropdowns & refreshed all v2 README screenshots",
    ],
    next: [
      {
        text: "Keep voice, tone & pacing even more consistent across longer 2+ min multi-speaker videos",
        status: "done_in_next",
        badge: "✓ CP3 (1–4P + Auto-Fit)",
      },
      {
        text: "Add global / per-IP spend cap guard for public hosted live keys",
        status: "carried",
        badge: "→ CP3",
      },
      {
        text: "Optimise the studio properly for mobile webview (touch layout, drawers & player)",
        status: "carried",
        badge: "→ CP3",
      },
      {
        text: "Search for a lightweight model—or train one from scratch on past data—to judge voice emotion properly",
        status: "carried",
        badge: "→ CP3",
      },
      {
        text: "Record & drop in the 3 walkthrough clips for the 'Demo Video SOON' step slots",
        status: "done_in_next",
        badge: "✓ CP3 (60 fps)",
      },
      {
        text: "Add 'Use Compare Take' button to promote a winning A/B test take into export",
        status: "carried",
        badge: "→ CP3",
      },
    ],
  },
  {
    id: "cp3",
    label: "CHECKPOINT 3",
    title: "Multi-Speaker, AI Stems, Audio Integrity & Studio UI",
    subtitle: "1–4 speaker diarization & additive overlap mixing, GPU/CPU AI stems, silent-WAV & Range guards, dead-tail auto-fit fix, Saved Videos library tab & studio UI overhaul.",
    stackLabel: "6× Sarvam + MDX-Net",
    done: [
 "1–4 speaker diarization via Saaras v4 Batch API with word-overlap boundaries (fixed overlapping-word timestamp crash), 3–5s preview WAVs (HTTP 206), interactive SpeakerAssignModal & 1P–4P selector (1P solo path unchanged)",
 "Gender-grouped mayura:v1 translation (preserving exact segment order), zero-STT-rerun voice reassignment, per-segment Voice selector + S1–S4 pills & spoken-email TTS normalization",
 "Per-speaker additive overlap mixing, lossless -50 dBFS hysteresis edge-silence trim, speaker/drift-aware slot budgets & clamped >2.2× outlier auto-fit (eliminated end-of-line truncation on multi-speaker reels)",
 "Local 0-credit AI vocal/background stem separation (UVR-MDX-NET-Inst_HQ_3.onnx) with GPU/CPU ONNX Runtime support, unified top DubConfigBar toggle (inline % remix bar, GPU/CPU chip) & PipelineMap Separating animation",
 "Closed-loop AI self-trim (Sarvam 105B) + native Bulbul pace auto-fit with min_words/min_chars floor, intrinsic-first cursor (no downstream cascade), Pass-2 <90% pace guard, Pass-3 real-collision fallback & gentle 0.95–1.00 under-fill relaxation (verified live: 2.0s → 0.35s tail)",
 "Audio integrity & playback reliability: deterministic DualVideoPlayer reload (mix_qa.revision + single sync coordinator + gain-only Web Audio mute + Retry banner), ETag/If-Range HTTP 206 safety, read-only WAV validator + 1-shot stream→REST fallback, useClipPreview hook & silent/gap QA badges",
 "Transparent audio overhaul: Exact Clean Voice default (bit-exact raw Bulbul, 0 filters), Mid/Side STFT bed suppression, lookahead hold ducking & fast-path peak limiter",
 "yt-dlp URL video import (YouTube, Instagram, X, TikTok, direct MP4) with SSRF guards, live SSE progress stream & 39 Dec 2026 bulbul:v4-flash regional voices (od-IN, te-IN, kn-IN, ta-IN, ml-IN)",
 "Full softened studio UI overhaul (hairline .studio-card tokens, Figtree + JetBrains Mono tabular nums, full-viewport split timeline with playhead auto-scroll, fixed PipelineMap SVG pills, raised Settings max live cap to 1M)",
 "Saved Videos 6-card grid polish (dot status, 2-line titles, date/time stamps) + View all → dedicated library tab sorted by date & time with search, sort toggle, clear row hover highlight & whole-row click",
 "Recorded & dropped in 3 smooth 60 fps HyperFrames walkthrough clips (1280×720 H.264) for all 3 How It Works step slots with language-synced Sarvam voiceovers (12 native packs covering all 24 UI locales via fallbacks)",
 "Verified with passing DRY_RUN backend tests, strict tsc --noEmit build & Vite production build",
    ],
    next: [
      {
        text: "Add global / per-IP spend cap guard for public hosted live keys",
        status: "carried",
        badge: "→ CP4",
      },
      {
        text: "Optimise the studio properly for mobile webview (touch layout, drawers & player)",
        status: "done_in_next",
        badge: "✓ CP4 (Mobile + UI)",
      },
      {
        text: "Search for a lightweight model—or train one from scratch on past data—to judge voice emotion properly",
        status: "carried",
        badge: "→ CP4",
      },
      {
        text: "Add 'Use Compare Take' button to promote a winning A/B test take into export",
        status: "carried",
        badge: "→ CP4",
      },
    ],
    note: "(Feedback and feature ideas are always welcome via the in-app Flag Quirk tool.)",
  },
  {
    id: "cp4",
    label: "CHECKPOINT 4",
    title: "Mobile Polish, Motion Craft, Local Stem Paths & 1080p60 Demos",
    subtitle: "Full mobile/touch optimisation, cleaner Home screen, animated branding, sliding DRY/LIVE & gender controls, Checkpoints tab, Beta X-Ray polish, local stem path picker & 1080p60 demo videos.",
    current: true,
    stackLabel: "6× Sarvam + Mobile UI",
    done: [
      "Optimised mobile view across the entire studio: viewport-fit=cover, safe-area insets, 100dvh drawers & max-h-[90dvh] bottom-sheet modals, 16px mobile inputs (no iOS auto-zoom), coarse-pointer touch sizing & wider 126px Language button (Export & Beta X-Ray moved into Settings below sm:)",
      "Production-ready Home screen cleanup: removed CHECKPOINT badge, 3 tech pills & (yt-dlp) clutter; added prominent dashed drop zone with Choose video file CTA; mobile Saved Videos shows latest 2 with View all →",
      "Added configurable local AI stem paths (STEM_MODEL_DIR & STEM_GPU_LIB_DIR with RTLD_GLOBAL preload) and local-only directory browser (GET /api/fs/browse, blocked with 403 in public demo mode) plus live GPU/CPU UI updates",
      "Smoothed motion & state transitions: 1-click GPU-composited sliding DRY | LIVE switch in TopBar (no layout-shifting spinner), unified .studio-switch & .seg-switch controls, flicker-free modal/range animations & background tab polling (2s hidden / 600ms visible) with live % in tab title",
      "Redesigned DubConfigBar into a roomier 2×2 layout and integrated the 3-way sliding All | Male | Female filter directly inside the Voice & Model dropdown (skipping search auto-focus on touch devices)",
      "Refined tab bar & Checkpoints UX: full-height tab click areas, separated Rename pencil & Close X buttons (double-click to rename horizontal tabs; stacked top/bottom in sidebar), and moved Checkpoints into a dedicated responsive tab (mobile sliding switcher + desktop card deck + Prev/Next)",
      "Polished Beta X-Ray drawer: click-outside backdrop, RTL-aware slide-in, 3-column desktop KPI grid, softer Credit Ledger styling & 1-click Copy buttons for sanitized cURL and Raw QA JSON",
      "Shipped animated Playhead Scan brand logo in TopBar and animated clipPath icons on Step 1/2/3 cards (upload, mic, film)",
      "Recreated all 3 walkthrough demo videos at 1920×1080 · 60 fps (silent in-app tracks synced to 12 language MP3s + English-narrated docs/demo MP4s) with pixel-calibrated borders, live frame-0 thumbnails, ripple timing fixes & removed redundant 60 FPS badge from DemoVideoPlayer",
      "Cleaned up repo & verified release: removed unused DEV_CHANGELOG.md, V2_CHANGELOG.md, requirements-dev.txt & docs/I18N_TRANSLATION_PROMPT.md, untracked/gitignored FEEDBACK.md & .venv symlink; passed 87/87 pytest tests & clean tsc + Vite build, live on Railway",
    ],
    next: [
      {
        text: "Add global / per-IP spend cap guard for public hosted live keys",
        status: "open",
        badge: "FROM CP2",
      },
      {
        text: "Search for a lightweight model—or train one from scratch on past data—to judge voice emotion properly",
        status: "open",
        badge: "FROM CP2",
      },
      {
        text: "Add 'Use Compare Take' button to promote a winning A/B test take into export",
        status: "open",
        badge: "FROM CP2",
      },
    ],
    note: "(Feedback and feature ideas are always welcome via the in-app Flag Quirk tool.)",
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
  onOpenCheckpoints?: () => void;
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
  onOpenAllSaved,
  onOpenCheckpoints,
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
        else if (e.key === "ArrowRight") setActiveCpModal((i) => (i === null ? 0 : Math.min(CHECKPOINTS.length - 1, i + 1)));
        else if (e.key === "ArrowLeft") setActiveCpModal((i) => (i === null ? 0 : Math.max(0, i - 1)));
        return;
      }
      if (e.key === "Escape") closeStepModal();
      else if (e.key === "ArrowRight") setActiveStepModal((i) => (i === null ? 0 : Math.min(QUICK_STEPS.length - 1, i + 1)));
      else if (e.key === "ArrowLeft") setActiveStepModal((i) => (i === null ? 0 : Math.max(0, i - 1)));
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
    <div className="mx-auto max-w-5xl space-y-8 py-6">
      {/* Clean Production Hero */}
      {!project && (
        <section className="space-y-2.5 text-center">
          <h2 className="mx-auto max-w-3xl text-[28px] font-semibold leading-[1.15] tracking-[-0.025em] text-[#E4E6F2] sm:text-[36px]">
            {t("drop.heroTitle")}
          </h2>
          <p className="mx-auto max-w-xl text-[15px] leading-relaxed text-[#8E93B8]">
            {t("drop.heroTagline")}
          </p>
        </section>
      )}

      {/* Main Upload Card — unmistakable dashed drop zone */}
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
        className={`mx-auto max-w-3xl cursor-pointer rounded-2xl border-2 border-dashed p-6 text-center transition sm:p-12 ${
          dragging
            ? "border-[#E96C2F] bg-[#E96C2F]/[0.10] shadow-[0_0_40px_-8px_rgba(233,108,47,0.45)]"
            : "border-[#8196F8]/40 bg-[#16182D]/90 hover:border-[#E96C2F]/70 hover:bg-[#191C36]"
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
        <div
          className={`mx-auto mb-5 flex h-14 w-14 items-center justify-center rounded-2xl border transition ${
            dragging
              ? "scale-105 border-[#E96C2F] bg-[#E96C2F]/25 text-[#FFB053]"
              : "border-[#E96C2F]/35 bg-[#E96C2F]/[0.14] text-[#FFB053]"
          }`}
        >
          {uploading ? (
            <Loader2 className="h-7 w-7 animate-spin text-[#FFB053]" />
          ) : (
            <Upload className="h-7 w-7" />
          )}
        </div>
        {project && (
          <div className="font-mono-num mb-2 text-[11px] uppercase text-[#FFB053]">
            {t("drop.readyToDub")}
          </div>
        )}
        <h3 className="text-[22px] font-semibold leading-[1.2] tracking-[-0.02em] text-[#E4E6F2] sm:text-[24px]">
          {project
            ? project.title
            : dragging
            ? "Release to upload your video"
            : t("drop.title")}
        </h3>
        <p className="mx-auto mt-2 max-w-md text-sm text-[#8E93B8]">
          {t("drop.subtitle")}
        </p>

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
                    <Loader2 className="h-3.5 w-3.5 animate-spin text-[#FFB053]" />
                  ) : (
                    <Film className="h-3.5 w-3.5 text-[#FFB053]" />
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
                  className="inline-flex h-10 w-10 items-center justify-center rounded-lg border border-white/[0.09] bg-[#101223] text-[#8E93B8] transition hover:border-white/[0.18] hover:text-[#E4E6F2]"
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
            className="mx-auto mt-5 w-full max-w-md space-y-2 rounded-lg border border-[#E96C2F] bg-[#101223] p-3.5 text-left"
          >
            <div className="flex items-center justify-between gap-2 text-xs">
              <span className="truncate font-semibold text-[#E4E6F2]">
                {uploadProgress.finalizing ? t("drop.probingVideo") : uploadProgress.fileName}
              </span>
              <span className="font-mono-num shrink-0 text-[11px] tabular-nums text-[#FFB053]">
                {uploadProgress.finalizing ? "100%" : `${uploadProgress.pct}%`}
              </span>
            </div>
            <div
              role="progressbar"
              aria-label="Video upload progress"
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={uploadProgress.pct}
              className="h-3 w-full overflow-hidden rounded-md border border-white/[0.09] bg-[#1C1F38]"
            >
              <div
                className="h-full bg-gradient-to-r from-[#E96C2F] to-[#FFB053] transition-[width] duration-150"
                style={{ width: `${Math.max(uploadProgress.pct, 2)}%` }}
              />
            </div>
            <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 font-mono text-[11px] tabular-nums text-[#8E93B8]">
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
          <div className="mt-4 inline-flex flex-wrap items-center justify-center gap-2 rounded-full border border-white/[0.09] bg-[#101223] px-3.5 py-1 text-[11px] text-[#8E93B8]">
            {limits.max_upload_mb > 0 && (
              <span>{t("drop.maxSize", { mb: limits.max_upload_mb })}</span>
            )}
            {limits.max_upload_mb > 0 && limits.max_video_duration_sec > 0 && (
              <span className="text-white/20">·</span>
            )}
            {limits.max_video_duration_sec > 0 && (
              <span>{t("drop.maxDur", { sec: limits.max_video_duration_sec })}</span>
            )}
            {(limits.max_upload_mb > 0 || limits.max_video_duration_sec > 0) && (sessionWipeOnClose || limits.session_ttl_hours > 0) && (
              <span className="text-white/20">·</span>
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

        {project && (
          <div className="mt-5 inline-flex items-center gap-3 rounded-full border border-white/[0.10] bg-[#101223] px-4 py-1.5 text-xs font-medium text-[#E4E6F2]">
            <Film className="h-3.5 w-3.5 text-[#8196F8]" />
            <span className="font-mono-num font-semibold">
              {formatTimecodeMs(project.duration_ms, true)}
            </span>
            <span className="text-[#8E93B8]">•</span>
            <span>
              {project.width}×{project.height}
            </span>
            <span className="text-[#8E93B8]">•</span>
            <span>{project.audio_sample_rate} Hz</span>
          </div>
        )}
      </div>

      {!project && !uploading && onImportUrl && (
        <form
          onSubmit={handleUrlSubmit}
          noValidate
          className="studio-card mx-auto w-full max-w-3xl space-y-2.5 px-4 py-3.5 sm:px-5"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <label
              htmlFor="dubsync-import-url"
              className="font-mono-num flex items-center gap-1.5 text-[11px] uppercase text-[#8196F8]"
            >
              <Link2 className="h-3.5 w-3.5 text-[#FFB053]" />
              {t("drop.urlHeading")}
            </label>
            <span className="text-xs text-[#8E93B8]">
              YouTube · Instagram · X · TikTok · Direct MP4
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
              className="pixel-select flex-1 bg-[#101223] px-3 py-2 text-xs text-[#E4E6F2] placeholder:text-[#8E93B8] disabled:opacity-60"
            />
            <button
              type="submit"
              disabled={importingUrl || !importUrl.trim()}
              className="studio-btn studio-btn-ghost inline-flex shrink-0 items-center justify-center gap-2 whitespace-nowrap px-4 py-2 text-xs font-semibold disabled:opacity-50"
            >
              {importingUrl ? (
                <>
                  <Loader2 className="h-3.5 w-3.5 animate-spin text-[#FFB053]" />
                  <span>{t("drop.urlImporting")}</span>
                </>
              ) : (
                <>
                  <Link2 className="h-3.5 w-3.5 text-[#FFB053]" />
                  <span>{t("drop.urlImportBtn")}</span>
                </>
              )}
            </button>
          </div>
          {importingUrl && urlProgress && (
            <div className="space-y-2 rounded-lg border border-[#E96C2F] bg-[#101223] p-3 text-left">
              <div className="flex items-center justify-between gap-2 text-xs">
                <span className="flex min-w-0 items-center gap-2 font-semibold text-[#E4E6F2]">
                  <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-[#FFB053]" />
                  <span className="truncate">{urlProgress.label}</span>
                </span>
                <span className="font-mono-num shrink-0 text-[11px] tabular-nums text-[#FFB053]">
                  {Math.max(0, Math.min(100, Math.round(urlProgress.pct)))}%
                </span>
              </div>
              <div
                role="progressbar"
                aria-label="URL video import progress"
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={Math.round(urlProgress.pct)}
                className="h-3 w-full overflow-hidden rounded-md border border-white/[0.09] bg-[#1C1F38]"
              >
                <div
                  className="h-full bg-gradient-to-r from-[#E96C2F] to-[#FFB053] transition-[width] duration-150"
                  style={{ width: `${Math.max(urlProgress.pct, 3)}%` }}
                />
              </div>
              <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 font-mono text-[11px] tabular-nums text-[#8E93B8]">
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
            <div role="alert" className="rounded-lg border border-[#FF8A80] bg-[#FF8A80]/10 px-2.5 py-1.5 text-[11px] text-[#FF8A80]">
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
                <span className="font-mono-num flex items-center gap-1.5 text-[11px] uppercase text-[#6FD39C]">
                  <Scissors className="h-3.5 w-3.5" />
                  {t("drop.trimTitle")}
                </span>
                <span className="font-mono text-[11px] tabular-nums text-[#8E93B8]">
                  {formatTimecodeMs(Math.max(0, trimEndSec - trimStartSec) * 1000, true)} / {formatTimecodeMs(project.duration_ms, true)}
                </span>
              </div>
              {trimError && (
                <div className="rounded-lg border border-[#FF8A80] bg-[#FF8A80]/10 px-2.5 py-1 text-[11px] text-[#FF8A80]">
                  {trimError}
                </div>
              )}
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-[1fr_1fr_auto] sm:items-end">
                <label className="flex flex-col gap-1 text-[11px] text-[#8E93B8]">
                  {t("drop.trimStart")}
                  <input
                    type="number"
                    min={0}
                    max={Math.max(0, project.duration_ms / 1000 - 0.3)}
                    step={0.1}
                    value={trimStartSec}
                    onChange={(e) => setTrimStartSec(Number(e.target.value))}
                    className="pixel-select px-2.5 py-1.5 font-mono text-xs text-[#E4E6F2]"
                  />
                </label>
                <label className="flex flex-col gap-1 text-[11px] text-[#8E93B8]">
                  {t("drop.trimEnd")}
                  <input
                    type="number"
                    min={0.3}
                    max={project.duration_ms / 1000}
                    step={0.1}
                    value={trimEndSec}
                    onChange={(e) => setTrimEndSec(Number(e.target.value))}
                    className="pixel-select px-2.5 py-1.5 font-mono text-xs text-[#E4E6F2]"
                  />
                </label>
                <button
                  type="button"
                  disabled={trimming || (trimStartSec <= 0.05 && trimEndSec >= project.duration_ms / 1000 - 0.05)}
                  onClick={handleApplyTrim}
                  className="studio-btn studio-btn-ghost col-span-2 flex items-center justify-center gap-1.5 px-4 py-1.5 text-xs disabled:opacity-45 sm:col-span-1"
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
              className="studio-btn studio-btn-primary flex items-center gap-2 px-7 py-3 text-sm"
            >
              {t("drop.autoDubBtn", { model: activeTtsModel })}
              <ArrowRight className="h-4 w-4" />
            </button>
          </div>
        </div>
      )}

      {project?.status === "error" && (
        <div className="rounded-lg border border-[#FF8A80] bg-[#FF8A80]/10 p-4 text-sm text-[#FF8A80]">
          <strong>{t("drop.pipelineError")}</strong> {project.error_message || "Unknown failure"}
        </div>
      )}

      {/* Saved Videos Library */}
      {!project && savedProjects.length > 0 && onOpenProject && (
        <section className="space-y-4">
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-2.5">
              <h3 className="text-lg font-semibold tracking-[-0.015em] text-[#E4E6F2]">
                {t("drop.savedVideos")}
              </h3>
              <span className="font-mono-num rounded-md bg-white/[0.06] px-2 py-0.5 text-[11px] font-medium text-[#B8BCD4]">
                {savedProjects.length}
              </span>
            </div>
            {savedProjects.length > 2 && onOpenAllSaved && (
              <button
                type="button"
                onClick={onOpenAllSaved}
                aria-label={`View all ${savedProjects.length} saved videos`}
                title="Open all saved videos in a new tab"
                className={`group h-8 items-center gap-1.5 rounded-lg border border-white/[0.09] bg-[#16182D] px-3 text-xs font-medium text-[#B8BCD4] transition hover:border-white/[0.16] hover:bg-[#1C1F38] hover:text-[#E4E6F2] ${
                  savedProjects.length > 6 ? "inline-flex" : "inline-flex sm:hidden"
                }`}
              >
                <span>{t("drop.viewAll")}</span>
                <ArrowRight className="h-3.5 w-3.5 text-[#FFB053] transition-transform group-hover:translate-x-0.5" />
              </button>
            )}
          </div>
          <div className="grid gap-3.5 sm:grid-cols-2 lg:grid-cols-3">
            {savedProjects.slice(0, 6).map((p, idx) => {
              const dt = new Date(p.created_at);
              const shortDate = Number.isFinite(dt.getTime())
                ? dt.toLocaleString(undefined, {
                    month: "short",
                    day: "numeric",
                    hour: "numeric",
                    minute: "2-digit",
                  })
                : "";
              const statusMeta =
                p.status === "completed"
                  ? { dot: "bg-[#6FD39C]", text: "text-[#6FD39C]", label: "Completed" }
                  : p.status === "processing"
                  ? { dot: "bg-[#E96C2F]", text: "text-[#FFB053]", label: "Processing" }
                  : p.status === "awaiting_voices"
                  ? { dot: "bg-[#FFB053]", text: "text-[#FFB053]", label: "Awaiting voices" }
                  : p.status === "error"
                  ? { dot: "bg-[#FF8A80]", text: "text-[#FF8A80]", label: "Error" }
                  : { dot: "bg-[#8196F8]", text: "text-[#B8BCD4]", label: "Uploaded" };

              return (
                <div
                  key={p.id}
                  className={`group relative flex-col rounded-xl border border-white/[0.09] bg-[#16182D] p-4 text-left transition hover:border-white/[0.16] hover:bg-[#1C1F38] ${
                    idx >= 2 ? "hidden sm:flex" : "flex"
                  }`}
                >
                  <div className="mb-3 flex items-center justify-between gap-2">
                    <div className="flex min-w-0 items-center gap-2">
                      <span className="font-mono-num shrink-0 rounded bg-white/[0.06] px-1.5 py-0.5 text-[11px] font-medium uppercase tracking-wide text-[#8196F8]">
                        {p.target_language}
                      </span>
                      <span className={`inline-flex items-center gap-1.5 truncate text-[11px] font-medium ${statusMeta.text}`}>
                        <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${statusMeta.dot}`} />
                        {statusMeta.label}
                      </span>
                    </div>
                    {onDeleteProject && (
                      <button
                        type="button"
                        onClick={() => onDeleteProject(p.id)}
                        title={t("drop.deleteTitle")}
                        aria-label={`Delete ${p.title}`}
                        className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-transparent text-[#8E93B8] opacity-70 transition hover:border-[#FF8A80]/30 hover:bg-[#FF8A80]/10 hover:text-[#FF8A80] hover:opacity-100"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    )}
                  </div>

                  <button
                    type="button"
                    onClick={() => onOpenProject(p.id)}
                    className="flex flex-1 flex-col rounded text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#8196F8]"
                  >
                    <h4 className="mb-4 line-clamp-2 min-h-[2.75rem] text-[14px] font-semibold leading-[1.4] text-[#E4E6F2] group-hover:text-white">
                      {p.title}
                    </h4>
                    <div className="mt-auto flex items-center justify-between gap-2 border-t border-white/[0.06] pt-2.5 text-[11px]">
                      <div className="font-mono-num flex min-w-0 items-center gap-1.5 truncate text-[#8E93B8]">
                        <span className="text-[#B8BCD4]">{formatTimecodeMs(p.duration_ms, true)}</span>
                        {shortDate && (
                          <>
                            <span className="text-white/20">·</span>
                            <span className="truncate">{shortDate}</span>
                          </>
                        )}
                      </div>
                      <span className="inline-flex shrink-0 items-center gap-1 text-[11px] font-medium text-[#FFB053]">
                        Open
                        <ArrowRight className="h-3 w-3 transition-transform group-hover:translate-x-0.5" />
                      </span>
                    </div>
                  </button>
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
            <h3 className="text-xl font-semibold tracking-[-0.02em] text-[#E4E6F2]">
              {t("drop.howItWorks")}
            </h3>
            <p className="text-sm text-[#8E93B8]">{t("drop.howItWorksSub")}</p>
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
                className="studio-card group flex flex-col gap-3 p-5 text-left transition-[border-color,background-color,box-shadow] duration-150 hover:border-[#FFB053] hover:bg-[#191C36]"
              >
                <div className="flex w-full items-center justify-between gap-2">
                  <div className="flex items-center gap-3">
                    <div
                      className="flex h-11 w-11 shrink-0 items-center justify-center rounded-lg border border-white/[0.10] transition-transform duration-150 group-hover:scale-105"
                      style={{ backgroundColor: step.bg }}
                    >
                      <PixelIcon kind={step.icon} animated className="h-6 w-6" />
                    </div>
                    <span className="font-mono-num text-[13px] text-[#E96C2F]">{step.no}</span>
                  </div>
                  <ArrowRight className="h-4 w-4 shrink-0 text-[#8E93B8] transition-transform duration-150 group-hover:translate-x-0.5 group-hover:text-[#FFB053]" />
                </div>
                <h4 className="text-[17px] font-semibold text-[#E4E6F2]">{title}</h4>
                <p className="flex-1 text-[13px] leading-relaxed text-[#8E93B8]">{desc}</p>
                <span className="font-mono-num mt-1 text-[11px] uppercase text-[#FFB053] transition-colors group-hover:text-[#FFD099]">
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
            className={`fixed inset-0 z-50 flex items-center justify-center bg-[#0B0D1C]/92 p-4 ${
              closingStepModal ? "step-backdrop-out" : "step-backdrop-in"
            }`}
          >
            <div
              className={`studio-card border-white/[0.10] shadow-2xl shadow-black/60 flex max-h-[88vh] w-full max-w-5xl flex-col overflow-hidden ${
                closingStepModal ? "step-scale-out" : "step-scale-in"
              }`}
            >
              {/* Header */}
              <div className="flex items-center justify-between gap-4 border-b border-white/[0.09] bg-[#121428] px-6 py-4">
                <div className="flex min-w-0 items-center gap-3.5">
                  <div
                    className="flex h-11 w-11 shrink-0 items-center justify-center rounded-lg border border-white/[0.10]"
                    style={{ backgroundColor: step.bg }}
                  >
                    <PixelIcon kind={step.icon} className="h-6 w-6" />
                  </div>
                  <div className="min-w-0">
                    <div className="font-mono-num text-[11px] uppercase text-[#FFB053]">
                      {step.no} OF 03 · HOW IT WORKS
                    </div>
                    <h3 className="truncate text-lg font-bold text-[#E4E6F2]">{step.title}</h3>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={closeStepModal}
                  aria-label="Close guide"
                  className="rounded-lg border border-white/[0.09] bg-[#101223] p-1.5 text-[#8E93B8] transition hover:border-white/[0.10] hover:text-[#E4E6F2]"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>

              {/* Body: Detailed Indian English Guide (left) + Demo Video SOON Slot (right) */}
              <div className="grid flex-1 gap-6 overflow-y-auto p-6 lg:grid-cols-[minmax(0,1.25fr)_minmax(0,0.9fr)]">
                {/* Left Column — Detailed Guide */}
                <div className="space-y-4">
                  <p className="rounded-lg border border-white/[0.09] bg-[#101223] p-3.5 text-sm leading-relaxed text-[#E4E6F2]">
                    {step.intro}
                  </p>

                  <div className="space-y-3">
                    {step.highlights.map((item) => (
                      <div
                        key={item.heading}
                        className="rounded-lg border border-white/[0.09] bg-[#101223]/70 p-3.5"
                      >
                        <div className="flex items-center gap-2 text-sm font-semibold text-[#E4E6F2]">
                          <span
                            className="inline-block h-2 w-2 shrink-0 rounded-full"
                            style={{ backgroundColor: step.accent }}
                          />
                          {item.heading}
                        </div>
                        <p className="mt-1.5 text-xs leading-relaxed text-[#8E93B8]">{item.body}</p>
                      </div>
                    ))}
                  </div>

                  <div className="rounded-lg border border-[#6FD39C]/25 bg-[#6FD39C]/[0.07] p-3.5">
                    <div className="font-mono-num mb-2 text-[11px] uppercase text-[#6FD39C]">
                      Quick tips to keep in mind
                    </div>
                    <ul className="space-y-1.5 text-xs leading-relaxed text-[#E4E6F2]/90">
                      {step.tips.map((tip) => (
                        <li key={tip} className="flex items-start gap-2">
                          <span className="mt-1.5 inline-block h-1.5 w-1.5 shrink-0 rounded-full bg-[#6FD39C]" />
                          <span>{tip}</span>
                        </li>
                      ))}
                    </ul>
                  </div>
                </div>

                {/* Right Column — Reserved Demo Video Slot */}
                <div className="flex flex-col gap-3 lg:sticky lg:top-0 lg:self-start">
                  <div className="font-mono-num text-[11px] uppercase text-[#8E93B8]">
                    Walkthrough Clip · {step.no}
                  </div>
                  {step.demoStepId ? (
                    <DemoVideoPlayer stepId={step.demoStepId} title={step.title} />
                  ) : step.demoVideoUrl ? (
                    <div className="overflow-hidden rounded-lg border border-white/[0.10] bg-[#101223]">
                      <video
                        src={step.demoVideoUrl}
                        controls
                        className="aspect-video w-full bg-[#101223]"
                      />
                    </div>
                  ) : (
                    <div className="flex aspect-video w-full flex-col items-center justify-center gap-3 rounded-lg border border-dashed border-white/[0.09] bg-[#101223] p-6 text-center">
                      <div className="flex h-12 w-12 items-center justify-center rounded-lg border border-white/[0.09] bg-[#1C1F38] text-[#FFB053]">
                        <Clapperboard className="h-6 w-6" />
                      </div>
                      <div className="font-mono-num text-sm uppercase tracking-wide text-[#E4E6F2]">
                        {t("drop.demoSoon")}
                      </div>
                      <p className="max-w-xs text-xs leading-relaxed text-[#8E93B8]">
                        A short clip showing <strong className="text-[#E4E6F2]">{step.title}</strong>{" "}
                        in action will appear right here soon.
                      </p>
                    </div>
                  )}
                </div>
              </div>

              {/* Footer Step Navigation */}
              <div className="grid grid-cols-[1fr_auto_1fr] items-center gap-3 border-t border-white/[0.08] bg-[#121428] px-6 py-3">
                <div className="justify-self-start">
                  {activeStepModal > 0 && (
                    <button
                      type="button"
                      onClick={() => setActiveStepModal(Math.max(0, activeStepModal - 1))}
                      className="studio-btn studio-btn-ghost h-8 px-3.5 text-xs"
                    >
                      <ArrowLeft className="h-3.5 w-3.5" />
                      Prev step
                    </button>
                  )}
                </div>
                <div className="flex items-center gap-2 justify-self-center">
                  {QUICK_STEPS.map((s, i) => (
                    <button
                      key={s.no}
                      type="button"
                      onClick={() => setActiveStepModal(i)}
                      aria-label={`Jump to ${s.no}`}
                      className={`h-2 rounded-full transition-[width,background-color] duration-200 ease-out ${
                        i === activeStepModal ? "w-7 bg-[#E96C2F]/90" : "w-2 bg-white/[0.14] hover:bg-white/[0.28]"
                      }`}
                    />
                  ))}
                </div>
                <div className="justify-self-end">
                  {activeStepModal === QUICK_STEPS.length - 1 ? (
                    <button
                      type="button"
                      onClick={closeStepModal}
                      className="studio-btn studio-btn-secondary h-8 px-3.5 text-xs"
                    >
                      Close
                      <X className="h-3.5 w-3.5" />
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setActiveStepModal(Math.min(QUICK_STEPS.length - 1, activeStepModal + 1))}
                      className="studio-btn studio-btn-primary h-8 px-3.5 text-xs"
                    >
                      {t("drop.nextStep")}
                      <ArrowRight className="h-3.5 w-3.5" />
                    </button>
                  )}
                </div>
              </div>
            </div>
          </div>
        );
      })()}

      {/* Compact Checkpoints teaser on Home — opens full Checkpoints in a new tab */}
      {!project && onOpenCheckpoints && (() => {
        const currentCp = CHECKPOINTS.find((c) => c.current) || CHECKPOINTS[CHECKPOINTS.length - 1];
        return (
          <div className="flex flex-col items-stretch justify-between gap-3 rounded-xl border border-white/[0.08] bg-[#16182D] px-4 py-3.5 sm:flex-row sm:items-center sm:py-3">
            <div className="flex min-w-0 items-center gap-2.5">
              <span className="h-2 w-2 shrink-0 rounded-full bg-[#E96C2F]" />
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2 text-xs font-semibold text-[#E4E6F2]">
                  <span>{currentCp.id === "cp4" ? t("cp.cp4Label") : currentCp.label}</span>
                  <span className="font-mono-num rounded bg-white/[0.06] px-1.5 py-0.5 text-[11px] font-medium text-[#FFB053]">
                    {t("cp.milestonesCount", { count: CHECKPOINTS.length })}
                  </span>
                </div>
                <p className="truncate text-xs text-[#8E93B8]">
                  {currentCp.id === "cp4" ? t("cp.cp4Title") : currentCp.title}
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={onOpenCheckpoints}
              className="group studio-btn studio-btn-secondary h-10 w-full shrink-0 px-3.5 text-xs font-semibold sm:h-9 sm:w-auto"
            >
              <span>{t("cp.viewAll")}</span>
              <ArrowRight className="h-3.5 w-3.5 text-[#FFB053] transition-transform group-hover:translate-x-0.5" />
            </button>
          </div>
        );
      })()}

      {/* Build Checkpoints removed from landing screen; rendered inside dedicated CheckpointsTabView */}
      {false && !project && (
        <section className="space-y-4">
          <div className="flex flex-wrap items-end justify-between gap-2">
            <div>
              <h3 className="text-lg font-semibold tracking-[-0.015em] text-[#E4E6F2]">
                {t("cp.heading")}
              </h3>
              <p className="mt-0.5 text-sm text-[#8E93B8]">
                {t("cp.subtitle")}
              </p>
            </div>
            <span className="font-mono-num rounded-md bg-white/[0.06] px-2.5 py-1 text-[11px] font-medium text-[#B8BCD4]">
              {CHECKPOINTS.length} milestones
            </span>
          </div>

          <div className="grid gap-3.5 sm:grid-cols-2 lg:grid-cols-4">
            {CHECKPOINTS.map((cp, idx) => {
              const total = cp.done.length + cp.next.length;
              const pct = Math.round((cp.done.length / Math.max(1, total)) * 100);
              const carriedCount = cp.next.filter((n) => n.status === "carried").length;
              const openCount = cp.next.filter((n) => n.status === "open").length;
              const cpLabel =
                cp.id === "cp1"
                  ? t("cp.cp1Label")
                  : cp.id === "cp2"
                  ? t("cp.cp2Label")
                  : cp.id === "cp3"
                  ? t("cp.cp3Label")
                  : t("cp.cp4Label");
              const cpTitle =
                cp.id === "cp1"
                  ? t("cp.cp1Title")
                  : cp.id === "cp2"
                  ? t("cp.cp2Title")
                  : cp.id === "cp3"
                  ? t("cp.cp3Title")
                  : t("cp.cp4Title");
              const cpSubtitle =
                cp.id === "cp1"
                  ? t("cp.cp1Subtitle")
                  : cp.id === "cp2"
                  ? t("cp.cp2Subtitle")
                  : cp.id === "cp3"
                  ? t("cp.cp3Subtitle")
                  : t("cp.cp4Subtitle");
              const nextCpBadge =
                cp.id === "cp1" ? "CP2" : cp.id === "cp2" ? "CP3" : "CP4";
              const statusSummary = [
                `${cp.done.length} shipped`,
                carriedCount > 0 ? `${carriedCount} → ${nextCpBadge}` : null,
                openCount > 0 ? `${openCount} next` : null,
              ]
                .filter(Boolean)
                .join(" · ");

              return (
                <button
                  key={cp.id}
                  type="button"
                  onClick={() => openCpModal(idx)}
                  className={`group flex h-full flex-col rounded-xl border p-5 text-left transition-colors duration-150 ${
                    cp.current
                      ? "border-[#E96C2F]/45 bg-[#1D1A32] hover:border-[#E96C2F]/65 hover:bg-[#231F3C]"
                      : "border-white/[0.09] bg-[#16182D] hover:border-white/[0.18] hover:bg-[#1C1F38]"
                  }`}
                >
                  <div className="mb-3 flex w-full items-center justify-between gap-2">
                    <div className="flex min-w-0 items-center gap-2">
                      <span
                        className={`text-[11px] font-semibold uppercase tracking-[0.08em] ${
                          cp.current ? "text-[#FFB053]" : "text-[#8E93B8]"
                        }`}
                      >
                        {cpLabel.replace("CHECKPOINT ", "CP")}
                      </span>
                      {cp.current && (
                        <span className="inline-flex items-center gap-1 rounded-full bg-[#E96C2F]/20 px-2 py-0.5 text-[11px] font-semibold leading-none text-[#FFB053]">
                          <span className="h-1.5 w-1.5 rounded-full bg-[#E96C2F]" />
                          Current
                        </span>
                      )}
                    </div>
                    <span className="font-mono-num shrink-0 rounded bg-white/[0.06] px-2 py-0.5 text-[11px] font-medium text-[#8196F8]">
                      {cp.stackLabel}
                    </span>
                  </div>

                  <div className="flex-1">
                    <h4 className="text-[15px] font-semibold leading-[1.35] text-[#E4E6F2] group-hover:text-white">
                      {cpTitle}
                    </h4>
                    <p className="mt-2 line-clamp-3 text-[13px] leading-relaxed text-[#8E92B5]">
                      {cpSubtitle}
                    </p>
                  </div>

                  <div className="mt-5 w-full space-y-2.5 border-t border-white/[0.06] pt-3">
                    <div className="h-1.5 w-full overflow-hidden rounded-full bg-white/[0.08]">
                      <div
                        className={`h-full rounded-full ${
                          cp.current
                            ? "bg-gradient-to-r from-[#E96C2F] to-[#FFB053]"
                            : "bg-[#6FD39C]"
                        }`}
                        style={{ width: `${pct}%` }}
                      />
                    </div>
                    <div className="flex items-center justify-between gap-2 text-[11px]">
                      <span className="font-mono-num text-[#B8BCD4]">
                        {statusSummary}
                      </span>
                      <span className="inline-flex shrink-0 items-center gap-1 font-medium text-[#FFB053]">
                        Details
                        <ArrowRight className="h-3 w-3 transition-transform group-hover:translate-x-0.5" />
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
        const cpLabel =
          cp.id === "cp1"
            ? t("cp.cp1Label")
            : cp.id === "cp2"
            ? t("cp.cp2Label")
            : cp.id === "cp3"
            ? t("cp.cp3Label")
            : t("cp.cp4Label");
        const cpTitle =
          cp.id === "cp1"
            ? t("cp.cp1Title")
            : cp.id === "cp2"
            ? t("cp.cp2Title")
            : cp.id === "cp3"
            ? t("cp.cp3Title")
            : t("cp.cp4Title");
        const cpSubtitle =
          cp.id === "cp1"
            ? t("cp.cp1Subtitle")
            : cp.id === "cp2"
            ? t("cp.cp2Subtitle")
            : cp.id === "cp3"
            ? t("cp.cp3Subtitle")
            : t("cp.cp4Subtitle");
        return (
          <div
            role="dialog"
            aria-modal="true"
            aria-label={`${cpLabel}: ${cpTitle}`}
            onMouseDown={(e) => {
              if (e.target === e.currentTarget) closeCpModal();
            }}
            className={`fixed inset-0 z-50 flex items-center justify-center bg-[#0B0D1C]/92 p-4 ${
              closingCpModal ? "step-backdrop-out" : "step-backdrop-in"
            }`}
          >
            <div
              className={`studio-card border-white/[0.10] shadow-2xl shadow-black/60 flex max-h-[88vh] w-full max-w-5xl flex-col overflow-hidden ${
                closingCpModal ? "step-scale-out" : "step-scale-in"
              }`}
            >
              {/* Header */}
              <div className="flex items-center justify-between gap-4 border-b border-white/[0.08] bg-[#121428] px-6 py-4">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-[11px] font-semibold uppercase tracking-[0.08em] text-[#FFB053]/90">
                      {t("cp.buildTracker", { label: cpLabel })}
                    </span>
                    {cp.current && (
                      <span className="rounded-md bg-[#E96C2F]/15 px-1.5 py-0.5 text-[11px] font-semibold uppercase tracking-wide text-[#FFB053]">
                        {t("cp.current")}
                      </span>
                    )}
                    <span className="font-mono-num rounded-md bg-[#8196F8]/10 px-1.5 py-0.5 text-[11px] font-medium uppercase text-[#8196F8]">
                      {cp.stackLabel}
                    </span>
                  </div>
                  <h3 className="mt-1 truncate text-lg font-semibold text-[#E4E6F2]">{cpTitle}</h3>
                  <p className="mt-0.5 text-xs text-[#8E93B8]">{cpSubtitle}</p>
                </div>
                <button
                  type="button"
                  onClick={closeCpModal}
                  aria-label="Close checkpoint"
                  className="studio-btn studio-btn-ghost h-8 w-8 shrink-0 p-0"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>

              {/* Progress bar: borderless */}
              <div className="flex items-center gap-3 border-b border-white/[0.07] bg-[#16182D] px-6 py-2.5">
                <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-white/[0.07]">
                  <div
                    className={`h-full rounded-full transition-[width] duration-300 ${cp.current ? "bg-[#E96C2F]/85" : "bg-[#6FD39C]/85"}`}
                    style={{ width: `${pct}%` }}
                  />
                </div>
                <span className="font-mono-num shrink-0 text-[11px] text-[#8E93B8]">
                  {t("cp.doneRatio", { done: cp.done.length, total })}
                </span>
              </div>

              {/* Body: borderless soft-tinted checklist rows */}
              <div className="grid flex-1 gap-6 overflow-y-auto p-6 md:grid-cols-2">
                {/* Shipped */}
                <div className="space-y-2.5">
                  <div className="text-[11px] font-semibold uppercase tracking-[0.08em] text-[#6FD39C]/85">
                    {t("cp.addedIn", { label: cpLabel })}
                  </div>
                  <ul className="space-y-1.5">
                    {cp.done.map((item) => (
                      <li
                        key={item}
                        className="flex items-start gap-2.5 rounded-lg bg-white/[0.025] px-3 py-2.5 text-[13px] text-[#B8BCD4]"
                      >
                        <span className="mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded bg-[#6FD39C]/20 text-[11px] font-bold text-[#6FD39C]">
                          ✓
                        </span>
                        <span className="leading-relaxed">{item}</span>
                      </li>
                    ))}
                  </ul>
                </div>

                {/* Next to Build / Carried Over */}
                <div className="space-y-2.5">
                  <div className="text-[11px] font-semibold uppercase tracking-[0.08em] text-[#FFB053]/85">
                    {cp.current ? t("cp.nextHeadingCurrent") : t("cp.nextHeadingPast")}
                  </div>
                  <ul className="space-y-1.5">
                    {cp.next.map((item) => {
                      const isStruck = item.status === "carried" || item.status === "done_in_next";
                      const isDoneNext = item.status === "done_in_next";
                      return (
                        <li
                          key={item.text}
                          className={`flex items-start gap-2.5 rounded-lg px-3 py-2.5 text-[13px] ${
                            isDoneNext
                              ? "bg-[#6FD39C]/[0.06] text-[#9CA0BE]"
                              : isStruck
                              ? "bg-white/[0.015] text-[#8E93B8]"
                              : "bg-white/[0.025] text-[#9CA0BE]"
                          }`}
                        >
                          <span
                            className={`mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded text-[11px] font-bold ${
                              isDoneNext
                                ? "bg-[#6FD39C]/20 text-[#6FD39C]"
                                : isStruck
                                ? "bg-[#FFB053]/15 text-[#FFB053]"
                                : "border border-white/[0.14] bg-transparent"
                            }`}
                          >
                            {isDoneNext ? "✓" : isStruck ? "→" : ""}
                          </span>
                          <div className="min-w-0 flex-1 space-y-1">
                            <span
                              className={`block leading-relaxed ${
                                isStruck ? "line-through decoration-[#FFB053]/60" : ""
                              }`}
                            >
                              {item.text}
                            </span>
                            {item.badge && (
                              <span
                                className={`font-mono-num inline-block rounded px-1.5 py-0.5 text-[11px] uppercase ${
                                  isDoneNext
                                    ? "bg-[#6FD39C]/10 text-[#6FD39C]"
                                    : item.status === "carried"
                                    ? "bg-[#FFB053]/10 text-[#FFB053]"
                                    : "bg-[#8196F8]/10 text-[#8196F8]"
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
                    <p className="rounded-lg bg-white/[0.025] px-3 py-2 text-[11px] text-[#8E93B8]">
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
              <div className="grid grid-cols-[1fr_auto_1fr] items-center gap-3 border-t border-white/[0.08] bg-[#121428] px-6 py-3">
                <div className="justify-self-start">
                  {activeCpModal > 0 && (
                    <button
                      type="button"
                      onClick={() => setActiveCpModal(Math.max(0, activeCpModal - 1))}
                      className="studio-btn studio-btn-ghost h-8 px-3.5 text-xs"
                    >
                      <ArrowLeft className="h-3.5 w-3.5" />
                      {t("cp.prev")}
                    </button>
                  )}
                </div>
                <div className="flex items-center gap-2 justify-self-center">
                  {CHECKPOINTS.map((c, i) => (
                    <button
                      key={c.id}
                      type="button"
                      onClick={() => setActiveCpModal(i)}
                      aria-label={`Jump to ${c.label}`}
                      className={`h-2 rounded-full transition-[width,background-color] duration-200 ease-out ${
                        i === activeCpModal ? "w-7 bg-[#E96C2F]/90" : "w-2 bg-white/[0.14] hover:bg-white/[0.28]"
                      }`}
                    />
                  ))}
                </div>
                <div className="justify-self-end">
                  {activeCpModal === CHECKPOINTS.length - 1 ? (
                    <button
                      type="button"
                      onClick={closeCpModal}
                      className="studio-btn studio-btn-secondary h-8 px-3.5 text-xs"
                    >
                      Close
                      <X className="h-3.5 w-3.5" />
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setActiveCpModal(Math.min(CHECKPOINTS.length - 1, activeCpModal + 1))}
                      className="studio-btn studio-btn-primary h-8 px-3.5 text-xs"
                    >
                      {t("cp.next")}
                      <ArrowRight className="h-3.5 w-3.5" />
                    </button>
                  )}
                </div>
              </div>
            </div>
          </div>
        );
      })()}
    </div>
  );
}

/** Dedicated responsive tab view displaying build checkpoints and inline release notes (PC & mobile). */
export function CheckpointsTabView() {
  const { t } = useI18n();
  const defaultIdx = Math.max(0, CHECKPOINTS.findIndex((c) => c.current));
  const [selectedIdx, setSelectedIdx] = useState<number>(defaultIdx);

  const cp = CHECKPOINTS[selectedIdx] ?? CHECKPOINTS[0];
  const totalShipped = CHECKPOINTS.reduce((sum, c) => sum + c.done.length, 0);
  const totalOpen = CHECKPOINTS.reduce(
    (sum, c) => sum + c.next.filter((n) => n.status === "open").length,
    0
  );

  const cpMeta = (item: CheckpointRecord) => ({
    label:
      item.id === "cp1"
        ? t("cp.cp1Label")
        : item.id === "cp2"
        ? t("cp.cp2Label")
        : item.id === "cp3"
        ? t("cp.cp3Label")
        : t("cp.cp4Label"),
    title:
      item.id === "cp1"
        ? t("cp.cp1Title")
        : item.id === "cp2"
        ? t("cp.cp2Title")
        : item.id === "cp3"
        ? t("cp.cp3Title")
        : t("cp.cp4Title"),
    subtitle:
      item.id === "cp1"
        ? t("cp.cp1Subtitle")
        : item.id === "cp2"
        ? t("cp.cp2Subtitle")
        : item.id === "cp3"
        ? t("cp.cp3Subtitle")
        : t("cp.cp4Subtitle"),
  });

  const active = cpMeta(cp);
  const activeTotal = cp.done.length + cp.next.length;
  const activePct = Math.round((cp.done.length / Math.max(1, activeTotal)) * 100);

  return (
    <div className="mx-auto max-w-5xl space-y-5 py-3 pb-[max(1.5rem,env(safe-area-inset-bottom))] sm:py-5">
      {/* Header + compact summary strip */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h2 className="text-xl font-semibold tracking-[-0.02em] text-[#E4E6F2] sm:text-2xl">
            {t("cp.heading")}
          </h2>
          <p className="mt-0.5 text-sm text-[#8E93B8]">{t("cp.subtitle")}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <span className="font-mono-num rounded-lg border border-white/[0.08] bg-[#16182D] px-2.5 py-1.5 text-[#B8BCD4]">
            <strong className="text-[#E4E6F2]">{CHECKPOINTS.length}</strong> milestones
          </span>
          <span className="font-mono-num rounded-lg border border-[#6FD39C]/25 bg-[#6FD39C]/[0.08] px-2.5 py-1.5 text-[#6FD39C]">
            <strong>{totalShipped}</strong> shipped
          </span>
          <span className="font-mono-num rounded-lg border border-[#FFB053]/25 bg-[#FFB053]/[0.08] px-2.5 py-1.5 text-[#FFB053]">
            <strong>{totalOpen}</strong> open
          </span>
        </div>
      </div>

      {/* Mobile 4-way sliding milestone switcher (< md) */}
      <div
        role="tablist"
        aria-label="Select checkpoint"
        data-index={String(selectedIdx)}
        className="seg-switch seg-switch-4 w-full md:hidden"
      >
        <span aria-hidden="true" className="seg-switch-thumb" />
        {CHECKPOINTS.map((item, i) => {
          const isSel = i === selectedIdx;
          return (
            <button
              key={item.id}
              type="button"
              role="tab"
              aria-selected={isSel}
              onClick={() => setSelectedIdx(i)}
              className={`relative z-10 inline-flex h-9 items-center justify-center gap-1.5 rounded-md px-2 text-xs font-semibold transition-colors duration-200 ${
                isSel ? "text-[#E4E6F2]" : "text-[#8E93B8]"
              }`}
            >
              <span
                className={`h-1.5 w-1.5 shrink-0 rounded-full ${
                  item.current ? "bg-[#E96C2F]" : "bg-[#6FD39C]"
                } ${isSel ? "opacity-100" : "opacity-45"}`}
              />
              <span className="font-mono-num">{`CP${i + 1}`}</span>
            </button>
          );
        })}
      </div>

      {/* Desktop 4-column milestone selector deck (>= md; 2x2 on tablet, 4-across on lg) */}
      <div role="tablist" aria-label="Select checkpoint" className="hidden gap-3.5 md:grid md:grid-cols-2 lg:grid-cols-4">
        {CHECKPOINTS.map((item, i) => {
          const isSel = i === selectedIdx;
          const m = cpMeta(item);
          const total = item.done.length + item.next.length;
          const pct = Math.round((item.done.length / Math.max(1, total)) * 100);
          return (
            <button
              key={item.id}
              type="button"
              role="tab"
              aria-selected={isSel}
              onClick={() => setSelectedIdx(i)}
              className={`flex h-full flex-col rounded-xl border p-4 text-left transition-[border-color,background-color] duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#8196F8] ${
                isSel
                  ? item.current
                    ? "border-[#E96C2F]/65 bg-[#1D1A32]"
                    : "border-[#8196F8]/60 bg-[#1B1F3A]"
                  : "border-white/[0.08] bg-[#16182D] hover:border-white/[0.16] hover:bg-[#1C1F38]"
              }`}
            >
              <div className="mb-2 flex w-full items-center justify-between gap-2">
                <span
                  className={`font-mono-num text-[11px] font-semibold uppercase tracking-[0.06em] ${
                    item.current ? "text-[#FFB053]" : "text-[#8E93B8]"
                  }`}
                >
                  {`CP${i + 1}`}
                </span>
                {item.current && (
                  <span className="inline-flex items-center gap-1 rounded-full bg-[#E96C2F]/20 px-2 py-0.5 text-[11px] font-semibold leading-none text-[#FFB053]">
                    <span className="h-1.5 w-1.5 rounded-full bg-[#E96C2F]" />
                    Current
                  </span>
                )}
              </div>
              <div className="line-clamp-2 flex-1 text-sm font-semibold leading-snug text-[#E4E6F2]">
                {m.title}
              </div>
              <div className="mt-3 w-full space-y-1.5">
                <div className="h-1.5 w-full overflow-hidden rounded-full bg-white/[0.08]">
                  <div
                    className={`h-full rounded-full ${
                      item.current
                        ? "bg-gradient-to-r from-[#E96C2F] to-[#FFB053]"
                        : "bg-[#6FD39C]"
                    }`}
                    style={{ width: `${pct}%` }}
                  />
                </div>
                <div className="font-mono-num flex items-center justify-between text-[11px] text-[#8E93B8]">
                  <span>{item.done.length} shipped</span>
                  <span>{pct}%</span>
                </div>
              </div>
            </button>
          );
        })}
      </div>

      {/* Inline Full Detail Panel (no modal trap on mobile or desktop!) */}
      <section className="studio-card overflow-hidden">
        <div className="flex flex-col gap-3 border-b border-white/[0.08] bg-[#121428] px-4 py-4 sm:flex-row sm:items-center sm:justify-between sm:px-6">
          <div className="min-w-0 space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-mono-num text-[11px] font-semibold uppercase tracking-[0.06em] text-[#FFB053]">
                {active.label}
              </span>
              <span className="font-mono-num rounded bg-white/[0.06] px-2 py-0.5 text-[11px] text-[#8196F8]">
                {cp.stackLabel}
              </span>
              {cp.current && (
                <span className="inline-flex items-center gap-1 rounded-full bg-[#E96C2F]/20 px-2 py-0.5 text-[11px] font-semibold text-[#FFB053]">
                  <span className="h-1.5 w-1.5 rounded-full bg-[#E96C2F]" />
                  Current
                </span>
              )}
            </div>
            <h3 className="text-base font-semibold text-[#E4E6F2] sm:text-lg">{active.title}</h3>
            <p className="text-xs leading-relaxed text-[#8E93B8] sm:text-sm">{active.subtitle}</p>
          </div>
          <div className="font-mono-num shrink-0 text-left sm:text-right">
            <div className="text-lg font-semibold text-[#E4E6F2]">{activePct}%</div>
            <div className="text-[11px] text-[#8E93B8]">
              {cp.done.length} / {activeTotal} items
            </div>
          </div>
        </div>

        <div className="h-1.5 w-full bg-white/[0.06]">
          <div
            className={`h-full transition-[width] duration-300 ease-out ${
              cp.current ? "bg-gradient-to-r from-[#E96C2F] to-[#FFB053]" : "bg-[#6FD39C]"
            }`}
            style={{ width: `${activePct}%` }}
          />
        </div>

        <div className="grid gap-5 p-4 sm:p-6 lg:grid-cols-[minmax(0,1.45fr)_minmax(0,0.9fr)]">
          {/* Shipped */}
          <div className="space-y-2.5">
            <div className="font-mono-num text-[11px] font-semibold uppercase tracking-[0.06em] text-[#6FD39C]">
              Shipped ({cp.done.length})
            </div>
            <ul className="space-y-2">
              {cp.done.map((item) => (
                <li
                  key={item}
                  className="flex items-start gap-2.5 rounded-lg border border-white/[0.07] bg-[#101223] px-3.5 py-2.5 text-xs leading-relaxed text-[#E4E6F2] sm:text-[13px]"
                >
                  <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-[#6FD39C]" />
                  <span>{item}</span>
                </li>
              ))}
            </ul>
          </div>

          {/* Next / Carry-over */}
          <div className="space-y-2.5">
            <div className="font-mono-num text-[11px] font-semibold uppercase tracking-[0.06em] text-[#FFB053]">
              Next / Carry-over ({cp.next.length})
            </div>
            <ul className="space-y-2">
              {cp.next.map((n) => {
                const badgeCls =
                  n.status === "done_in_next"
                    ? "bg-[#6FD39C]/15 text-[#6FD39C]"
                    : n.status === "carried"
                    ? "bg-[#8196F8]/15 text-[#A8B8FF]"
                    : "bg-[#FFB053]/15 text-[#FFB053]";
                return (
                  <li
                    key={n.text}
                    className="flex flex-col gap-2 rounded-lg border border-white/[0.07] bg-[#101223] px-3.5 py-2.5 text-xs leading-relaxed text-[#B8BCD4] sm:text-[13px]"
                  >
                    <span>{n.text}</span>
                    {n.badge && (
                      <span className={`font-mono-num w-fit rounded px-2 py-0.5 text-[11px] font-semibold ${badgeCls}`}>
                        {n.badge}
                      </span>
                    )}
                  </li>
                );
              })}
            </ul>
            {cp.note && (
              <p className="rounded-lg border border-white/[0.07] bg-[#1C1F38]/60 px-3 py-2 text-xs text-[#8E93B8]">
                {cp.note}
              </p>
            )}
          </div>
        </div>

        {/* Bottom Prev / Next bar */}
        <div className="flex items-center justify-between gap-3 border-t border-white/[0.08] bg-[#121428] px-4 py-3 sm:px-6">
          <button
            type="button"
            disabled={selectedIdx === 0}
            onClick={() => setSelectedIdx((i) => Math.max(0, i - 1))}
            className="studio-btn studio-btn-ghost h-9 px-3.5 text-xs disabled:opacity-40"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            <span>Prev</span>
          </button>
          <span className="font-mono-num text-[11px] text-[#8E93B8]">
            {selectedIdx + 1} / {CHECKPOINTS.length}
          </span>
          <button
            type="button"
            disabled={selectedIdx === CHECKPOINTS.length - 1}
            onClick={() => setSelectedIdx((i) => Math.min(CHECKPOINTS.length - 1, i + 1))}
            className="studio-btn studio-btn-primary h-9 px-3.5 text-xs disabled:opacity-40"
          >
            <span>Next</span>
            <ArrowRight className="h-3.5 w-3.5" />
          </button>
        </div>
      </section>
    </div>
  );
}
