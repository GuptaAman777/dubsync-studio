import { useCallback, useEffect, useMemo, useState } from "react";
import { api } from "./api/client";
import { BetaXRayDrawer } from "./components/BetaXRayDrawer";
import { DualVideoPlayer } from "./components/DualVideoPlayer";
import { ExportModal } from "./components/ExportModal";
import { FlagQuirkModal } from "./components/FlagQuirkModal";
import { SegmentTimeline } from "./components/SegmentTimeline";
import { TopBar } from "./components/TopBar";
import { UploadDropzone } from "./components/UploadDropzone";
import type {
  BugTicket,
  ConfigCatalog,
  HealthInfo,
  ProParams,
  Project,
  Segment,
  TelemetrySummary,
} from "./types";

export default function App() {
  const [catalog, setCatalog] = useState<ConfigCatalog | null>(null);
  const [health, setHealth] = useState<HealthInfo | null>(null);
  const [telemetry, setTelemetry] = useState<TelemetrySummary | null>(null);
  const [bugs, setBugs] = useState<BugTicket[]>([]);

  const [targetLang, setTargetLang] = useState("hi-IN");
  const [dubStyle, setDubStyle] = useState("hinglish_creator");
  const [speakerId, setSpeakerId] = useState("rehan_hi_social");

  const [project, setProject] = useState<Project | null>(null);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [seekMs, setSeekMs] = useState<number | null>(null);
  const [playheadMs, setPlayheadMs] = useState(0);

  const [exportOpen, setExportOpen] = useState(false);
  const [xrayOpen, setXrayOpen] = useState(false);
  const [flagSegment, setFlagSegment] = useState<Segment | null>(null);

  const refreshMeta = useCallback(async () => {
    try {
      const [h, t, b] = await Promise.all([api.health(), api.telemetry(), api.listBugs()]);
      setHealth(h);
      setTelemetry(t);
      setBugs(b);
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

  // Poll processing job progress
  useEffect(() => {
    if (!project || project.status !== "processing") return;
    const timer = setInterval(async () => {
      try {
        const updated = await api.getProject(project.id);
        setProject(updated);
        if (updated.status !== "processing") {
          refreshMeta();
        }
      } catch {
        // ignore poll error
      }
    }, 600);
    return () => clearInterval(timer);
  }, [project, refreshMeta]);

  const activeSegment = useMemo(() => {
    if (!project?.segments.length) return null;
    return (
      project.segments.find((s) => playheadMs >= s.start_ms && playheadMs <= s.end_ms) || null
    );
  }, [project, playheadMs]);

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
      setProject(proj);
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
      setProject({ ...project, status: "processing", progress_step: "Starting pipeline...", progress_pct: 5 });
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
      setProject(res.project);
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
    setProject(updated);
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
    <div className="min-h-screen bg-[#0A0C14] text-slate-100">
      <TopBar
        catalog={catalog}
        health={health}
        targetLang={targetLang}
        dubStyle={dubStyle}
        speakerId={speakerId}
        onTargetLangChange={handleTargetLangChange}
        onDubStyleChange={setDubStyle}
        onSpeakerChange={setSpeakerId}
        onOpenExport={() => setExportOpen(true)}
        onToggleXRay={() => {
          setXrayOpen((v) => !v);
          refreshMeta();
        }}
        canExport={project?.status === "completed"}
        xrayOpen={xrayOpen}
      />

      <main className="mx-auto max-w-[1600px] px-4 py-6">
        {error && (
          <div className="mb-4 rounded-xl border border-red-500/40 bg-red-500/10 px-4 py-3 text-sm text-red-300">
            {error}
          </div>
        )}

        {!project || project.status !== "completed" ? (
          <UploadDropzone
            project={project}
            uploading={uploading}
            onUpload={handleUpload}
            onStartDub={handleStartDub}
          />
        ) : (
          <div className="grid gap-6 lg:grid-cols-[minmax(0,1.05fr)_minmax(0,1fr)]">
            <div className="space-y-4 lg:sticky lg:top-20 lg:self-start">
              <DualVideoPlayer
                project={project}
                seekMs={seekMs}
                onSeekHandled={() => setSeekMs(null)}
                onTimeUpdateMs={setPlayheadMs}
                activeSegment={activeSegment}
              />
              <button
                onClick={() => setProject(null)}
                className="text-xs text-slate-400 underline-offset-4 hover:text-white hover:underline"
              >
                + Upload another video
              </button>
            </div>

            <SegmentTimeline
              segments={project.segments}
              catalog={catalog}
              activeSegmentId={activeSegment?.id ?? null}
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

      <BetaXRayDrawer
        open={xrayOpen}
        onClose={() => setXrayOpen(false)}
        telemetry={telemetry}
        bugs={bugs}
        segments={project?.segments ?? []}
        onExportFeedback={handleExportFeedback}
      />
    </div>
  );
}
