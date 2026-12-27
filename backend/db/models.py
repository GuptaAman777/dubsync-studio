"""Pydantic schemas for DubSync Studio API and internal pipeline contracts."""

from __future__ import annotations

from typing import Any, Dict, List, Literal, Optional
from pydantic import BaseModel, Field, field_validator, model_validator

from backend.config import DICT_ID_RE, PRO_EMOTION_TAGS, PRO_REST_SAMPLE_RATES, PRO_SOUND_TAGS


class ProsodyHint(BaseModel):
    mood: str = "conversational"
    energy_db: float = 0.0
    energy_delta_db: float = 0.0
    energy_level: Literal["quiet_intimate", "normal", "energetic_loud"] = "normal"
    words_per_sec: float = 0.0
    pace_level: Literal["slow_deliberate", "normal", "fast_urgent"] = "normal"
    pitch_std_hz: float = 0.0
    pitch_variance: Literal["calm_flat", "conversational", "highly_expressive"] = "conversational"
    pause_before_ms: int = 0
    pause_after_ms: int = 0
    suggested_emotion_tag: Optional[str] = None
    suggested_sound_tags: List[str] = Field(default_factory=list)
    summary: str = "Normal · Conversational · +0.0 dB"


class ProParams(BaseModel):
    """Exact bulbul:v4-pro expressive parameters from docs/bulbul_v4_pro.md."""
    emotion_tag: Optional[str] = None  # One of PRO_EMOTION_TAGS or None
    sound_tags: List[str] = Field(default_factory=list)  # Subset of PRO_SOUND_TAGS (max 2)
    pace: float = Field(default=1.0, ge=0.5, le=2.0)
    pitch: float = Field(default=0.0, ge=-0.5, le=0.5)
    loudness: float = Field(default=1.0, ge=0.1, le=2.5)
    speech_sample_rate: int = 44100
    output_audio_codec: str = "wav"
    dict_id: Optional[str] = None

    @field_validator("emotion_tag")
    @classmethod
    def _val_emotion(cls, v: Optional[str]) -> Optional[str]:
        if v is None or v == "":
            return None
        if v not in PRO_EMOTION_TAGS:
            raise ValueError(f"Unsupported emotion_tag '{v}'. Allowed: {', '.join(PRO_EMOTION_TAGS)}")
        return v

    @field_validator("sound_tags")
    @classmethod
    def _val_sounds(cls, v: List[str]) -> List[str]:
        cleaned = [s for s in v if s]
        invalid = [s for s in cleaned if s not in PRO_SOUND_TAGS]
        if invalid:
            raise ValueError(f"Unsupported sound_tags: {invalid}. Allowed: {', '.join(PRO_SOUND_TAGS)}")
        return cleaned[:2]

    @field_validator("speech_sample_rate")
    @classmethod
    def _val_sr(cls, v: int) -> int:
        if v not in PRO_REST_SAMPLE_RATES:
            raise ValueError(f"Unsupported speech_sample_rate {v}. Allowed: {sorted(PRO_REST_SAMPLE_RATES)}")
        return v

    @field_validator("dict_id")
    @classmethod
    def _val_dict_id(cls, v: Optional[str]) -> Optional[str]:
        if v is None or v == "":
            return None
        if not DICT_ID_RE.match(v):
            raise ValueError("dict_id must match format ^p_[0-9a-f]{8}$")
        return v

    @field_validator("output_audio_codec")
    @classmethod
    def _val_codec(cls, v: str) -> str:
        low = (v or "wav").lower()
        if low not in ("wav", "mp3", "aac", "flac", "linear16", "opus", "mulaw", "alaw"):
            raise ValueError(f"Unsupported output_audio_codec '{v}'")
        return low


class AudioQAMetrics(BaseModel):
    ttfa_ms: Optional[float] = None
    total_latency_ms: Optional[float] = None
    duration_ms: int = 0
    rtf: Optional[float] = None
    sample_rate: int = 44100
    peak_dbfs: float = -96.0
    rms_dbfs: float = -96.0
    clipping_count: int = 0
    clipping_flag: bool = False
    trailing_silence_ms: int = 0
    leading_silence_ms: int = 0
    dead_air_flag: bool = False
    abrupt_cutoff_flag: bool = False
    waveform_peaks: List[float] = Field(default_factory=list)
    warnings: List[Any] = Field(default_factory=list)
    request_id: Optional[str] = None
    cache_hit: bool = False
    is_mock: bool = False
    model: Optional[str] = None
    repro_curl: Optional[str] = None
    response_status: Optional[int] = None
    response_headers: Dict[str, Any] = Field(default_factory=dict)
    raw_request: Dict[str, Any] = Field(default_factory=dict)


class SegmentResponse(BaseModel):
    id: str
    project_id: str
    order_index: int
    start_ms: int
    end_ms: int
    duration_ms: int
    source_text: str
    dub_text: str
    tagged_text: str
    prosody: Dict[str, Any]
    emotion_label: str
    speaker_id: str
    tts_model: str = "bulbul:v4-pro"
    pro_params: Dict[str, Any]
    beta_cache_key: Optional[str] = None
    baseline_cache_key: Optional[str] = None
    beta_audio_url: Optional[str] = None
    baseline_audio_url: Optional[str] = None
    qa_metrics: Dict[str, Any]
    baseline_qa_metrics: Dict[str, Any]
    speed_factor_applied: float
    timing_overflow_warning: bool
    char_count: int


class ProjectResponse(BaseModel):
    id: str
    title: str
    duration_ms: int
    width: int
    height: int
    fps: float
    audio_sample_rate: int
    source_language: str
    target_language: str
    localization_style: str
    default_speaker_id: str
    default_tts_model: str = "bulbul:v4-pro"
    original_duck_volume: float
    status: str
    progress_step: str
    progress_pct: int
    error_message: Optional[str] = None
    created_at: str
    video_url: str
    original_audio_url: Optional[str] = None
    dubbed_audio_url: Optional[str] = None
    exported_mp4_url: Optional[str] = None
    exported_srt_url: Optional[str] = None
    segments: List[SegmentResponse] = Field(default_factory=list)


class AutoDubRequest(BaseModel):
    target_language: Optional[str] = None
    localization_style: Optional[str] = None
    default_speaker_id: Optional[str] = None
    default_tts_model: Optional[str] = None
    source_language: Optional[str] = None
    num_speakers: int = Field(default=1, ge=1, le=4)
    preserve_background_stems: Optional[bool] = None


class SpeakerVoiceAssignment(BaseModel):
    speaker_id: str = Field(..., min_length=1, max_length=128)
    tts_model: str = Field(..., min_length=1, max_length=64)


class AssignSpeakersRequest(BaseModel):
    speaker_map: Dict[str, SpeakerVoiceAssignment]


class FromUrlRequest(BaseModel):
    url: str = Field(..., min_length=8, max_length=2048)
    title: Optional[str] = None
    target_language: str = "hi-IN"
    localization_style: str = "hinglish_creator"
    default_speaker_id: str = ""
    default_tts_model: str = ""
    source_language: str = "unknown"


class SegmentUpdateRequest(BaseModel):
    dub_text: Optional[str] = None
    emotion_label: Optional[str] = None
    speaker_id: Optional[str] = None
    pro_params: Optional[Dict[str, Any]] = None


class RedubRequest(BaseModel):
    target: Literal["beta", "baseline"] = "beta"
    dub_text: Optional[str] = None
    emotion_label: Optional[str] = None
    speaker_id: Optional[str] = None
    tts_model: Optional[str] = None
    language_code: Optional[str] = None
    pro_params: Optional[Dict[str, Any]] = None
    force_refresh: bool = False


class ExportRequest(BaseModel):
    original_duck_volume: Optional[float] = Field(default=None, ge=0.0, le=0.5)
    srt_mode: Literal["dub", "bilingual"] = "dub"
    eq_match_strength: float = Field(default=0.0, ge=0.0, le=1.0)
    vocal_suppress_bed: bool = False
    dynamic_ducking: bool = False
    preserve_background_stems: Optional[bool] = None
    advanced_filters: bool = False
    skip_video_mux: bool = False


class TrimVideoRequest(BaseModel):
    start_ms: int = Field(ge=0)
    end_ms: int = Field(gt=0)

    @model_validator(mode="after")
    def _val_range(self) -> "TrimVideoRequest":
        if self.end_ms <= self.start_ms + 300:
            raise ValueError("end_ms must be at least 300ms after start_ms.")
        return self


class BugTicketRequest(BaseModel):
    project_id: Optional[str] = None
    segment_id: Optional[str] = None
    severity: Literal["P0", "P1", "P2", "P3"] = "P2"
    category: str = "prosody"
    title: str
    notes: str = ""


class BugTicketResponse(BaseModel):
    id: str
    project_id: Optional[str]
    segment_id: Optional[str]
    severity: str
    category: str
    title: str
    notes: str
    repro_curl: Optional[str]
    audio_url: Optional[str] = None
    audio_path: Optional[str] = None
    qa_snapshot: Dict[str, Any]
    created_at: str
