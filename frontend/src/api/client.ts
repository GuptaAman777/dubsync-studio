import type {
  AppSettings,
  BugTicket,
  ConfigCatalog,
  HealthInfo,
  ProParams,
  Project,
  ProjectSummary,
  SettingsUpdatePayload,
  TelemetrySummary,
} from "../types";

async function req<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, init);
  if (!res.ok) {
    let msg = `HTTP ${res.status}`;
    try {
      const data = await res.json();
      msg = data.detail || JSON.stringify(data);
    } catch {
      msg = await res.text();
    }
    throw new Error(msg);
  }
  return (await res.json()) as T;
}

export const api = {
  health: () => req<HealthInfo>("/api/health"),
  catalog: () => req<ConfigCatalog>("/api/config/catalog"),
  telemetry: () => req<TelemetrySummary>("/api/telemetry"),
  listProjects: () => req<ProjectSummary[]>("/api/projects"),
  getProject: (id: string) => req<Project>(`/api/projects/${id}`),
  deleteProject: (id: string) =>
    req<{ deleted: string }>(`/api/projects/${id}`, { method: "DELETE" }),
  wipeSession: () =>
    req<{ wiped: boolean; deleted_projects: number; deleted_cache_files: number }>(
      "/api/session/wipe",
      { method: "POST" }
    ),
  uploadVideo: (
    file: File,
    opts: {
      target_language: string;
      localization_style: string;
      default_speaker_id: string;
      default_tts_model?: string;
    }
  ) => {
    const fd = new FormData();
    fd.append("file", file);
    fd.append("title", file.name.replace(/\.[^/.]+$/, ""));
    fd.append("target_language", opts.target_language);
    fd.append("localization_style", opts.localization_style);
    fd.append("default_speaker_id", opts.default_speaker_id);
    if (opts.default_tts_model) {
      fd.append("default_tts_model", opts.default_tts_model);
    }
    return req<Project>("/api/projects/upload", { method: "POST", body: fd });
  },
  startDub: (
    projectId: string,
    opts: {
      target_language: string;
      localization_style: string;
      default_speaker_id: string;
      default_tts_model?: string;
    }
  ) =>
    req<{ project_id: string; status: string }>(`/api/projects/${projectId}/dub`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(opts),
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
    payload: { original_duck_volume: number; srt_mode: "dub" | "bilingual" }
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
  updateSettings: (payload: SettingsUpdatePayload) =>
    req<AppSettings>("/api/settings", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    }),
};
