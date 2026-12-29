import { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AlertTriangle, Download, Plus, Trash2, Users, X } from "lucide-react";
import { formatTimecodeMs } from "./utils/time";
import { ApiError, api, type SampleVideoInfo, type UploadProgress, type UrlImportProgress } from "./api/client";
import { useI18n } from "./i18n";
import { ContentStudioCard, type ContentStudioRunOptions } from "./components/ContentStudioCard";
import { DualVideoPlayer } from "./components/DualVideoPlayer";
import { DubConfigBar } from "./components/DubConfigBar";
import { Footer } from "./components/Footer";
import { LiveTonePanel } from "./components/LiveTonePanel";
import { Modal } from "./components/Modal";
import { ProjectTabBar, type TabItem, type TabLayout } from "./components/ProjectTabBar";
import { SegmentTimeline } from "./components/SegmentTimeline";
import { TopBar } from "./components/TopBar";
import { UploadDropzone } from "./components/UploadDropzone";

const BetaXRayDrawer = lazy(() =>
  import("./components/BetaXRayDrawer").then((m) => ({ default: m.BetaXRayDrawer }))
);
const ExportModal = lazy(() =>
  import("./components/ExportModal").then((m) => ({ default: m.ExportModal }))
);
const FlagQuirkModal = lazy(() =>
  import("./components/FlagQuirkModal").then((m) => ({ default: m.FlagQuirkModal }))
);
const PipelineMap = lazy(() =>
  import("./components/PipelineMap").then((m) => ({ default: m.PipelineMap }))
);
const SavedVideosLibrary = lazy(() =>
  import("./components/SavedVideosLibrary").then((m) => ({ default: m.SavedVideosLibrary }))
);
const SettingsModal = lazy(() =>
  import("./components/SettingsModal").then((m) => ({ default: m.SettingsModal }))
);
const SpeakerAssignModal = lazy(() =>
  import("./components/SpeakerAssignModal").then((m) => ({ default: m.SpeakerAssignModal }))
);
import type {
  AppSettings,
  BugTicket,
  ConfigCatalog,
  HealthInfo,
  ProParams,
  Project,
  ProjectSummary,
  Segment,
  SpeakerAssignment,
  TelemetrySummary,
} from "./types";

const TABS_KEY = "dubsync_tabs_v2";
const ACTIVE_TAB_KEY = "dubsync_active_tab_v2";
const TAB_LAYOUT_KEY = "dubsync_tab_layout_v1";
const LAB_MODE_KEY = "dubsync_lab_mode_v1";
const LIVE_CONFIRM_SKIP_KEY = "dubsync_live_confirmed_v1";

function makeHomeTab(): TabItem {
  return {
    id: `home_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
    kind: "home",
  };
}

function readInitialTabs(): TabItem[] {
  try {
    const raw = window.localStorage.getItem(TABS_KEY);
    if (raw) {
      const parsed: unknown = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        const seen = new Set<string>();
        const valid: TabItem[] = [];
        for (const item of parsed) {
          if (!item || typeof item !== "object") continue;
          const rec = item as Record<string, unknown>;
          if (typeof rec.id !== "string" || !rec.id.trim() || seen.has(rec.id)) continue;
          const kind =
            rec.kind === "project"
              ? "project"
              : rec.kind === "library"
              ? "library"
              : rec.kind === "home"
              ? "home"
              : null;
          if (!kind) continue;
          if (kind === "project" && (typeof rec.projectId !== "string" || !rec.projectId.trim())) {
            continue;
          }
          if (rec.customTitle !== undefined && typeof rec.customTitle !== "string") continue;
          seen.add(rec.id);
          valid.push({
            id: rec.id,
            kind,
            projectId: kind === "project" ? (rec.projectId as string) : undefined,
            customTitle: typeof rec.customTitle === "string" ? rec.customTitle : undefined,
          });
        }
        if (valid.length > 0) return valid;
      }
    }
  } catch {
    // ignore storage errors / corrupt JSON
  }
  return [makeHomeTab()];
}

export default function App() {
  const { t } = useI18n();
  const [catalog, setCatalog] = useState<ConfigCatalog | null>(null);
  const [health, setHealth] = useState<HealthInfo | null>(null);
  const [appSettings, setAppSettings] = useState<AppSettings | null>(null);
  const [telemetry, setTelemetry] = useState<TelemetrySummary | null>(null);
  const [bugs, setBugs] = useState<BugTicket[]>([]);

  const [savedProjects, setSavedProjects] = useState<ProjectSummary[]>([]);
  const [tabs, setTabs] = useState<TabItem[]>(readInitialTabs);
  const [tabLayout, setTabLayout] = useState<TabLayout>(() => {
    try {
      const saved = window.localStorage.getItem(TAB_LAYOUT_KEY);
      if (saved === "vertical" || saved === "horizontal") return saved;
    } catch {
      // ignore storage errors
    }
    return "vertical";
  });
  const [activeTabId, setActiveTabId] = useState<string>(() => {
    try {
      const saved = window.localStorage.getItem(ACTIVE_TAB_KEY);
      if (saved) return saved;
    } catch {
      // ignore storage errors
    }
    return tabs[0]?.id ?? "home";
  });
  const [projectsById, setProjectsById] = useState<Record<string, Project>>({});

  const [targetLang, setTargetLang] = useState("hi-IN");
  const [dubStyle, setDubStyle] = useState("hinglish_creator");
  const [speakerId, setSpeakerId] = useState("rehan_hi_social");
  const [ttsModel, setTtsModel] = useState("bulbul:v4-pro");
  const [numSpeakers, setNumSpeakers] = useState(1);
  const [preserveBgStems, setPreserveBgStems] = useState(true);

  const [uploading, setUploading] = useState(false);
  const [uploadProgress, setUploadProgress] = useState<UploadProgress | null>(null);
  const [sampleVideo, setSampleVideo] = useState<SampleVideoInfo | null>(null);
  const [loadingSample, setLoadingSample] = useState(false);
  const [importingUrl, setImportingUrl] = useState(false);
  const [urlProgress, setUrlProgress] = useState<UrlImportProgress | null>(null);
  const [error, setError] = useState<string | null>(null);

  const [seekMs, setSeekMs] = useState<number | null>(null);
  const [playheadMs, setPlayheadMs] = useState(0);
  const [videoPauseSignal, setVideoPauseSignal] = useState(0);
  const [videoTogglePlaySignal, setVideoTogglePlaySignal] = useState(0);
  const [previewPauseSignal, setPreviewPauseSignal] = useState(0);
  const [csPauseSignal, setCsPauseSignal] = useState(0);
  const uploadAbortRef = useRef<AbortController | null>(null);
  const urlAbortRef = useRef<AbortController | null>(null);
  const [labMode, setLabMode] = useState<boolean>(() => {
    try {
      return window.localStorage.getItem(LAB_MODE_KEY) === "1";
    } catch {
      return false;
    }
  });
  const handleLabModeChange = useCallback((next: boolean) => {
    setLabMode(next);
    try {
      window.localStorage.setItem(LAB_MODE_KEY, next ? "1" : "0");
    } catch {
      // ignore storage errors
    }
  }, []);
  const [liveConfirmOpen, setLiveConfirmOpen] = useState(false);
  const [liveConfirmSkipSession, setLiveConfirmSkipSession] = useState(false);

  const [exportOpen, setExportOpen] = useState(false);
  const [exportingFeedback, setExportingFeedback] = useState(false);
  const [feedbackExported, setFeedbackExported] = useState(false);
  const [togglingMode, setTogglingMode] = useState(false);
  const feedbackTimerRef = useRef<number | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [speakerModalOpen, setSpeakerModalOpen] = useState(false);
  const [xrayOpen, setXrayOpen] = useState(false);
  const [flagSegment, setFlagSegment] = useState<Segment | null>(null);
  const [warnDismissed, setWarnDismissed] = useState(false);
  const dismissedSpeakerPromptRef = useRef<Set<string>>(new Set());
  const [confirmState, setConfirmState] = useState<{
    title: string;
    body: string;
    confirmLabel: string;
    onConfirm: () => Promise<void> | void;
  } | null>(null);
  const [confirmBusy, setConfirmBusy] = useState(false);
  const [confirmError, setConfirmError] = useState<string | null>(null);
  const [cancellingDub, setCancellingDub] = useState(false);
  const deletedIdsRef = useRef<Set<string>>(new Set());
  const metaReqIdRef = useRef(0);
  const mixReqIdByProjRef = useRef<Record<string, number>>({});
  const dubStartingRef = useRef(false);
  const lastSyncedProjIdRef = useRef<string | null>(null);
  const lastSyncedCatalogReadyRef = useRef(false);
  const projectsRef = useRef<Record<string, Project>>({});
  projectsRef.current = projectsById;

  const activeTabObj = useMemo(
    () => tabs.find((t) => t.id === activeTabId) ?? tabs[0],
    [tabs, activeTabId]
  );

  const activeProjectId = activeTabObj?.kind === "project" ? activeTabObj.projectId ?? null : null;
  const activeProjectIdRef = useRef<string | null>(null);
  activeProjectIdRef.current = activeProjectId;
  const project = activeProjectId ? projectsById[activeProjectId] ?? null : null;
  const activeTtsModel =
    project?.status === "completed"
      ? project.default_tts_model || ttsModel || "bulbul:v4-pro"
      : ttsModel || project?.default_tts_model || "bulbul:v4-pro";
  const activeSttModel = health?.models?.stt || "saaras:v4";
  const activeTranslateModel = health?.models?.translate || "sarvam-105b";
  const activeEmotionEngine = health?.models?.emotion || "sarvam-prism";
  const activeLlmModel = health?.models?.llm || "sarvam-105b";
  const stemSeparatorAvailable =
    appSettings?.stem_separator_available ?? health?.stem_separator_available;
  const stemsUnavailable = stemSeparatorAvailable === false;
  const activeStemDevice = appSettings?.active_stem_device ?? health?.active_stem_device ?? "cpu";

  // Paced loading-screen playback so super-fast/cached steps still animate cleanly (~600ms/step)
  // before vanishing (750ms) to reveal the Video Studio Window. Never delays backend processing!
  const [pipelineAnim, setPipelineAnim] = useState<{
    projectId: string;
    stageIdx: number;
    completedHold: boolean;
    exiting: boolean;
  } | null>(null);
  const [stemBusyByProj, setStemBusyByProj] = useState<Record<string, number>>({});
  const stemBusyPct = activeProjectId ? stemBusyByProj[activeProjectId] ?? null : null;
  const [stemVolumeDraft, setStemVolumeDraft] = useState<number>(0.5);
  const stemVolTimerRef = useRef<number | null>(null);
  const stemProgTimersRef = useRef<Record<string, number>>({});
  const stemClearTimersRef = useRef<Record<string, number>>({});
  const [studioRevealId, setStudioRevealId] = useState<string | null>(null);

  const activePipelineStages = useMemo(() => {
    const stages: Array<{ key: string; pct: number; label: string }> = [
      { key: "Extracting", pct: 12, label: "Extracting Audio (FFmpeg)" },
    ];
    if (preserveBgStems && !stemsUnavailable) {
      stages.push({
        key: "Separating",
        pct: 22,
        label: `Separating Background Stems (MDX-Net · ${activeStemDevice.toUpperCase()})`,
      });
    }
    stages.push({ key: "Transcribing", pct: 30, label: `Transcribing (${activeSttModel})` });
    if (activeTranslateModel !== "sarvam-105b") {
      stages.push({ key: "Translating", pct: 52, label: `Translating (${activeTranslateModel})` });
    }
    if (activeEmotionEngine === "sarvam-prism" || activeEmotionEngine === "local_dsp") {
      stages.push({
        key: "Scoring",
        pct: 58,
        label:
          activeEmotionEngine === "local_dsp"
            ? "Scoring Emotions (Local DSP · 0 credits)"
            : "Scoring Emotions (sarvam-prism)",
      });
    }
    stages.push(
      { key: "Localizing", pct: 64, label: `Localizing (${activeLlmModel})` },
      { key: "Dubbing", pct: 76, label: `Dubbing (${project?.default_tts_model || ttsModel})` },
      { key: "Muxing", pct: 90, label: "Muxing Video (FFmpeg)" }
    );
    return stages;
  }, [
    preserveBgStems,
    stemsUnavailable,
    activeStemDevice,
    activeSttModel,
    activeTranslateModel,
    activeEmotionEngine,
    activeLlmModel,
    project?.default_tts_model,
    ttsModel,
  ]);

  useEffect(() => {
    if (!project) return;
    if (project.status === "error") {
      setPipelineAnim((cur) => (cur && cur.projectId === project.id ? null : cur));
      return;
    }
    if (project.status === "processing") {
      setPipelineAnim((cur) =>
        cur && cur.projectId === project.id
          ? cur
          : { projectId: project.id, stageIdx: 0, completedHold: false, exiting: false }
      );
      return;
    }
    // Opening an already-completed clip from sidebar/library skips the loading screen completely
    if (project.status === "completed") {
      return;
    }
    setPipelineAnim((cur) => (cur && cur.projectId === project.id ? null : cur));
  }, [project?.id, project?.status]);

  useEffect(() => {
    if (!pipelineAnim || !project || pipelineAnim.projectId !== project.id) return;
    const reduced =
      typeof window !== "undefined" &&
      typeof window.matchMedia === "function" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (pipelineAnim.exiting) {
      const tExit = window.setTimeout(() => {
        setStudioRevealId(project.id);
        setPipelineAnim(null);
      }, reduced ? 0 : 220);
      return () => window.clearTimeout(tExit);
    }

    const totalStages = activePipelineStages.length;
    if (project.status === "completed" && reduced) {
      setStudioRevealId(project.id);
      setPipelineAnim(null);
      return;
    }

    const stepStr = project.progress_step || "";
    const backendIdx =
      project.status === "completed"
        ? totalStages
        : Math.max(
            0,
            activePipelineStages.findIndex((s) => stepStr.startsWith(s.key))
          );

    if (pipelineAnim.stageIdx < backendIdx) {
      const timer = window.setTimeout(() => {
        setPipelineAnim((cur) => {
          if (!cur || cur.projectId !== project.id) return cur;
          const nextIdx = cur.stageIdx + 1;
          return {
            ...cur,
            stageIdx: Math.min(nextIdx, totalStages),
            completedHold: nextIdx >= totalStages,
          };
        });
      }, reduced ? 0 : 180);
      return () => window.clearTimeout(timer);
    }

    if (project.status === "completed" && pipelineAnim.stageIdx >= totalStages) {
      const tHold = window.setTimeout(() => {
        setPipelineAnim((cur) =>
          cur && cur.projectId === project.id ? { ...cur, exiting: true } : cur
        );
      }, 180);
      return () => window.clearTimeout(tHold);
    }
  }, [pipelineAnim, project, activePipelineStages]);

  const showPipelineScreen = Boolean(
    project &&
      (project.status === "processing" ||
        (pipelineAnim && pipelineAnim.projectId === project.id))
  );
  const animStage =
    pipelineAnim && project && pipelineAnim.projectId === project.id
      ? activePipelineStages[Math.min(pipelineAnim.stageIdx, activePipelineStages.length - 1)]
      : null;
  const animDone = Boolean(
    pipelineAnim &&
      project &&
      pipelineAnim.projectId === project.id &&
      (pipelineAnim.completedHold ||
        pipelineAnim.exiting ||
        pipelineAnim.stageIdx >= activePipelineStages.length)
  );
  const backendStageIdx = project
    ? project.status === "completed"
      ? activePipelineStages.length
      : Math.max(
          0,
          activePipelineStages.findIndex((s) => (project.progress_step || "").startsWith(s.key))
        )
    : 0;
  const animCaughtUp = Boolean(
    pipelineAnim &&
      project &&
      project.status === "processing" &&
      !animDone &&
      pipelineAnim.stageIdx >= backendStageIdx
  );

  // Keep activeTabId valid whenever tabs change
  useEffect(() => {
    if (!tabs.some((t) => t.id === activeTabId) && tabs[0]) {
      setActiveTabId(tabs[0].id);
    }
  }, [tabs, activeTabId]);

  // Persist browser-style tabs & active tab across reloads
  useEffect(() => {
    try {
      window.localStorage.setItem(TABS_KEY, JSON.stringify(tabs));
    } catch {
      // ignore storage errors
    }
  }, [tabs]);

  useEffect(() => {
    try {
      window.localStorage.setItem(ACTIVE_TAB_KEY, activeTabId);
    } catch {
      // ignore storage errors
    }
  }, [activeTabId]);

  // Warn before closing/leaving browser when temporary session data or running jobs exist
  const hasProcessingJob = useMemo(
    () =>
      Object.values(projectsById).some(
        (p) => p.status === "processing" || p.cs_status === "processing"
      ),
    [projectsById]
  );
  useEffect(() => {
    const shouldWarn =
      hasProcessingJob || (Boolean(health?.public_demo_mode) && savedProjects.length > 0);
    if (!shouldWarn) return;
    const handleBeforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = "This session's videos and progress are temporary and may vanish when you leave.";
      return e.returnValue;
    };
    window.addEventListener("beforeunload", handleBeforeUnload);
    return () => window.removeEventListener("beforeunload", handleBeforeUnload);
  }, [hasProcessingJob, health?.public_demo_mode, savedProjects.length]);

  // Hosted mode: keep session alive while open, and mark for wipe when the tab/browser closes.
  useEffect(() => {
    if (!health?.public_demo_mode) return;
    const ping = () => {
      void api.heartbeatSession().catch(() => {});
    };
    const interval = window.setInterval(ping, 15000);
    const handleVisibility = () => {
      if (document.visibilityState === "visible") ping();
    };
    const handlePageHide = (e: PageTransitionEvent) => {
      if (e.persisted) return;
      try {
        if (typeof navigator.sendBeacon === "function") {
          navigator.sendBeacon("/api/session/end");
        }
      } catch {
        // ignore beacon errors
      }
    };
    document.addEventListener("visibilitychange", handleVisibility);
    window.addEventListener("pagehide", handlePageHide);
    return () => {
      window.clearInterval(interval);
      document.removeEventListener("visibilitychange", handleVisibility);
      window.removeEventListener("pagehide", handlePageHide);
    };
  }, [health?.public_demo_mode]);

  const refreshMeta = useCallback(async () => {
    const reqId = ++metaReqIdRef.current;
    try {
      const [h, s, t, b, list] = await Promise.all([
        api.health(),
        api.getSettings().catch(() => null),
        api.telemetry(),
        api.listBugs(),
        api.listProjects(),
      ]);
      if (reqId !== metaReqIdRef.current) return;
      setHealth(h);
      if (s) setAppSettings(s);
      setTelemetry(t);
      setBugs(b);
      setSavedProjects(list);
      const validIds = new Set(list.map((p) => p.id));
      setTabs((prev) => {
        const cleaned = prev.filter(
          (tab) =>
            tab.kind === "home" ||
            tab.kind === "library" ||
            (tab.projectId && validIds.has(tab.projectId))
        );
        return cleaned.length > 0 ? cleaned : [makeHomeTab()];
      });
    } catch {
      // ignore transient startup poll
    }
  }, []);

  const refreshCatalog = useCallback(async () => {
    try {
      const c = await api.catalog();
      setCatalog(c);
      setSpeakerId((cur) => cur || c.default_speaker_by_lang["hi-IN"] || "rehan_hi_social");
    } catch {
      // will retry automatically when catalog is still null
    }
  }, []);

  useEffect(() => {
    void refreshCatalog();
    void refreshMeta();
    api.getSampleVideo().then(setSampleVideo).catch(() => {});
  }, [refreshCatalog, refreshMeta]);

  // Retry loading catalog if initial request failed during a server restart
  useEffect(() => {
    if (catalog) return;
    const retry = window.setInterval(() => {
      void refreshCatalog();
    }, 2000);
    return () => window.clearInterval(retry);
  }, [catalog, refreshCatalog]);

  // Lazy-load full project details whenever switching to a project tab
  useEffect(() => {
    if (!activeProjectId) return;
    if (projectsRef.current[activeProjectId]) return;
    let cancelled = false;
    api
      .getProject(activeProjectId)
      .then((proj) => {
        if (!cancelled) setProjectsById((prev) => ({ ...prev, [proj.id]: proj }));
      })
      .catch((e) => {
        if (cancelled) return;
        setError(e instanceof Error ? e.message : "Failed to load project");
        setTabs((prev) =>
          prev.map((tab) =>
            tab.projectId === activeProjectId
              ? { ...tab, kind: "home", projectId: undefined, customTitle: undefined }
              : tab
          )
        );
      });
    return () => {
      cancelled = true;
    };
  }, [activeProjectId]);

  // Poll processing job progress across open tabs (main pipeline + opt-in Content Studio)
  const processingIdsKey = useMemo(
    () =>
      Object.values(projectsById)
        .filter((p) => p.status === "processing" || p.cs_status === "processing")
        .map((p) => p.id)
        .sort()
        .join(","),
    [projectsById]
  );

  useEffect(() => {
    if (!processingIdsKey) return;
    const processingIds = processingIdsKey.split(",");
    let cancelled = false;
    let timer: number | null = null;
    const controller = new AbortController();

    const isTabHidden = () => document.visibilityState === "hidden";

    const tick = async () => {
      if (cancelled) return;
      const results = await Promise.allSettled(
        processingIds.map((id) => api.getProject(id, controller.signal))
      );
      if (cancelled) return;

      const updated: Project[] = [];
      const goneIds: string[] = [];
      results.forEach((res, idx) => {
        const id = processingIds[idx];
        if (deletedIdsRef.current.has(id)) return;
        if (res.status === "fulfilled") {
          updated.push(res.value);
        } else if (res.reason instanceof ApiError && res.reason.status === 404) {
          goneIds.push(id);
        }
      });

      let anyFinished = goneIds.length > 0;
      if (updated.length > 0) {
        const curMap = projectsRef.current;
        for (const u of updated) {
          const prev = curMap[u.id];
          if (!prev) continue;
          const mainDone = prev.status === "processing" && u.status !== "processing";
          const csDone = prev.cs_status === "processing" && u.cs_status !== "processing";
          if (mainDone || csDone) anyFinished = true;
        }
      }

      if (updated.length > 0 || goneIds.length > 0) {
        setProjectsById((prev) => {
          const next = { ...prev };
          for (const id of goneIds) {
            delete next[id];
          }
          for (const u of updated) {
            if (deletedIdsRef.current.has(u.id)) continue;
            // Don't resurrect an entry already removed by delete/wipe
            if (!prev[u.id]) continue;
            next[u.id] = u;
          }
          return next;
        });
      }

      if (anyFinished) {
        void refreshMeta();
      }
      if (!cancelled) {
        timer = window.setTimeout(() => void tick(), isTabHidden() ? 2000 : 600);
      }
    };

    const onVisibilityChange = () => {
      if (cancelled || document.visibilityState === "hidden") {
        if (timer !== null) {
          window.clearTimeout(timer);
          timer = window.setTimeout(() => void tick(), 2000);
        }
        return;
      }
      if (timer !== null) window.clearTimeout(timer);
      timer = window.setTimeout(() => void tick(), 0);
    };

    document.addEventListener("visibilitychange", onVisibilityChange);
    timer = window.setTimeout(() => void tick(), isTabHidden() ? 2000 : 600);
    return () => {
      cancelled = true;
      document.removeEventListener("visibilitychange", onVisibilityChange);
      controller.abort();
      if (timer !== null) window.clearTimeout(timer);
    };
  }, [processingIdsKey, refreshMeta]);

  // Reflect active job progress in the browser tab title so background tabs stay visibly alive
  useEffect(() => {
    const defaultTitle = "DubSync Studio — Prosody-Preserving AI Video Dubbing";
    const running = Object.values(projectsById).filter(
      (p) => p.status === "processing" || p.cs_status === "processing"
    );
    if (running.length === 0) {
      document.title = defaultTitle;
      return;
    }
    const lead = running[0];
    const pct = Math.max(0, Math.min(100, Math.round(lead.progress_pct ?? 0)));
    document.title =
      running.length === 1
        ? `(${pct}%) DubSync Studio`
        : `(${running.length} active · ${pct}%) DubSync Studio`;
  }, [projectsById]);

  const stopAllAudio = useCallback(() => {
    setVideoPauseSignal((n) => n + 1);
    setPreviewPauseSignal((n) => n + 1);
    setCsPauseSignal((n) => n + 1);
  }, []);

  const projectsBySummary = useMemo(() => {
    const map = new Map<string, ProjectSummary>();
    for (const p of savedProjects) map.set(p.id, p);
    for (const full of Object.values(projectsById)) {
      if (!map.has(full.id)) {
        map.set(full.id, {
          id: full.id,
          title: full.title,
          target_language: full.target_language,
          localization_style: full.localization_style,
          status: full.status,
          progress_pct: full.progress_pct,
          duration_ms: full.duration_ms,
          created_at: full.created_at,
        });
      }
    }
    return map;
  }, [savedProjects, projectsById]);

  const activeSegment = useMemo(() => {
    if (!project?.segments.length) return null;
    return (
      project.segments.find((s) => playheadMs >= s.start_ms && playheadMs <= s.end_ms) || null
    );
  }, [project, playheadMs]);

  const handleSelectTab = (tabId: string) => {
    stopAllAudio();
    setError(null);
    setSpeakerModalOpen(false);
    setActiveTabId(tabId);
    setPlayheadMs(0);
  };

  // Plus icon always spawns a brand-new Home tab at the top of the list
  const handleNewHomeTab = () => {
    stopAllAudio();
    setError(null);
    setSpeakerModalOpen(false);
    const nextTab = makeHomeTab();
    setTabs((prev) => [nextTab, ...prev]);
    setActiveTabId(nextTab.id);
    setPlayheadMs(0);
  };

  // Opens (or focuses) a dedicated tab listing all saved videos sorted by date & time
  const handleOpenLibraryTab = () => {
    stopAllAudio();
    setError(null);
    setSpeakerModalOpen(false);
    const existing = tabs.find((t) => t.kind === "library");
    if (existing) {
      setActiveTabId(existing.id);
      setPlayheadMs(0);
      return;
    }
    const nextTab: TabItem = { id: "library_all", kind: "library" };
    setTabs((prev) => [nextTab, ...prev]);
    setActiveTabId(nextTab.id);
    setPlayheadMs(0);
  };

  // Opening a saved video from a Home tab replaces that Home tab in place (or focuses if already open)
  const handleOpenProject = (projectId: string) => {
    stopAllAudio();
    setError(null);
    const existing = tabs.find((t) => t.kind === "project" && t.projectId === projectId);
    if (existing) {
      setActiveTabId(existing.id);
      setPlayheadMs(0);
      return;
    }
    if (activeTabObj?.kind === "home") {
      setTabs((prev) =>
        prev.map((t) => (t.id === activeTabObj.id ? { ...t, kind: "project", projectId } : t))
      );
      setPlayheadMs(0);
      return;
    }
    const nextTab: TabItem = { id: `proj_${projectId}`, kind: "project", projectId };
    setTabs((prev) => [nextTab, ...prev]);
    setActiveTabId(nextTab.id);
    setPlayheadMs(0);
  };

  const handleTabLayoutChange = (next: TabLayout) => {
    setTabLayout(next);
    try {
      window.localStorage.setItem(TAB_LAYOUT_KEY, next);
    } catch {
      // ignore storage errors
    }
  };

  const handleRenameTab = (tabId: string, nextTitle: string) => {
    setTabs((prev) =>
      prev.map((t) =>
        t.id === tabId && t.kind !== "library"
          ? { ...t, customTitle: nextTitle ? nextTitle : undefined }
          : t
      )
    );
  };

  const handleCloseTab = (tabId: string) => {
    stopAllAudio();
    setTabs((prev) => {
      if (prev.length <= 1) {
        const fresh = makeHomeTab();
        setActiveTabId(fresh.id);
        return [fresh];
      }
      const idx = prev.findIndex((t) => t.id === tabId);
      const next = prev.filter((t) => t.id !== tabId);
      if (activeTabId === tabId) {
        const fallback = next[Math.min(idx, next.length - 1)] ?? next[0];
        setActiveTabId(fallback.id);
        setPlayheadMs(0);
      }
      return next;
    });
  };

  const handleDeleteProject = async (id: string) => {
    setError(null);
    stopAllAudio();
    try {
      await api.deleteProject(id);
      deletedIdsRef.current.add(id);
      setProjectsById((prev) => {
        const next = { ...prev };
        delete next[id];
        return next;
      });
      setTabs((prev) => {
        const remaining = prev.filter((t) => !(t.kind === "project" && t.projectId === id));
        if (remaining.length === 0) {
          const fresh = makeHomeTab();
          setActiveTabId(fresh.id);
          return [fresh];
        }
        if (activeProjectId === id) {
          setActiveTabId(remaining[0].id);
          setPlayheadMs(0);
        }
        return remaining;
      });
      await refreshMeta();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to delete video");
    }
  };

  const handleTargetLangChange = (lang: string) => {
    setTargetLang(lang);
    const enabled =
      catalog?.enabled_tts_models && catalog.enabled_tts_models.length > 0
        ? catalog.enabled_tts_models
        : ["bulbul:v4-pro", "bulbul:v4-flash", "bulbul:v3"];
    const enabledKeys = new Set(
      enabled.map((m) =>
        m === "bulbul:v4-pro" ? "pro" : m === "bulbul:v4-flash" ? "flash" : "v3"
      )
    );
    const preferredV4Model = enabled.includes("bulbul:v4-pro")
      ? "bulbul:v4-pro"
      : enabled.includes("bulbul:v4-flash")
      ? "bulbul:v4-flash"
      : "bulbul:v3";
    const avail = (catalog?.speakers ?? []).filter((sp) =>
      (sp.models ?? ["pro", "flash"]).some((k) => enabledKeys.has(k))
    );
    const matching = avail.filter((sp) => sp.lang === lang);
    const defaultSp = catalog?.default_speaker_by_lang[lang];
    if (matching.length > 0) {
      const validDefault = matching.find((sp) => sp.id === defaultSp);
      const chosen =
        validDefault ??
        matching.find((sp) => (sp.models ?? ["pro", "flash"]).includes("pro")) ??
        matching[0];
      const chosenModels = chosen.models ?? ["pro", "flash"];
      const chosenModel =
        chosenModels.includes("pro") && enabled.includes("bulbul:v4-pro")
          ? "bulbul:v4-pro"
          : chosenModels.includes("flash") && enabled.includes("bulbul:v4-flash")
          ? "bulbul:v4-flash"
          : chosenModels.includes("v3") && enabled.includes("bulbul:v3")
          ? "bulbul:v3"
          : preferredV4Model;
      setSpeakerId(chosen.id);
      setTtsModel(chosenModel);
    } else if (defaultSp && avail.some((sp) => sp.id === defaultSp)) {
      const spObj = avail.find((sp) => sp.id === defaultSp);
      setSpeakerId(defaultSp);
      setTtsModel(spObj?.models?.[0] === "v3" ? "bulbul:v3" : preferredV4Model);
    } else if (avail.length > 0) {
      setSpeakerId(avail[0].id);
      setTtsModel(avail[0].models?.[0] === "v3" ? "bulbul:v3" : preferredV4Model);
    }
  };

  // Global playback keyboard shortcuts (Space play/pause, J/L ±5s when not typing)
  useEffect(() => {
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
      if (settingsOpen || exportOpen || speakerModalOpen || flagSegment || confirmState || xrayOpen || liveConfirmOpen) return;
      if (e.key === " " || e.code === "Space") {
        if (target && (target.tagName === "BUTTON" || target.tagName === "A" || target.getAttribute("role") === "button")) {
          return;
        }
        if (project?.status === "completed") {
          e.preventDefault();
          setVideoTogglePlaySignal((n) => n + 1);
        }
      } else if (e.key === "j" || e.key === "J") {
        if (project?.status === "completed") {
          setSeekMs(Math.max(0, playheadMs - 5000));
        }
      } else if (e.key === "l" || e.key === "L") {
        if (project?.status === "completed") {
          setSeekMs(Math.min(project.duration_ms, playheadMs + 5000));
        }
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [settingsOpen, exportOpen, speakerModalOpen, flagSegment, confirmState, xrayOpen, liveConfirmOpen, project?.status, project?.duration_ms, playheadMs]);

  // Sync DubConfigBar selections ONLY when switching project tabs (or once catalog first arrives)
  useEffect(() => {
    if (!project) {
      lastSyncedProjIdRef.current = null;
      lastSyncedCatalogReadyRef.current = false;
      return;
    }
    const catalogReady = Boolean(catalog && catalog.speakers.length > 0);
    if (
      lastSyncedProjIdRef.current === project.id &&
      (lastSyncedCatalogReadyRef.current || !catalogReady)
    ) {
      return;
    }
    lastSyncedProjIdRef.current = project.id;
    lastSyncedCatalogReadyRef.current = catalogReady;
    setTargetLang(project.target_language || "hi-IN");
    setDubStyle(project.localization_style || "hinglish_creator");
    setNumSpeakers(Math.min(4, Math.max(1, project.num_speakers || 1)));
    setPreserveBgStems(
      stemsUnavailable ? false : (project.mix_qa?.preserve_background_stems ?? true)
    );
    setStemVolumeDraft(
      project.original_duck_volume && project.original_duck_volume > 0.01
        ? project.original_duck_volume
        : 0.5
    );
    const avail = catalog?.speakers ?? [];
    const matching = avail.filter((sp) => sp.lang === project.target_language);
    if (project.default_tts_model) {
      setTtsModel(project.default_tts_model);
    }
    if (
      project.default_speaker_id &&
      (avail.length === 0 || avail.some((sp) => sp.id === project.default_speaker_id))
    ) {
      setSpeakerId(project.default_speaker_id);
    } else if (matching.length > 0) {
      setSpeakerId(matching[0].id);
    } else if (project.default_speaker_id) {
      setSpeakerId(project.default_speaker_id);
    }
  }, [project?.id, catalog, stemsUnavailable]);

  // Keep DubConfigBar stem volume slider synced with external updates (e.g. LiveTonePanel / ExportModal)
  useEffect(() => {
    if (!project || stemVolTimerRef.current !== null) return;
    if (typeof project.original_duck_volume === "number" && project.original_duck_volume > 0.01) {
      setStemVolumeDraft((prev) =>
        Math.abs(prev - project.original_duck_volume) > 0.005
          ? project.original_duck_volume
          : prev
      );
    }
  }, [project?.id, project?.original_duck_volume]);

  // Force Preserve Original Background off whenever host reports ML stem separator unavailable
  useEffect(() => {
    if (stemsUnavailable) {
      setPreserveBgStems(false);
    }
  }, [stemsUnavailable]);

  // Automatically open voice assignment prompt once when a multi-speaker job pauses at awaiting_voices.
  useEffect(() => {
    if (!project) return;
    if (project.status === "awaiting_voices") {
      if (!dismissedSpeakerPromptRef.current.has(project.id)) {
        setSpeakerModalOpen(true);
      }
    } else {
      dismissedSpeakerPromptRef.current.delete(project.id);
    }
  }, [project?.id, project?.status]);

  const hasConfigChanged = Boolean(
    project &&
      (project.status === "completed" || project.status === "error" || project.status === "awaiting_voices") &&
      (targetLang !== project.target_language ||
        dubStyle !== project.localization_style ||
        numSpeakers !== (project.num_speakers || 1) ||
        (numSpeakers === 1 &&
          (speakerId !== project.default_speaker_id ||
            ttsModel !== (project.default_tts_model || "bulbul:v4-pro"))))
  );

  // Uploading inside a Home tab turns THAT exact tab into the video's tab
  const handleUpload = async (file: File) => {
    const targetTabId = activeTabObj?.id;
    setError(null);
    setUploading(true);
    setUploadProgress({
      fileName: file.name,
      loaded: 0,
      total: Math.max(1, file.size),
      pct: 0,
      bytesPerSec: 0,
      etaSec: null,
      finalizing: false,
    });
    uploadAbortRef.current?.abort();
    const ac = new AbortController();
    uploadAbortRef.current = ac;
    try {
      const proj = await api.uploadVideo(
        file,
        {
          target_language: targetLang,
          localization_style: dubStyle,
          default_speaker_id: speakerId,
          default_tts_model: ttsModel,
        },
        (progress) => setUploadProgress(progress),
        ac.signal
      );
      await activateCreatedProject(proj, targetTabId);
    } catch (e) {
      if (!ac.signal.aborted) {
        setError(e instanceof Error ? e.message : "Upload failed");
      }
    } finally {
      if (uploadAbortRef.current === ac) uploadAbortRef.current = null;
      setUploading(false);
      setUploadProgress(null);
    }
  };

  const activateCreatedProject = async (proj: Project, targetTabId?: string) => {
    // Invalidate any earlier in-flight refreshMeta() so it cannot strip the newly created project tab
    metaReqIdRef.current += 1;
    setProjectsById((prev) => ({ ...prev, [proj.id]: proj }));
    setTabs((prev) => {
      if (targetTabId && prev.some((t) => t.id === targetTabId)) {
        return prev.map((t) =>
          t.id === targetTabId ? { ...t, kind: "project", projectId: proj.id } : t
        );
      }
      return [{ id: `proj_${proj.id}`, kind: "project", projectId: proj.id }, ...prev];
    });
    if (targetTabId) setActiveTabId(targetTabId);
    setPlayheadMs(0);
    await refreshMeta();
  };

  const handleUseSampleVideo = async () => {
    const targetTabId = activeTabObj?.id;
    setError(null);
    setLoadingSample(true);
    try {
      const proj = await api.useSampleVideo({
        target_language: targetLang,
        localization_style: dubStyle,
        default_speaker_id: speakerId,
        default_tts_model: ttsModel,
      });
      await activateCreatedProject(proj, targetTabId);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to load sample video");
    } finally {
      setLoadingSample(false);
    }
  };

  const handleImportUrl = async (url: string) => {
    const targetTabId = activeTabObj?.id;
    setError(null);
    setImportingUrl(true);
    setUrlProgress({ phase: "validating", label: "Checking URL safety...", pct: 3 });
    urlAbortRef.current?.abort();
    const ac = new AbortController();
    urlAbortRef.current = ac;
    try {
      const proj = await api.importFromUrlStream(
        url,
        {
          target_language: targetLang,
          localization_style: dubStyle,
          default_speaker_id: speakerId,
          default_tts_model: ttsModel,
        },
        (progress) => setUrlProgress(progress),
        ac.signal
      );
      await activateCreatedProject(proj, targetTabId);
    } catch (e) {
      if (ac.signal.aborted) return;
      // Inline urlError inside UploadDropzone displays this cleanly without duplicate top banners.
      throw e;
    } finally {
      if (urlAbortRef.current === ac) urlAbortRef.current = null;
      setImportingUrl(false);
      setUrlProgress(null);
    }
  };

  const handleTrim = async (startMs: number, endMs: number) => {
    if (!project) return;
    setError(null);
    const updated = await api.trimProject(project.id, startMs, endMs);
    setProjectsById((prev) => ({ ...prev, [updated.id]: updated }));
    await refreshMeta();
  };

  const handleStartDub = async () => {
    if (!project || dubStartingRef.current || project.status === "processing") return;
    dubStartingRef.current = true;
    stopAllAudio();
    setError(null);
    try {
      const effectivePreserveStems = stemsUnavailable ? false : preserveBgStems;
      await api.startDub(project.id, {
        target_language: targetLang,
        localization_style: dubStyle,
        default_speaker_id: speakerId,
        default_tts_model: ttsModel,
        num_speakers: numSpeakers,
        preserve_background_stems: effectivePreserveStems,
      });
      dismissedSpeakerPromptRef.current.delete(project.id);
      setSpeakerModalOpen(false);
      setProjectsById((prev) => {
        const cur = prev[project.id] ?? project;
        return {
          ...prev,
          [project.id]: {
            ...cur,
            target_language: targetLang,
            localization_style: dubStyle,
            default_speaker_id: speakerId,
            default_tts_model: ttsModel,
            num_speakers: numSpeakers,
            mix_qa: {
              ...(cur.mix_qa ?? {}),
              preserve_background_stems: effectivePreserveStems,
            },
            status: "processing",
            progress_step: "Starting pipeline...",
            progress_pct: 5,
            error_message: null,
          },
        };
      });
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to start Auto-Dub");
    } finally {
      dubStartingRef.current = false;
    }
  };

  const handleAssignSpeakers = async (speakerMap: Record<string, SpeakerAssignment>) => {
    if (!project) return;
    stopAllAudio();
    setError(null);
    await api.assignSpeakers(project.id, speakerMap);
    setSpeakerModalOpen(false);
    dismissedSpeakerPromptRef.current.delete(project.id);
    setProjectsById((prev) => {
      const cur = prev[project.id] ?? project;
      return {
        ...prev,
        [project.id]: {
          ...cur,
          speaker_map: speakerMap,
          status: "processing",
          progress_step: "Translating",
          progress_pct: 50,
          error_message: null,
        },
      };
    });
  };

  const handleSyncContentStudio = async () => {
    if (!project) return;
    setError(null);
    const res = await api.syncContentStudio(project.id);
    setProjectsById((prev) => ({ ...prev, [res.project.id]: res.project }));
    await refreshMeta();
  };

  const handleStartContentStudio = async (opts: ContentStudioRunOptions) => {
    if (!project) return;
    setError(null);
    try {
      await api.startContentStudioDub(project.id, opts);
      setProjectsById((prev) => {
        const cur = prev[project.id] ?? project;
        return {
          ...prev,
          [project.id]: {
            ...cur,
            cs_status: "processing",
            cs_mode: opts.input_mode,
            cs_progress_pct: 5,
            cs_progress_step: `Queued Content Studio ${opts.input_mode} dub...`,
            cs_error_message: null,
          },
        };
      });
    } catch (e) {
      throw e;
    }
  };

  const handleCancelDub = async () => {
    if (!project || cancellingDub) return;
    const targetId = project.id;
    setCancellingDub(true);
    setError(null);
    try {
      const updated = await api.cancelDub(targetId);
      setProjectsById((prev) => ({ ...prev, [targetId]: updated }));
      setPipelineAnim((cur) => (cur && cur.projectId === targetId ? null : cur));
      await refreshMeta();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to cancel dubbing job");
    } finally {
      setCancellingDub(false);
    }
  };

  const handleRedub = async (
    segmentId: string,
    payload: {
      target: "beta" | "baseline";
      dub_text?: string;
      emotion_label?: string;
      speaker_id?: string;
      tts_model?: string;
      language_code?: string;
      pro_params?: ProParams;
      force_refresh?: boolean;
    }
  ) => {
    setError(null);
    try {
      const res = await api.redubSegment(segmentId, payload);
      setProjectsById((prev) => ({ ...prev, [res.project.id]: res.project }));
      await refreshMeta();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Re-dub failed");
      throw e;
    }
  };

  const handleRebuildExport = async (
    duckVolume: number,
    srtMode: "dub" | "bilingual",
    mastering?: {
      eq_match_strength: number;
      vocal_suppress_bed: boolean;
      dynamic_ducking: boolean;
      preserve_background_stems?: boolean;
      advanced_filters?: boolean;
      skip_video_mux?: boolean;
    },
    projectIdOverride?: string
  ) => {
    const targetId = projectIdOverride ?? project?.id;
    if (!targetId) return;
    const reqId = (mixReqIdByProjRef.current[targetId] ?? 0) + 1;
    mixReqIdByProjRef.current[targetId] = reqId;
    if (
      mastering?.preserve_background_stems !== undefined &&
      targetId === activeProjectIdRef.current
    ) {
      setPreserveBgStems(Boolean(mastering.preserve_background_stems));
    }
    const updated = await api.exportProject(targetId, {
      original_duck_volume: duckVolume,
      srt_mode: srtMode,
      ...(mastering ?? {}),
    });
    if (reqId !== mixReqIdByProjRef.current[targetId]) return;
    if (deletedIdsRef.current.has(updated.id)) return;
    setProjectsById((prev) => ({ ...prev, [updated.id]: updated }));
    if (!mastering?.skip_video_mux) {
      await refreshMeta();
    }
  };

  // Clear pending debounced stem-volume update when switching away from a project tab
  useEffect(() => {
    if (stemVolTimerRef.current !== null) {
      window.clearTimeout(stemVolTimerRef.current);
      stemVolTimerRef.current = null;
    }
  }, [activeProjectId]);

  useEffect(() => {
    return () => {
      Object.values(stemProgTimersRef.current).forEach((id) => window.clearInterval(id));
      Object.values(stemClearTimersRef.current).forEach((id) => window.clearTimeout(id));
      stemProgTimersRef.current = {};
      stemClearTimersRef.current = {};
      if (stemVolTimerRef.current !== null) window.clearTimeout(stemVolTimerRef.current);
      if (feedbackTimerRef.current !== null) window.clearTimeout(feedbackTimerRef.current);
    };
  }, []);

  // Top-bar toggle: pre-dub just flips preference; completed video shows inline % ONLY on that toggle (no full-screen animation)
  const handleTogglePreserveStems = async (nextOn: boolean) => {
    if (stemsUnavailable) {
      setPreserveBgStems(false);
      return;
    }
    setPreserveBgStems(nextOn);
    if (!project || project.status !== "completed") return;
    const targetProjId = project.id;
    const nextDuck = nextOn ? (stemVolumeDraft > 0.01 ? stemVolumeDraft : 0.5) : 0.0;
    if (nextOn && stemVolumeDraft <= 0.01) setStemVolumeDraft(0.5);

    const clearBusy = () => {
      setStemBusyByProj((prev) => {
        if (!(targetProjId in prev)) return prev;
        const next = { ...prev };
        delete next[targetProjId];
        return next;
      });
    };

    if (stemProgTimersRef.current[targetProjId] !== undefined) {
      window.clearInterval(stemProgTimersRef.current[targetProjId]);
      delete stemProgTimersRef.current[targetProjId];
    }
    if (stemClearTimersRef.current[targetProjId] !== undefined) {
      window.clearTimeout(stemClearTimersRef.current[targetProjId]);
      delete stemClearTimersRef.current[targetProjId];
    }
    // Use -1 sentinel for honest indeterminate progress instead of frozen 1%/2%
    setStemBusyByProj((prev) => ({ ...prev, [targetProjId]: -1 }));

    setError(null);
    try {
      await handleRebuildExport(
        nextDuck,
        project.last_srt_mode ?? "dub",
        {
          eq_match_strength: Number(project.mix_qa?.eq_match_strength ?? 0),
          vocal_suppress_bed: Boolean(project.mix_qa?.vocal_suppress_bed),
          dynamic_ducking: nextOn ? true : Boolean(project.mix_qa?.dynamic_ducking),
          preserve_background_stems: nextOn,
          advanced_filters: Boolean(project.mix_qa?.advanced_filters),
        },
        targetProjId
      );
      if (stemProgTimersRef.current[targetProjId] !== undefined) {
        window.clearInterval(stemProgTimersRef.current[targetProjId]);
        delete stemProgTimersRef.current[targetProjId];
      }
      setStemBusyByProj((prev) => ({ ...prev, [targetProjId]: 100 }));
      stemClearTimersRef.current[targetProjId] = window.setTimeout(() => {
        delete stemClearTimersRef.current[targetProjId];
        clearBusy();
      }, 450);
    } catch (e) {
      if (stemProgTimersRef.current[targetProjId] !== undefined) {
        window.clearInterval(stemProgTimersRef.current[targetProjId]);
        delete stemProgTimersRef.current[targetProjId];
      }
      clearBusy();
      if (activeProjectIdRef.current === targetProjId) {
        setPreserveBgStems(!nextOn);
        setError(e instanceof Error ? e.message : "Failed to update background stems");
      }
    }
  };

  const handleStemVolumeChange = (val: number) => {
    setStemVolumeDraft(val);
    if (!project || project.status !== "completed" || !preserveBgStems) return;
    const targetProjId = project.id;
    const srtMode = project.last_srt_mode ?? "dub";
    const eqMatchStrength = Number(project.mix_qa?.eq_match_strength ?? 0);
    const vocalSuppressBed = Boolean(project.mix_qa?.vocal_suppress_bed);
    const advFilters = Boolean(project.mix_qa?.advanced_filters);
    if (stemVolTimerRef.current !== null) window.clearTimeout(stemVolTimerRef.current);
    stemVolTimerRef.current = window.setTimeout(() => {
      stemVolTimerRef.current = null;
      void handleRebuildExport(
        val,
        srtMode,
        {
          eq_match_strength: eqMatchStrength,
          vocal_suppress_bed: vocalSuppressBed,
          dynamic_ducking: true,
          preserve_background_stems: true,
          advanced_filters: advFilters,
          skip_video_mux: true,
        },
        targetProjId
      ).catch((e) => {
        if (activeProjectIdRef.current === targetProjId) {
          const rollback =
            typeof project.original_duck_volume === "number" && project.original_duck_volume > 0.01
              ? project.original_duck_volume
              : 0.5;
          setStemVolumeDraft(rollback);
          setError(e instanceof Error ? e.message : "Failed to update background level");
        }
      });
    }, 280);
  };

  const handleFlagSubmit = async (payload: {
    severity: "P0" | "P1" | "P2" | "P3";
    category: string;
    title: string;
    notes: string;
  }) => {
    if (!flagSegment || !project) return;
    await api.createBug({
      project_id: project.id,
      segment_id: flagSegment.id,
      ...payload,
    });
    await refreshMeta();
  };

  const handleExportFeedback = async () => {
    const res = await api.exportFeedback();
    return res.markdown;
  };

  const handleTopExportFeedback = async () => {
    if (exportingFeedback) return;
    setExportingFeedback(true);
    setError(null);
    try {
      await handleExportFeedback();
      setFeedbackExported(true);
      if (feedbackTimerRef.current !== null) {
        window.clearTimeout(feedbackTimerRef.current);
      }
      feedbackTimerRef.current = window.setTimeout(() => {
        feedbackTimerRef.current = null;
        setFeedbackExported(false);
      }, 2500);
      const link = document.createElement("a");
      link.href = "/api/feedback/download";
      link.download = "FEEDBACK.md";
      document.body.appendChild(link);
      link.click();
      link.remove();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to export feedback.");
    } finally {
      setExportingFeedback(false);
    }
  };

  const applyDryRunChange = async (nextDry: boolean) => {
    setTogglingMode(true);
    setError(null);
    try {
      const updated = await api.updateSettings({ dry_run: nextDry });
      setAppSettings(updated);
      setHealth((prev) =>
        prev
          ? {
              ...prev,
              dry_run: updated.dry_run,
              has_api_key: updated.has_api_key,
              ledger: updated.ledger,
            }
          : prev
      );
      refreshMeta();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to switch API mode");
    } finally {
      setTogglingMode(false);
    }
  };

  const handleToggleDryRun = async () => {
    if (!health || togglingMode) return;
    const nextDry = !health.dry_run;
    if (!nextDry && !health.has_api_key) {
      setSettingsOpen(true);
      return;
    }
    if (!nextDry) {
      let skipConfirm = false;
      try {
        skipConfirm = window.sessionStorage.getItem(LIVE_CONFIRM_SKIP_KEY) === "1";
      } catch {
        // ignore storage errors
      }
      if (!skipConfirm) {
        setLiveConfirmSkipSession(false);
        setLiveConfirmOpen(true);
        return;
      }
    }
    await applyDryRunChange(nextDry);
  };

  return (
    <div className="flex min-h-screen w-full flex-col overflow-x-clip bg-canvas text-ink">
      <a
        href="#main-content"
        className="fixed start-3 top-3 z-[100] -translate-y-24 rounded-lg bg-sig-or px-3.5 py-2 text-xs font-semibold text-sig-on-or shadow-lg transition-transform focus:translate-y-0 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sig-ind"
      >
        Skip to main content
      </a>
      <TopBar
        health={health}
        activeTtsModel={activeTtsModel}
        onToggleDryRun={() => void handleToggleDryRun()}
        togglingMode={togglingMode}
        onExportFeedback={() => void handleTopExportFeedback()}
        exportingFeedback={exportingFeedback}
        feedbackExported={feedbackExported}
        onOpenSettings={() => setSettingsOpen(true)}
        onToggleXRay={() => {
          setXrayOpen((v) => !v);
          refreshMeta();
        }}
        xrayOpen={xrayOpen}
        labMode={labMode}
        onGoHome={() => {
          const existingHome = tabs.find((tb) => tb.kind === "home");
          if (existingHome) handleSelectTab(existingHome.id);
          else handleNewHomeTab();
        }}
      />

      <div className={`flex flex-1 ${tabLayout === "vertical" ? "flex-col md:flex-row" : "flex-col"}`}>
        <ProjectTabBar
          tabs={tabs}
          projectsBySummary={projectsBySummary}
          savedCount={savedProjects.length}
          activeTabId={activeTabObj?.id ?? ""}
          layout={tabLayout}
          onSelectTab={handleSelectTab}
          onNewHomeTab={handleNewHomeTab}
          onCloseTab={handleCloseTab}
          onRenameTab={handleRenameTab}
        />

        <div className="flex min-w-0 flex-1 flex-col">
        <main id="main-content" tabIndex={-1} className="mx-auto w-full min-w-0 max-w-[1600px] flex-1 overflow-x-clip px-3 pt-4 pb-8 outline-none sm:px-5 sm:pt-4 sm:pb-10">
        {health?.public_demo_mode && !warnDismissed && (
          <div className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-sig-am/35 bg-sig-am/10 px-4 py-2.5 text-xs text-sig-am-ink">
            <div className="flex items-center gap-2">
              <AlertTriangle className="h-4 w-4 shrink-0" />
              <span>
                <strong>{t("app.tempWarningTitle")}</strong>{" "}
                {t("app.tempWarningBody")}
              </span>
            </div>
            <button
              type="button"
              onClick={() => setWarnDismissed(true)}
              aria-label="Dismiss warning"
              className="shrink-0 rounded-md p-1 text-sig-am-ink/80 hover:bg-canvas/50 hover:text-ink"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        )}

        {error && (
          <div
            role="alert"
            className="mb-4 flex items-start justify-between gap-3 rounded-lg border border-sig-no bg-sig-no/10 px-4 py-3 text-sm text-sig-no-ink"
          >
            <span>{error}</span>
            <button
              type="button"
              onClick={() => setError(null)}
              aria-label={t("common.dismiss")}
              className="shrink-0 rounded-md p-0.5 text-sig-no-ink hover:bg-canvas/50"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        )}

        {activeTabObj?.kind === "project" && Boolean(project) && (
          <DubConfigBar
            catalog={catalog}
            targetLang={targetLang}
            dubStyle={dubStyle}
            speakerId={speakerId}
            ttsModel={ttsModel}
            numSpeakers={numSpeakers}
            onNumSpeakersChange={setNumSpeakers}
            projectStatus={project?.status}
            detectedSpeakersCount={project?.detected_speakers?.length ?? 0}
            onOpenSpeakers={() => {
              if (project) dismissedSpeakerPromptRef.current.delete(project.id);
              setSpeakerModalOpen(true);
            }}
            preserveStems={stemsUnavailable ? false : preserveBgStems}
            onPreserveStemsChange={handleTogglePreserveStems}
            stemSeparatorAvailable={stemSeparatorAvailable}
            activeStemDevice={activeStemDevice}
            publicDemoMode={Boolean(appSettings?.public_demo_mode ?? health?.public_demo_mode)}
            stemBusyPct={stemBusyPct}
            stemVolume={stemVolumeDraft}
            onStemVolumeChange={handleStemVolumeChange}
            onOpenSettings={() => setSettingsOpen(true)}
            onTargetLangChange={handleTargetLangChange}
            onDubStyleChange={setDubStyle}
            onVoiceChange={(nextSp, nextModel) => {
              setSpeakerId(nextSp);
              setTtsModel(nextModel);
            }}
            compact={project?.status === "completed"}
            showRedubAction={
              project?.status === "completed" ||
              project?.status === "processing" ||
              project?.status === "awaiting_voices" ||
              project?.status === "error"
            }
            hasConfigChanged={hasConfigChanged}
            isProcessing={project?.status === "processing"}
            isLiveMode={health ? !health.dry_run : false}
            progressPct={project?.progress_pct ?? 0}
            onRedubVideo={handleStartDub}
          />
        )}

        <div key={activeTabObj?.id ?? "none"} className="tab-panel-enter">
        {activeTabObj?.kind === "home" ? (
          <UploadDropzone
            project={null}
            savedProjects={savedProjects}
            limits={health?.limits}
            sessionWipeOnClose={Boolean(health?.session_wipe_on_close)}
            ttsModel={ttsModel}
            uploading={uploading}
            uploadProgress={uploadProgress}
            sampleVideo={sampleVideo}
            loadingSample={loadingSample}
            importingUrl={importingUrl}
            urlProgress={urlProgress}
            onUpload={handleUpload}
            onUseSample={handleUseSampleVideo}
            onImportUrl={handleImportUrl}
            onStartDub={handleStartDub}
            onOpenProject={handleOpenProject}
            onOpenAllSaved={handleOpenLibraryTab}
            onCancelUpload={() => uploadAbortRef.current?.abort()}
            onCancelUrlImport={() => urlAbortRef.current?.abort()}
            isLiveMode={health ? !health.dry_run : false}
            onDeleteProject={(id) => {
              setConfirmError(null);
              setConfirmState({
                title: "Delete video?",
                body: "This removes the uploaded clip, cached audio, and exports permanently.",
                confirmLabel: t("app.deleteVideo"),
                onConfirm: () => handleDeleteProject(id),
              });
            }}
          />
        ) : activeTabObj?.kind === "library" ? (
          <Suspense fallback={<div className="py-16 text-center text-sm text-mute">{t("app.loadingProject")}</div>}>
            <SavedVideosLibrary
              projects={savedProjects}
              onOpenProject={handleOpenProject}
              onDeleteProject={(id) =>
                setConfirmState({
                  title: "Delete video?",
                  body: "This removes the uploaded clip, cached audio, and exports permanently.",
                  confirmLabel: t("app.deleteVideo"),
                  onConfirm: () => handleDeleteProject(id),
                })
              }
            />
          </Suspense>
        ) : !project ? (
          <div className="py-16 text-center text-sm text-mute">{t("app.loadingProject")}</div>
        ) : showPipelineScreen ? (
          <div className="mx-auto max-w-5xl py-6">
            <Suspense fallback={<div className="py-16 text-center text-sm text-mute">{t("app.loadingProject")}</div>}>
              <PipelineMap
                project={project}
                sttModel={activeSttModel}
                translateModel={activeTranslateModel}
                emotionEngine={activeEmotionEngine}
                llmModel={activeLlmModel}
                ttsModel={project.default_tts_model || ttsModel}
                overrideStageKey={animDone ? "Muxing" : animStage?.key || null}
                overrideStepLabel={
                  animDone
                    ? "Ready — opening studio..."
                    : animCaughtUp
                    ? project.progress_step || animStage?.label || null
                    : animStage?.label || null
                }
                overridePct={
                  animDone
                    ? 100
                    : animCaughtUp
                    ? Math.max(animStage?.pct ?? 4, project.progress_pct ?? 0)
                    : animStage?.pct ?? Math.max(4, project.progress_pct ?? 0)
                }
                allDone={animDone}
                exiting={Boolean(pipelineAnim?.exiting)}
                preserveBackgroundStems={preserveBgStems && !stemsUnavailable}
                stemDevice={appSettings?.active_stem_device ?? health?.active_stem_device ?? "cpu"}
                onCancelDub={() => void handleCancelDub()}
                cancellingDub={cancellingDub}
                onSkipToStudio={() => {
                  setStudioRevealId(project.id);
                  setPipelineAnim(null);
                }}
              />
            </Suspense>
          </div>
        ) : project.status === "awaiting_voices" ? (
          <div className="mx-auto max-w-3xl py-8">
            <div className="studio-card space-y-5 p-6 text-center">
              <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-xl border border-sig-am/30 bg-sig-am/[0.12] text-sig-am-ink">
                <Users className="h-6 w-6" />
              </div>
              <div className="space-y-1.5">
                <h2 className="text-lg font-semibold text-ink">
                  {project.detected_speakers?.length || project.num_speakers || 1}{" "}
                  {(project.detected_speakers?.length || project.num_speakers || 1) === 1
                    ? "speaker detected"
                    : "speakers detected"}
                </h2>
                <p className="mx-auto max-w-md text-xs leading-relaxed text-mute">
                  Transcription and diarization are complete. Preview each detected speaker clip and assign a dubbing voice to continue.
                </p>
              </div>
              {project.detected_speakers && project.detected_speakers.length > 0 && (
                <div className="flex flex-wrap items-center justify-center gap-2">
                  {project.detected_speakers.map((sp) => (
                    <span
                      key={sp.label}
                      className="font-mono-num rounded-lg border border-hair/[0.09] bg-panel px-3 py-1.5 text-[11px] text-ink-2"
                    >
                      {sp.display_name} · {sp.segment_count}{" "}
                      {sp.segment_count === 1 ? "line" : "lines"} ·{" "}
                      {formatTimecodeMs(sp.total_duration_ms, true)}
                    </span>
                  ))}
                </div>
              )}
              <div className="flex flex-wrap items-center justify-center gap-2.5 pt-1">
                <button
                  type="button"
                  onClick={() => {
                    dismissedSpeakerPromptRef.current.delete(project.id);
                    setSpeakerModalOpen(true);
                  }}
                  className="studio-btn studio-btn-primary h-10 px-5 text-sm"
                >
                  <Users className="h-4 w-4" />
                  <span>Assign Speaker Voices</span>
                </button>
              </div>
            </div>
          </div>
        ) : project.status !== "completed" ? (
          <UploadDropzone
            project={project}
            limits={health?.limits}
            sessionWipeOnClose={Boolean(health?.session_wipe_on_close)}
            ttsModel={ttsModel}
            uploading={uploading}
            uploadProgress={uploadProgress}
            onUpload={handleUpload}
            onTrim={project.status === "uploaded" ? handleTrim : undefined}
            onStartDub={handleStartDub}
            onCancelUpload={() => uploadAbortRef.current?.abort()}
            onRetryDub={handleStartDub}
            isLiveMode={health ? !health.dry_run : false}
          />
        ) : (
          <div
            className={`space-y-3 ${
              studioRevealId === project.id ? "pipe-studio-enter" : ""
            }`}
          >
            {/* Compact Project Toolbar (replaces floating Upload/Delete buttons) */}
            <header className="flex flex-wrap items-center justify-between gap-3 border-b border-hair/[0.08] pb-2.5">
              <div className="flex min-w-0 items-center gap-2.5">
                <h2 dir="auto" className="truncate text-sm font-semibold text-ink">
                  {project.title}
                </h2>
                <span className="font-mono-num shrink-0 rounded-md bg-inset px-2 py-0.5 text-[11px] text-mute">
                  {formatTimecodeMs(project.duration_ms, true)}
                </span>
                <span className="shrink-0 rounded-md bg-sig-ind/[0.12] px-2 py-0.5 text-[11px] font-medium text-sig-ind-ink">
                  {project.source_language && project.source_language !== "unknown"
                    ? `${project.source_language.split("-")[0].toUpperCase()} → ${project.target_language.split("-")[0].toUpperCase()}`
                    : project.target_language.toUpperCase()}
                </span>
              </div>

              <div className="flex shrink-0 flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => setExportOpen(true)}
                  aria-label={t("app.downloadVideo")}
                  title={
                    project.mix_qa?.export_stale
                      ? t("app.downloadVideoStaleTitle")
                      : t("app.downloadVideoTitle")
                  }
                  className="studio-btn studio-btn-primary h-8 px-3.5 text-xs font-semibold"
                >
                  <Download className="h-3.5 w-3.5" />
                  <span>{t("app.downloadVideo")}</span>
                  {project.mix_qa?.export_stale && (
                    <span
                      aria-hidden="true"
                      className="ms-0.5 h-2 w-2 rounded-full bg-sig-am ring-2 ring-canvas/60"
                    />
                  )}
                </button>
                {((project.detected_speakers?.length ?? 0) > 1 || (project.num_speakers ?? 1) > 1) && (
                  <button
                    type="button"
                    onClick={() => setSpeakerModalOpen(true)}
                    className="studio-btn studio-btn-secondary h-8 px-3 text-xs"
                    title="Reassign voices for detected speakers without re-running STT"
                  >
                    <Users className="h-3.5 w-3.5 text-sig-am-ink" />
                    <span>Speakers</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={handleNewHomeTab}
                  className="studio-btn studio-btn-secondary h-8 px-3 text-xs"
                >
                  <Plus className="h-3.5 w-3.5" />
                  <span>{t("app.uploadAnother")}</span>
                </button>
                <button
                  type="button"
                  onClick={() =>
                    setConfirmState({
                      title: `Delete "${project.title}"?`,
                      body: "This removes the uploaded clip, dubbed stems, and exports permanently.",
                      confirmLabel: t("app.deleteVideo"),
                      onConfirm: () => handleDeleteProject(project.id),
                    })
                  }
                  aria-label={t("app.deleteVideo")}
                  title={t("app.deleteVideo")}
                  className="studio-btn studio-btn-secondary h-8 w-8 p-0 text-mute hover:border-sig-no/40 hover:bg-sig-no/10 hover:text-sig-no-ink"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </div>
            </header>

            <div className="grid min-w-0 items-stretch gap-4 lg:grid-cols-[minmax(0,1.06fr)_minmax(0,0.94fr)] lg:gap-4">
              <div className="min-w-0 space-y-3">
                <DualVideoPlayer
                  key={`${project.id}_${project.target_language}_${project.default_speaker_id}_${project.default_tts_model ?? ""}`}
                  project={project}
                  seekMs={seekMs}
                  pauseSignal={videoPauseSignal}
                  togglePlaySignal={videoTogglePlaySignal}
                  onPlaybackStart={() => {
                    setPreviewPauseSignal((n) => n + 1);
                    setCsPauseSignal((n) => n + 1);
                  }}
                  onSeekHandled={() => setSeekMs(null)}
                  onTimeUpdateMs={setPlayheadMs}
                  activeSegment={activeSegment}
                />
                <LiveTonePanel
                  key={`tone_${project.id}`}
                  project={project}
                  onRedub={handleStartDub}
                  onApplyLive={handleRebuildExport}
                />
                <ContentStudioCard
                  key={project.id}
                  project={project}
                  catalog={catalog}
                  pauseSignal={csPauseSignal}
                  isLiveMode={health ? !health.dry_run : false}
                  onStart={handleStartContentStudio}
                  onSync={handleSyncContentStudio}
                  onVideoPlay={() => {
                    setVideoPauseSignal((n) => n + 1);
                    setPreviewPauseSignal((n) => n + 1);
                  }}
                />
              </div>

              <div className="relative min-w-0 lg:min-h-[540px]">
                <div className="studio-card flex flex-col overflow-hidden lg:absolute lg:inset-0">
                  <SegmentTimeline
                    key={project.id}
                    segments={project.segments}
                    catalog={catalog}
                    targetLanguage={project.target_language}
                    baselineModel={health?.models?.tts_baseline || "bulbul:v4-flash"}
                    numSpeakers={project.num_speakers ?? 1}
                    isLiveMode={health ? !health.dry_run : false}
                    labMode={labMode}
                    activeSegmentId={activeSegment?.id ?? null}
                    pauseSignal={previewPauseSignal}
                    onPreviewPlay={() => {
                      setVideoPauseSignal((n) => n + 1);
                      setCsPauseSignal((n) => n + 1);
                    }}
                    onJumpTo={(ms) => setSeekMs(ms)}
                    onRedub={handleRedub}
                    onFlagBug={(seg) => setFlagSegment(seg)}
                  />
                </div>
              </div>
            </div>
          </div>
        )}
        </div>
      </main>
      <Footer models={health?.models} />
      </div>
      </div>

      <Suspense fallback={null}>
        {speakerModalOpen && project && (
          <SpeakerAssignModal
            project={project}
            catalog={catalog}
            preferredSpeakerId={speakerId}
            preferredModelId={ttsModel}
            onClose={() => {
              if (project.status === "awaiting_voices") {
                dismissedSpeakerPromptRef.current.add(project.id);
              }
              setSpeakerModalOpen(false);
            }}
            onSubmit={handleAssignSpeakers}
          />
        )}

        {exportOpen && project && (
          <ExportModal
            project={project}
            onClose={() => setExportOpen(false)}
            onRebuild={handleRebuildExport}
          />
        )}

        {flagSegment && (
          <FlagQuirkModal
            segment={flagSegment}
            onClose={() => setFlagSegment(null)}
            onSubmit={handleFlagSubmit}
          />
        )}

        {settingsOpen && (
          <SettingsModal
            tabLayout={tabLayout}
            onTabLayoutChange={handleTabLayoutChange}
            labMode={labMode}
            onLabModeChange={handleLabModeChange}
            onExportFeedback={() => void handleTopExportFeedback()}
            exportingFeedback={exportingFeedback}
            feedbackExported={feedbackExported}
            onToggleXRay={() => {
              setXrayOpen((v) => !v);
              refreshMeta();
            }}
            xrayOpen={xrayOpen}
            onClose={() => setSettingsOpen(false)}
            onSaved={() => {
              api.catalog().then((c) => {
                setCatalog(c);
                const enabled = c.enabled_tts_models ?? ["bulbul:v4-pro", "bulbul:v4-flash", "bulbul:v3"];
                if (!enabled.includes(ttsModel)) {
                  const nextModel = enabled[0];
                  const nextKey =
                    nextModel === "bulbul:v4-pro"
                      ? "pro"
                      : nextModel === "bulbul:v4-flash"
                      ? "flash"
                      : "v3";
                  setTtsModel(nextModel);
                  if (nextModel === "bulbul:v3") {
                    const firstV3 = c.speakers.find((sp) => sp.models?.includes("v3"));
                    if (firstV3) setSpeakerId(firstV3.id);
                  } else {
                    const match = c.speakers.find(
                      (sp) => sp.lang === targetLang && sp.models?.includes(nextKey)
                    );
                    const defId = c.default_speaker_by_lang?.[targetLang];
                    const defSp = defId
                      ? c.speakers.find((sp) => sp.id === defId && sp.models?.includes(nextKey))
                      : undefined;
                    const fallback = c.speakers.find((sp) => sp.models?.includes(nextKey));
                    const chosen = match ?? defSp ?? fallback;
                    if (chosen) setSpeakerId(chosen.id);
                  }
                }
              }).catch((e) => {
                setError(e instanceof Error ? e.message : "Failed to reload voice catalog");
              });
              refreshMeta();
            }}
          />
        )}

        {xrayOpen && (
          <BetaXRayDrawer
            open={xrayOpen}
            onClose={() => setXrayOpen(false)}
            activeTtsModel={activeTtsModel}
            telemetry={telemetry}
            hostedQuota={health?.hosted_quota}
            bugs={bugs}
            segments={project?.segments ?? []}
            onExportFeedback={handleExportFeedback}
          />
        )}
      </Suspense>

      {confirmState && (
        <Modal
          ariaLabel={confirmState.title}
          onClose={() => {
            if (!confirmBusy) {
              setConfirmError(null);
              setConfirmState(null);
            }
          }}
          maxWidthClass="max-w-sm"
        >
          <div className="space-y-4 p-5">
            <div>
              <div className="font-mono-num text-[11px] uppercase text-sig-no-ink">Confirm Action</div>
              <h3 className="mt-1 text-base font-bold text-ink">{confirmState.title}</h3>
              <p className="mt-1 text-xs leading-relaxed text-mute">{confirmState.body}</p>
            </div>
            {confirmError && (
              <div role="alert" className="rounded-lg border border-sig-no/50 bg-sig-no/10 px-3 py-2 text-xs text-sig-no-ink">
                {confirmError}
              </div>
            )}
            <div className="flex justify-end gap-2">
              <button
                type="button"
                disabled={confirmBusy}
                onClick={() => {
                  setConfirmError(null);
                  setConfirmState(null);
                }}
                className="studio-btn studio-btn-ghost px-4 py-1.5 text-xs disabled:opacity-50"
              >
                {t("common.cancel")}
              </button>
              <button
                type="button"
                disabled={confirmBusy}
                onClick={async () => {
                  const fn = confirmState.onConfirm;
                  setConfirmBusy(true);
                  setConfirmError(null);
                  try {
                    await fn();
                    setConfirmState(null);
                  } catch (e) {
                    setConfirmError(e instanceof Error ? e.message : "Action failed.");
                  } finally {
                    setConfirmBusy(false);
                  }
                }}
                className="rounded-lg border border-sig-no bg-sig-no px-4 py-1.5 text-xs font-bold text-sig-on-no transition hover:brightness-105 disabled:opacity-60"
              >
                {confirmBusy ? "Working…" : confirmState.confirmLabel}
              </button>
            </div>
          </div>
        </Modal>
      )}

      {liveConfirmOpen && (
        <Modal
          ariaLabel="Switch to LIVE API mode?"
          onClose={() => setLiveConfirmOpen(false)}
          maxWidthClass="max-w-sm"
        >
          <div className="space-y-4 p-5">
            <div>
              <div className="font-mono-num text-[11px] uppercase text-sig-or-ink">Billing Mode</div>
              <h3 className="mt-1 text-base font-bold text-ink">Switch to LIVE API mode?</h3>
              <p className="mt-1 text-xs leading-relaxed text-mute">
                New dubs, uncached line edits, and Content Studio runs will use real Sarvam API credits. Previously cached segments stay free.
              </p>
            </div>
            <label className="flex cursor-pointer items-center gap-2 text-xs text-ink-2">
              <input
                type="checkbox"
                checked={liveConfirmSkipSession}
                onChange={(e) => setLiveConfirmSkipSession(e.target.checked)}
                className="h-4 w-4 accent-[var(--or)]"
              />
              <span>Don&apos;t ask again this session</span>
            </label>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setLiveConfirmOpen(false)}
                className="studio-btn studio-btn-ghost px-4 py-1.5 text-xs"
              >
                {t("common.cancel")}
              </button>
              <button
                type="button"
                onClick={() => {
                  if (liveConfirmSkipSession) {
                    try {
                      window.sessionStorage.setItem(LIVE_CONFIRM_SKIP_KEY, "1");
                    } catch {
                      // ignore storage errors
                    }
                  }
                  setLiveConfirmOpen(false);
                  void applyDryRunChange(false);
                }}
                className="studio-btn studio-btn-primary px-4 py-1.5 text-xs font-bold"
              >
                Switch to LIVE
              </button>
            </div>
          </div>
        </Modal>
      )}

    </div>
  );
}
