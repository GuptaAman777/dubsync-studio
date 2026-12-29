import type {
  ApiKeyVerifyResponse,
  AppSettings,
  BugTicket,
  ConfigCatalog,
  HealthInfo,
  ProParams,
  Project,
  ProjectSummary,
  DirBrowseResponse,
  SettingsUpdatePayload,
  TelemetrySummary,
} from "../types";

export class ApiError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.name = "ApiError";
    this.status = status;
  }
}

function formatErrorDetail(detail: unknown): string {
  if (typeof detail === "string") return detail;
  if (Array.isArray(detail)) {
    return detail
      .map((item) => {
        if (typeof item === "string") return item;
        if (item && typeof item === "object") {
          const rec = item as { loc?: unknown[]; msg?: unknown };
          const loc = Array.isArray(rec.loc) ? rec.loc.filter((x) => x !== "body").join(".") : "";
          const msg = typeof rec.msg === "string" ? rec.msg : JSON.stringify(item);
          return loc ? `${loc}: ${msg}` : msg;
        }
        return String(item);
      })
      .join("; ");
  }
  return JSON.stringify(detail);
}

export interface SampleVideoInfo {
  available: boolean;
  title?: string;
  filename?: string;
  size_bytes?: number;
  duration_sec?: number;
  width?: number;
  height?: number;
}

export interface UploadProgress {
  fileName: string;
  loaded: number;
  total: number;
  pct: number;
  bytesPerSec: number;
  etaSec: number | null;
  finalizing: boolean;
}

export interface UrlImportProgress {
  phase: "validating" | "metadata" | "downloading" | "merging" | "probing" | "done" | "error";
  label: string;
  pct: number;
  downloadedBytes?: number;
  totalBytes?: number;
  speedBps?: number;
  etaSec?: number | null;
  title?: string;
}

function parseErrorBody(raw: string, status: number): string {
  let msg = raw.trim() || `HTTP ${status}`;
  if (raw.trim()) {
    try {
      const data = JSON.parse(raw) as { detail?: unknown };
      if (data && typeof data === "object" && "detail" in data && data.detail !== undefined) {
        msg = formatErrorDetail(data.detail);
      } else {
        msg = JSON.stringify(data);
      }
    } catch {
      msg = raw.slice(0, 300).trim() || `HTTP ${status}`;
    }
  }
  return msg;
}

async function req<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, init);
  if (!res.ok) {
    const raw = await res.text();
    throw new ApiError(res.status, parseErrorBody(raw, res.status));
  }
  return (await res.json()) as T;
}

export const api = {
  health: () => req<HealthInfo>("/api/health"),
  catalog: () => req<ConfigCatalog>("/api/config/catalog"),
  telemetry: () => req<TelemetrySummary>("/api/telemetry"),
  listProjects: () => req<ProjectSummary[]>("/api/projects"),
  getProject: (id: string, signal?: AbortSignal) =>
    req<Project>(`/api/projects/${id}`, signal ? { signal } : undefined),
  deleteProject: (id: string) =>
    req<{ deleted: string }>(`/api/projects/${id}`, { method: "DELETE" }),
  heartbeatSession: () =>
    req<{ ok: boolean }>("/api/session/heartbeat", { method: "POST" }),
  getSampleVideo: () => req<SampleVideoInfo>("/api/sample-video"),
  useSampleVideo: (opts: {
    target_language: string;
    localization_style: string;
    default_speaker_id: string;
    default_tts_model?: string;
  }) =>
    req<Project>("/api/projects/use-sample", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(opts),
    }),
  importFromUrlStream: async (
    url: string,
    opts: {
      target_language: string;
      localization_style: string;
      default_speaker_id: string;
      default_tts_model?: string;
      title?: string;
    },
    onProgress?: (progress: UrlImportProgress) => void,
    signal?: AbortSignal
  ): Promise<Project> => {
    onProgress?.({ phase: "validating", label: "Checking URL safety...", pct: 3 });
    const res = await fetch("/api/projects/from-url/stream", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      credentials: "include",
      body: JSON.stringify({ url, ...opts }),
      signal,
    });
    if (!res.ok) {
      const raw = await res.text();
      throw new ApiError(res.status, parseErrorBody(raw, res.status));
    }
    if (!res.body) {
      throw new ApiError(0, "Streaming response body unavailable.");
    }

    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";
    let resultProject: Project | null = null;
    let lastTitle: string | undefined;

    const processChunk = async (chunk: string): Promise<void> => {
      const dataLines = chunk
        .split("\n")
        .filter((l) => l.startsWith("data:"))
        .map((l) => l.slice(5).trim());
      if (dataLines.length === 0) return;
      const rawJson = dataLines.join("\n").trim();
      if (!rawJson) return;
      let ev: Record<string, unknown>;
      try {
        ev = JSON.parse(rawJson) as Record<string, unknown>;
      } catch {
        return;
      }
      const phase = String(ev.phase || "downloading") as UrlImportProgress["phase"];
      if (typeof ev.title === "string" && ev.title) lastTitle = ev.title;
      if (phase === "error") {
        await reader.cancel().catch(() => {});
        const code = typeof ev.status_code === "number" ? ev.status_code : 400;
        const detail = typeof ev.detail === "string" ? ev.detail : "Failed to import video from URL.";
        throw new ApiError(code, detail);
      }
      onProgress?.({
        phase,
        label: typeof ev.label === "string" ? ev.label : "Importing...",
        pct: typeof ev.pct === "number" ? ev.pct : 0,
        downloadedBytes: typeof ev.downloaded_bytes === "number" ? ev.downloaded_bytes : undefined,
        totalBytes: typeof ev.total_bytes === "number" ? ev.total_bytes : undefined,
        speedBps: typeof ev.speed_bps === "number" ? ev.speed_bps : undefined,
        etaSec: typeof ev.eta_sec === "number" ? ev.eta_sec : null,
        title: lastTitle,
      });
      if (phase === "done" && ev.project && typeof ev.project === "object") {
        resultProject = ev.project as Project;
      }
    };

    try {
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true }).replace(/\r\n/g, "\n");
        const parts = buffer.split("\n\n");
        buffer = parts.pop() ?? "";
        for (const chunk of parts) {
          await processChunk(chunk);
        }
      }
      // Flush any trailing bytes/event if the server closed without a final blank line
      buffer += decoder.decode().replace(/\r\n/g, "\n");
      if (buffer.trim()) {
        for (const chunk of buffer.split("\n\n")) {
          await processChunk(chunk);
        }
      }
    } finally {
      reader.releaseLock();
    }

    if (!resultProject) {
      throw new ApiError(0, "Import stream closed before returning a project.");
    }
    return resultProject;
  },
  uploadVideo: (
    file: File,
    opts: {
      target_language: string;
      localization_style: string;
      default_speaker_id: string;
      default_tts_model?: string;
    },
    onProgress?: (progress: UploadProgress) => void,
    signal?: AbortSignal
  ): Promise<Project> => {
    const fd = new FormData();
    fd.append("file", file);
    fd.append("title", file.name.replace(/\.[^/.]+$/, ""));
    fd.append("target_language", opts.target_language);
    fd.append("localization_style", opts.localization_style);
    fd.append("default_speaker_id", opts.default_speaker_id);
    if (opts.default_tts_model) {
      fd.append("default_tts_model", opts.default_tts_model);
    }
    return new Promise<Project>((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      const startTime = performance.now();
      let lastTime = startTime;
      let lastLoaded = 0;
      let smoothSpeed = 0;

      onProgress?.({
        fileName: file.name,
        loaded: 0,
        total: Math.max(1, file.size),
        pct: 0,
        bytesPerSec: 0,
        etaSec: null,
        finalizing: false,
      });

      xhr.open("POST", "/api/projects/upload");
      xhr.withCredentials = true;

      xhr.upload.onprogress = (e) => {
        if (!onProgress) return;
        const now = performance.now();
        const total = e.lengthComputable && e.total > 0 ? e.total : Math.max(1, file.size);
        const loaded = Math.min(e.loaded, total);
        const dtSec = (now - lastTime) / 1000;
        if (dtSec >= 0.12 || loaded >= total) {
          const dBytes = Math.max(0, loaded - lastLoaded);
          const instSpeed = dtSec > 0 ? dBytes / dtSec : 0;
          if (instSpeed > 0) {
            smoothSpeed = smoothSpeed > 0 ? smoothSpeed * 0.65 + instSpeed * 0.35 : instSpeed;
          } else if (smoothSpeed === 0 && now > startTime) {
            smoothSpeed = loaded / ((now - startTime) / 1000);
          }
          lastTime = now;
          lastLoaded = loaded;
        } else if (smoothSpeed === 0 && now > startTime && loaded > 0) {
          smoothSpeed = loaded / ((now - startTime) / 1000);
        }
        const pct = Math.min(100, Math.round((loaded / total) * 100));
        const remaining = Math.max(0, total - loaded);
        const etaSec = smoothSpeed > 0 && remaining > 0 ? remaining / smoothSpeed : 0;
        onProgress({
          fileName: file.name,
          loaded,
          total,
          pct,
          bytesPerSec: smoothSpeed,
          etaSec: remaining > 0 ? etaSec : 0,
          finalizing: loaded >= total,
        });
      };

      xhr.upload.onload = () => {
        const total = Math.max(1, file.size);
        const elapsedSec = Math.max(0.001, (performance.now() - startTime) / 1000);
        const speed = smoothSpeed > 0 ? smoothSpeed : total / elapsedSec;
        onProgress?.({
          fileName: file.name,
          loaded: total,
          total,
          pct: 100,
          bytesPerSec: speed,
          etaSec: 0,
          finalizing: true,
        });
      };

      xhr.onload = () => {
        if (xhr.status >= 200 && xhr.status < 300) {
          try {
            resolve(JSON.parse(xhr.responseText) as Project);
          } catch {
            reject(new ApiError(xhr.status, "Invalid JSON response from upload endpoint."));
          }
        } else {
          reject(new ApiError(xhr.status, parseErrorBody(xhr.responseText || "", xhr.status)));
        }
      };

      xhr.onerror = () => reject(new ApiError(0, "Network error during video upload."));
      xhr.onabort = () => reject(new ApiError(0, "Upload cancelled."));
      const onAbort = () => xhr.abort();
      if (signal) {
        if (signal.aborted) {
          reject(new ApiError(0, "Upload cancelled."));
          return;
        }
        signal.addEventListener("abort", onAbort, { once: true });
        xhr.onloadend = () => signal.removeEventListener("abort", onAbort);
      }
      xhr.send(fd);
    });
  },
  trimProject: (projectId: string, start_ms: number, end_ms: number) =>
    req<Project>(`/api/projects/${projectId}/trim`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ start_ms, end_ms }),
    }),
  syncContentStudio: (projectId: string) =>
    req<{ sync: { status: string; job_id: string; recovered?: boolean }; project: Project }>(
      `/api/projects/${projectId}/content-studio/sync`,
      { method: "POST" }
    ),
  startDub: (
    projectId: string,
    opts: {
      target_language: string;
      localization_style: string;
      default_speaker_id: string;
      default_tts_model?: string;
      num_speakers?: number;
      preserve_background_stems?: boolean;
    }
  ) =>
    req<{ project_id: string; status: string }>(`/api/projects/${projectId}/dub`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(opts),
    }),
  cancelDub: (projectId: string) =>
    req<Project>(`/api/projects/${projectId}/dub/cancel`, {
      method: "POST",
    }),
  assignSpeakers: (
    projectId: string,
    speaker_map: Record<string, { speaker_id: string; tts_model: string }>
  ) =>
    req<{
      project_id: string;
      status: string;
      speaker_map: Record<string, { speaker_id: string; tts_model: string }>;
    }>(`/api/projects/${projectId}/dub/assign-speakers`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ speaker_map }),
    }),
  startContentStudioDub: (
    projectId: string,
    opts: {
      input_mode?: "audio" | "video";
      source_language?: string;
      target_language?: string;
      voice_cloning?: boolean;
      voice_id?: string | null;
      num_speakers?: number;
      translation_style?: string;
    } = {}
  ) =>
    req<{ project_id: string; cs_status: string; cs_mode: "audio" | "video" }>(
      `/api/projects/${projectId}/content-studio/dub`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          input_mode: opts.input_mode ?? "audio",
          source_language: opts.source_language,
          target_language: opts.target_language,
          voice_cloning: opts.voice_cloning ?? true,
          voice_id: opts.voice_id ?? null,
          num_speakers: opts.num_speakers ?? 1,
          translation_style: opts.translation_style ?? "auto",
        }),
      }
    ),
  redubSegment: (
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
  ) =>
    req<{ redub: { audio_url: string; cache_key: string; qa_metrics: Record<string, unknown> }; project: Project }>(
      `/api/segments/${segmentId}/redub`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      }
    ),
  exportProject: (
    projectId: string,
    payload: {
      original_duck_volume: number;
      srt_mode: "dub" | "bilingual";
      eq_match_strength?: number;
      vocal_suppress_bed?: boolean;
      dynamic_ducking?: boolean;
      preserve_background_stems?: boolean;
      advanced_filters?: boolean;
      skip_video_mux?: boolean;
    }
  ) =>
    req<Project>(`/api/projects/${projectId}/export`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    }),
  listBugs: () => req<BugTicket[]>("/api/bugs"),
  createBug: (payload: {
    project_id?: string;
    segment_id?: string;
    severity: "P0" | "P1" | "P2" | "P3";
    category: string;
    title: string;
    notes: string;
  }) =>
    req<BugTicket>("/api/bugs", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    }),
  exportFeedback: () =>
    req<{ path: string; filename: string; markdown: string }>("/api/feedback/export", {
      method: "POST",
    }),
  getSettings: () => req<AppSettings>("/api/settings"),
  unlockApiCap: (password: string, max_live_api_calls?: number) =>
    req<AppSettings>("/api/settings/unlock-cap", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ password, max_live_api_calls }),
    }),
  lockApiCap: () =>
    req<AppSettings>("/api/settings/lock-cap", { method: "POST" }),
  verifyApiKey: (sarvamApiKey?: string) =>
    req<ApiKeyVerifyResponse>("/api/settings/verify-key", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(
        sarvamApiKey && sarvamApiKey.trim()
          ? { sarvam_api_key: sarvamApiKey.trim() }
          : {}
      ),
    }),
  updateSettings: (payload: SettingsUpdatePayload) =>
    req<AppSettings>("/api/settings", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    }),
  browseDirs: (path?: string) =>
    req<DirBrowseResponse>(
      `/api/fs/browse${path ? `?path=${encodeURIComponent(path)}` : ""}`
    ),
};
