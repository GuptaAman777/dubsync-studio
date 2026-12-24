"""SQLite database initialization and WAL-mode helpers for DubSync Studio."""

from __future__ import annotations

import aiosqlite
from pathlib import Path
from typing import Optional

from backend.config import get_settings

SCHEMA_SQL = """
PRAGMA journal_mode = WAL;
PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS projects (
    id TEXT PRIMARY KEY,
    title TEXT NOT NULL,
    original_video_path TEXT NOT NULL,
    stt_wav_path TEXT,
    original_wav_path TEXT,
    dubbed_wav_path TEXT,
    exported_mp4_path TEXT,
    exported_srt_path TEXT,
    duration_ms INTEGER NOT NULL DEFAULT 0,
    width INTEGER DEFAULT 0,
    height INTEGER DEFAULT 0,
    fps REAL DEFAULT 0.0,
    audio_sample_rate INTEGER DEFAULT 44100,
    source_language TEXT DEFAULT 'unknown',
    target_language TEXT NOT NULL DEFAULT 'hi-IN',
    localization_style TEXT NOT NULL DEFAULT 'hinglish_creator',
    default_speaker_id TEXT NOT NULL DEFAULT 'rehan_hi_social',
    original_duck_volume REAL NOT NULL DEFAULT 0.08,
    status TEXT NOT NULL DEFAULT 'uploaded',
    progress_step TEXT NOT NULL DEFAULT 'uploaded',
    progress_pct INTEGER NOT NULL DEFAULT 0,
    error_message TEXT,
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
    speaker_id TEXT NOT NULL DEFAULT 'rehan_hi_social',
    pro_params_json TEXT NOT NULL DEFAULT '{}',
    beta_cache_key TEXT,
    baseline_cache_key TEXT,
    qa_metrics_json TEXT NOT NULL DEFAULT '{}',
    baseline_qa_metrics_json TEXT NOT NULL DEFAULT '{}',
    speed_factor_applied REAL NOT NULL DEFAULT 1.0,
    timing_overflow_warning INTEGER NOT NULL DEFAULT 0,
    FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_segments_project_order ON segments(project_id, order_index);

CREATE TABLE IF NOT EXISTS api_cache (
    cache_key TEXT PRIMARY KEY,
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
    product TEXT NOT NULL,
    model TEXT NOT NULL,
    cache_hit INTEGER NOT NULL DEFAULT 0,
    is_mock INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS bug_tickets (
    id TEXT PRIMARY KEY,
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


async def init_db(db_path: Optional[Path] = None) -> Path:
    path = db_path or get_settings().db_path
    path.parent.mkdir(parents=True, exist_ok=True)
    async with aiosqlite.connect(str(path)) as db:
        await db.executescript(SCHEMA_SQL)
        await db.commit()
    return path


def get_db_connection(db_path: Optional[Path] = None) -> aiosqlite.Connection:
    path = db_path or get_settings().db_path
    return aiosqlite.connect(str(path))
