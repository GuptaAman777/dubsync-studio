export interface LanguageOption {
  code: string;
  name: string;
}

export interface StyleOption {
  id: string;
  description: string;
}

export type VoiceModel = "pro" | "flash" | "v3";
export type VoiceGender = "Male" | "Female";

export interface SpeakerOption {
  id: string;
  label: string;
  lang: string;
  use_case: string;
  models?: VoiceModel[];
  gender?: VoiceGender;
}

export interface ConfigCatalog {
  dry_run: boolean;
  max_chars: number;
  languages: LanguageOption[];
  cs_source_languages?: LanguageOption[];
  cs_target_languages?: LanguageOption[];
  styles: StyleOption[];
  speakers: SpeakerOption[];
  enabled_tts_models?: string[];
  all_tts_models?: string[];
  default_speaker_by_lang: Record<string, string>;
  emotion_tags: string[];
  sound_tags: string[];
}

export interface ProsodyHint {
  mood?: string;
  energy_db?: number;
  energy_delta_db?: number;
  energy_level?: "quiet_intimate" | "normal" | "energetic_loud";
  words_per_sec?: number;
  pace_level?: "slow_deliberate" | "normal" | "fast_urgent";
  pitch_std_hz?: number;
  pitch_variance?: "calm_flat" | "conversational" | "highly_expressive";
  pause_before_ms?: number;
  pause_after_ms?: number;
  suggested_emotion_tag?: string | null;
  suggested_sound_tags?: string[];
  summary?: string;
}

export interface ProParams {
  emotion_tag?: string | null;
  sound_tags?: string[];
  pace?: number;
  pitch?: number;
  loudness?: number;
  speech_sample_rate?: number;
  output_audio_codec?: string;
  dict_id?: string | null;
}

export interface QAMetrics {
  ttfa_ms?: number | null;
  total_latency_ms?: number | null;
  duration_ms?: number;
  rtf?: number | null;
  sample_rate?: number;
  peak_dbfs?: number;
  rms_dbfs?: number;
  clipping_count?: number;
  clipping_flag?: boolean;
  leading_silence_ms?: number;
  trailing_silence_ms?: number;
  dead_air_flag?: boolean;
  abrupt_cutoff_flag?: boolean;
  waveform_peaks?: number[];
  warnings?: unknown[];
  request_id?: string | null;
  cache_hit?: boolean;
  is_mock?: boolean;
  model?: string | null;
  speaker_id?: string | null;
  language_code?: string | null;
  repro_curl?: string | null;
  response_status?: number | null;
  response_headers?: Record<string, unknown>;
  raw_request?: Record<string, unknown>;
}

export interface PrismScores {
  model?: string;
  emotion_choice?: string;
  emotion_tag?: string | null;
  emotion_confidence?: number;
  emotion_probabilities?: Record<string, number>;
  sound_choice?: string;
  sound_tags?: string[];
  sound_confidence?: number;
  intensity_score?: number;
  intensity_confidence?: number;
  suggested_pace?: number;
  suggested_loudness?: number;
}

export interface Segment {
  id: string;
  project_id: string;
  order_index: number;
  start_ms: number;
  end_ms: number;
  duration_ms: number;
  source_text: string;
  dub_text: string;
  tagged_text: string;
  prosody: ProsodyHint;
  emotion_label: string;
  emotion_confidence?: number | null;
  prism_scores?: PrismScores;
  translated_draft_text?: string;
  translate_model?: string;
  speaker_id: string;
  source_speaker_label?: string | null;
  tts_model?: string;
  pro_params: ProParams;
  beta_cache_key: string | null;
  baseline_cache_key: string | null;
  beta_audio_url: string | null;
  baseline_audio_url: string | null;
  qa_metrics: QAMetrics;
  baseline_qa_metrics: QAMetrics;
  speed_factor_applied: number;
  timing_overflow_warning: boolean;
  char_count: number;
}

export interface DetectedSpeaker {
  label: string;
  display_name: string;
  segment_count: number;
  total_duration_ms: number;
  sample_text: string;
  preview_url: string | null;
}

export interface SpeakerAssignment {
  speaker_id: string;
  tts_model: string;
}

export interface ProjectSummary {
  id: string;
  title: string;
  target_language: string;
  localization_style: string;
  status: "uploaded" | "processing" | "awaiting_voices" | "completed" | "error";
  progress_pct: number;
  duration_ms: number;
  created_at: string;
}

export interface DubbingCostEstimate {
  billed_seconds: number;
  content_studio_credits: number;
  content_studio_promo_credits: number;
  content_studio_effective_credits: number;
  content_studio_editor_credits: number;
  promo_active: boolean;
  promo_discount_pct: number;
  promo_ends_on: string;
  dubsync_credits: number;
  multiplier: number;
  multiplier_regular: number;
  same_language_skip_translate: boolean;
  video_mb: number | null;
  audio_est_mb: number;
  breakdown: {
    stt: number;
    translate: number;
    prism: number;
    llm: number;
    tts: number;
  };
  source_chars: number;
  dub_chars: number;
  note: string;
}

export interface MixQA {
  revision?: string;
  fit_state?: "unknown" | "not_run" | "running" | "completed" | "budget_exhausted" | "failed" | "no_improvement";
  advanced_filters?: boolean;
  sample_rate?: number;
  render_sample_rate?: number;
  overlap_count?: number;
  max_overlap_ms?: number;
  gap_violations?: number;
  total_trimmed_ms?: number;
  total_edge_trimmed_ms?: number;
  total_pause_compressed_ms?: number;
  total_hard_faded_ms?: number;
  total_lost_frames?: number;
  overflow_segments?: number;
  overflow_segment_ids?: string[];
  truncated_segments?: Array<{
    id: string;
    order_index: number;
    speaker: string;
    lost_ms: number;
  }>;
  missing_audio_ids?: string[];
  dropped_ids?: string[];
  pace_limited_lines?: number;
  max_shift_ms?: number;
  max_abs_shift_ms?: number;
  shifted_segments?: number;
  master_rms_dbfs?: number;
  master_peak_dbfs?: number;
  rms_diff_vs_orig_db?: number | null;
  spectral_rmse_vs_orig_db?: number | null;
  loudness_gain_db?: number;
  eq_match_strength?: number;
  vocal_suppress_bed?: boolean;
  dynamic_ducking?: boolean;
  preserve_background_stems?: boolean;
  export_stale?: boolean;
  bed_source?: "none" | "ai_stems" | "stft_mid_side" | "raw_bed" | string;
  stem_device_used?: "gpu" | "cpu" | null;
  stem_warning?: string | null;
}

export interface Project {
  id: string;
  title: string;
  duration_ms: number;
  width: number;
  height: number;
  fps: number;
  audio_sample_rate: number;
  source_language: string;
  target_language: string;
  localization_style: string;
  default_speaker_id: string;
  default_tts_model?: string;
  num_speakers?: number;
  detected_speakers?: DetectedSpeaker[];
  speaker_map?: Record<string, SpeakerAssignment>;
  original_duck_volume: number;
  status: "uploaded" | "processing" | "awaiting_voices" | "completed" | "error";
  progress_step: string;
  progress_pct: number;
  error_message: string | null;
  created_at: string;
  video_url: string;
  original_audio_url: string | null;
  dubbed_audio_url: string | null;
  dub_only_audio_url?: string | null;
  exported_mp4_url: string | null;
  exported_srt_url: string | null;
  last_srt_mode?: "dub" | "bilingual";
  mix_qa?: MixQA;
  has_stems?: boolean;
  cs_job_id?: string | null;
  cs_status?: "" | "processing" | "completed" | "error";
  cs_mode?: "audio" | "video";
  cs_progress_pct?: number;
  cs_progress_step?: string;
  cs_error_message?: string | null;
  cs_video_url?: string | null;
  cs_audio_url?: string | null;
  cs_mp4_url?: string | null;
  cs_wav_url?: string | null;
  cs_srt_url?: string | null;
  cost_estimate?: DubbingCostEstimate;
  segments: Segment[];
}

export interface LedgerSummary {
  total_events: number;
  cache_hits: number;
  mock_calls: number;
  live_calls: number;
  live_failed?: number;
  max_live_calls: number;
  live_remaining: number;
  breakdown: Array<{
    product: string;
    model: string;
    cache_hits: number;
    mock_calls: number;
    live_calls: number;
  }>;
}

export interface HostedQuotaInfo {
  ip_used: number;
  ip_limit: number;
  ip_window_hours: number;
  ip_reset_in_sec: number;
  global_used: number;
  global_limit: number;
  global_window_hours: number;
  global_reset_in_sec: number;
}

export interface HealthInfo {
  status: string;
  dry_run: boolean;
  public_demo_mode?: boolean;
  session_wipe_on_close?: boolean;
  models: {
    stt: string;
    translate?: string;
    emotion?: string;
    prism?: string;
    llm: string;
    tts_beta: string;
    tts_baseline: string;
  };
  has_api_key: boolean;
  stem_device?: "gpu" | "cpu";
  available_gpu_provider?: string | null;
  active_stem_device?: "gpu" | "cpu";
  stem_separator_available?: boolean;
  limits?: {
    max_upload_mb: number;
    max_video_duration_sec: number;
    session_ttl_hours: number;
  };
  ledger: LedgerSummary;
  hosted_quota?: HostedQuotaInfo | null;
}

export interface TelemetrySummary {
  total_segments_synthesized: number;
  mean_ttfa_ms: number | null;
  mean_latency_ms: number | null;
  p95_latency_ms: number | null;
  mean_rtf: number | null;
  clipping_alerts: number;
  abrupt_cutoff_alerts: number;
  dead_air_alerts: number;
  timing_overflow_count: number;
  timing_fit_rate_pct: number;
  api_warnings_count: number;
  bug_count: number;
  ledger: LedgerSummary;
}

export interface BugTicket {
  id: string;
  project_id: string | null;
  segment_id: string | null;
  severity: "P0" | "P1" | "P2" | "P3";
  category: string;
  title: string;
  notes: string;
  repro_curl: string | null;
  audio_url?: string | null;
  audio_path?: string | null;
  qa_snapshot: Record<string, unknown>;
  created_at: string;
}

export interface AppSettings {
  has_api_key: boolean;
  api_key_hint: string;
  using_shared_key?: boolean;
  cap_unlocked?: boolean;
  has_admin_cap_password?: boolean;
  public_demo_mode?: boolean;
  dry_run: boolean;
  max_live_api_calls: number;
  sarvam_base_url: string;
  sarvam_stt_model: string;
  sarvam_translate_model?: string;
  sarvam_emotion_engine?: string;
  sarvam_llm_model: string;
  sarvam_tts_beta_model: string;
  sarvam_tts_baseline_model: string;
  enabled_tts_models?: string[];
  sarvam_tts_timeout_sec: number;
  sarvam_stt_timeout_sec: number;
  sarvam_llm_timeout_sec: number;
  tts_max_concurrency: number;
  enable_pro_streaming: boolean;
  stem_device?: "gpu" | "cpu";
  available_gpu_provider?: string | null;
  active_stem_device?: "gpu" | "cpu";
  stem_separator_available?: boolean;
  stem_model_dir?: string;
  stem_default_model_dir?: string;
  stem_model_found?: boolean;
  stem_gpu_lib_dir?: string;
  stem_gpu_lib_valid?: boolean;
  stem_gpu_lib_placeholder?: string;
  max_upload_mb?: number;
  max_video_duration_sec?: number;
  session_ttl_hours?: number;
  ledger: LedgerSummary;
  hosted_quota?: HostedQuotaInfo | null;
  storage: {
    uploads_bytes: number;
    audio_cache_bytes: number;
    exports_bytes: number;
    db_bytes: number;
    total_bytes: number;
  };
  options: {
    stt_models: string[];
    translate_models?: string[];
    emotion_engines?: string[];
    llm_models: string[];
    tts_beta_models: string[];
    tts_baseline_models: string[];
  };
}

export interface DirBrowseResponse {
  current: string;
  parent: string | null;
  home: string;
  roots?: { label: string; path: string }[];
  directories: { name: string; path: string }[];
  has_model: boolean;
  has_gpu_libs: boolean;
}

export interface SettingsUpdatePayload {
  sarvam_api_key?: string;
  clear_api_key?: boolean;
  dry_run?: boolean;
  max_live_api_calls?: number;
  sarvam_stt_model?: string;
  sarvam_translate_model?: string;
  sarvam_emotion_engine?: string;
  sarvam_llm_model?: string;
  sarvam_tts_beta_model?: string;
  sarvam_tts_baseline_model?: string;
  enabled_tts_models?: string[];
  sarvam_tts_timeout_sec?: number;
  sarvam_stt_timeout_sec?: number;
  sarvam_llm_timeout_sec?: number;
  tts_max_concurrency?: number;
  enable_pro_streaming?: boolean;
  stem_device?: "gpu" | "cpu";
  stem_model_dir?: string;
  stem_gpu_lib_dir?: string;
  max_upload_mb?: number;
  max_video_duration_sec?: number;
  session_ttl_hours?: number;
}

export interface ApiKeyVerifyResponse {
  valid: boolean | null;
  status: "valid" | "invalid" | "rate_limited" | "unreachable" | "error";
  source: "input" | "saved" | "hosted";
  http_status: number | null;
  latency_ms: number;
  message: string;
}
