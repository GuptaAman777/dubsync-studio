"""DubSync Studio FastAPI application with REST endpoints and HTTP Range media streaming."""

from __future__ import annotations

import asyncio
import gzip
import json
import logging
import mimetypes
import os
import re
import shutil
import tempfile
import threading
import time
import unicodedata
import uuid
from contextlib import asynccontextmanager
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, AsyncIterator, Dict, List, Literal, Optional

import aiosqlite
import httpx
from urllib.parse import urlparse

from fastapi import BackgroundTasks, FastAPI, File, Form, HTTPException, Request, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, JSONResponse, Response, StreamingResponse
from pydantic import BaseModel, Field, ValidationError

from backend.adapters.sarvam_content_studio import (
    SarvamContentStudioAdapter,
    estimate_dubbing_costs,
    release_cs_sync_lock,
)
from backend.adapters.sarvam_tts import format_tagged_text, strip_pro_tags
from backend.config import (
    ALL_SPEAKERS,
    ALL_TTS_MODELS,
    CONTENT_STUDIO_SOURCE_LANGUAGES,
    CONTENT_STUDIO_TARGET_LANGUAGES,
    DEFAULT_SPEAKER_BY_LANG,
    LOCALIZATION_STYLES,
    PRO_EMOTION_TAGS,
    PRO_MAX_CHARS,
    PRO_SOUND_TAGS,
    SUPPORTED_LANGUAGES,
    check_ffmpeg_binaries,
    get_settings,
    is_flash_only_speaker,
    is_v3_only_speaker,
    resolve_tts_model_for_speaker,
    sanitize_secret,
    supports_emotion_tags,
)
from backend.core.cache import LiveBudgetExceededError, RequestCache
from backend.core.cleanup import (
    cleanup_expired_data,
    delete_project_and_files,
    periodic_cleanup_loop,
    wipe_owner_session,
)
from backend.core.job_runner import JobRunner, new_project_id, release_rebuild_lock
from backend.core.media_engine import MediaEngineError, probe_video, trim_video_lossless
from backend.core.url_import import UrlImportError, _cleanup_stem_files, download_video_from_url
from backend.core.security import (
    attach_session_cookie,
    decrypt_secret,
    extract_client_ip,
    get_or_create_owner_id,
    get_user_session_row,
    hash_client_ip,
    mark_session_ended,
    mask_api_key,
    resolve_effective_settings,
    touch_user_session,
    upsert_user_session,
    verify_admin_cap_password,
)
from backend.core.stem_separator import (
    detect_gpu_provider,
    get_fs_browse_roots,
    get_gpu_lib_dir,
    get_gpu_lib_placeholder,
    get_stem_model_status,
    has_gpu_libs_in_dir,
    is_stem_separator_available,
    release_separator,
    resolve_active_stem_device,
    set_gpu_lib_dir,
    set_stem_model_dir,
)
from backend.db.database import init_db, open_db
from backend.db.models import (
    AssignSpeakersRequest,
    AutoDubRequest,
    BugTicketRequest,
    ExportRequest,
    FromUrlRequest,
    ProParams,
    RedubRequest,
    SegmentUpdateRequest,
    TrimVideoRequest,
)
from backend.export.feedback_exporter import (
    compute_beta_telemetry,
    generate_feedback_markdown,
    render_feedback_markdown,
)

ALLOWED_EXTENSIONS = {".mp4", ".mov", ".mkv", ".webm"}
SAMPLE_VIDEO_PATH = Path(__file__).resolve().parent / "static" / "sample_test_video.mp4"
SAMPLE_VIDEO_TITLE = "Andrew Bond — Sample Test Reel"
SAMPLE_VIDEO_FILENAME = "Andrew_Bond_-_Video_by_itsandrewbond.mp4"
_sample_meta_cache: Optional[Dict[str, Any]] = None
_FFMPEG_SEM = asyncio.Semaphore(3)
logger = logging.getLogger("dubsync.api")
if not logging.getLogger().handlers:
    logging.basicConfig(
        level=logging.INFO,
        format="%(asctime)s %(levelname)s [%(name)s] %(message)s",
    )


async def _recover_stranded_jobs(db_path: Path) -> None:
    """On startup, recover stranded processing flags and pending live ledger rows."""
    cache = RequestCache(db_path=db_path)
    reconciled = await cache.reconcile_ledger()
    async with open_db(db_path) as db:
        cur_p = await db.execute(
            """
            UPDATE projects
            SET status='error', progress_step='Interrupted', progress_pct=0,
                error_message='Server restarted during processing. Click Re-Dub to resume.'
            WHERE status='processing'
            """
        )
        cur_cs = await db.execute(
            """
            UPDATE projects
            SET cs_status='error', cs_progress_step='Interrupted', cs_progress_pct=0,
                cs_error_message='Server restarted while polling Content Studio. Click Sync Status to recover outputs (0 extra credits).'
            WHERE cs_status='processing'
            """
        )
        await db.commit()
    if reconciled or (cur_p.rowcount or 0) or (cur_cs.rowcount or 0):
        logger.info(
            "Startup recovery: reconciled=%d ledger rows, %d dub jobs, %d Content Studio jobs.",
            reconciled,
            cur_p.rowcount or 0,
            cur_cs.rowcount or 0,
        )


@asynccontextmanager
async def lifespan(_: FastAPI) -> AsyncIterator[None]:
    settings = get_settings()
    settings.ensure_dirs()
    if settings.hsa_override_gfx_version.strip():
        os.environ.setdefault("HSA_OVERRIDE_GFX_VERSION", settings.hsa_override_gfx_version.strip())
    if settings.stem_gpu_lib_dir:
        set_gpu_lib_dir(settings.stem_gpu_lib_dir)
    if settings.stem_model_dir:
        set_stem_model_dir(settings.stem_model_dir)
    check_ffmpeg_binaries()
    await init_db(settings.db_path)
    await _recover_stranded_jobs(settings.db_path)
    cleanup_task: Optional[asyncio.Task[None]] = None
    if settings.public_demo_mode:
        await cleanup_expired_data(settings)
        cleanup_task = asyncio.create_task(periodic_cleanup_loop(settings, interval_sec=15))
    try:
        yield
    finally:
        if cleanup_task is not None:
            cleanup_task.cancel()
            try:
                await cleanup_task
            except asyncio.CancelledError:
                pass


app = FastAPI(title="DubSync Studio API", version="1.0.0", lifespan=lifespan)

_DEFAULT_CORS_ORIGINS = [
    "http://localhost:5173",
    "http://127.0.0.1:5173",
    "http://localhost:8000",
    "http://127.0.0.1:8000",
]
_env_cors = os.environ.get("CORS_ALLOWED_ORIGINS", "").strip()
_raw_cors = [o.strip().rstrip("/") for o in _env_cors.split(",") if o.strip()]
if "*" in _raw_cors:
    logger.warning("Ignoring wildcard '*' in CORS_ALLOWED_ORIGINS because allow_credentials=True.")
    _raw_cors = [o for o in _raw_cors if o != "*"]
_CORS_ALLOWED_ORIGINS = _raw_cors or _DEFAULT_CORS_ORIGINS

app.add_middleware(
    CORSMiddleware,
    allow_origins=_CORS_ALLOWED_ORIGINS,
    allow_credentials=True,
    allow_methods=["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
    allow_headers=["*"],
    expose_headers=["Content-Range", "Accept-Ranges", "Content-Length", "ETag"],
)


def _origin_is_allowed(request: Request) -> bool:
    origin = (request.headers.get("origin") or "").strip().rstrip("/")
    if not origin:
        return True
    if origin in _CORS_ALLOWED_ORIGINS:
        return True
    p_origin = urlparse(origin)
    req_host = (request.headers.get("host") or "").strip().lower()
    return bool(p_origin.netloc and req_host and p_origin.netloc.lower() == req_host)


@app.middleware("http")
async def session_middleware(request: Request, call_next: Any) -> Response:
    if request.method in ("POST", "PUT", "PATCH", "DELETE") and request.url.path.startswith("/api/"):
        if not _origin_is_allowed(request):
            return JSONResponse(
                status_code=403,
                content={"detail": "Cross-origin state-changing request rejected."},
            )
    settings = get_settings()
    is_public_demo_asset = request.method == "GET" and request.url.path.startswith("/api/demos/")
    if settings.public_demo_mode and not is_public_demo_asset:
        owner_id, is_new = get_or_create_owner_id(request, settings)
        if not is_new and request.url.path.startswith("/api/") and request.url.path not in ("/api/session/end", "/api/session/wipe"):
            await touch_user_session(settings.db_path, owner_id)
    else:
        owner_id, is_new = "legacy", False
    request.state.owner_id = owner_id
    request.state.client_ip = extract_client_ip(request)
    response = await call_next(request)
    if settings.public_demo_mode and is_new and not is_public_demo_asset:
        attach_session_cookie(response, owner_id, request, settings)
    return response


def _owner_id(request: Request) -> str:
    return getattr(request.state, "owner_id", "legacy")


def _client_ip(request: Request) -> str:
    return getattr(request.state, "client_ip", None) or extract_client_ip(request)


async def _build_request_cache(
    base: Any,
    eff: Any,
    owner_id: str,
    client_ip: str = "unknown",
    *,
    session_row: Optional[Dict[str, Any]] = None,
    _has_row: bool = False,
) -> RequestCache:
    enforce_hosted = False
    ip_hash = ""
    if base.public_demo_mode and base.has_shared_demo_key:
        row = session_row if _has_row else await get_user_session_row(base.db_path, owner_id)
        user_key = decrypt_secret((row or {}).get("encrypted_api_key") or "", base)
        is_cap_unlocked = bool((row or {}).get("cap_unlocked", 0))
        if not user_key and not is_cap_unlocked:
            enforce_hosted = True
            ip_hash = hash_client_ip(client_ip, base)
    return RequestCache(
        eff.db_path,
        eff.cache_audio_dir,
        eff.max_live_api_calls,
        owner_id=owner_id,
        secret=eff.sarvam_api_key,
        enforce_hosted_caps=enforce_hosted,
        client_ip_hash=ip_hash,
        ip_live_cap=base.effective_ip_hosted_live_cap if enforce_hosted else 0,
        ip_window_sec=base.effective_ip_hosted_window_sec,
        global_live_cap=base.effective_global_hosted_live_cap if enforce_hosted else 0,
        global_window_sec=base.effective_global_hosted_window_sec,
    )


async def _get_runner(owner_id: str = "legacy", client_ip: str = "unknown") -> JobRunner:
    base = get_settings()
    eff = await resolve_effective_settings(base, owner_id)
    cache = await _build_request_cache(base, eff, owner_id, client_ip)
    return JobRunner(cache, eff)


def _range_stream_file(
    path: Path,
    request: Request,
    media_type: Optional[str] = None,
    *,
    immutable: bool = False,
    cache_control: Optional[str] = None,
) -> Response:
    """Serve video/audio with strict RFC 9110 HTTP 206 / 416 Range, ETag, and If-Range support."""
    from email.utils import formatdate

    if not path.exists():
        raise HTTPException(status_code=404, detail="Media file not found")
    st = path.stat()
    file_size = st.st_size
    etag = f'"{st.st_mtime_ns:x}-{file_size:x}"'
    last_mod = formatdate(st.st_mtime, usegmt=True)
    content_type = media_type or mimetypes.guess_type(path.name)[0] or "application/octet-stream"
    if cache_control:
        cache_headers = {"Cache-Control": cache_control}
    elif immutable:
        cache_headers = {"Cache-Control": "public, max-age=31536000, immutable"}
    else:
        cache_headers = {"Cache-Control": "no-store, no-cache, must-revalidate", "Pragma": "no-cache"}
    base_headers = {
        "Accept-Ranges": "bytes",
        "ETag": etag,
        "Last-Modified": last_mod,
        **cache_headers,
    }
    range_header = request.headers.get("range")
    if_range = request.headers.get("if-range")

    # Never splice a stale byte range against an updated file — return fresh 200 instead.
    if range_header and if_range and if_range.strip() not in (etag, last_mod):
        range_header = None

    if not range_header or not range_header.strip().lower().startswith("bytes="):
        return FileResponse(path, media_type=content_type, headers=base_headers)

    if file_size == 0:
        return Response(status_code=416, headers={**base_headers, "Content-Range": "bytes */0"})

    spec = range_header.strip()[6:].split(",")[0].strip()
    if "-" not in spec:
        return Response(status_code=416, headers={**base_headers, "Content-Range": f"bytes */{file_size}"})

    start_str, _, end_str = spec.partition("-")
    start_str, end_str = start_str.strip(), end_str.strip()
    try:
        if not start_str and end_str:
            # Suffix range: last N bytes
            suffix_len = int(end_str)
            if suffix_len <= 0:
                raise ValueError("Invalid suffix length")
            start = max(0, file_size - suffix_len)
            end = file_size - 1
        elif start_str and not end_str:
            start = int(start_str)
            end = file_size - 1
        elif start_str and end_str:
            start = int(start_str)
            end = int(end_str)
        else:
            raise ValueError("Empty range bounds")
    except ValueError:
        return Response(status_code=416, headers={**base_headers, "Content-Range": f"bytes */{file_size}"})

    if start < 0 or start >= file_size or end < start:
        return Response(status_code=416, headers={**base_headers, "Content-Range": f"bytes */{file_size}"})
    end = min(end, file_size - 1)
    chunk_len = end - start + 1

    def iter_bytes() -> Any:
        with open(path, "rb") as f:
            f.seek(start)
            remaining = chunk_len
            while remaining > 0:
                data = f.read(min(262144, remaining))
                if not data:
                    break
                remaining -= len(data)
                yield data

    headers = {
        **base_headers,
        "Content-Range": f"bytes {start}-{end}/{file_size}",
        "Content-Length": str(chunk_len),
    }
    return StreamingResponse(iter_bytes(), status_code=206, media_type=content_type, headers=headers)


async def _serialize_project(project_id: str, owner_id: str = "legacy") -> Dict[str, Any]:
    base = get_settings()
    eff = await resolve_effective_settings(base, owner_id)
    async with open_db(base.db_path) as db:
        db.row_factory = aiosqlite.Row
        cur = await db.execute(
            "SELECT * FROM projects WHERE id = ? AND owner_id = ?",
            (project_id, owner_id),
        )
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
        qa = json.loads(s["qa_metrics_json"] or "{}")
        b_qa = json.loads(s["baseline_qa_metrics_json"] or "{}")
        seg_model = s.get("tts_model") or qa.get("model") or proj.get("default_tts_model") or "bulbul:v4-pro"
        tagged = (
            format_tagged_text(s["dub_text"], pro_params)
            if supports_emotion_tags(seg_model)
            else strip_pro_tags(s["dub_text"])
        )
        # Ensure API key can never leak into serialized QA
        if qa.get("repro_curl"):
            qa["repro_curl"] = sanitize_secret(qa["repro_curl"], eff.sarvam_api_key)
        if b_qa.get("repro_curl"):
            b_qa["repro_curl"] = sanitize_secret(b_qa["repro_curl"], eff.sarvam_api_key)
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
                "emotion_confidence": s.get("emotion_confidence"),
                "prism_scores": json.loads(s.get("prism_scores_json") or "{}"),
                "translated_draft_text": s.get("translated_draft_text") or "",
                "translate_model": s.get("translate_model") or "",
                "speaker_id": s["speaker_id"],
                "source_speaker_label": s.get("source_speaker_label"),
                "tts_model": seg_model,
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
        "default_tts_model": proj.get("default_tts_model") or "bulbul:v4-pro",
        "num_speakers": int(proj.get("num_speakers") or 1),
        "detected_speakers": (json.loads(proj.get("speaker_map_json") or "{}") or {}).get("detected") or [],
        "speaker_map": (json.loads(proj.get("speaker_map_json") or "{}") or {}).get("assignments") or {},
        "original_duck_volume": 0.0 if proj.get("original_duck_volume") is None else float(proj["original_duck_volume"]),
        "status": proj["status"],
        "progress_step": proj["progress_step"],
        "progress_pct": proj["progress_pct"],
        "error_message": proj["error_message"],
        "created_at": proj["created_at"],
        "video_url": f"/api/projects/{project_id}/media/video",
        "original_audio_url": f"/api/projects/{project_id}/media/original_audio" if proj.get("original_wav_path") else None,
        "dubbed_audio_url": f"/api/projects/{project_id}/media/dubbed_audio" if proj.get("dubbed_wav_path") else None,
        "dub_only_audio_url": f"/api/projects/{project_id}/media/dub_only_audio" if proj.get("dubbed_wav_path") else None,
        "exported_mp4_url": f"/api/projects/{project_id}/export/mp4" if proj.get("exported_mp4_path") else None,
        "exported_srt_url": f"/api/projects/{project_id}/export/srt" if proj.get("exported_srt_path") else None,
        "last_srt_mode": proj.get("last_srt_mode") or "dub",
        "mix_qa": json.loads(proj.get("mix_qa_json") or "{}"),
        "has_stems": (base.uploads_dir / f"{project_id}_stems" / "background.wav").is_file(),
        "cs_job_id": proj.get("cs_job_id"),
        "cs_status": proj.get("cs_status") or "",
        "cs_mode": proj.get("cs_mode") or "audio",
        "cs_progress_pct": int(proj.get("cs_progress_pct") or 0),
        "cs_progress_step": proj.get("cs_progress_step") or "",
        "cs_error_message": proj.get("cs_error_message"),
        "cs_video_url": f"/api/projects/{project_id}/media/cs_video" if proj.get("cs_video_path") else None,
        "cs_audio_url": f"/api/projects/{project_id}/media/cs_audio" if proj.get("cs_audio_path") else None,
        "cs_mp4_url": f"/api/projects/{project_id}/export/cs_mp4" if proj.get("cs_video_path") else None,
        "cs_wav_url": f"/api/projects/{project_id}/export/cs_wav" if proj.get("cs_audio_path") else None,
        "cs_srt_url": f"/api/projects/{project_id}/export/cs_srt" if proj.get("cs_srt_path") else None,
        "cost_estimate": estimate_dubbing_costs(proj, segments),
        "segments": segments,
    }


@app.get("/api/health")
async def health(request: Request) -> Dict[str, Any]:
    owner_id = _owner_id(request)
    base = get_settings()
    eff = await resolve_effective_settings(base, owner_id)
    bins = check_ffmpeg_binaries()
    cache = await _build_request_cache(base, eff, owner_id, _client_ip(request))
    ledger = await cache.ledger_summary()
    hosted_quota = await cache.get_hosted_quota_status() if cache.enforce_hosted_caps else None
    return {
        "status": "ok",
        "dry_run": eff.dry_run,
        "public_demo_mode": base.public_demo_mode,
        "session_wipe_on_close": base.public_demo_mode,
        "models": {
            "stt": eff.sarvam_stt_model,
            "translate": eff.sarvam_translate_model,
            "emotion": eff.sarvam_emotion_engine,
            "prism": eff.sarvam_prism_model,
            "llm": eff.sarvam_llm_model,
            "tts_beta": eff.sarvam_tts_beta_model,
            "tts_baseline": eff.sarvam_tts_baseline_model,
        },
        "ffmpeg": bins,
        "has_api_key": bool(eff.sarvam_api_key and "your_sarvam" not in eff.sarvam_api_key),
        "stem_device": eff.effective_stem_device,
        "available_gpu_provider": detect_gpu_provider(),
        "active_stem_device": resolve_active_stem_device(eff.effective_stem_device),
        "stem_separator_available": is_stem_separator_available(),
        "limits": {
            "max_upload_mb": base.effective_max_upload_mb,
            "max_video_duration_sec": base.effective_max_duration_sec,
            "session_ttl_hours": base.effective_session_ttl_hours,
        },
        "ledger": ledger,
        **({"hosted_quota": hosted_quota} if hosted_quota is not None else {}),
    }


@app.get("/api/config/catalog")
async def config_catalog(request: Request) -> Dict[str, Any]:
    eff = await resolve_effective_settings(get_settings(), _owner_id(request))
    return {
        "dry_run": eff.dry_run,
        "max_chars": PRO_MAX_CHARS,
        "languages": [{"code": k, "name": v} for k, v in SUPPORTED_LANGUAGES.items()],
        "cs_source_languages": [{"code": k, "name": v} for k, v in CONTENT_STUDIO_SOURCE_LANGUAGES.items()],
        "cs_target_languages": [{"code": k, "name": v} for k, v in CONTENT_STUDIO_TARGET_LANGUAGES.items()],
        "styles": [{"id": k, "description": v} for k, v in LOCALIZATION_STYLES.items()],
        "speakers": ALL_SPEAKERS,
        "enabled_tts_models": eff.enabled_tts_models_list,
        "all_tts_models": list(ALL_TTS_MODELS),
        "default_speaker_by_lang": DEFAULT_SPEAKER_BY_LANG,
        "emotion_tags": list(PRO_EMOTION_TAGS),
        "sound_tags": list(PRO_SOUND_TAGS),
    }


@app.get("/api/projects")
async def list_projects(request: Request) -> List[Dict[str, Any]]:
    owner_id = _owner_id(request)
    settings = get_settings()
    async with open_db(settings.db_path) as db:
        db.row_factory = aiosqlite.Row
        cur = await db.execute(
            "SELECT id, title, target_language, localization_style, status, progress_pct, duration_ms, created_at "
            "FROM projects WHERE owner_id = ? ORDER BY created_at DESC",
            (owner_id,),
        )
        return [dict(r) for r in await cur.fetchall()]


class UseSampleRequest(BaseModel):
    target_language: str = "hi-IN"
    localization_style: str = "hinglish_creator"
    default_speaker_id: str = ""
    default_tts_model: str = ""


async def _get_sample_video_meta() -> Dict[str, Any]:
    global _sample_meta_cache
    if not SAMPLE_VIDEO_PATH.is_file():
        return {"available": False}
    if _sample_meta_cache is not None:
        return _sample_meta_cache
    try:
        async with _FFMPEG_SEM:
            meta = await probe_video(SAMPLE_VIDEO_PATH)
        _sample_meta_cache = {
            "available": True,
            "title": SAMPLE_VIDEO_TITLE,
            "filename": SAMPLE_VIDEO_FILENAME,
            "size_bytes": SAMPLE_VIDEO_PATH.stat().st_size,
            "duration_sec": round(meta["duration_ms"] / 1000.0, 1),
            "duration_ms": meta["duration_ms"],
            "width": meta["width"],
            "height": meta["height"],
            "fps": meta["fps"],
            "audio_sample_rate": meta["audio_sample_rate"],
        }
        return _sample_meta_cache
    except Exception:
        return {"available": False}


@app.get("/api/sample-video")
async def get_sample_video_info() -> Dict[str, Any]:
    return await _get_sample_video_meta()


@app.get("/api/sample-video/download")
async def download_sample_video() -> FileResponse:
    if not SAMPLE_VIDEO_PATH.is_file():
        raise HTTPException(status_code=404, detail="Sample test video is not bundled.")
    return FileResponse(
        SAMPLE_VIDEO_PATH,
        media_type="video/mp4",
        filename=SAMPLE_VIDEO_FILENAME,
    )


_DEMOS_DIR = Path(__file__).resolve().parent / "static" / "demos"
_DEMO_STEP_IDS = frozenset({"step1", "step2", "step3"})
_DEMO_LANG_RE = re.compile(r"^[a-z]{2,10}$")


@app.get("/api/demos/manifest")
async def get_demos_manifest() -> Dict[str, Any]:
    manifest_path = _DEMOS_DIR / "manifest.json"
    if not manifest_path.is_file():
        raise HTTPException(status_code=404, detail="Demo manifest not generated yet.")
    return json.loads(manifest_path.read_text(encoding="utf-8"))


@app.get("/api/demos/{step_id}.mp4")
async def stream_demo_video(step_id: str, request: Request) -> Response:
    if step_id not in _DEMO_STEP_IDS:
        raise HTTPException(status_code=404, detail="Unknown demo step.")
    target = (_DEMOS_DIR / f"{step_id}.mp4").resolve()
    if not target.is_relative_to(_DEMOS_DIR.resolve()) or not target.is_file():
        raise HTTPException(status_code=404, detail="Demo video not found.")
    return _range_stream_file(
        target,
        request,
        media_type="video/mp4",
        cache_control="public, max-age=86400",
    )


@app.get("/api/demos/{step_id}/audio/{lang}.mp3")
async def stream_demo_audio(step_id: str, lang: str, request: Request) -> Response:
    if step_id not in _DEMO_STEP_IDS or not _DEMO_LANG_RE.match(lang):
        raise HTTPException(status_code=404, detail="Unknown demo audio.")
    audio_dir = (_DEMOS_DIR / "audio" / step_id).resolve()
    candidate = (audio_dir / f"{lang}.mp3").resolve()
    if not candidate.is_relative_to(audio_dir):
        raise HTTPException(status_code=404, detail="Invalid audio path.")
    if not candidate.is_file():
        # Resolve fallback via manifest.json, defaulting to English
        manifest_path = _DEMOS_DIR / "manifest.json"
        fallback_lang = "en"
        if manifest_path.is_file():
            try:
                fallbacks = json.loads(manifest_path.read_text(encoding="utf-8")).get("locale_fallbacks") or {}
                fb = str(fallbacks.get(lang) or "en")
                if _DEMO_LANG_RE.match(fb):
                    fallback_lang = fb
            except Exception:
                fallback_lang = "en"
        candidate = (audio_dir / f"{fallback_lang}.mp3").resolve()
        if not candidate.is_relative_to(audio_dir) or not candidate.is_file():
            candidate = (audio_dir / "en.mp3").resolve()
    if not candidate.is_relative_to(audio_dir) or not candidate.is_file():
        raise HTTPException(status_code=404, detail="Demo audio not found.")
    return _range_stream_file(
        candidate,
        request,
        media_type="audio/mpeg",
        cache_control="public, max-age=86400",
    )


async def _resolve_initial_tts_model(
    settings: Any,
    owner_id: str,
    target_language: str,
    speaker_id: str,
    model_override: str,
) -> tuple[str, str]:
    speaker = speaker_id or DEFAULT_SPEAKER_BY_LANG.get(target_language, "rehan_hi_social")
    eff = await resolve_effective_settings(settings, owner_id)
    try:
        resolved_model = resolve_tts_model_for_speaker(
            speaker,
            target="beta",
            model_override=model_override or None,
            beta_model=eff.sarvam_tts_beta_model,
            baseline_model=eff.sarvam_tts_baseline_model,
            enabled_models=eff.enabled_tts_models_list,
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))
    return speaker, resolved_model


async def _insert_project_row(
    settings: Any,
    *,
    project_id: str,
    owner_id: str,
    title: str,
    video_path: Path,
    meta: Dict[str, Any],
    source_language: str,
    target_language: str,
    localization_style: str,
    speaker: str,
    resolved_model: str,
) -> Dict[str, Any]:
    now = datetime.now(timezone.utc).isoformat()
    async with open_db(settings.db_path) as db:
        await db.execute(
            """
            INSERT INTO projects (
                id, owner_id, title, original_video_path, duration_ms, width, height, fps,
                audio_sample_rate, source_language, target_language, localization_style,
                default_speaker_id, default_tts_model, original_duck_volume, status, progress_step, progress_pct, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0.5, 'uploaded', 'Uploaded', 0, ?)
            """,
            (
                project_id,
                owner_id,
                title,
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
                resolved_model,
                now,
            ),
        )
        await db.commit()
    return await _serialize_project(project_id, owner_id)


@app.post("/api/projects/use-sample")
async def use_sample_video(body: UseSampleRequest, request: Request) -> Dict[str, Any]:
    """Clone the bundled sample test video into the caller's isolated session."""
    owner_id = _owner_id(request)
    settings = get_settings()
    info = await _get_sample_video_meta()
    if not info.get("available"):
        raise HTTPException(status_code=404, detail="Sample test video is not bundled.")

    speaker, resolved_model = await _resolve_initial_tts_model(
        settings, owner_id, body.target_language, body.default_speaker_id, body.default_tts_model
    )

    project_id = new_project_id()
    video_path = settings.uploads_dir / f"{project_id}.mp4"
    try:
        await asyncio.to_thread(shutil.copy2, SAMPLE_VIDEO_PATH, video_path)
    except OSError as exc:
        video_path.unlink(missing_ok=True)
        raise HTTPException(status_code=500, detail=f"Failed to load sample video: {exc}")

    return await _insert_project_row(
        settings,
        project_id=project_id,
        owner_id=owner_id,
        title=SAMPLE_VIDEO_TITLE,
        video_path=video_path,
        meta=info,
        source_language="unknown",
        target_language=body.target_language,
        localization_style=body.localization_style,
        speaker=speaker,
        resolved_model=resolved_model,
    )


@app.post("/api/projects/from-url")
async def import_project_from_url(body: FromUrlRequest, request: Request) -> Dict[str, Any]:
    """Download a single video from an http(s) URL via yt-dlp into the caller's session."""
    owner_id = _owner_id(request)
    settings = get_settings()
    speaker, resolved_model = await _resolve_initial_tts_model(
        settings, owner_id, body.target_language, body.default_speaker_id, body.default_tts_model
    )

    project_id = new_project_id()
    max_mb = settings.effective_max_upload_mb
    max_dur_sec = settings.effective_max_duration_sec

    try:
        dl = await download_video_from_url(
            body.url,
            settings.uploads_dir,
            project_id,
            max_upload_mb=max_mb,
            max_duration_sec=max_dur_sec,
        )
    except UrlImportError as exc:
        raise HTTPException(status_code=exc.status_code, detail=str(exc))

    return await _save_imported_url_project(
        project_id=project_id,
        owner_id=owner_id,
        settings=settings,
        dl=dl,
        body=body,
        speaker=speaker,
        resolved_model=resolved_model,
        max_dur_sec=max_dur_sec,
    )


async def _save_imported_url_project(
    *,
    project_id: str,
    owner_id: str,
    settings: Any,
    dl: Dict[str, Any],
    body: FromUrlRequest,
    speaker: str,
    resolved_model: str,
    max_dur_sec: int,
) -> Dict[str, Any]:
    video_path = Path(dl["path"])
    try:
        async with _FFMPEG_SEM:
            meta = await probe_video(video_path)
    except MediaEngineError as exc:
        video_path.unlink(missing_ok=True)
        raise HTTPException(status_code=400, detail=str(exc))

    if max_dur_sec > 0 and meta["duration_ms"] > max_dur_sec * 1000:
        video_path.unlink(missing_ok=True)
        raise HTTPException(
            status_code=400,
            detail=(
                f"Video is {meta['duration_ms'] / 1000.0:.1f}s — max allowed duration is "
                f"{max_dur_sec}s{' on the hosted demo' if settings.public_demo_mode else ''}."
            ),
        )

    proj_title = (body.title or dl.get("title") or "Imported Video").strip()[:120]
    return await _insert_project_row(
        settings,
        project_id=project_id,
        owner_id=owner_id,
        title=proj_title,
        video_path=video_path,
        meta=meta,
        source_language=body.source_language or "unknown",
        target_language=body.target_language,
        localization_style=body.localization_style,
        speaker=speaker,
        resolved_model=resolved_model,
    )


@app.post("/api/projects/from-url/stream")
async def import_project_from_url_stream(body: FromUrlRequest, request: Request) -> StreamingResponse:
    """Download a video URL via yt-dlp and stream real-time SSE progress events."""
    owner_id = _owner_id(request)
    settings = get_settings()
    speaker, resolved_model = await _resolve_initial_tts_model(
        settings, owner_id, body.target_language, body.default_speaker_id, body.default_tts_model
    )

    project_id = new_project_id()
    max_mb = settings.effective_max_upload_mb
    max_dur_sec = settings.effective_max_duration_sec

    def _sse(payload: Dict[str, Any]) -> str:
        return f"data: {json.dumps(payload, ensure_ascii=False)}\n\n"

    async def _event_gen() -> AsyncIterator[str]:
        loop = asyncio.get_running_loop()
        queue: asyncio.Queue[Dict[str, Any]] = asyncio.Queue()
        done_sentinel = object()
        cancel_event = threading.Event()
        saved_to_db = False

        def _push(ev: Dict[str, Any]) -> None:
            if cancel_event.is_set() or loop.is_closed():
                return
            try:
                loop.call_soon_threadsafe(queue.put_nowait, ev)
            except RuntimeError:
                pass

        async def _worker() -> None:
            nonlocal saved_to_db
            try:
                dl = await download_video_from_url(
                    body.url,
                    settings.uploads_dir,
                    project_id,
                    max_upload_mb=max_mb,
                    max_duration_sec=max_dur_sec,
                    on_progress=_push,
                    cancel_event=cancel_event,
                )
                _push({"phase": "probing", "label": "Checking video & audio streams...", "pct": 96})
                proj = await _save_imported_url_project(
                    project_id=project_id,
                    owner_id=owner_id,
                    settings=settings,
                    dl=dl,
                    body=body,
                    speaker=speaker,
                    resolved_model=resolved_model,
                    max_dur_sec=max_dur_sec,
                )
                saved_to_db = True
                _push({"phase": "done", "label": "Ready!", "pct": 100, "project": proj})
            except asyncio.CancelledError:
                cancel_event.set()
                if not saved_to_db:
                    _cleanup_stem_files(settings.uploads_dir, project_id)
                raise
            except UrlImportError as exc:
                _push({"phase": "error", "label": "Import failed", "pct": 0, "detail": str(exc), "status_code": exc.status_code})
            except HTTPException as exc:
                _push({"phase": "error", "label": "Import failed", "pct": 0, "detail": str(exc.detail), "status_code": exc.status_code})
            except Exception as exc:
                _push({"phase": "error", "label": "Import failed", "pct": 0, "detail": str(exc)[:300], "status_code": 500})
            finally:
                if not loop.is_closed():
                    try:
                        loop.call_soon_threadsafe(queue.put_nowait, {"__done__": done_sentinel})
                    except RuntimeError:
                        pass

        task = asyncio.create_task(_worker())
        try:
            while True:
                ev = await queue.get()
                if "__done__" in ev:
                    break
                yield _sse(ev)
        finally:
            cancel_event.set()
            if not task.done():
                task.cancel()
            if not saved_to_db:
                _cleanup_stem_files(settings.uploads_dir, project_id)

    return StreamingResponse(
        _event_gen(),
        media_type="text/event-stream",
        headers={
            "Cache-Control": "no-cache",
            "X-Accel-Buffering": "no",
        },
    )


@app.post("/api/projects/upload")
async def upload_project(
    request: Request,
    file: UploadFile = File(...),
    title: Optional[str] = Form(None),
    target_language: str = Form("hi-IN"),
    localization_style: str = Form("hinglish_creator"),
    default_speaker_id: Optional[str] = Form(None),
    default_tts_model: Optional[str] = Form(None),
    source_language: str = Form("unknown"),
) -> Dict[str, Any]:
    owner_id = _owner_id(request)
    settings = get_settings()
    ext = Path(file.filename or "video.mp4").suffix.lower()
    if ext not in ALLOWED_EXTENSIONS:
        raise HTTPException(
            status_code=400,
            detail=f"Unsupported file format `{ext}`. Allowed: {', '.join(sorted(ALLOWED_EXTENSIONS))}",
        )

    project_id = new_project_id()
    video_path = settings.uploads_dir / f"{project_id}{ext}"
    max_mb = settings.effective_max_upload_mb
    max_bytes = max_mb * 1024 * 1024 if max_mb > 0 else 0
    total_bytes = 0
    chunk_size = 1024 * 1024  # 1 MB streaming chunks (no full-file RAM buffering)

    try:
        with open(video_path, "wb") as out_f:
            while True:
                chunk = await file.read(chunk_size)
                if not chunk:
                    break
                total_bytes += len(chunk)
                if max_bytes > 0 and total_bytes > max_bytes:
                    raise HTTPException(
                        status_code=413,
                        detail=(
                            f"File exceeds the {max_mb} MB upload limit"
                            f"{' on the hosted demo' if settings.public_demo_mode else ''}."
                        ),
                    )
                out_f.write(chunk)
    except HTTPException:
        video_path.unlink(missing_ok=True)
        raise
    except Exception:
        video_path.unlink(missing_ok=True)
        raise

    if total_bytes == 0:
        video_path.unlink(missing_ok=True)
        raise HTTPException(status_code=400, detail="Uploaded file is empty.")

    try:
        async with _FFMPEG_SEM:
            meta = await probe_video(video_path)
    except MediaEngineError as exc:
        video_path.unlink(missing_ok=True)
        raise HTTPException(status_code=400, detail=str(exc))

    max_dur_sec = settings.effective_max_duration_sec
    if max_dur_sec > 0 and meta["duration_ms"] > max_dur_sec * 1000:
        video_path.unlink(missing_ok=True)
        raise HTTPException(
            status_code=400,
            detail=(
                f"Video is {meta['duration_ms'] / 1000.0:.1f}s — max allowed duration is "
                f"{max_dur_sec}s{' on the hosted demo' if settings.public_demo_mode else ''}."
            ),
        )

    try:
        speaker, resolved_model = await _resolve_initial_tts_model(
            settings, owner_id, target_language, default_speaker_id, default_tts_model
        )
    except HTTPException:
        video_path.unlink(missing_ok=True)
        raise
    proj_title = (title or Path(file.filename or "Untitled Video").stem).strip()
    return await _insert_project_row(
        settings,
        project_id=project_id,
        owner_id=owner_id,
        title=proj_title,
        video_path=video_path,
        meta=meta,
        source_language=source_language,
        target_language=target_language,
        localization_style=localization_style,
        speaker=speaker,
        resolved_model=resolved_model,
    )


@app.post("/api/projects/{project_id}/trim")
async def trim_project_video(
    project_id: str,
    body: TrimVideoRequest,
    request: Request,
) -> Dict[str, Any]:
    """Trim uploaded clip locally (0 credits) before running Auto-Dub."""
    owner_id = _owner_id(request)
    settings = get_settings()
    async with open_db(settings.db_path) as db:
        db.row_factory = aiosqlite.Row
        cur = await db.execute(
            "SELECT * FROM projects WHERE id = ? AND owner_id = ?",
            (project_id, owner_id),
        )
        row = await cur.fetchone()
    if not row:
        raise HTTPException(status_code=404, detail="Project not found")
    proj = dict(row)
    if proj.get("status") == "processing":
        raise HTTPException(status_code=409, detail="Cannot trim while dubbing is in progress.")
    src_path = Path(proj["original_video_path"])
    if not src_path.exists():
        raise HTTPException(status_code=404, detail="Original video file not found.")

    dur_ms = int(proj.get("duration_ms") or 0)
    clamped_start = max(0, min(body.start_ms, max(0, dur_ms - 300)))
    clamped_end = min(dur_ms, body.end_ms) if dur_ms > 0 else body.end_ms
    if clamped_end <= clamped_start + 300:
        raise HTTPException(status_code=400, detail="Trim selection must be at least 0.3 seconds long.")

    trimmed_path = settings.uploads_dir / f"{project_id}_trim_{uuid.uuid4().hex[:6]}.mp4"
    try:
        async with _FFMPEG_SEM:
            await trim_video_lossless(src_path, trimmed_path, clamped_start, clamped_end)
            meta = await probe_video(trimmed_path)
    except MediaEngineError as exc:
        trimmed_path.unlink(missing_ok=True)
        raise HTTPException(status_code=400, detail=str(exc))

    async with open_db(settings.db_path) as db:
        await db.execute("DELETE FROM segments WHERE project_id = ?", (project_id,))
        await db.execute(
            """
            UPDATE projects
            SET original_video_path=?, duration_ms=?, width=?, height=?, fps=?, audio_sample_rate=?,
                stt_wav_path=NULL, original_wav_path=NULL, dubbed_wav_path=NULL,
                exported_mp4_path=NULL, exported_srt_path=NULL,
                speaker_map_json='{}', mix_qa_json='{}',
                cs_job_id=NULL, cs_status='', cs_progress_pct=0, cs_progress_step='',
                cs_error_message=NULL, cs_video_path=NULL, cs_audio_path=NULL, cs_srt_path=NULL,
                status='uploaded', progress_step='Trimmed', progress_pct=0, error_message=NULL
            WHERE id=? AND owner_id=?
            """,
            (
                str(trimmed_path),
                meta["duration_ms"],
                meta["width"],
                meta["height"],
                meta["fps"],
                meta["audio_sample_rate"],
                project_id,
                owner_id,
            ),
        )
        await db.commit()

    # Best-effort remove previous upload, extracted audio, stems, preview WAVs, and exports
    try:
        if src_path.resolve() != trimmed_path.resolve() and src_path.resolve().is_relative_to(settings.uploads_dir.resolve()):
            src_path.unlink(missing_ok=True)
    except OSError:
        pass
    for col in (
        "stt_wav_path",
        "original_wav_path",
        "dubbed_wav_path",
        "exported_mp4_path",
        "exported_srt_path",
        "cs_video_path",
        "cs_audio_path",
        "cs_srt_path",
    ):
        old_val = proj.get(col)
        if old_val:
            try:
                Path(old_val).unlink(missing_ok=True)
            except OSError:
                pass
    stems_dir = settings.uploads_dir / f"{project_id}_stems"
    if stems_dir.is_dir():
        shutil.rmtree(stems_dir, ignore_errors=True)
    for spk_wav in settings.uploads_dir.glob(f"{project_id}_spk_*.wav"):
        try:
            spk_wav.unlink(missing_ok=True)
        except OSError:
            pass
    dub_only_wav = settings.exports_dir / f"{project_id}_dub_only.wav"
    try:
        dub_only_wav.unlink(missing_ok=True)
    except OSError:
        pass
    return await _serialize_project(project_id, owner_id)


_ACTIVE_DUB_TASKS: Dict[str, asyncio.Task[Any]] = {}
_ACTIVE_CS_TASKS: Dict[str, asyncio.Task[Any]] = {}


def _spawn_dub_task(project_id: str, coro: Any) -> asyncio.Task[Any]:
    task = asyncio.create_task(coro)
    _ACTIVE_DUB_TASKS[project_id] = task

    def _cleanup(done: asyncio.Task[Any]) -> None:
        if _ACTIVE_DUB_TASKS.get(project_id) is done:
            _ACTIVE_DUB_TASKS.pop(project_id, None)

    task.add_done_callback(_cleanup)
    return task


async def _run_tracked_dub(project_id: str, coro: Any) -> None:
    """Wrap a dub coroutine in a cancellable Task tracked by project_id for FastAPI BackgroundTasks."""
    task = _spawn_dub_task(project_id, coro)
    try:
        await task
    except asyncio.CancelledError:
        logger.info("Tracked dub task cancelled for project %s", project_id)


async def _run_tracked_cs(project_id: str, coro: Any) -> None:
    """Wrap a Content Studio coroutine in a cancellable Task tracked by project_id."""
    task = asyncio.create_task(coro)
    _ACTIVE_CS_TASKS[project_id] = task

    def _cleanup(done: asyncio.Task[Any]) -> None:
        if _ACTIVE_CS_TASKS.get(project_id) is done:
            _ACTIVE_CS_TASKS.pop(project_id, None)

    task.add_done_callback(_cleanup)
    try:
        await task
    except asyncio.CancelledError:
        logger.info("Tracked Content Studio task cancelled for project %s", project_id)


@app.post("/api/projects/{project_id}/dub")
async def start_auto_dub(
    project_id: str,
    body: AutoDubRequest,
    background_tasks: BackgroundTasks,
    request: Request,
) -> Dict[str, Any]:
    owner_id = _owner_id(request)
    await _serialize_project(project_id, owner_id)  # Verify ownership
    runner = await _get_runner(owner_id, _client_ip(request))
    claimed = await runner.claim_dub_slot(project_id)
    if not claimed:
        raise HTTPException(
            status_code=409,
            detail="Dubbing is already running for this video.",
        )
    background_tasks.add_task(
        _run_tracked_dub,
        project_id,
        runner.run_auto_dub(
            project_id,
            target_language=body.target_language,
            localization_style=body.localization_style,
            default_speaker_id=body.default_speaker_id,
            default_tts_model=body.default_tts_model,
            source_language=body.source_language,
            num_speakers=body.num_speakers,
            preserve_background_stems=body.preserve_background_stems,
        ),
    )
    return {"project_id": project_id, "status": "processing"}


@app.post("/api/projects/{project_id}/dub/cancel")
async def cancel_auto_dub(project_id: str, request: Request) -> Dict[str, Any]:
    """Cancel an in-flight auto-dub task and restore the project to a safe non-processing state."""
    owner_id = _owner_id(request)
    proj = await _serialize_project(project_id, owner_id)
    task = _ACTIVE_DUB_TASKS.pop(project_id, None)
    if task is not None and not task.done():
        task.cancel()
        try:
            await asyncio.wait_for(asyncio.shield(task), timeout=2.0)
        except (asyncio.CancelledError, asyncio.TimeoutError, Exception):
            pass
    restore_status = "completed" if proj.get("exported_mp4_url") else "uploaded"
    async with open_db(get_settings().db_path) as db:
        await db.execute(
            """
            UPDATE projects
            SET status=?, progress_step='Cancelled', progress_pct=?, error_message=NULL
            WHERE id=? AND status='processing'
            """,
            (restore_status, 100 if restore_status == "completed" else 0, project_id),
        )
        await db.commit()
    return await _serialize_project(project_id, owner_id)


@app.post("/api/projects/{project_id}/dub-sync")
async def run_auto_dub_sync(
    project_id: str,
    body: AutoDubRequest,
    request: Request,
) -> Dict[str, Any]:
    """Synchronous variant used by automated tests and quick smoke checks (disabled in public demo)."""
    if get_settings().public_demo_mode:
        raise HTTPException(status_code=403, detail="Synchronous dubbing endpoint is disabled on the public demo.")
    owner_id = _owner_id(request)
    await _serialize_project(project_id, owner_id)  # Verify ownership
    runner = await _get_runner(owner_id, _client_ip(request))
    claimed = await runner.claim_dub_slot(project_id)
    if not claimed:
        raise HTTPException(
            status_code=409,
            detail="Dubbing is already running for this video.",
        )
    task = _spawn_dub_task(
        project_id,
        runner.run_auto_dub(
            project_id,
            target_language=body.target_language,
            localization_style=body.localization_style,
            default_speaker_id=body.default_speaker_id,
            default_tts_model=body.default_tts_model,
            source_language=body.source_language,
            num_speakers=body.num_speakers,
            preserve_background_stems=body.preserve_background_stems,
        ),
    )
    try:
        await task
    except asyncio.CancelledError:
        raise HTTPException(status_code=409, detail="Dubbing task was cancelled.")
    except LiveBudgetExceededError as exc:
        raise HTTPException(status_code=429, detail=str(exc))
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc).strip() or type(exc).__name__)
    return await _serialize_project(project_id, owner_id)


@app.get("/api/projects/{project_id}/speakers/{speaker_label}/preview")
async def stream_speaker_preview(
    project_id: str, speaker_label: str, request: Request
) -> Response:
    """Stream the 3-5s preview WAV clip for a detected source speaker (speaker_0..speaker_3)."""
    if not re.fullmatch(r"speaker_[0-3]", speaker_label):
        raise HTTPException(status_code=400, detail="Invalid speaker label.")
    owner_id = _owner_id(request)
    await _serialize_project(project_id, owner_id)  # verify ownership
    settings = get_settings()
    preview_path = settings.uploads_dir / f"{project_id}_spk_{speaker_label}.wav"
    if not preview_path.is_file():
        raise HTTPException(status_code=404, detail="Speaker preview clip not found.")
    return _range_stream_file(preview_path, request, media_type="audio/wav")


@app.post("/api/projects/{project_id}/dub/assign-speakers")
async def assign_speakers_and_dub(
    project_id: str,
    body: AssignSpeakersRequest,
    background_tasks: BackgroundTasks,
    request: Request,
) -> Dict[str, Any]:
    """Save per-speaker voice assignments and launch Phase B (allowed from awaiting_voices & completed)."""
    owner_id = _owner_id(request)
    proj = await _serialize_project(project_id, owner_id)
    if proj["status"] == "processing":
        raise HTTPException(status_code=409, detail="Dubbing is already running for this video.")
    if proj["status"] not in ("awaiting_voices", "completed"):
        raise HTTPException(
            status_code=400,
            detail=f"Cannot assign voices while project status is '{proj['status']}'. Run speaker detection first.",
        )

    detected = proj.get("detected_speakers") or []
    required_labels = [str(d.get("label")) for d in detected if d.get("label")]
    if not required_labels:
        raise HTTPException(status_code=400, detail="No detected speakers found on this project.")
    missing = [lbl for lbl in required_labels if lbl not in body.speaker_map]
    if missing:
        raise HTTPException(
            status_code=400,
            detail=f"Missing voice assignment for speaker(s): {', '.join(missing)}.",
        )

    runner = await _get_runner(owner_id, _client_ip(request))
    validated_assignments: Dict[str, Dict[str, str]] = {}
    for lbl in required_labels:
        entry = body.speaker_map[lbl]
        try:
            resolved_model = resolve_tts_model_for_speaker(
                entry.speaker_id,
                target="beta",
                model_override=entry.tts_model,
                beta_model=runner.settings.sarvam_tts_beta_model,
                baseline_model=runner.settings.sarvam_tts_baseline_model,
                enabled_models=runner.settings.enabled_tts_models_list,
            )
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=f"{lbl}: {exc}")
        validated_assignments[lbl] = {
            "speaker_id": entry.speaker_id,
            "tts_model": resolved_model,
        }

    speaker_meta = {"detected": detected, "assignments": validated_assignments}
    settings = get_settings()
    async with open_db(settings.db_path) as db:
        cur = await db.execute(
            """
            UPDATE projects
            SET speaker_map_json=?, status='processing', progress_step='Translating',
                progress_pct=50, error_message=NULL
            WHERE id=? AND owner_id=? AND COALESCE(status, '') != 'processing'
            """,
            (json.dumps(speaker_meta, ensure_ascii=False), project_id, owner_id),
        )
        if int(cur.rowcount or 0) != 1:
            raise HTTPException(status_code=409, detail="Dubbing is already running for this video.")
        for lbl, cfg in validated_assignments.items():
            await db.execute(
                "UPDATE segments SET speaker_id=?, tts_model=? WHERE project_id=? AND source_speaker_label=?",
                (cfg["speaker_id"], cfg["tts_model"], project_id, lbl),
            )
        await db.commit()

    background_tasks.add_task(_run_tracked_dub, project_id, runner.run_phase_b_dub(project_id))
    return {"project_id": project_id, "status": "processing", "speaker_map": validated_assignments}


class ContentStudioDubRequest(BaseModel):
    input_mode: Literal["audio", "video"] = "audio"
    source_language: Optional[str] = None
    target_language: Optional[str] = None
    voice_cloning: bool = True
    voice_id: Optional[str] = None
    num_speakers: int = Field(default=1, ge=-1, le=10)
    translation_style: str = "auto"


@app.post("/api/projects/{project_id}/content-studio/dub")
async def start_content_studio_dub(
    project_id: str,
    body: ContentStudioDubRequest,
    background_tasks: BackgroundTasks,
    request: Request,
) -> Dict[str, Any]:
    owner_id = _owner_id(request)
    await _serialize_project(project_id, owner_id)  # verify ownership
    runner = await _get_runner(owner_id, _client_ip(request))
    adapter = SarvamContentStudioAdapter(runner.cache, runner.settings)
    claimed = await adapter.claim_processing_slot(project_id, body.input_mode)
    if not claimed:
        raise HTTPException(
            status_code=409,
            detail="A Content Studio job is already running for this video.",
        )
    background_tasks.add_task(
        _run_tracked_cs,
        project_id,
        adapter.run_dub_job(
            project_id,
            input_mode=body.input_mode,
            source_language=body.source_language,
            target_language=body.target_language,
            voice_cloning=body.voice_cloning,
            voice_id=body.voice_id,
            num_speakers=body.num_speakers,
            register=body.translation_style,
        ),
    )
    return {"project_id": project_id, "cs_status": "processing", "cs_mode": body.input_mode}


@app.post("/api/projects/{project_id}/content-studio/sync")
async def sync_content_studio_job(project_id: str, request: Request) -> Dict[str, Any]:
    """Poll existing Content Studio job_id and download completed exports (0 extra credits)."""
    owner_id = _owner_id(request)
    await _serialize_project(project_id, owner_id)  # verify ownership
    runner = await _get_runner(owner_id, _client_ip(request))
    adapter = SarvamContentStudioAdapter(runner.cache, runner.settings)
    try:
        sync_res = await adapter.sync_existing_job(project_id)
    except KeyError as exc:
        raise HTTPException(status_code=404, detail=str(exc))
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))
    except Exception as exc:
        raise HTTPException(status_code=502, detail=sanitize_secret(str(exc), runner.settings.sarvam_api_key))
    return {"sync": sync_res, "project": await _serialize_project(project_id, owner_id)}


@app.get("/api/projects/{project_id}")
async def get_project(project_id: str, request: Request) -> Dict[str, Any]:
    return await _serialize_project(project_id, _owner_id(request))


@app.delete("/api/projects/{project_id}")
async def delete_project(project_id: str, request: Request) -> Dict[str, Any]:
    owner_id = _owner_id(request)
    # Verify ownership before cancelling any active dub or Content Studio tasks
    await _serialize_project(project_id, owner_id)
    for task_map in (_ACTIVE_DUB_TASKS, _ACTIVE_CS_TASKS):
        task = task_map.pop(project_id, None)
        if task is not None and not task.done():
            task.cancel()
            try:
                await asyncio.wait_for(asyncio.shield(task), timeout=2.0)
            except (asyncio.CancelledError, asyncio.TimeoutError, Exception):
                pass
    deleted = await delete_project_and_files(get_settings().db_path, project_id, owner_id)
    release_rebuild_lock(project_id)
    release_cs_sync_lock(project_id)
    if not deleted:
        raise HTTPException(status_code=404, detail="Project not found")
    return {"deleted": project_id}


@app.post("/api/session/end")
async def end_my_session(request: Request) -> Dict[str, Any]:
    """Mark caller's session as closed; swept after session_end_grace_sec unless it reloads."""
    owner_id = _owner_id(request)
    base = get_settings()
    if not base.public_demo_mode:
        return {"ending": False}
    marked = await mark_session_ended(base.db_path, base, owner_id)
    return {"ending": marked, "grace_sec": max(0, int(base.session_end_grace_sec))}


@app.post("/api/session/heartbeat")
async def heartbeat_my_session(request: Request) -> Dict[str, Any]:
    """Keep caller's session alive while at least one tab remains open."""
    owner_id = _owner_id(request)
    base = get_settings()
    if base.public_demo_mode:
        await touch_user_session(base.db_path, owner_id)
    return {"ok": True}


@app.post("/api/session/wipe")
async def wipe_my_session(request: Request, response: Response) -> Dict[str, Any]:
    """Delete all data & encrypted API key for ONLY the caller's session and clear the cookie."""
    owner_id = _owner_id(request)
    base = get_settings()
    stats = await wipe_owner_session(base.db_path, owner_id)
    response.delete_cookie(key="dubsync_sid", path="/")
    return {"wiped": True, **stats}


@app.patch("/api/segments/{segment_id}")
async def update_segment(
    segment_id: str,
    body: SegmentUpdateRequest,
    request: Request,
) -> Dict[str, Any]:
    owner_id = _owner_id(request)
    settings = get_settings()
    async with open_db(settings.db_path) as db:
        db.row_factory = aiosqlite.Row
        cur = await db.execute(
            """
            SELECT s.* FROM segments s
            JOIN projects p ON p.id = s.project_id
            WHERE s.id = ? AND p.owner_id = ?
            """,
            (segment_id, owner_id),
        )
        row = await cur.fetchone()
        if not row:
            raise HTTPException(status_code=404, detail="Segment not found")
        seg = dict(row)
        cur_params = json.loads(seg["pro_params_json"] or "{}")
        merged_params = {**cur_params, **(body.pro_params or {})}
        if body.pro_params is not None:
            try:
                new_params = ProParams(**merged_params).model_dump()
            except (ValidationError, ValueError) as exc:
                raise HTTPException(status_code=400, detail=str(exc))
        else:
            new_params = merged_params

        next_speaker = body.speaker_id if body.speaker_id is not None else seg["speaker_id"]
        next_model = seg.get("tts_model") or "bulbul:v4-pro"
        if body.speaker_id is not None:
            eff = await resolve_effective_settings(settings, owner_id)
            if is_v3_only_speaker(next_speaker):
                override_m: Optional[str] = "bulbul:v3"
            elif is_flash_only_speaker(next_speaker):
                override_m = "bulbul:v4-flash"
            else:
                override_m = next_model if next_model != "bulbul:v3" else None
            try:
                next_model = resolve_tts_model_for_speaker(
                    next_speaker,
                    target="beta",
                    model_override=override_m,
                    beta_model=eff.sarvam_tts_beta_model,
                    baseline_model=eff.sarvam_tts_baseline_model,
                    enabled_models=eff.enabled_tts_models_list,
                )
            except ValueError as exc:
                raise HTTPException(status_code=400, detail=str(exc))

        await db.execute(
            "UPDATE segments SET dub_text=?, emotion_label=?, speaker_id=?, tts_model=?, pro_params_json=? WHERE id=?",
            (
                body.dub_text if body.dub_text is not None else seg["dub_text"],
                body.emotion_label if body.emotion_label is not None else seg["emotion_label"],
                next_speaker,
                next_model,
                json.dumps(new_params, ensure_ascii=False),
                segment_id,
            ),
        )
        await db.commit()
    return await _serialize_project(seg["project_id"], owner_id)


@app.post("/api/segments/{segment_id}/redub")
async def redub_segment(
    segment_id: str,
    body: RedubRequest,
    request: Request,
) -> Dict[str, Any]:
    owner_id = _owner_id(request)
    settings = get_settings()
    async with open_db(settings.db_path) as db:
        cur = await db.execute(
            """
            SELECT s.project_id FROM segments s
            JOIN projects p ON p.id = s.project_id
            WHERE s.id = ? AND p.owner_id = ?
            """,
            (segment_id, owner_id),
        )
        r = await cur.fetchone()
        if not r:
            raise HTTPException(status_code=404, detail="Segment not found")
        project_id = r[0]

    runner = await _get_runner(owner_id, _client_ip(request))
    try:
        res = await runner.redub_single_segment(
            segment_id,
            target=body.target,
            dub_text=body.dub_text,
            emotion_label=body.emotion_label,
            speaker_id=body.speaker_id,
            tts_model=body.tts_model,
            language_code=body.language_code,
            pro_params=body.pro_params,
            force_refresh=body.force_refresh,
        )
    except KeyError as exc:
        raise HTTPException(status_code=404, detail=str(exc))
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))
    except LiveBudgetExceededError as exc:
        raise HTTPException(status_code=429, detail=str(exc))
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc).strip() or type(exc).__name__)

    if body.target == "beta":
        proj = await runner._get_project(project_id)
        try:
            mix_qa = json.loads(proj.get("mix_qa_json") or "{}")
        except (TypeError, ValueError):
            mix_qa = {}
        duck_val = proj.get("original_duck_volume")
        await runner.rebuild_and_export(
            project_id,
            original_duck_volume=0.0 if duck_val is None else float(duck_val),
            srt_mode=str(proj.get("last_srt_mode") or "dub"),
            eq_match_strength=float(mix_qa.get("eq_match_strength") or 0.0),
            vocal_suppress_bed=bool(mix_qa.get("vocal_suppress_bed")),
            dynamic_ducking=bool(mix_qa.get("dynamic_ducking")),
            preserve_background_stems=bool(mix_qa.get("preserve_background_stems")),
            advanced_filters=bool(mix_qa.get("advanced_filters")),
        )
    return {
        "redub": {
            "segment_id": res["segment_id"],
            "target": res["target"],
            "cache_key": res["cache_key"],
            "audio_url": f"/api/audio/{res['cache_key']}",
            "qa_metrics": res["qa_metrics"],
        },
        "project": await _serialize_project(project_id, owner_id),
    }


@app.post("/api/projects/{project_id}/export")
async def rebuild_export(
    project_id: str,
    body: ExportRequest,
    request: Request,
) -> Dict[str, Any]:
    owner_id = _owner_id(request)
    proj_view = await _serialize_project(project_id, owner_id)  # Verify ownership
    runner = await _get_runner(owner_id, _client_ip(request))
    prev_qa = proj_view.get("mix_qa") or {}
    eff_preserve = (
        bool(prev_qa.get("preserve_background_stems"))
        if body.preserve_background_stems is None
        else bool(body.preserve_background_stems)
    )
    raw_duck = proj_view.get("original_duck_volume")
    eff_duck = (
        ((float(raw_duck) if raw_duck is not None else 0.5) if eff_preserve else 0.0)
        if body.original_duck_volume is None
        else float(body.original_duck_volume)
    )
    try:
        await runner.rebuild_and_export(
            project_id,
            original_duck_volume=eff_duck,
            srt_mode=body.srt_mode,
            eq_match_strength=body.eq_match_strength,
            vocal_suppress_bed=body.vocal_suppress_bed,
            dynamic_ducking=body.dynamic_ducking,
            preserve_background_stems=eff_preserve,
            advanced_filters=body.advanced_filters,
            skip_video_mux=body.skip_video_mux,
        )
    except KeyError as exc:
        raise HTTPException(status_code=404, detail=str(exc))
    except (MediaEngineError, FileNotFoundError, RuntimeError) as exc:
        raise HTTPException(status_code=500, detail=sanitize_secret(str(exc), runner.settings.sarvam_api_key))
    return await _serialize_project(project_id, owner_id)


@app.get("/api/projects/{project_id}/media/{kind}")
async def stream_project_media(project_id: str, kind: str, request: Request) -> Response:
    owner_id = _owner_id(request)
    settings = get_settings()
    async with open_db(settings.db_path) as db:
        db.row_factory = aiosqlite.Row
        cur = await db.execute(
            "SELECT * FROM projects WHERE id = ? AND owner_id = ?",
            (project_id, owner_id),
        )
        row = await cur.fetchone()
    if not row:
        raise HTTPException(status_code=404, detail="Project not found")
    col_map = {
        "video": ("original_video_path", "video/mp4"),
        "original_audio": ("original_wav_path", "audio/wav"),
        "dubbed_audio": ("dubbed_wav_path", "audio/wav"),
        "cs_video": ("cs_video_path", "video/mp4"),
        "cs_audio": ("cs_audio_path", "audio/wav"),
    }
    has_version_tag = bool((request.query_params.get("v") or "").strip())
    media_cc = "private, max-age=3600" if has_version_tag else None
    if kind == "dub_only_audio":
        dub_only_p = settings.exports_dir / f"{project_id}_dub_only.wav"
        if dub_only_p.exists():
            return _range_stream_file(dub_only_p, request, media_type="audio/wav", cache_control=media_cc)
        # Fallback for projects created before pure dub stem existed
        fallback = row["dubbed_wav_path"]
        if not fallback:
            raise HTTPException(status_code=404, detail="dub_only_audio not generated yet")
        return _range_stream_file(Path(fallback), request, media_type="audio/wav", cache_control=media_cc)
    if kind not in col_map:
        raise HTTPException(status_code=400, detail="Invalid media kind")
    col, mime = col_map[kind]
    p = row[col]
    if not p:
        raise HTTPException(status_code=404, detail=f"{kind} not generated yet")
    return _range_stream_file(Path(p), request, media_type=mime, cache_control=media_cc)


@app.get("/api/projects/{project_id}/export/{fmt}")
async def download_export(project_id: str, fmt: str, request: Request) -> Response:
    owner_id = _owner_id(request)
    settings = get_settings()
    async with open_db(settings.db_path) as db:
        db.row_factory = aiosqlite.Row
        cur = await db.execute(
            "SELECT * FROM projects WHERE id = ? AND owner_id = ?",
            (project_id, owner_id),
        )
        row = await cur.fetchone()
    if not row:
        raise HTTPException(status_code=404, detail="Project not found")
    safe_title = (
        "".join(
            c if (c.isalnum() or c in "-_" or unicodedata.category(c).startswith("M")) else "_"
            for c in unicodedata.normalize("NFC", str(row["title"] or ""))
        )[:40].strip("_")
        or "dubsync"
    )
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
    if fmt == "cs_mp4":
        p = row["cs_video_path"]
        if not p or not Path(p).exists():
            raise HTTPException(status_code=404, detail="Content Studio MP4 not found")
        return FileResponse(p, media_type="video/mp4", filename=f"{safe_title}_content_studio.mp4")
    if fmt == "cs_wav":
        p = row["cs_audio_path"]
        if not p or not Path(p).exists():
            raise HTTPException(status_code=404, detail="Content Studio WAV not found")
        return FileResponse(p, media_type="audio/wav", filename=f"{safe_title}_content_studio.wav")
    if fmt == "cs_srt":
        p = row["cs_srt_path"]
        if not p or not Path(p).exists():
            raise HTTPException(status_code=404, detail="Content Studio SRT not found")
        return FileResponse(p, media_type="application/x-subrip", filename=f"{safe_title}_content_studio.srt")
    raise HTTPException(status_code=400, detail="Unsupported export format")


@app.get("/api/audio/{cache_key}")
async def stream_cached_audio(cache_key: str, request: Request) -> Response:
    owner_id = _owner_id(request)
    settings = get_settings()
    async with open_db(settings.db_path) as db:
        cur = await db.execute(
            "SELECT audio_path FROM api_cache WHERE cache_key = ? AND owner_id = ?",
            (cache_key, owner_id),
        )
        row = await cur.fetchone()
    if not row or not row[0]:
        raise HTTPException(status_code=404, detail="Audio not found")
    return _range_stream_file(Path(row[0]), request, media_type="audio/wav", immutable=True)


@app.get("/api/telemetry")
async def get_telemetry(request: Request) -> Dict[str, Any]:
    owner_id = _owner_id(request)
    eff = await resolve_effective_settings(get_settings(), owner_id)
    return await compute_beta_telemetry(eff, owner_id=owner_id)


@app.get("/api/bugs")
async def list_bugs(request: Request) -> List[Dict[str, Any]]:
    owner_id = _owner_id(request)
    settings = get_settings()
    async with open_db(settings.db_path) as db:
        db.row_factory = aiosqlite.Row
        cur = await db.execute(
            "SELECT * FROM bug_tickets WHERE owner_id = ? ORDER BY created_at DESC",
            (owner_id,),
        )
        rows = [dict(r) for r in await cur.fetchall()]
    for r in rows:
        r["qa_snapshot"] = json.loads(r.pop("qa_snapshot_json") or "{}")
        raw_audio_path = r.pop("audio_path", None)
        if raw_audio_path:
            cache_key = Path(raw_audio_path).stem
            r["audio_url"] = f"/api/audio/{cache_key}"
        else:
            r["audio_url"] = None
    return rows


@app.post("/api/bugs")
async def create_bug_ticket(body: BugTicketRequest, request: Request) -> Dict[str, Any]:
    owner_id = _owner_id(request)
    base = get_settings()
    eff = await resolve_effective_settings(base, owner_id)
    repro_curl = ""
    audio_path = None
    qa_snapshot: Dict[str, Any] = {}

    if body.project_id:
        async with open_db(base.db_path) as db:
            cur_p = await db.execute(
                "SELECT id FROM projects WHERE id = ? AND owner_id = ?",
                (body.project_id, owner_id),
            )
            if not await cur_p.fetchone():
                raise HTTPException(status_code=404, detail="Project not found")

    if body.segment_id:
        async with open_db(base.db_path) as db:
            db.row_factory = aiosqlite.Row
            cur = await db.execute(
                """
                SELECT s.* FROM segments s
                JOIN projects p ON p.id = s.project_id
                WHERE s.id = ? AND p.owner_id = ?
                """,
                (body.segment_id, owner_id),
            )
            seg = await cur.fetchone()
            if not seg:
                raise HTTPException(status_code=404, detail="Segment not found")
            if body.project_id and seg["project_id"] != body.project_id:
                raise HTTPException(status_code=404, detail="Segment does not belong to project")
            qa_snapshot = json.loads(seg["qa_metrics_json"] or "{}")
            repro_curl = sanitize_secret(qa_snapshot.get("repro_curl") or "", eff.sarvam_api_key)
            if seg["beta_cache_key"]:
                audio_path = str(base.cache_audio_dir / f"{seg['beta_cache_key']}.wav")

    bug_id = f"bug_{uuid.uuid4().hex[:8]}"
    now = datetime.now(timezone.utc).isoformat()
    safe_notes = sanitize_secret(body.notes, eff.sarvam_api_key)
    async with open_db(base.db_path) as db:
        await db.execute(
            """
            INSERT INTO bug_tickets (
                id, owner_id, project_id, segment_id, severity, category, title, notes,
                repro_curl, audio_path, qa_snapshot_json, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                bug_id,
                owner_id,
                body.project_id,
                body.segment_id,
                body.severity,
                body.category,
                body.title,
                safe_notes,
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
        "notes": safe_notes,
        "repro_curl": repro_curl,
        "audio_url": f"/api/audio/{Path(audio_path).stem}" if audio_path else None,
        "qa_snapshot": qa_snapshot,
        "created_at": now,
    }


@app.post("/api/feedback/export")
async def export_feedback_report(request: Request) -> Dict[str, Any]:
    owner_id = _owner_id(request)
    base = get_settings()
    eff = await resolve_effective_settings(base, owner_id)
    if base.public_demo_mode:
        content = await render_feedback_markdown(eff, owner_id=owner_id)
        return {"path": "memory", "filename": "FEEDBACK.md", "markdown": content}
    path = await generate_feedback_markdown(eff, owner_id=owner_id)
    content = path.read_text(encoding="utf-8")
    return {"path": str(path), "filename": path.name, "markdown": content}


@app.get("/api/feedback/download")
async def download_feedback_report(request: Request) -> Response:
    owner_id = _owner_id(request)
    base = get_settings()
    eff = await resolve_effective_settings(base, owner_id)
    if base.public_demo_mode:
        content = await render_feedback_markdown(eff, owner_id=owner_id)
        return Response(
            content=content,
            media_type="text/markdown",
            headers={"Content-Disposition": 'attachment; filename="FEEDBACK.md"'},
        )
    path = await generate_feedback_markdown(eff, owner_id=owner_id)
    return FileResponse(path, media_type="text/markdown", filename="FEEDBACK.md")


# ---------------------------------------------------------------------------
# Settings management (writes .env atomically with 0600 perms; NEVER returns raw key)
# ---------------------------------------------------------------------------

class SettingsUpdateRequest(BaseModel):
    sarvam_api_key: Optional[str] = None
    clear_api_key: bool = False
    dry_run: Optional[bool] = None
    max_live_api_calls: Optional[int] = Field(default=None, ge=0, le=1_000_000)
    sarvam_stt_model: Optional[str] = None
    sarvam_translate_model: Optional[str] = None
    sarvam_emotion_engine: Optional[str] = None
    sarvam_llm_model: Optional[str] = None
    sarvam_tts_beta_model: Optional[str] = None
    sarvam_tts_baseline_model: Optional[str] = None
    enabled_tts_models: Optional[List[str]] = None
    sarvam_tts_timeout_sec: Optional[float] = Field(default=None, ge=10, le=300)
    sarvam_stt_timeout_sec: Optional[float] = Field(default=None, ge=10, le=300)
    sarvam_llm_timeout_sec: Optional[float] = Field(default=None, ge=10, le=300)
    tts_max_concurrency: Optional[int] = Field(default=None, ge=1, le=8)
    enable_pro_streaming: Optional[bool] = None
    stem_device: Optional[str] = None
    stem_model_dir: Optional[str] = None
    stem_gpu_lib_dir: Optional[str] = None
    max_upload_mb: Optional[int] = Field(default=None, ge=0, le=10000)
    max_video_duration_sec: Optional[int] = Field(default=None, ge=0, le=86400)
    session_ttl_hours: Optional[int] = Field(default=None, ge=0, le=8760)


class UnlockCapRequest(BaseModel):
    password: str = Field(..., min_length=1, max_length=256)
    max_live_api_calls: Optional[int] = Field(default=None, ge=0, le=1_000_000)


class VerifyApiKeyRequest(BaseModel):
    sarvam_api_key: Optional[str] = Field(default=None, max_length=512)


_UNLOCK_MAX_FAILS = 5
_UNLOCK_WINDOW_SEC = 900.0  # 15 minutes
_unlock_failures: Dict[str, List[float]] = {}


def _check_unlock_rate_limit(key: str) -> None:
    now = time.monotonic()
    recent = [t for t in _unlock_failures.get(key, []) if now - t < _UNLOCK_WINDOW_SEC]
    _unlock_failures[key] = recent
    if len(recent) >= _UNLOCK_MAX_FAILS:
        raise HTTPException(
            status_code=429,
            detail="Too many invalid password attempts. Please wait 15 minutes and try again.",
        )


def _record_unlock_failure(key: str) -> None:
    now = time.monotonic()
    recent = [t for t in _unlock_failures.get(key, []) if now - t < _UNLOCK_WINDOW_SEC]
    recent.append(now)
    _unlock_failures[key] = recent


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


def _validate_env_value(key: str, value: str) -> str:
    if any(ch in value for ch in ("\r", "\n", "\x00")):
        raise HTTPException(
            status_code=400,
            detail=f"Invalid control character in {key}.",
        )
    return value


def _write_env_updates(env_path: Path, updates: Dict[str, str]) -> None:
    safe_updates = {k: _validate_env_value(k, str(v)) for k, v in updates.items()}
    lines: List[str] = []
    if env_path.exists():
        lines = env_path.read_text(encoding="utf-8").splitlines()
    seen = set()
    new_lines: List[str] = []
    for line in lines:
        m = re.match(r"^([A-Z0-9_]+)=(.*)$", line)
        if m and m.group(1) in safe_updates:
            k = m.group(1)
            new_lines.append(f"{k}={safe_updates[k]}")
            seen.add(k)
        else:
            new_lines.append(line)
    for k, v in safe_updates.items():
        if k not in seen:
            new_lines.append(f"{k}={v}")
    fd, tmp_name = tempfile.mkstemp(prefix=".env.", suffix=".tmp", dir=str(env_path.parent))
    tmp_path = Path(tmp_name)
    payload = ("\n".join(new_lines).rstrip() + "\n").encode("utf-8")
    try:
        os.write(fd, payload)
        os.close(fd)
        fd = -1
        try:
            os.chmod(tmp_path, 0o600)
        except OSError:
            pass
        os.replace(tmp_path, env_path)
    except Exception:
        if fd >= 0:
            os.close(fd)
        tmp_path.unlink(missing_ok=True)
        raise
    try:
        os.chmod(env_path, 0o600)
    except OSError:
        pass


async def _build_settings_response(owner_id: str = "legacy", client_ip: str = "unknown") -> Dict[str, Any]:
    base = get_settings()
    eff = await resolve_effective_settings(base, owner_id)
    row = await get_user_session_row(base.db_path, owner_id) if base.public_demo_mode else None
    user_key = decrypt_secret((row or {}).get("encrypted_api_key") or "", base) if base.public_demo_mode else ""
    using_shared_key = bool(base.has_shared_demo_key and not user_key)
    key = eff.sarvam_api_key or ""
    has_key = bool(key and "your_sarvam" not in key)
    cache = await _build_request_cache(
        base, eff, owner_id, client_ip, session_row=row, _has_row=base.public_demo_mode
    )
    ledger = await cache.ledger_summary()
    hosted_quota = await cache.get_hosted_quota_status() if cache.enforce_hosted_caps else None
    if base.public_demo_mode:
        storage = {
            "uploads_bytes": 0,
            "audio_cache_bytes": 0,
            "exports_bytes": 0,
            "db_bytes": 0,
            "total_bytes": 0,
        }
    else:
        uploads_b = _dir_size_bytes(base.uploads_dir)
        audio_b = _dir_size_bytes(base.cache_audio_dir)
        exports_b = _dir_size_bytes(base.exports_dir)
        db_b = _dir_size_bytes(base.db_path)
        storage = {
            "uploads_bytes": uploads_b,
            "audio_cache_bytes": audio_b,
            "exports_bytes": exports_b,
            "db_bytes": db_b,
            "total_bytes": uploads_b + audio_b + exports_b + db_b,
        }
    return {
        "has_api_key": has_key,
        "api_key_hint": "HOSTED" if using_shared_key else mask_api_key(key),
        "using_shared_key": using_shared_key,
        "cap_unlocked": bool((row or {}).get("cap_unlocked", 0)) if base.public_demo_mode else True,
        "has_admin_cap_password": bool(base.admin_cap_password),
        "public_demo_mode": base.public_demo_mode,
        "dry_run": eff.dry_run,
        "max_live_api_calls": eff.max_live_api_calls,
        "sarvam_base_url": eff.sarvam_base_url,
        "sarvam_stt_model": eff.sarvam_stt_model,
        "sarvam_translate_model": eff.sarvam_translate_model,
        "sarvam_emotion_engine": eff.sarvam_emotion_engine,
        "sarvam_llm_model": eff.sarvam_llm_model,
        "sarvam_tts_beta_model": eff.sarvam_tts_beta_model,
        "sarvam_tts_baseline_model": eff.sarvam_tts_baseline_model,
        "enabled_tts_models": eff.enabled_tts_models_list,
        "sarvam_tts_timeout_sec": eff.sarvam_tts_timeout_sec,
        "sarvam_stt_timeout_sec": eff.sarvam_stt_timeout_sec,
        "sarvam_llm_timeout_sec": eff.sarvam_llm_timeout_sec,
        "tts_max_concurrency": eff.tts_max_concurrency,
        "enable_pro_streaming": eff.enable_pro_streaming,
        "stem_device": eff.effective_stem_device,
        "available_gpu_provider": detect_gpu_provider(),
        "active_stem_device": resolve_active_stem_device(eff.effective_stem_device),
        "stem_separator_available": is_stem_separator_available(),
        **(
            {
                "stem_model_dir": get_stem_model_status()["path"],
                "stem_default_model_dir": get_stem_model_status()["default_path"],
                "stem_model_found": get_stem_model_status()["model_found"],
                "stem_gpu_lib_dir": get_gpu_lib_dir(),
                "stem_gpu_lib_valid": has_gpu_libs_in_dir(get_gpu_lib_dir()),
                "stem_gpu_lib_placeholder": get_gpu_lib_placeholder(),
            }
            if not base.public_demo_mode
            else {}
        ),
        "max_upload_mb": base.effective_max_upload_mb,
        "max_video_duration_sec": base.effective_max_duration_sec,
        "session_ttl_hours": base.effective_session_ttl_hours,
        "ledger": ledger,
        **({"hosted_quota": hosted_quota} if hosted_quota is not None else {}),
        "storage": storage,
        "options": {
            "stt_models": ["saaras:v4", "saaras:v3"],
            "translate_models": ["mayura:v1", "sarvam-translate:v1", "sarvam-105b"],
            "emotion_engines": ["sarvam-prism", "local_dsp", "sarvam-105b"],
            "llm_models": ["sarvam-105b", "sarvam-105b-conversations"],
            "tts_beta_models": ["bulbul:v4-pro"],
            "tts_baseline_models": ["bulbul:v4-flash", "bulbul:v3"],
        },
    }


@app.get("/api/settings")
async def get_app_settings(request: Request) -> Dict[str, Any]:
    return await _build_settings_response(_owner_id(request), _client_ip(request))


@app.post("/api/settings/unlock-cap")
async def unlock_api_calls_cap(body: UnlockCapRequest, request: Request) -> Dict[str, Any]:
    """Unlock custom max_live_api_calls for ONLY the caller's session via ADMIN_CAP_PASSWORD."""
    base = get_settings()
    if not base.admin_cap_password:
        raise HTTPException(status_code=403, detail="Admin cap password is not configured on this server.")
    owner_id = _owner_id(request)
    client_ip = _client_ip(request)
    rate_keys = (f"ip:{client_ip}", f"owner:{owner_id}")
    for rk in rate_keys:
        _check_unlock_rate_limit(rk)

    if not verify_admin_cap_password(body.password, base.admin_cap_password):
        for rk in rate_keys:
            _record_unlock_failure(rk)
        raise HTTPException(status_code=403, detail="Invalid admin password.")

    for rk in rate_keys:
        _unlock_failures.pop(rk, None)

    if base.public_demo_mode:
        await upsert_user_session(
            base.db_path,
            base,
            owner_id,
            cap_unlocked=True,
            max_live_api_calls=body.max_live_api_calls,
        )
    elif body.max_live_api_calls is not None:
        env_path = base.project_root / ".env"
        _write_env_updates(env_path, {"MAX_LIVE_API_CALLS": str(int(body.max_live_api_calls))})
        os.environ["MAX_LIVE_API_CALLS"] = str(int(body.max_live_api_calls))
        get_settings.cache_clear()
    return await _build_settings_response(owner_id, client_ip)


@app.post("/api/settings/lock-cap")
async def lock_api_calls_cap(request: Request) -> Dict[str, Any]:
    """Re-lock the caller's session back to the server's default max_live_api_calls cap."""
    base = get_settings()
    owner_id = _owner_id(request)
    if base.public_demo_mode:
        await upsert_user_session(
            base.db_path,
            base,
            owner_id,
            cap_unlocked=False,
        )
    return await _build_settings_response(owner_id, _client_ip(request))


@app.post("/api/settings/verify-key")
async def verify_sarvam_api_key(body: VerifyApiKeyRequest, request: Request) -> Dict[str, Any]:
    """Zero-credit read-only probe verifying a supplied or saved Sarvam API key."""
    base = get_settings()
    owner_id = _owner_id(request)
    eff = await resolve_effective_settings(base, owner_id)

    supplied = (body.sarvam_api_key or "").strip()
    if supplied:
        candidate = _validate_env_value("SARVAM_API_KEY", supplied)
        source = "input"
    else:
        candidate = (eff.sarvam_api_key or "").strip()
        if not candidate:
            raise HTTPException(status_code=400, detail="No Sarvam API key configured to verify.")
        source = "hosted" if (base.public_demo_mode and eff.sarvam_api_key == base.sarvam_api_key) else "saved"

    probe_url = f"{eff.sarvam_base_url.rstrip('/')}/speech-to-text/job/v1/00000000-0000-0000-0000-000000000000/status"
    started = time.perf_counter()
    try:
        async with httpx.AsyncClient(timeout=10.0) as client:
            resp = await client.get(probe_url, headers={"api-subscription-key": candidate})
    except (httpx.TimeoutException, httpx.TransportError):
        latency_ms = int(round((time.perf_counter() - started) * 1000))
        return {
            "valid": None,
            "status": "unreachable",
            "source": source,
            "http_status": None,
            "latency_ms": latency_ms,
            "message": "Could not reach Sarvam API. Check your connection and retry.",
        }

    latency_ms = int(round((time.perf_counter() - started) * 1000))
    status_code = resp.status_code
    body_lower = (resp.text or "").lower()
    if status_code in (401, 403) or (
        status_code == 400 and ("invalid_api_key" in body_lower or "invalid api key" in body_lower)
    ):
        return {
            "valid": False,
            "status": "invalid",
            "source": source,
            "http_status": status_code,
            "latency_ms": latency_ms,
            "message": sanitize_secret(
                f"Invalid or expired Sarvam API key (HTTP {status_code}).",
                candidate,
            ),
        }
    if status_code == 429:
        return {
            "valid": True,
            "status": "rate_limited",
            "source": source,
            "http_status": status_code,
            "latency_ms": latency_ms,
            "message": "Key accepted, but Sarvam rate-limited the check. Try again shortly.",
        }
    if status_code >= 500:
        return {
            "valid": None,
            "status": "error",
            "source": source,
            "http_status": status_code,
            "latency_ms": latency_ms,
            "message": f"Sarvam API returned HTTP {status_code}. Try again shortly.",
        }
    return {
        "valid": True,
        "status": "valid",
        "source": source,
        "http_status": status_code,
        "latency_ms": latency_ms,
        "message": "API key is valid · 0 credits used.",
    }


@app.get("/api/fs/browse")
async def browse_local_directories(path: Optional[str] = None) -> Dict[str, Any]:
    """Local-only directory picker helper for selecting stem model and GPU library paths."""
    base = get_settings()
    if base.public_demo_mode:
        raise HTTPException(status_code=403, detail="Directory browsing is disabled in hosted demo mode.")

    raw = (path or "").strip()
    if not raw:
        target = Path.home()
    else:
        target = Path(raw).expanduser()
        if not target.is_absolute():
            target = Path.home() / target
        if not target.is_dir():
            target = target.parent if target.parent.is_dir() else Path.home()

    try:
        resolved = target.resolve()
    except OSError:
        resolved = target

    dirs: List[Dict[str, Any]] = []
    try:
        for entry in sorted(resolved.iterdir(), key=lambda p: p.name.lower()):
            if entry.name.startswith("."):
                continue
            try:
                if entry.is_dir():
                    dirs.append({"name": entry.name, "path": str(entry)})
            except OSError:
                continue
            if len(dirs) >= 200:
                break
    except PermissionError as exc:
        raise HTTPException(status_code=403, detail=f"Cannot read directory: {exc}")

    parent = str(resolved.parent) if resolved.parent != resolved else None
    model_status = get_stem_model_status(resolved)
    return {
        "current": str(resolved),
        "parent": parent,
        "home": str(Path.home()),
        "roots": get_fs_browse_roots(),
        "directories": dirs,
        "has_model": model_status["model_found"],
        "has_gpu_libs": has_gpu_libs_in_dir(str(resolved)),
    }


@app.put("/api/settings")
async def update_app_settings(body: SettingsUpdateRequest, request: Request) -> Dict[str, Any]:
    owner_id = _owner_id(request)
    base = get_settings()

    if body.sarvam_stt_model is not None and body.sarvam_stt_model not in ("saaras:v4", "saaras:v3"):
        raise HTTPException(status_code=400, detail="Unsupported STT model.")
    if body.sarvam_translate_model is not None and body.sarvam_translate_model not in ("mayura:v1", "sarvam-translate:v1", "sarvam-105b"):
        raise HTTPException(status_code=400, detail="Unsupported translation model.")
    if body.sarvam_emotion_engine is not None and body.sarvam_emotion_engine not in ("sarvam-prism", "local_dsp", "sarvam-105b"):
        raise HTTPException(status_code=400, detail="Unsupported emotion engine.")
    if body.sarvam_llm_model is not None and body.sarvam_llm_model not in ("sarvam-105b", "sarvam-105b-conversations"):
        raise HTTPException(status_code=400, detail="Unsupported LLM model.")
    if body.sarvam_tts_beta_model is not None and body.sarvam_tts_beta_model != "bulbul:v4-pro":
        raise HTTPException(status_code=400, detail="Unsupported Pro TTS model.")
    if body.sarvam_tts_baseline_model is not None and body.sarvam_tts_baseline_model not in ("bulbul:v4-flash", "bulbul:v3"):
        raise HTTPException(status_code=400, detail="Unsupported baseline TTS model.")
    if body.stem_device is not None and body.stem_device not in ("gpu", "cpu"):
        raise HTTPException(status_code=400, detail="stem_device must be 'gpu' or 'cpu'.")
    enabled_csv: Optional[str] = None
    if body.enabled_tts_models is not None:
        filtered_models = [m for m in ALL_TTS_MODELS if m in body.enabled_tts_models]
        if not filtered_models:
            raise HTTPException(status_code=400, detail="Enable at least one TTS model (bulbul:v4-pro, bulbul:v4-flash, or bulbul:v3).")
        enabled_csv = ",".join(filtered_models)

    if base.public_demo_mode:
        # Hosted multi-user mode: store ONLY in this user's Fernet-encrypted session row (never touch server .env!)
        await upsert_user_session(
            base.db_path,
            base,
            owner_id,
            api_key_update=body.sarvam_api_key,
            clear_api_key=body.clear_api_key,
            dry_run=body.dry_run,
            max_live_api_calls=body.max_live_api_calls,
            sarvam_stt_model=body.sarvam_stt_model,
            sarvam_translate_model=body.sarvam_translate_model,
            sarvam_emotion_engine=body.sarvam_emotion_engine,
            sarvam_llm_model=body.sarvam_llm_model,
            sarvam_tts_baseline_model=body.sarvam_tts_baseline_model,
            enabled_tts_models=enabled_csv,
            sarvam_tts_timeout_sec=body.sarvam_tts_timeout_sec,
            sarvam_stt_timeout_sec=body.sarvam_stt_timeout_sec,
            sarvam_llm_timeout_sec=body.sarvam_llm_timeout_sec,
            tts_max_concurrency=body.tts_max_concurrency,
            enable_pro_streaming=body.enable_pro_streaming,
            stem_device=body.stem_device,
        )
        return await _build_settings_response(owner_id, _client_ip(request))

    # Local single-user mode: update .env (0600) directly
    env_path = base.project_root / ".env"
    updates: Dict[str, str] = {}
    if body.clear_api_key:
        updates["SARVAM_API_KEY"] = ""
        updates["DRY_RUN"] = "true"
    elif body.sarvam_api_key is not None and body.sarvam_api_key.strip():
        updates["SARVAM_API_KEY"] = _validate_env_value(
            "SARVAM_API_KEY", body.sarvam_api_key.strip()
        )
    if body.dry_run is not None and not body.clear_api_key:
        updates["DRY_RUN"] = "true" if body.dry_run else "false"
    if body.max_live_api_calls is not None:
        updates["MAX_LIVE_API_CALLS"] = str(int(body.max_live_api_calls))
    if body.sarvam_stt_model is not None:
        updates["SARVAM_STT_MODEL"] = body.sarvam_stt_model
    if body.sarvam_translate_model is not None:
        updates["SARVAM_TRANSLATE_MODEL"] = body.sarvam_translate_model
    if body.sarvam_emotion_engine is not None:
        updates["SARVAM_EMOTION_ENGINE"] = body.sarvam_emotion_engine
    if body.sarvam_llm_model is not None:
        updates["SARVAM_LLM_MODEL"] = body.sarvam_llm_model
    if body.sarvam_tts_beta_model is not None:
        updates["SARVAM_TTS_BETA_MODEL"] = body.sarvam_tts_beta_model
    if body.sarvam_tts_baseline_model is not None:
        updates["SARVAM_TTS_BASELINE_MODEL"] = body.sarvam_tts_baseline_model
    if enabled_csv is not None:
        updates["ENABLED_TTS_MODELS"] = enabled_csv
    if body.sarvam_tts_timeout_sec is not None:
        updates["SARVAM_TTS_TIMEOUT_SEC"] = str(float(body.sarvam_tts_timeout_sec))
    if body.sarvam_stt_timeout_sec is not None:
        updates["SARVAM_STT_TIMEOUT_SEC"] = str(float(body.sarvam_stt_timeout_sec))
    if body.sarvam_llm_timeout_sec is not None:
        updates["SARVAM_LLM_TIMEOUT_SEC"] = str(float(body.sarvam_llm_timeout_sec))
    if body.tts_max_concurrency is not None:
        updates["TTS_MAX_CONCURRENCY"] = str(int(body.tts_max_concurrency))
    if body.enable_pro_streaming is not None:
        updates["ENABLE_PRO_STREAMING"] = "true" if body.enable_pro_streaming else "false"
    if body.stem_device is not None:
        updates["STEM_DEVICE"] = body.stem_device
        await asyncio.to_thread(release_separator)
    if body.stem_model_dir is not None:
        clean_model_dir = _validate_env_value("STEM_MODEL_DIR", body.stem_model_dir.strip())
        updates["STEM_MODEL_DIR"] = clean_model_dir
        await asyncio.to_thread(set_stem_model_dir, clean_model_dir)
    if body.stem_gpu_lib_dir is not None:
        clean_gpu_lib_dir = _validate_env_value("STEM_GPU_LIB_DIR", body.stem_gpu_lib_dir.strip())
        updates["STEM_GPU_LIB_DIR"] = clean_gpu_lib_dir
        await asyncio.to_thread(set_gpu_lib_dir, clean_gpu_lib_dir)
    if body.max_upload_mb is not None:
        updates["MAX_UPLOAD_MB"] = str(int(body.max_upload_mb))
    if body.max_video_duration_sec is not None:
        updates["MAX_VIDEO_DURATION_SEC"] = str(int(body.max_video_duration_sec))
    if body.session_ttl_hours is not None:
        updates["SESSION_TTL_HOURS"] = str(int(body.session_ttl_hours))

    if updates:
        _write_env_updates(env_path, updates)
        for k, v in updates.items():
            os.environ[k] = v
        get_settings.cache_clear()

    return await _build_settings_response(owner_id, _client_ip(request))


# ---------------------------------------------------------------------------
# Serve built React + Vite frontend (single-container production deployment)
# ---------------------------------------------------------------------------

_FRONTEND_DIST = Path(__file__).resolve().parent.parent / "frontend" / "dist"
if _FRONTEND_DIST.is_dir():
    _assets_dir = _FRONTEND_DIST / "assets"
    if _assets_dir.is_dir():
        _COMPRESSIBLE_EXTS = {".js", ".mjs", ".css", ".svg", ".json", ".txt", ".map"}
        _MIME_MAP = {
            ".js": "application/javascript; charset=utf-8",
            ".mjs": "application/javascript; charset=utf-8",
            ".css": "text/css; charset=utf-8",
            ".svg": "image/svg+xml",
            ".json": "application/json",
            ".txt": "text/plain; charset=utf-8",
        }

        @app.get("/assets/{asset_path:path}", include_in_schema=False)
        async def serve_assets(asset_path: str, request: Request) -> Response:
            candidate = (_assets_dir / asset_path).resolve()
            if (
                not asset_path
                or not candidate.is_file()
                or not candidate.is_relative_to(_assets_dir.resolve())
            ):
                raise HTTPException(status_code=404, detail="Asset not found.")
            accept_enc = (request.headers.get("accept-encoding") or "").lower()
            ext = candidate.suffix.lower()
            if ext in _COMPRESSIBLE_EXTS and "gzip" in accept_enc and candidate.stat().st_size >= 1024:
                raw = candidate.read_bytes()
                compressed = gzip.compress(raw, compresslevel=6)
                media_type = _MIME_MAP.get(ext, "application/octet-stream")
                return Response(
                    content=compressed,
                    media_type=media_type,
                    headers={
                        "Content-Encoding": "gzip",
                        "Vary": "Accept-Encoding",
                        "Cache-Control": "public, max-age=31536000, immutable",
                    },
                )
            return FileResponse(
                candidate,
                headers={
                    "Vary": "Accept-Encoding",
                    "Cache-Control": "public, max-age=31536000, immutable",
                },
            )

    @app.get("/{full_path:path}", include_in_schema=False)
    async def serve_spa(full_path: str) -> FileResponse:
        if full_path.startswith("api/"):
            raise HTTPException(status_code=404, detail="API endpoint not found.")
        candidate = (_FRONTEND_DIST / full_path).resolve()
        if (
            full_path
            and candidate.is_file()
            and candidate.is_relative_to(_FRONTEND_DIST.resolve())
        ):
            if candidate.name == "index.html":
                return FileResponse(candidate, headers={"Cache-Control": "no-cache"})
            return FileResponse(candidate)
        return FileResponse(
            _FRONTEND_DIST / "index.html",
            headers={"Cache-Control": "no-cache"},
        )
