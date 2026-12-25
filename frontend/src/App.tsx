import { useCallback, useEffect, useMemo, useState } from "react";
import { AlertTriangle, Trash2, X } from "lucide-react";
import { api } from "./api/client";
import { BetaXRayDrawer } from "./components/BetaXRayDrawer";
import { DualVideoPlayer } from "./components/DualVideoPlayer";
import { DubConfigBar } from "./components/DubConfigBar";
import { ExportModal } from "./components/ExportModal";
import { FlagQuirkModal } from "./components/FlagQuirkModal";
import { Footer } from "./components/Footer";
import { ProjectTabBar } from "./components/ProjectTabBar";
import { SegmentTimeline } from "./components/SegmentTimeline";
import { SettingsModal } from "./components/SettingsModal";
import { TopBar } from "./components/TopBar";
import { UploadDropzone } from "./components/UploadDropzone";
import type {
  BugTicket,
  ConfigCatalog,
  HealthInfo,
  ProParams,
  Project,
  ProjectSummary,
  Segment,
  TelemetrySummary,
} from "./types";

const OPEN_TABS_KEY = "dubsync_open_tabs";
const ACTIVE_TAB_KEY = "dubsync_active_tab";

function readJsonStorage<T>(key: string, fallback: T): T {
  try {
    const raw = window.localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

export default function App() {
  const [catalog, setCatalog] = useState<ConfigCatalog | null>(null);
  const [health, setHealth] = useState<HealthInfo | null>(null);
  const [telemetry, setTelemetry] = useState<TelemetrySummary | null>(null);
  const [bugs, setBugs] = useState<BugTicket[]>([]);

  const [savedProjects, setSavedProjects] = useState<ProjectSummary[]>([]);
  const [openTabIds, setOpenTabIds] = useState<string[]>(() =>
    readJsonStorage<string[]>(OPEN_TABS_KEY, [])
  );
  const [activeTab, setActiveTab] = useState<string>(() => {
    try {
      return window.localStorage.getItem(ACTIVE_TAB_KEY) || "home";
    } catch {
      return "home";
    }
  });
  const [projectsById, setProjectsById] = useState<Record<string, Project>>({});

  const [targetLang, setTargetLang] = useState("hi-IN");
  const [dubStyle, setDubStyle] = useState("hinglish_creator");
  const [speakerId, setSpeakerId] = useState("rehan_hi_social");

  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [seekMs, setSeekMs] = useState<number | null>(null);
  const [playheadMs, setPlayheadMs] = useState(0);
  const [videoPauseSignal, setVideoPauseSignal] = useState(0);
  const [previewPauseSignal, setPreviewPauseSignal] = useState(0);

  const [exportOpen, setExportOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [xrayOpen, setXrayOpen] = useState(false);
  const [flagSegment, setFlagSegment] = useState<Segment | null>(null);
  const [warnDismissed, setWarnDismissed] = useState(false);

  const project = activeTab !== "home" ? projectsById[activeTab] ?? null : null;

  // Persist open tabs and active tab across reloads
  useEffect(() => {
    try {
      window.localStorage.setItem(OPEN_TABS_KEY, JSON.stringify(openTabIds));
    } catch {
      // ignore storage quota errors
    }
  }, [openTabIds]);

  useEffect(() => {
    try {
      window.localStorage.setItem(ACTIVE_TAB_KEY, activeTab);
    } catch {
      // ignore storage quota errors
    }
  }, [activeTab]);

  // Warn user before closing/leaving the browser when temporary session data exists
  const hasProcessingJob = useMemo(
    () => Object.values(projectsById).some((p) => p.status === "processing"),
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

  const refreshMeta = useCallback(async () => {
    try {
      const [h, t, b, list] = await Promise.all([
        api.health(),
        api.telemetry(),
        api.listBugs(),
        api.listProjects(),
      ]);
      setHealth(h);
      setTelemetry(t);
      setBugs(b);
      setSavedProjects(list);
      // Prune stale tab IDs that no longer exist on the server
      const validIds = new Set(list.map((p) => p.id));
      setOpenTabIds((prev) => {
        if (prev.length === 0 && !window.localStorage.getItem(OPEN_TABS_KEY)) {
          // First load: open up to 5 saved projects as tabs automatically
          return list.slice(0, 5).map((p) => p.id);
        }
        return prev.filter((id) => validIds.has(id));
      });
      setActiveTab((prev) => (prev !== "home" && !validIds.has(prev) ? "home" : prev));
    } catch {
      // ignore transient startup poll
    }
  }, []);

  useEffect(() => {
    api.catalog().then((c) => {
      setCatalog(c);
      setSpeakerId(c.default_speaker_by_lang["hi-IN"] || "rehan_hi_social");
    });
    refreshMeta();
  }, [refreshMeta]);

  // Lazy-load full project details whenever switching to a project tab
  useEffect(() => {
    if (activeTab === "home") return;
    if (projectsById[activeTab]) return;
    api
      .getProject(activeTab)
      .then((proj) => {
        setProjectsById((prev) => ({ ...prev, [proj.id]: proj }));
      })
      .catch((e) => {
        setError(e instanceof Error ? e.message : "Failed to load project");
        setActiveTab("home");
      });
  }, [activeTab, projectsById]);

  // Poll processing job progress for any open processing project
  useEffect(() => {
    const processingIds = Object.values(projectsById)
      .filter((p) => p.status === "processing")
      .map((p) => p.id);
    if (processingIds.length === 0) return;

    const timer = setInterval(async () => {
      try {
        const updates = await Promise.all(processingIds.map((id) => api.getProject(id)));
        let anyFinished = false;
        setProjectsById((prev) => {
          const next = { ...prev };
          for (const u of updates) {
            next[u.id] = u;
            if (u.status !== "processing") anyFinished = true;
          }
          return next;
        });
        if (anyFinished) refreshMeta();
      } catch {
        // ignore poll error
      }
    }, 600);
    return () => clearInterval(timer);
  }, [projectsById, refreshMeta]);

  const stopAllAudio = useCallback(() => {
    setVideoPauseSignal((n) => n + 1);
    setPreviewPauseSignal((n) => n + 1);
  }, []);

  const openTabs = useMemo<ProjectSummary[]>(() => {
    const byId = new Map(savedProjects.map((p) => [p.id, p]));
    return openTabIds
      .map((id) => {
        const summary = byId.get(id);
        const full = projectsById[id];
        if (!summary && !full) return null;
        return (
          summary ?? {
            id: full.id,
            title: full.title,
            target_language: full.target_language,
            localization_style: full.localization_style,
            status: full.status,
            progress_pct: full.progress_pct,
            duration_ms: full.duration_ms,
            created_at: full.created_at,
          }
        );
      })
      .filter((x): x is ProjectSummary => x !== null);
  }, [openTabIds, savedProjects, projectsById]);

  const activeSegment = useMemo(() => {
    if (!project?.segments.length) return null;
    return (
      project.segments.find((s) => playheadMs >= s.start_ms && playheadMs <= s.end_ms) || null
    );
  }, [project, playheadMs]);

  const handleSelectHome = () => {
    stopAllAudio();
    setError(null);
    setActiveTab("home");
    setPlayheadMs(0);
  };

  const handleSelectProject = (id: string) => {
    stopAllAudio();
    setError(null);
    setOpenTabIds((prev) => (prev.includes(id) ? prev : [...prev, id]));
    setActiveTab(id);
    setPlayheadMs(0);
  };

  const handleCloseTab = (id: string) => {
    stopAllAudio();
    setOpenTabIds((prev) => {
      const idx = prev.indexOf(id);
      const next = prev.filter((x) => x !== id);
      if (activeTab === id) {
        const fallback = next[Math.min(idx, next.length - 1)] || "home";
        setActiveTab(fallback);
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
      setProjectsById((prev) => {
        const next = { ...prev };
        delete next[id];
        return next;
      });
      setOpenTabIds((prev) => {
        const idx = prev.indexOf(id);
        const next = prev.filter((x) => x !== id);
        if (activeTab === id) {
          setActiveTab(next[Math.min(idx, next.length - 1)] || "home");
          setPlayheadMs(0);
        }
        return next;
      });
      await refreshMeta();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to delete video");
    }
  };

  const handleWipeSession = async () => {
    setError(null);
    stopAllAudio();
    try {
      await api.wipeSession();
      setProjectsById({});
      setOpenTabIds([]);
      setActiveTab("home");
      setPlayheadMs(0);
      try {
        window.localStorage.removeItem(OPEN_TABS_KEY);
        window.localStorage.removeItem(ACTIVE_TAB_KEY);
      } catch {
        // ignore storage errors
      }
      await refreshMeta();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to wipe session");
    }
  };

  const handleTargetLangChange = (lang: string) => {
    setTargetLang(lang);
    const defaultSp = catalog?.default_speaker_by_lang[lang];
    if (defaultSp) setSpeakerId(defaultSp);
  };

  const handleUpload = async (file: File) => {
    setError(null);
    setUploading(true);
    try {
      const proj = await api.uploadVideo(file, {
        target_language: targetLang,
        localization_style: dubStyle,
        default_speaker_id: speakerId,
      });
      setProjectsById((prev) => ({ ...prev, [proj.id]: proj }));
      setOpenTabIds((prev) => (prev.includes(proj.id) ? prev : [proj.id, ...prev]));
      setActiveTab(proj.id);
      setPlayheadMs(0);
      await refreshMeta();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Upload failed");
    } finally {
      setUploading(false);
    }
  };

  const handleStartDub = async () => {
    if (!project) return;
    setError(null);
    try {
      await api.startDub(project.id, {
        target_language: targetLang,
        localization_style: dubStyle,
        default_speaker_id: speakerId,
      });
      setProjectsById((prev) => ({
        ...prev,
        [project.id]: {
          ...project,
          status: "processing",
          progress_step: "Starting pipeline...",
          progress_pct: 5,
        },
      }));
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to start Auto-Dub");
    }
  };

  const handleRedub = async (
    segmentId: string,
    payload: {
      target: "beta" | "baseline";
      dub_text?: string;
      emotion_label?: string;
      speaker_id?: string;
      pro_params?: ProParams;
    }
  ) => {
    setError(null);
    try {
      const res = await api.redubSegment(segmentId, payload);
      setProjectsById((prev) => ({ ...prev, [res.project.id]: res.project }));
      await refreshMeta();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Re-dub failed");
    }
  };

  const handleRebuildExport = async (duckVolume: number, srtMode: "dub" | "bilingual") => {
    if (!project) return;
    const updated = await api.exportProject(project.id, {
      original_duck_volume: duckVolume,
      srt_mode: srtMode,
    });
    setProjectsById((prev) => ({ ...prev, [updated.id]: updated }));
    await refreshMeta();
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

  return (
    <div className="flex min-h-screen flex-col bg-[#0E0F26] text-[#F1F1F7]">
      <TopBar
        health={health}
        onOpenExport={() => setExportOpen(true)}
        onOpenSettings={() => setSettingsOpen(true)}
        onToggleXRay={() => {
          setXrayOpen((v) => !v);
          refreshMeta();
        }}
        canExport={project?.status === "completed"}
        xrayOpen={xrayOpen}
      />

      <ProjectTabBar
        tabs={openTabs}
        activeTab={activeTab}
        onSelectHome={handleSelectHome}
        onSelectProject={handleSelectProject}
        onCloseTab={handleCloseTab}
      />

      <main className="mx-auto w-full max-w-[1600px] flex-1 px-5 py-5">
        {health?.public_demo_mode && !warnDismissed && (
          <div className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-[6px] border-2 border-[#FFB053]/70 bg-[#3A2A12]/80 px-4 py-2.5 text-xs text-[#FFB053]">
            <div className="flex items-center gap-2">
              <AlertTriangle className="h-4 w-4 shrink-0" />
              <span>
                <strong>Heads up — temporary session:</strong> Closing this browser or clearing
                cookies will lose access, and hosted files auto-delete after{" "}
                <strong>{health.limits?.session_ttl_hours ?? 1}h</strong>. Export your{" "}
                <code>.mp4</code> / <code>.wav</code> / <code>.srt</code> before leaving!
              </span>
            </div>
            <div className="flex shrink-0 items-center gap-2">
              <button
                type="button"
                onClick={handleWipeSession}
                className="flex items-center gap-1 rounded-full border border-[#FF8A80]/70 bg-[#2D1622] px-2.5 py-1 text-[11px] font-semibold text-[#FF8A80] transition hover:bg-[#FF8A80] hover:text-[#131313]"
              >
                <Trash2 className="h-3 w-3" />
                Clear my session now
              </button>
              <button
                type="button"
                onClick={() => setWarnDismissed(true)}
                aria-label="Dismiss warning"
                className="rounded-[3px] p-1 text-[#FFB053]/80 hover:bg-[#0E0F26]/50 hover:text-[#F1F1F7]"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>
        )}

        {error && (
          <div className="mb-4 rounded-[6px] border-2 border-[#FF8A80] bg-[#2D1622] px-4 py-3 text-sm text-[#FF8A80] shadow-[4px_4px_0_#FF8A80]">
            {error}
          </div>
        )}

        <DubConfigBar
          catalog={catalog}
          targetLang={targetLang}
          dubStyle={dubStyle}
          speakerId={speakerId}
          onTargetLangChange={handleTargetLangChange}
          onDubStyleChange={setDubStyle}
          onSpeakerChange={setSpeakerId}
          compact={activeTab !== "home" && project?.status === "completed"}
        />

        {activeTab === "home" ? (
          <UploadDropzone
            project={null}
            savedProjects={savedProjects}
            limits={health?.limits}
            uploading={uploading}
            onUpload={handleUpload}
            onStartDub={handleStartDub}
            onOpenProject={handleSelectProject}
            onDeleteProject={handleDeleteProject}
          />
        ) : !project ? (
          <div className="py-16 text-center text-sm text-[#A6A9C8]">Loading project...</div>
        ) : project.status !== "completed" ? (
          <UploadDropzone
            project={project}
            limits={health?.limits}
            uploading={uploading}
            onUpload={handleUpload}
            onStartDub={handleStartDub}
          />
        ) : (
          <div className="grid gap-6 lg:grid-cols-[minmax(0,1.05fr)_minmax(0,1fr)]">
            <div className="space-y-4 lg:sticky lg:top-20 lg:self-start">
              <DualVideoPlayer
                key={project.id}
                project={project}
                seekMs={seekMs}
                pauseSignal={videoPauseSignal}
                onPlaybackStart={() => setPreviewPauseSignal((n) => n + 1)}
                onSeekHandled={() => setSeekMs(null)}
                onTimeUpdateMs={setPlayheadMs}
                activeSegment={activeSegment}
              />
              <div className="flex flex-wrap items-center gap-2">
                <button
                  onClick={handleSelectHome}
                  className="pixel-btn-sec px-4 py-1.5 text-xs"
                >
                  + Upload another video
                </button>
                <button
                  type="button"
                  onClick={() => handleDeleteProject(project.id)}
                  className="flex items-center gap-1.5 rounded-full border-2 border-[#2A2D55] bg-[#181A3A] px-3.5 py-1.5 text-xs font-semibold text-[#A6A9C8] transition hover:border-[#FF8A80] hover:text-[#FF8A80]"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  Delete video
                </button>
              </div>
            </div>

            <SegmentTimeline
              key={project.id}
              segments={project.segments}
              catalog={catalog}
              activeSegmentId={activeSegment?.id ?? null}
              pauseSignal={previewPauseSignal}
              onPreviewPlay={() => setVideoPauseSignal((n) => n + 1)}
              onJumpTo={(ms) => setSeekMs(ms)}
              onRedub={handleRedub}
              onFlagBug={(seg) => setFlagSegment(seg)}
            />
          </div>
        )}
      </main>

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
          onClose={() => setSettingsOpen(false)}
          onSaved={() => {
            refreshMeta();
          }}
        />
      )}

      <BetaXRayDrawer
        open={xrayOpen}
        onClose={() => setXrayOpen(false)}
        telemetry={telemetry}
        bugs={bugs}
        segments={project?.segments ?? []}
        onExportFeedback={handleExportFeedback}
      />

      <Footer />
    </div>
  );
}
