"""SQLite database initialization, WAL-mode helpers, and owner_id migrations."""

from __future__ import annotations

from contextlib import asynccontextmanager
from pathlib import Path
from typing import AsyncIterator, Optional

import aiosqlite

from backend.config import get_settings

SCHEMA_SQL = """
PRAGMA journal_mode = WAL;
PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS user_sessions (
    owner_id TEXT PRIMARY KEY,
    encrypted_api_key TEXT NOT NULL DEFAULT '',
    api_key_hint TEXT NOT NULL DEFAULT '',
    dry_run INTEGER NOT NULL DEFAULT 1,
    max_live_api_calls INTEGER NOT NULL DEFAULT 25,
    sarvam_stt_model TEXT,
    sarvam_translate_model TEXT,
    sarvam_emotion_engine TEXT,
    sarvam_llm_model TEXT,
    sarvam_tts_baseline_model TEXT,
    enabled_tts_models TEXT,
    sarvam_tts_timeout_sec REAL,
    sarvam_stt_timeout_sec REAL,
    sarvam_llm_timeout_sec REAL,
    tts_max_concurrency INTEGER,
    enable_pro_streaming INTEGER NOT NULL DEFAULT 0,
    stem_device TEXT,
    cap_unlocked INTEGER NOT NULL DEFAULT 0,
    last_seen_at TEXT,
    ended_at TEXT,
    updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS projects (
    id TEXT PRIMARY KEY,
    owner_id TEXT NOT NULL DEFAULT 'legacy',
    title TEXT NOT NULL,
    original_video_path TEXT NOT NULL,
    stt_wav_path TEXT,
    original_wav_path TEXT,
    dubbed_wav_path TEXT,
    exported_mp4_path TEXT,
    exported_srt_path TEXT,
    last_srt_mode TEXT NOT NULL DEFAULT 'dub',
    mix_qa_json TEXT NOT NULL DEFAULT '{}',
    duration_ms INTEGER NOT NULL DEFAULT 0,
    width INTEGER DEFAULT 0,
    height INTEGER DEFAULT 0,
    fps REAL DEFAULT 0.0,
    audio_sample_rate INTEGER DEFAULT 44100,
    source_language TEXT DEFAULT 'unknown',
    target_language TEXT NOT NULL DEFAULT 'hi-IN',
    localization_style TEXT NOT NULL DEFAULT 'hinglish_creator',
    default_speaker_id TEXT NOT NULL DEFAULT 'rehan_hi_social',
    default_tts_model TEXT NOT NULL DEFAULT 'bulbul:v4-pro',
    num_speakers INTEGER NOT NULL DEFAULT 1,
    speaker_map_json TEXT NOT NULL DEFAULT '{}',
    original_duck_volume REAL NOT NULL DEFAULT 0.5,
    status TEXT NOT NULL DEFAULT 'uploaded',
    progress_step TEXT NOT NULL DEFAULT 'uploaded',
    progress_pct INTEGER NOT NULL DEFAULT 0,
    error_message TEXT,
    cs_job_id TEXT,
    cs_status TEXT NOT NULL DEFAULT '',
    cs_mode TEXT NOT NULL DEFAULT 'audio',
    cs_progress_pct INTEGER NOT NULL DEFAULT 0,
    cs_progress_step TEXT NOT NULL DEFAULT '',
    cs_error_message TEXT,
    cs_video_path TEXT,
    cs_audio_path TEXT,
    cs_srt_path TEXT,
    created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS segments (
    id TEXT PRIMARY KEY,
    project_id TEXT NOT NULL,
    order_index INTEGER NOT NULL,
    start_ms INTEGER NOT NULL,
    end_ms INTEGER NOT NULL,
    source_text TEXT NOT NULL,
    dub_text TEXT NOT NULL DEFAULT '',
    prosody_json TEXT NOT NULL DEFAULT '{}',
    emotion_label TEXT DEFAULT 'neutral',
    emotion_confidence REAL,
    prism_scores_json TEXT NOT NULL DEFAULT '{}',
    translated_draft_text TEXT NOT NULL DEFAULT '',
    translate_model TEXT NOT NULL DEFAULT '',
    speaker_id TEXT NOT NULL DEFAULT 'rehan_hi_social',
    source_speaker_label TEXT,
    tts_model TEXT NOT NULL DEFAULT 'bulbul:v4-pro',
    pro_params_json TEXT NOT NULL DEFAULT '{}',
    beta_cache_key TEXT,
    baseline_cache_key TEXT,
    qa_metrics_json TEXT NOT NULL DEFAULT '{}',
    baseline_qa_metrics_json TEXT NOT NULL DEFAULT '{}',
    speed_factor_applied REAL NOT NULL DEFAULT 1.0,
    timing_overflow_warning INTEGER NOT NULL DEFAULT 0,
    scheduled_start_ms INTEGER,
    scheduled_end_ms INTEGER,
    FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_segments_project_order ON segments(project_id, order_index);

CREATE TABLE IF NOT EXISTS api_cache (
    cache_key TEXT PRIMARY KEY,
    owner_id TEXT NOT NULL DEFAULT 'legacy',
    product TEXT NOT NULL,
    model TEXT NOT NULL,
    endpoint TEXT NOT NULL,
    request_json TEXT NOT NULL,
    response_status INTEGER,
    response_headers_json TEXT NOT NULL DEFAULT '{}',
    response_body_json TEXT NOT NULL DEFAULT '{}',
    audio_path TEXT,
    ttfa_ms REAL,
    total_latency_ms REAL,
    repro_curl TEXT,
    warnings_json TEXT NOT NULL DEFAULT '[]',
    request_id TEXT,
    is_mock INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS credit_ledger (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    owner_id TEXT NOT NULL DEFAULT 'legacy',
    product TEXT NOT NULL,
    model TEXT NOT NULL,
    cache_hit INTEGER NOT NULL DEFAULT 0,
    is_mock INTEGER NOT NULL DEFAULT 0,
    status TEXT NOT NULL DEFAULT 'ok',
    created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS hosted_spend_ledger (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    ip_hash TEXT NOT NULL,
    owner_id TEXT NOT NULL,
    ledger_id INTEGER,
    product TEXT NOT NULL,
    model TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'ok',
    created_at TEXT NOT NULL,
    created_epoch REAL NOT NULL
);

CREATE TABLE IF NOT EXISTS bug_tickets (
    id TEXT PRIMARY KEY,
    owner_id TEXT NOT NULL DEFAULT 'legacy',
    project_id TEXT,
    segment_id TEXT,
    severity TEXT NOT NULL,
    category TEXT NOT NULL,
    title TEXT NOT NULL,
    notes TEXT NOT NULL DEFAULT '',
    repro_curl TEXT,
    audio_path TEXT,
    qa_snapshot_json TEXT NOT NULL DEFAULT '{}',
    created_at TEXT NOT NULL,
    FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE SET NULL,
    FOREIGN KEY (segment_id) REFERENCES segments(id) ON DELETE SET NULL
);
"""


async def _ensure_column(db: aiosqlite.Connection, table: str, column: str, ddl: str) -> None:
    cur = await db.execute(f"PRAGMA table_info({table})")
    cols = {row[1] for row in await cur.fetchall()}
    if column not in cols:
        await db.execute(f"ALTER TABLE {table} ADD COLUMN {column} {ddl}")


async def init_db(db_path: Optional[Path] = None) -> Path:
    path = db_path or get_settings().db_path
    path.parent.mkdir(parents=True, exist_ok=True)
    async with open_db(path) as db:
        await db.executescript(SCHEMA_SQL)
        # Migrate existing single-user DBs cleanly without losing data
        for tbl in ("projects", "api_cache", "credit_ledger", "bug_tickets"):
            await _ensure_column(db, tbl, "owner_id", "TEXT NOT NULL DEFAULT 'legacy'")
        await _ensure_column(db, "user_sessions", "enabled_tts_models", "TEXT")
        await _ensure_column(db, "user_sessions", "sarvam_translate_model", "TEXT")
        await _ensure_column(db, "user_sessions", "sarvam_emotion_engine", "TEXT")
        await _ensure_column(db, "user_sessions", "stem_device", "TEXT")
        await _ensure_column(db, "user_sessions", "cap_unlocked", "INTEGER NOT NULL DEFAULT 0")
        await _ensure_column(db, "user_sessions", "last_seen_at", "TEXT")
        await _ensure_column(db, "user_sessions", "ended_at", "TEXT")
        await _ensure_column(db, "projects", "default_tts_model", "TEXT NOT NULL DEFAULT 'bulbul:v4-pro'")
        await _ensure_column(db, "projects", "num_speakers", "INTEGER NOT NULL DEFAULT 1")
        await _ensure_column(db, "projects", "speaker_map_json", "TEXT NOT NULL DEFAULT '{}'")
        await _ensure_column(db, "segments", "tts_model", "TEXT NOT NULL DEFAULT 'bulbul:v4-pro'")
        await _ensure_column(db, "segments", "source_speaker_label", "TEXT")
        await _ensure_column(db, "segments", "emotion_confidence", "REAL")
        await _ensure_column(db, "segments", "prism_scores_json", "TEXT NOT NULL DEFAULT '{}'")
        await _ensure_column(db, "segments", "translated_draft_text", "TEXT NOT NULL DEFAULT ''")
        await _ensure_column(db, "segments", "translate_model", "TEXT NOT NULL DEFAULT ''")
        await _ensure_column(db, "segments", "scheduled_start_ms", "INTEGER")
        await _ensure_column(db, "segments", "scheduled_end_ms", "INTEGER")
        await _ensure_column(db, "projects", "cs_job_id", "TEXT")
        await _ensure_column(db, "projects", "cs_status", "TEXT NOT NULL DEFAULT ''")
        await _ensure_column(db, "projects", "cs_mode", "TEXT NOT NULL DEFAULT 'audio'")
        await _ensure_column(db, "projects", "cs_progress_pct", "INTEGER NOT NULL DEFAULT 0")
        await _ensure_column(db, "projects", "cs_progress_step", "TEXT NOT NULL DEFAULT ''")
        await _ensure_column(db, "projects", "cs_error_message", "TEXT")
        await _ensure_column(db, "projects", "cs_video_path", "TEXT")
        await _ensure_column(db, "projects", "cs_audio_path", "TEXT")
        await _ensure_column(db, "projects", "cs_srt_path", "TEXT")
        await _ensure_column(db, "projects", "last_srt_mode", "TEXT NOT NULL DEFAULT 'dub'")
        await _ensure_column(db, "projects", "mix_qa_json", "TEXT NOT NULL DEFAULT '{}'")
        await _ensure_column(db, "credit_ledger", "status", "TEXT NOT NULL DEFAULT 'ok'")
        await db.execute("CREATE INDEX IF NOT EXISTS idx_projects_owner ON projects(owner_id, created_at)")
        await db.execute("CREATE INDEX IF NOT EXISTS idx_projects_created ON projects(created_at)")
        await db.execute("CREATE INDEX IF NOT EXISTS idx_segments_beta_cache ON segments(beta_cache_key)")
        await db.execute("CREATE INDEX IF NOT EXISTS idx_segments_baseline_cache ON segments(baseline_cache_key)")
        await db.execute("CREATE INDEX IF NOT EXISTS idx_ledger_owner ON credit_ledger(owner_id)")
        await db.execute("CREATE INDEX IF NOT EXISTS idx_ledger_owner_budget ON credit_ledger(owner_id, cache_hit, is_mock)")
        await db.execute("CREATE INDEX IF NOT EXISTS idx_hosted_spend_ip ON hosted_spend_ledger(ip_hash, created_epoch, status)")
        await db.execute("CREATE INDEX IF NOT EXISTS idx_hosted_spend_global ON hosted_spend_ledger(created_epoch, status)")
        await db.execute("CREATE INDEX IF NOT EXISTS idx_hosted_spend_ledger_id ON hosted_spend_ledger(ledger_id)")
        await db.execute("CREATE INDEX IF NOT EXISTS idx_bugs_owner ON bug_tickets(owner_id, created_at)")
        await db.execute("CREATE INDEX IF NOT EXISTS idx_cache_owner ON api_cache(owner_id)")
        await db.commit()
    return path


@asynccontextmanager
async def open_db(db_path: Optional[Path] = None) -> AsyncIterator[aiosqlite.Connection]:
    """Open an aiosqlite connection with foreign-key cascades and busy timeout enabled."""
    path = db_path or get_settings().db_path
    async with aiosqlite.connect(str(path)) as db:
        await db.execute("PRAGMA foreign_keys = ON")
        await db.execute("PRAGMA busy_timeout = 5000")
        yield db


def get_db_connection(db_path: Optional[Path] = None) -> aiosqlite.Connection:
    path = db_path or get_settings().db_path
    return aiosqlite.connect(str(path))
