"""DubSync Studio FastAPI application with REST endpoints and HTTP Range media streaming."""

from __future__ import annotations

import json
import mimetypes
import os
import re
import uuid
from contextlib import asynccontextmanager
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, AsyncIterator, Dict, List, Optional

import aiosqlite
from fastapi import BackgroundTasks, FastAPI, File, Form, HTTPException, Request, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, JSONResponse, Response, StreamingResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field

from backend.adapters.sarvam_tts import format_tagged_text
from backend.config import (
    DEFAULT_SPEAKER_BY_LANG,
    LOCALIZATION_STYLES,
    PRO_EMOTION_TAGS,
    PRO_MAX_CHARS,
    PRO_SOUND_TAGS,
    SPEAKER_CATALOG,
    SUPPORTED_LANGUAGES,
    check_ffmpeg_binaries,
    get_settings,
    sanitize_secret,
)
from backend.core.cache import LiveBudgetExceededError, RequestCache
from backend.core.job_runner import JobRunner, new_project_id
from backend.core.media_engine import MediaEngineError, probe_video
from backend.db.database import init_db
from backend.db.models import (
    AutoDubRequest,
    BugTicketRequest,
    ExportRequest,
    RedubRequest,
    SegmentUpdateRequest,
)
from backend.export.feedback_exporter import compute_beta_telemetry, generate_feedback_markdown

ALLOWED_EXTENSIONS = {".mp4", ".mov", ".mkv", ".webm"}


@asynccontextmanager
async def lifespan(_: FastAPI) -> AsyncIterator[None]:
    settings = get_settings()
    settings.ensure_dirs()
    check_ffmpeg_binaries()
    await init_db(settings.db_path)
    yield


app = FastAPI(title="DubSync Studio API", version="1.0.0", lifespan=lifespan)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


def _get_runner() -> JobRunner:
    settings = get_settings()
    cache = RequestCache(settings.db_path, settings.cache_audio_dir, settings.max_live_api_calls)
    return JobRunner(cache, settings)


def _range_stream_file(path: Path, request: Request, media_type: Optional[str] = None) -> Response:
    """Serve video/audio with HTTP 206 Range support for smooth scrubbing in HTML5 players."""
    if not path.exists():
        raise HTTPException(status_code=404, detail="Media file not found")
    file_size = path.stat().st_size
    content_type = media_type or mimetypes.guess_type(path.name)[0] or "application/octet-stream"
    range_header = request.headers.get("range")

    if not range_header or not range_header.startswith("bytes="):
        return FileResponse(path, media_type=content_type, headers={"Accept-Ranges": "bytes"})

    spec = range_header.replace("bytes=", "").split(",")[0].strip()
    start_str, _, end_str = spec.partition("-")
    start = int(start_str) if start_str else 0
    end = int(end_str) if end_str else file_size - 1
    start = max(0, min(start, file_size - 1))
    end = max(start, min(end, file_size - 1))
    chunk_len = end - start + 1

    def iter_bytes() -> Any:
        with open(path, "rb") as f:
            f.seek(start)
            remaining = chunk_len
            while remaining > 0:
                data = f.read(min(65536, remaining))
                if not data:
                    break
                remaining -= len(data)
                yield data

    headers = {
        "Content-Range": f"bytes {start}-{end}/{file_size}",
        "Accept-Ranges": "bytes",
        "Content-Length": str(chunk_len),
    }
    return StreamingResponse(iter_bytes(), status_code=206, media_type=content_type, headers=headers)


async def _serialize_project(project_id: str) -> Dict[str, Any]:
    settings = get_settings()
    async with aiosqlite.connect(str(settings.db_path)) as db:
        db.row_factory = aiosqlite.Row
        cur = await db.execute("SELECT * FROM projects WHERE id = ?", (project_id,))
        row = await cur.fetchone()
        if not row:
            raise HTTPException(status_code=404, detail="Project not found")
        proj = dict(row)
        cur_s = await db.execute(
            "SELECT * FROM segments WHERE project_id = ? ORDER BY order_index ASC",
            (project_id,),
        )
        seg_rows = [dict(r) for r in await cur_s.fetchall()]

    segments: List[Dict[str, Any]] = []
    for s in seg_rows:
        pro_params = json.loads(s["pro_params_json"] or "{}")
        tagged = format_tagged_text(s["dub_text"], pro_params)
        qa = json.loads(s["qa_metrics_json"] or "{}")
        b_qa = json.loads(s["baseline_qa_metrics_json"] or "{}")
        # Ensure API key can never leak into serialized QA
        if qa.get("repro_curl"):
            qa["repro_curl"] = sanitize_secret(qa["repro_curl"], settings.sarvam_api_key)
        if b_qa.get("repro_curl"):
            b_qa["repro_curl"] = sanitize_secret(b_qa["repro_curl"], settings.sarvam_api_key)
        segments.append(
            {
                "id": s["id"],
                "project_id": s["project_id"],
                "order_index": s["order_index"],
                "start_ms": s["start_ms"],
                "end_ms": s["end_ms"],
                "duration_ms": max(0, s["end_ms"] - s["start_ms"]),
                "source_text": s["source_text"],
                "dub_text": s["dub_text"],
                "tagged_text": tagged,
                "prosody": json.loads(s["prosody_json"] or "{}"),
                "emotion_label": s["emotion_label"] or "neutral",
                "speaker_id": s["speaker_id"],
                "pro_params": pro_params,
                "beta_cache_key": s["beta_cache_key"],
                "baseline_cache_key": s["baseline_cache_key"],
                "beta_audio_url": f"/api/audio/{s['beta_cache_key']}" if s["beta_cache_key"] else None,
                "baseline_audio_url": f"/api/audio/{s['baseline_cache_key']}" if s["baseline_cache_key"] else None,
                "qa_metrics": qa,
                "baseline_qa_metrics": b_qa,
                "speed_factor_applied": float(s["speed_factor_applied"] or 1.0),
                "timing_overflow_warning": bool(s["timing_overflow_warning"]),
                "char_count": len(tagged),
            }
        )

    return {
        "id": proj["id"],
        "title": proj["title"],
        "duration_ms": proj["duration_ms"],
        "width": proj["width"],
        "height": proj["height"],
        "fps": proj["fps"],
        "audio_sample_rate": proj["audio_sample_rate"],
        "source_language": proj["source_language"],
        "target_language": proj["target_language"],
        "localization_style": proj["localization_style"],
        "default_speaker_id": proj["default_speaker_id"],
        "original_duck_volume": float(proj["original_duck_volume"] or 0.08),
        "status": proj["status"],
        "progress_step": proj["progress_step"],
        "progress_pct": proj["progress_pct"],
        "error_message": proj["error_message"],
        "created_at": proj["created_at"],
        "video_url": f"/api/projects/{project_id}/media/video",
        "original_audio_url": f"/api/projects/{project_id}/media/original_audio" if proj.get("original_wav_path") else None,
        "dubbed_audio_url": f"/api/projects/{project_id}/media/dubbed_audio" if proj.get("dubbed_wav_path") else None,
        "exported_mp4_url": f"/api/projects/{project_id}/export/mp4" if proj.get("exported_mp4_path") else None,
        "exported_srt_url": f"/api/projects/{project_id}/export/srt" if proj.get("exported_srt_path") else None,
        "segments": segments,
    }


@app.get("/api/health")
async def health() -> Dict[str, Any]:
    settings = get_settings()
    bins = check_ffmpeg_binaries()
    cache = RequestCache(settings.db_path, settings.cache_audio_dir, settings.max_live_api_calls)
    ledger = await cache.ledger_summary()
    return {
        "status": "ok",
        "dry_run": settings.dry_run,
        "public_demo_mode": settings.public_demo_mode,
        "models": {
            "stt": settings.sarvam_stt_model,
            "llm": settings.sarvam_llm_model,
            "tts_beta": settings.sarvam_tts_beta_model,
            "tts_baseline": settings.sarvam_tts_baseline_model,
        },
        "ffmpeg": bins,
        "has_api_key": bool(settings.sarvam_api_key and "your_sarvam" not in settings.sarvam_api_key),
        "ledger": ledger,
    }


@app.get("/api/config/catalog")
async def config_catalog() -> Dict[str, Any]:
    settings = get_settings()
    return {
        "dry_run": settings.dry_run,
        "max_chars": PRO_MAX_CHARS,
        "languages": [{"code": k, "name": v} for k, v in SUPPORTED_LANGUAGES.items()],
        "styles": [{"id": k, "description": v} for k, v in LOCALIZATION_STYLES.items()],
        "speakers": SPEAKER_CATALOG,
        "default_speaker_by_lang": DEFAULT_SPEAKER_BY_LANG,
        "emotion_tags": list(PRO_EMOTION_TAGS),
        "sound_tags": list(PRO_SOUND_TAGS),
    }


@app.get("/api/projects")
async def list_projects() -> List[Dict[str, Any]]:
    settings = get_settings()
    async with aiosqlite.connect(str(settings.db_path)) as db:
        db.row_factory = aiosqlite.Row
        cur = await db.execute(
            "SELECT id, title, target_language, localization_style, status, progress_pct, duration_ms, created_at "
            "FROM projects ORDER BY created_at DESC"
        )
        return [dict(r) for r in await cur.fetchall()]


@app.post("/api/projects/upload")
async def upload_project(
    file: UploadFile = File(...),
    title: Optional[str] = Form(None),
    target_language: str = Form("hi-IN"),
    localization_style: str = Form("hinglish_creator"),
    default_speaker_id: Optional[str] = Form(None),
    source_language: str = Form("unknown"),
) -> Dict[str, Any]:
    settings = get_settings()
    ext = Path(file.filename or "video.mp4").suffix.lower()
    if ext not in ALLOWED_EXTENSIONS:
        raise HTTPException(
            status_code=400,
            detail=f"Unsupported file format `{ext}`. Allowed: {', '.join(sorted(ALLOWED_EXTENSIONS))}",
        )

    project_id = new_project_id()
    video_path = settings.uploads_dir / f"{project_id}{ext}"
    data = await file.read()
    video_path.write_bytes(data)

    try:
        meta = await probe_video(video_path)
    except MediaEngineError as exc:
        video_path.unlink(missing_ok=True)
        raise HTTPException(status_code=400, detail=str(exc))

    speaker = default_speaker_id or DEFAULT_SPEAKER_BY_LANG.get(target_language, "rehan_hi_social")
    now = datetime.now(timezone.utc).isoformat()
    proj_title = (title or Path(file.filename or "Untitled Video").stem).strip()

    async with aiosqlite.connect(str(settings.db_path)) as db:
        await db.execute(
            """
            INSERT INTO projects (
                id, title, original_video_path, duration_ms, width, height, fps,
                audio_sample_rate, source_language, target_language, localization_style,
                default_speaker_id, original_duck_volume, status, progress_step, progress_pct, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0.08, 'uploaded', 'Uploaded', 0, ?)
            """,
            (
                project_id,
                proj_title,
                str(video_path),
                meta["duration_ms"],
                meta["width"],
                meta["height"],
                meta["fps"],
                meta["audio_sample_rate"],
                source_language,
                target_language,
                localization_style,
                speaker,
                now,
            ),
        )
        await db.commit()

    return await _serialize_project(project_id)


@app.post("/api/projects/{project_id}/dub")
async def start_auto_dub(
    project_id: str,
    body: AutoDubRequest,
    background_tasks: BackgroundTasks,
) -> Dict[str, Any]:
    runner = _get_runner()
    await runner._get_project(project_id)  # Validate exists
    background_tasks.add_task(
        runner.run_auto_dub,
        project_id,
        target_language=body.target_language,
        localization_style=body.localization_style,
        default_speaker_id=body.default_speaker_id,
        source_language=body.source_language,
    )
    return {"project_id": project_id, "status": "processing"}


@app.post("/api/projects/{project_id}/dub-sync")
async def run_auto_dub_sync(project_id: str, body: AutoDubRequest) -> Dict[str, Any]:
    """Synchronous variant used by automated tests and quick smoke checks."""
    runner = _get_runner()
    try:
        await runner.run_auto_dub(
            project_id,
            target_language=body.target_language,
            localization_style=body.localization_style,
            default_speaker_id=body.default_speaker_id,
            source_language=body.source_language,
        )
    except LiveBudgetExceededError as exc:
        raise HTTPException(status_code=429, detail=str(exc))
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc))
    return await _serialize_project(project_id)


@app.get("/api/projects/{project_id}")
async def get_project(project_id: str) -> Dict[str, Any]:
    return await _serialize_project(project_id)


@app.patch("/api/segments/{segment_id}")
async def update_segment(segment_id: str, body: SegmentUpdateRequest) -> Dict[str, Any]:
    settings = get_settings()
    async with aiosqlite.connect(str(settings.db_path)) as db:
        db.row_factory = aiosqlite.Row
        cur = await db.execute("SELECT * FROM segments WHERE id = ?", (segment_id,))
        row = await cur.fetchone()
        if not row:
            raise HTTPException(status_code=404, detail="Segment not found")
        seg = dict(row)
        cur_params = json.loads(seg["pro_params_json"] or "{}")
        new_params = {**cur_params, **(body.pro_params or {})}
        await db.execute(
            "UPDATE segments SET dub_text=?, emotion_label=?, speaker_id=?, pro_params_json=? WHERE id=?",
            (
                body.dub_text if body.dub_text is not None else seg["dub_text"],
                body.emotion_label if body.emotion_label is not None else seg["emotion_label"],
                body.speaker_id if body.speaker_id is not None else seg["speaker_id"],
                json.dumps(new_params, ensure_ascii=False),
                segment_id,
            ),
        )
        await db.commit()
    return await _serialize_project(seg["project_id"])


@app.post("/api/segments/{segment_id}/redub")
async def redub_segment(segment_id: str, body: RedubRequest) -> Dict[str, Any]:
    runner = _get_runner()
    try:
        res = await runner.redub_single_segment(
            segment_id,
            target=body.target,
            dub_text=body.dub_text,
            emotion_label=body.emotion_label,
            speaker_id=body.speaker_id,
            pro_params=body.pro_params,
            force_refresh=body.force_refresh,
        )
    except KeyError as exc:
        raise HTTPException(status_code=404, detail=str(exc))
    except LiveBudgetExceededError as exc:
        raise HTTPException(status_code=429, detail=str(exc))
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc))

    # Automatically rebuild dubbed master track when the main Beta line changes (0 credits!)
    settings = get_settings()
    async with aiosqlite.connect(str(settings.db_path)) as db:
        cur = await db.execute("SELECT project_id FROM segments WHERE id = ?", (segment_id,))
        r = await cur.fetchone()
        project_id = r[0]
    if body.target == "beta":
        proj = await runner._get_project(project_id)
        await runner.rebuild_and_export(
            project_id,
            original_duck_volume=float(proj.get("original_duck_volume") or 0.08),
            srt_mode="dub",
        )
    return {
        "redub": {
            "segment_id": res["segment_id"],
            "target": res["target"],
            "cache_key": res["cache_key"],
            "audio_url": f"/api/audio/{res['cache_key']}",
            "qa_metrics": res["qa_metrics"],
        },
        "project": await _serialize_project(project_id),
    }


@app.post("/api/projects/{project_id}/export")
async def rebuild_export(project_id: str, body: ExportRequest) -> Dict[str, Any]:
    runner = _get_runner()
    try:
        await runner.rebuild_and_export(
            project_id,
            original_duck_volume=body.original_duck_volume,
            srt_mode=body.srt_mode,
        )
    except KeyError as exc:
        raise HTTPException(status_code=404, detail=str(exc))
    return await _serialize_project(project_id)


@app.get("/api/projects/{project_id}/media/{kind}")
async def stream_project_media(project_id: str, kind: str, request: Request) -> Response:
    settings = get_settings()
    async with aiosqlite.connect(str(settings.db_path)) as db:
        db.row_factory = aiosqlite.Row
        cur = await db.execute("SELECT * FROM projects WHERE id = ?", (project_id,))
        row = await cur.fetchone()
    if not row:
        raise HTTPException(status_code=404, detail="Project not found")
    col_map = {
        "video": ("original_video_path", "video/mp4"),
        "original_audio": ("original_wav_path", "audio/wav"),
        "dubbed_audio": ("dubbed_wav_path", "audio/wav"),
    }
    if kind not in col_map:
        raise HTTPException(status_code=400, detail="Invalid media kind")
    col, mime = col_map[kind]
    p = row[col]
    if not p:
        raise HTTPException(status_code=404, detail=f"{kind} not generated yet")
    return _range_stream_file(Path(p), request, media_type=mime)


@app.get("/api/projects/{project_id}/export/{fmt}")
async def download_export(project_id: str, fmt: str) -> Response:
    settings = get_settings()
    async with aiosqlite.connect(str(settings.db_path)) as db:
        db.row_factory = aiosqlite.Row
        cur = await db.execute("SELECT * FROM projects WHERE id = ?", (project_id,))
        row = await cur.fetchone()
    if not row:
        raise HTTPException(status_code=404, detail="Project not found")
    safe_title = "".join(c if c.isalnum() or c in "-_" else "_" for c in row["title"])[:40]
    if fmt == "mp4":
        p = row["exported_mp4_path"]
        if not p or not Path(p).exists():
            raise HTTPException(status_code=404, detail="Exported MP4 not found")
        return FileResponse(p, media_type="video/mp4", filename=f"{safe_title}_dubbed.mp4")
    if fmt == "wav":
        p = row["dubbed_wav_path"]
        if not p or not Path(p).exists():
            raise HTTPException(status_code=404, detail="Exported WAV not found")
        return FileResponse(p, media_type="audio/wav", filename=f"{safe_title}_dubbed.wav")
    if fmt == "srt":
        p = row["exported_srt_path"]
        if not p or not Path(p).exists():
            raise HTTPException(status_code=404, detail="Exported SRT not found")
        return FileResponse(p, media_type="application/x-subrip", filename=f"{safe_title}.srt")
    raise HTTPException(status_code=400, detail="Unsupported export format")


@app.get("/api/audio/{cache_key}")
async def stream_cached_audio(cache_key: str, request: Request) -> Response:
    settings = get_settings()
    path = settings.cache_audio_dir / f"{cache_key}.wav"
    return _range_stream_file(path, request, media_type="audio/wav")


@app.get("/api/telemetry")
async def get_telemetry() -> Dict[str, Any]:
    return await compute_beta_telemetry(get_settings())


@app.get("/api/bugs")
async def list_bugs() -> List[Dict[str, Any]]:
    settings = get_settings()
    async with aiosqlite.connect(str(settings.db_path)) as db:
        db.row_factory = aiosqlite.Row
        cur = await db.execute("SELECT * FROM bug_tickets ORDER BY created_at DESC")
        rows = [dict(r) for r in await cur.fetchall()]
    for r in rows:
        r["qa_snapshot"] = json.loads(r.pop("qa_snapshot_json") or "{}")
    return rows


@app.post("/api/bugs")
async def create_bug_ticket(body: BugTicketRequest) -> Dict[str, Any]:
    settings = get_settings()
    repro_curl = ""
    audio_path = None
    qa_snapshot: Dict[str, Any] = {}

    if body.segment_id:
        async with aiosqlite.connect(str(settings.db_path)) as db:
            db.row_factory = aiosqlite.Row
            cur = await db.execute("SELECT * FROM segments WHERE id = ?", (body.segment_id,))
            seg = await cur.fetchone()
            if seg:
                qa_snapshot = json.loads(seg["qa_metrics_json"] or "{}")
                repro_curl = sanitize_secret(qa_snapshot.get("repro_curl") or "", settings.sarvam_api_key)
                if seg["beta_cache_key"]:
                    audio_path = str(settings.cache_audio_dir / f"{seg['beta_cache_key']}.wav")

    bug_id = f"bug_{uuid.uuid4().hex[:8]}"
    now = datetime.now(timezone.utc).isoformat()
    async with aiosqlite.connect(str(settings.db_path)) as db:
        await db.execute(
            """
            INSERT INTO bug_tickets (
                id, project_id, segment_id, severity, category, title, notes,
                repro_curl, audio_path, qa_snapshot_json, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                bug_id,
                body.project_id,
                body.segment_id,
                body.severity,
                body.category,
                body.title,
                sanitize_secret(body.notes, settings.sarvam_api_key),
                repro_curl,
                audio_path,
                json.dumps(qa_snapshot, ensure_ascii=False),
                now,
            ),
        )
        await db.commit()

    return {
        "id": bug_id,
        "project_id": body.project_id,
        "segment_id": body.segment_id,
        "severity": body.severity,
        "category": body.category,
        "title": body.title,
        "notes": sanitize_secret(body.notes, settings.sarvam_api_key),
        "repro_curl": repro_curl,
        "audio_path": audio_path,
        "qa_snapshot": qa_snapshot,
        "created_at": now,
    }


@app.post("/api/feedback/export")
async def export_feedback_report() -> Dict[str, Any]:
    settings = get_settings()
    path = await generate_feedback_markdown(settings)
    content = path.read_text(encoding="utf-8")
    return {"path": str(path), "filename": path.name, "markdown": content}


@app.get("/api/feedback/download")
async def download_feedback_report() -> FileResponse:
    settings = get_settings()
    path = await generate_feedback_markdown(settings)
    return FileResponse(path, media_type="text/markdown", filename="FEEDBACK.md")


# ---------------------------------------------------------------------------
# Settings management (writes .env atomically with 0600 perms; NEVER returns raw key)
# ---------------------------------------------------------------------------

class SettingsUpdateRequest(BaseModel):
    sarvam_api_key: Optional[str] = None
    clear_api_key: bool = False
    dry_run: Optional[bool] = None
    max_live_api_calls: Optional[int] = Field(default=None, ge=1, le=500)
    sarvam_stt_model: Optional[str] = None
    sarvam_llm_model: Optional[str] = None
    sarvam_tts_beta_model: Optional[str] = None
    sarvam_tts_baseline_model: Optional[str] = None
    sarvam_tts_timeout_sec: Optional[float] = Field(default=None, ge=10, le=300)
    sarvam_stt_timeout_sec: Optional[float] = Field(default=None, ge=10, le=300)
    sarvam_llm_timeout_sec: Optional[float] = Field(default=None, ge=10, le=300)
    tts_max_concurrency: Optional[int] = Field(default=None, ge=1, le=8)
    enable_pro_streaming: Optional[bool] = None


def _dir_size_bytes(path: Path) -> int:
    if not path.exists():
        return 0
    if path.is_file():
        return path.stat().st_size
    total = 0
    for f in path.rglob("*"):
        if f.is_file():
            try:
                total += f.stat().st_size
            except OSError:
                pass
    return total


def _mask_api_key(key: str) -> str:
    if not key or "your_sarvam" in key:
        return ""
    if len(key) <= 6:
        return "••••••"
    return f"••••••{key[-4:]}"


def _write_env_updates(env_path: Path, updates: Dict[str, str]) -> None:
    lines: List[str] = []
    if env_path.exists():
        lines = env_path.read_text(encoding="utf-8").splitlines()
    seen = set()
    new_lines: List[str] = []
    for line in lines:
        m = re.match(r"^([A-Z0-9_]+)=(.*)$", line)
        if m and m.group(1) in updates:
            k = m.group(1)
            new_lines.append(f"{k}={updates[k]}")
            seen.add(k)
        else:
            new_lines.append(line)
    for k, v in updates.items():
        if k not in seen:
            new_lines.append(f"{k}={v}")
    tmp_path = env_path.with_suffix(".env.tmp")
    tmp_path.write_text("\n".join(new_lines).rstrip() + "\n", encoding="utf-8")
    os.chmod(tmp_path, 0o600)
    os.replace(tmp_path, env_path)
    os.chmod(env_path, 0o600)


async def _build_settings_response() -> Dict[str, Any]:
    settings = get_settings()
    key = settings.sarvam_api_key or ""
    has_key = bool(key and "your_sarvam" not in key)
    cache = RequestCache(settings.db_path, settings.cache_audio_dir, settings.max_live_api_calls)
    ledger = await cache.ledger_summary()
    uploads_b = _dir_size_bytes(settings.uploads_dir)
    audio_b = _dir_size_bytes(settings.cache_audio_dir)
    exports_b = _dir_size_bytes(settings.exports_dir)
    db_b = _dir_size_bytes(settings.db_path)
    return {
        "has_api_key": False if settings.public_demo_mode else has_key,
        "api_key_hint": "" if settings.public_demo_mode else _mask_api_key(key),
        "public_demo_mode": settings.public_demo_mode,
        "dry_run": settings.dry_run,
        "max_live_api_calls": settings.max_live_api_calls,
        "sarvam_base_url": settings.sarvam_base_url,
        "sarvam_stt_model": settings.sarvam_stt_model,
        "sarvam_llm_model": settings.sarvam_llm_model,
        "sarvam_tts_beta_model": settings.sarvam_tts_beta_model,
        "sarvam_tts_baseline_model": settings.sarvam_tts_baseline_model,
        "sarvam_tts_timeout_sec": settings.sarvam_tts_timeout_sec,
        "sarvam_stt_timeout_sec": settings.sarvam_stt_timeout_sec,
        "sarvam_llm_timeout_sec": settings.sarvam_llm_timeout_sec,
        "tts_max_concurrency": settings.tts_max_concurrency,
        "enable_pro_streaming": settings.enable_pro_streaming,
        "ledger": ledger,
        "storage": {
            "uploads_bytes": uploads_b,
            "audio_cache_bytes": audio_b,
            "exports_bytes": exports_b,
            "db_bytes": db_b,
            "total_bytes": uploads_b + audio_b + exports_b + db_b,
        },
        "options": {
            "stt_models": ["saaras:v4", "saaras:v3"],
            "llm_models": ["sarvam-105b", "sarvam-105b-conversations"],
            "tts_beta_models": ["bulbul:v4-pro"],
            "tts_baseline_models": ["bulbul:v4-flash", "bulbul:v3"],
        },
    }


@app.get("/api/settings")
async def get_app_settings() -> Dict[str, Any]:
    return await _build_settings_response()


# ---------------------------------------------------------------------------
# Serve built React + Vite frontend (single-container production deployment)
# ---------------------------------------------------------------------------

_FRONTEND_DIST = Path(__file__).resolve().parent.parent / "frontend" / "dist"
if _FRONTEND_DIST.is_dir():
    _assets_dir = _FRONTEND_DIST / "assets"
    if _assets_dir.is_dir():
        app.mount("/assets", StaticFiles(directory=str(_assets_dir)), name="assets")

    @app.get("/{full_path:path}", include_in_schema=False)
    async def serve_spa(full_path: str) -> FileResponse:
        if full_path.startswith("api/"):
            raise HTTPException(status_code=404, detail="API endpoint not found.")
        candidate = (_FRONTEND_DIST / full_path).resolve()
        if (
            full_path
            and candidate.is_file()
            and str(candidate).startswith(str(_FRONTEND_DIST.resolve()))
        ):
            return FileResponse(candidate)
        return FileResponse(_FRONTEND_DIST / "index.html")


@app.put("/api/settings")
async def update_app_settings(body: SettingsUpdateRequest) -> Dict[str, Any]:
    settings = get_settings()
    if settings.public_demo_mode:
        raise HTTPException(
            status_code=403,
            detail="Settings are read-only in public demo mode (DRY_RUN locked).",
        )
    env_path = settings.project_root / ".env"
    updates: Dict[str, str] = {}

    if body.clear_api_key:
        updates["SARVAM_API_KEY"] = ""
    elif body.sarvam_api_key is not None and body.sarvam_api_key.strip():
        updates["SARVAM_API_KEY"] = body.sarvam_api_key.strip()

    if body.dry_run is not None:
        updates["DRY_RUN"] = "true" if body.dry_run else "false"
    if body.max_live_api_calls is not None:
        updates["MAX_LIVE_API_CALLS"] = str(int(body.max_live_api_calls))
    if body.sarvam_stt_model is not None:
        if body.sarvam_stt_model not in ("saaras:v4", "saaras:v3"):
            raise HTTPException(status_code=400, detail="Unsupported STT model.")
        updates["SARVAM_STT_MODEL"] = body.sarvam_stt_model
    if body.sarvam_llm_model is not None:
        if body.sarvam_llm_model not in ("sarvam-105b", "sarvam-105b-conversations"):
            raise HTTPException(status_code=400, detail="Unsupported LLM model.")
        updates["SARVAM_LLM_MODEL"] = body.sarvam_llm_model
    if body.sarvam_tts_beta_model is not None:
        if body.sarvam_tts_beta_model != "bulbul:v4-pro":
            raise HTTPException(status_code=400, detail="Unsupported Pro TTS model.")
        updates["SARVAM_TTS_BETA_MODEL"] = body.sarvam_tts_beta_model
    if body.sarvam_tts_baseline_model is not None:
        if body.sarvam_tts_baseline_model not in ("bulbul:v4-flash", "bulbul:v3"):
            raise HTTPException(status_code=400, detail="Unsupported baseline TTS model.")
        updates["SARVAM_TTS_BASELINE_MODEL"] = body.sarvam_tts_baseline_model
    if body.sarvam_tts_timeout_sec is not None:
        updates["SARVAM_TTS_TIMEOUT_SEC"] = str(int(body.sarvam_tts_timeout_sec))
    if body.sarvam_stt_timeout_sec is not None:
        updates["SARVAM_STT_TIMEOUT_SEC"] = str(int(body.sarvam_stt_timeout_sec))
    if body.sarvam_llm_timeout_sec is not None:
        updates["SARVAM_LLM_TIMEOUT_SEC"] = str(int(body.sarvam_llm_timeout_sec))
    if body.tts_max_concurrency is not None:
        updates["TTS_MAX_CONCURRENCY"] = str(int(body.tts_max_concurrency))
    if body.enable_pro_streaming is not None:
        updates["ENABLE_PRO_STREAMING"] = "true" if body.enable_pro_streaming else "false"

    if updates:
        _write_env_updates(env_path, updates)
        for k, v in updates.items():
            os.environ[k] = v
        get_settings.cache_clear()

    return await _build_settings_response()


# ---------------------------------------------------------------------------
# Serve built React + Vite frontend (single-container production deployment)
# ---------------------------------------------------------------------------

_FRONTEND_DIST = Path(__file__).resolve().parent.parent / "frontend" / "dist"
if _FRONTEND_DIST.is_dir():
    _assets_dir = _FRONTEND_DIST / "assets"
    if _assets_dir.is_dir():
        app.mount("/assets", StaticFiles(directory=str(_assets_dir)), name="assets")

    @app.get("/{full_path:path}", include_in_schema=False)
    async def serve_spa(full_path: str) -> FileResponse:
        if full_path.startswith("api/"):
            raise HTTPException(status_code=404, detail="API endpoint not found.")
        candidate = (_FRONTEND_DIST / full_path).resolve()
        if (
            full_path
            and candidate.is_file()
            and str(candidate).startswith(str(_FRONTEND_DIST.resolve()))
        ):
            return FileResponse(candidate)
        return FileResponse(_FRONTEND_DIST / "index.html")
