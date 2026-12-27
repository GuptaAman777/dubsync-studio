"""Sarvam Content Studio — Dubbing REST API adapter (6th Sarvam product, opt-in benchmark).

Verified strictly against docs.sarvam.ai:
1. POST /dubbing/jobs  -> {job_id, upload_url} (keeps editor_flow=false so cost is NOT doubled!)
2. PUT  <upload_url>   -> streamed raw media bytes (x-ms-blob-type: BlockBlob on Azure; no API key sent!)
3. POST /dubbing/jobs/{job_id}/start
4. GET  /dubbing/jobs/{job_id}/live-status   (progress signal only)
5. GET  /dubbing/jobs/{job_id}/export-status (source of truth for signed download_url outputs)

Audio Only mode uploads a compact 128k stereo AAC .m4a (~16 KB/s) with export_options=["audio", "srt"]
and remuxes the returned dubbed audio back onto the original video locally via FFmpeg (-c:v copy, 0 credits).
Includes sync_existing_job() to recover completed/stranded jobs without re-billing.
"""

from __future__ import annotations

import asyncio
import logging
import math
import mimetypes
import os
import shutil
import time
import uuid
from datetime import date, datetime, timedelta, timezone
from pathlib import Path
from typing import Any, AsyncIterator, Dict, List, Literal, Optional
from urllib.parse import urljoin, urlparse

import aiosqlite
import httpx

from backend.config import Settings, get_settings, sanitize_secret
from backend.core.cache import LiveBudgetExceededError, RequestCache
from backend.core.media_engine import extract_compact_audio, mux_video_with_audio
from backend.db.database import open_db

logger = logging.getLogger("dubsync.content_studio")

CONTENT_STUDIO_POLL_INTERVAL_SEC = 3.0
CONTENT_STUDIO_MAX_WAIT_SEC = 600.0
_UPLOAD_CHUNK_BYTES = 256 * 1024  # 256 KB streaming chunks
_DOWNLOAD_CHUNK_BYTES = 256 * 1024
_MAX_DOWNLOAD_BYTES = 512 * 1024 * 1024  # 512 MB safety cap
_MAX_CONSECUTIVE_POLL_5XX = 5
_CS_SYNC_LOCKS: Dict[str, asyncio.Lock] = {}


def release_cs_sync_lock(project_id: str) -> None:
    """Drop an idle Content Studio sync lock when its project is deleted."""
    lock = _CS_SYNC_LOCKS.get(project_id)
    if lock is not None and not lock.locked():
        _CS_SYNC_LOCKS.pop(project_id, None)

# Verified Pay-As-You-Go rates from docs.sarvam.ai (INR / credits, excl. GST; 1 credit = Rs 1)
CS_RATE_PER_MIN_INR = 80.0          # editor_flow=false (regular rate from 1 Jan 2027)
CS_EDITOR_RATE_PER_MIN_INR = 160.0  # editor_flow=true (interactive editor flow — 2x cost)
CS_PROMO_DISCOUNT_PCT = 50          # Limited-time 50% discount: Rs 40/min until 31 Dec 2026
CS_PROMO_END_DATE = date(2026, 12, 31)
_IST = timezone(timedelta(hours=5, minutes=30))
STT_RATE_PER_MIN_INR = 0.49         # saaras:v4
TRANSLATE_RATE_PER_1K_CHARS = 2.0   # mayura:v1 / sarvam-translate:v1
PRISM_RATE_PER_1M_INPUT = 4.0       # sarvam-prism (output tokens Rs 0)
LLM_RATE_PER_1M_INPUT = 10.0        # sarvam-105b introductory
LLM_RATE_PER_1M_OUTPUT = 25.0       # sarvam-105b introductory
TTS_RATE_PER_1K_CHARS = 2.0         # published bulbul:v4-flash rate (used as est. for v4-pro Beta)

CONTENT_STUDIO_REGISTERS = (
    "auto",
    "modern-colloquial",
    "classic-colloquial",
    "common-indic",
    "formal",
    "academic",
)


def _normalize_num_speakers(num_speakers: Optional[int]) -> int:
    """Clamp to Sarvam's allowed range: -1 (auto-detect) or 1..10."""
    val = int(num_speakers if num_speakers is not None else 1)
    if val <= 0:
        return -1
    return max(1, min(10, val))


def _parse_progress_pct(raw_val: Any, default: int = 35) -> int:
    """Safely parse progress values like 50, 50.5, '50%', '72.3 %', or None."""
    if raw_val is None:
        return default
    cleaned = str(raw_val).strip().rstrip("%").strip()
    if not cleaned:
        return default
    try:
        return int(round(float(cleaned)))
    except ValueError:
        return default


def map_lang_for_content_studio(lang_code: Optional[str], *, is_source: bool = False) -> str:
    """Map DubSync BCP-47 codes to Content Studio Dubbing API codes ('od-IN' -> 'or-IN', unknown -> 'auto')."""
    raw = (lang_code or "").strip()
    if is_source and (not raw or raw == "unknown"):
        return "auto"
    if raw == "od-IN":
        return "or-IN"
    return raw or ("auto" if is_source else "hi-IN")


def estimate_dubbing_costs(
    proj: Dict[str, Any],
    segments: Optional[List[Dict[str, Any]]] = None,
    *,
    today: Optional[date] = None,
) -> Dict[str, Any]:
    """Calculate estimated credits (INR) comparing Content Studio vs DubSync's 5-product stack."""
    duration_ms = max(1000, int(proj.get("duration_ms") or 1000))
    billed_sec = max(1, math.ceil(duration_ms / 1000.0))
    duration_min = billed_sec / 60.0

    segs = segments or []
    src_chars = sum(len(str(s.get("source_text") or "").strip()) for s in segs)
    dub_chars = sum(len(str(s.get("dub_text") or s.get("source_text") or "").strip()) for s in segs)
    if src_chars == 0:
        src_chars = int(round(billed_sec * 14))
    if dub_chars == 0:
        dub_chars = src_chars

    src_lang = str(proj.get("source_language") or "unknown").strip()
    tgt_lang = str(proj.get("target_language") or "hi-IN").strip()
    same_lang = src_lang not in ("", "unknown", "auto") and src_lang == tgt_lang

    stt_cost = duration_min * STT_RATE_PER_MIN_INR
    translate_cost = 0.0 if same_lang else (src_chars / 1000.0) * TRANSLATE_RATE_PER_1K_CHARS
    prism_in_tokens = 550 + len(segs) * 80
    prism_cost = (prism_in_tokens / 1_000_000.0) * PRISM_RATE_PER_1M_INPUT
    llm_in_tokens = 900 + src_chars / 3.5 + dub_chars / 3.5
    llm_out_tokens = 150 + dub_chars / 3.0
    llm_cost = (llm_in_tokens / 1_000_000.0) * LLM_RATE_PER_1M_INPUT + (
        llm_out_tokens / 1_000_000.0
    ) * LLM_RATE_PER_1M_OUTPUT
    tts_cost = (dub_chars / 1000.0) * TTS_RATE_PER_1K_CHARS

    dubsync_total = stt_cost + translate_cost + prism_cost + llm_cost + tts_cost
    ref_date = today or datetime.now(_IST).date()
    promo_active = ref_date <= CS_PROMO_END_DATE
    cs_cost = duration_min * CS_RATE_PER_MIN_INR
    cs_promo_cost = cs_cost * (1.0 - CS_PROMO_DISCOUNT_PCT / 100.0)
    cs_effective_cost = cs_promo_cost if promo_active else cs_cost
    cs_editor_cost = duration_min * CS_EDITOR_RATE_PER_MIN_INR
    multiplier = round(cs_effective_cost / max(dubsync_total, 0.01), 1)
    multiplier_regular = round(cs_cost / max(dubsync_total, 0.01), 1)

    video_bytes = 0
    orig_path = proj.get("original_video_path")
    if orig_path:
        try:
            p = Path(orig_path)
            if p.exists():
                video_bytes = p.stat().st_size
        except OSError:
            video_bytes = 0
    est_audio_bytes = int(billed_sec * 16_500)

    note = (
        f"Content Studio starts at Rs 40/min with a limited-time {CS_PROMO_DISCOUNT_PCT}% discount "
        f"until {CS_PROMO_END_DATE.strftime('%d %b %Y')} (Rs 80/min regular after; whole-sec billing, editor_flow=false, excl. GST). "
        if promo_active
        else "Content Studio regular rate is Rs 80/min (whole-sec billing, editor_flow=false, excl. GST). "
    ) + (
        "Audio Only & Video cost the same credits. bulbul:v4-pro Beta has no separate published rate "
        "so v4-flash (Rs 2/1K chars) is used as an estimate."
    )

    return {
        "billed_seconds": billed_sec,
        "content_studio_credits": round(cs_cost, 2),
        "content_studio_promo_credits": round(cs_promo_cost, 2),
        "content_studio_effective_credits": round(cs_effective_cost, 2),
        "content_studio_editor_credits": round(cs_editor_cost, 2),
        "promo_active": promo_active,
        "promo_discount_pct": CS_PROMO_DISCOUNT_PCT,
        "promo_ends_on": CS_PROMO_END_DATE.isoformat(),
        "dubsync_credits": round(dubsync_total, 2),
        "multiplier": multiplier,
        "multiplier_regular": multiplier_regular,
        "same_language_skip_translate": same_lang,
        "video_mb": round(video_bytes / (1024 * 1024), 2) if video_bytes else None,
        "audio_est_mb": round(est_audio_bytes / (1024 * 1024), 2),
        "breakdown": {
            "stt": round(stt_cost, 2),
            "translate": round(translate_cost, 2),
            "prism": round(prism_cost, 4),
            "llm": round(llm_cost, 3),
            "tts": round(tts_cost, 2),
        },
        "source_chars": src_chars,
        "dub_chars": dub_chars,
        "note": note,
    }


def _validate_https_url(url: str, *, label: str) -> str:
    parsed = urlparse(url)
    if parsed.scheme != "https" or not parsed.hostname:
        raise RuntimeError(f"Refusing unsafe Content Studio {label} URL (HTTPS required).")
    return url


def _is_same_origin(url: str, base_url: str) -> bool:
    p_url = urlparse(url)
    p_base = urlparse(base_url)
    return (
        p_url.scheme.lower() == p_base.scheme.lower()
        and p_url.netloc.lower() == p_base.netloc.lower()
    )


async def _iter_file_chunks(path: Path, chunk_size: int = _UPLOAD_CHUNK_BYTES) -> AsyncIterator[bytes]:
    """Stream file contents to httpx in bounded chunks (zero full-file RAM buffering)."""
    with open(path, "rb") as f:
        while True:
            chunk = f.read(chunk_size)
            if not chunk:
                break
            yield chunk


async def _safe_stream_download(
    client: httpx.AsyncClient,
    url: str,
    dest_path: Path,
    *,
    base_url: str,
    api_key: str,
    max_redirects: int = 5,
    max_bytes: int = _MAX_DOWNLOAD_BYTES,
) -> int:
    """
    Stream signed export URL directly to disk without leaking api-subscription-key
    across origins/redirects and without buffering the full video in RAM.
    """
    current = _validate_https_url(url, label="download")
    for _ in range(max_redirects + 1):
        headers = {"api-subscription-key": api_key} if _is_same_origin(current, base_url) else {}
        async with client.stream("GET", current, headers=headers, follow_redirects=False) as resp:
            if resp.status_code in (301, 302, 303, 307, 308):
                location = resp.headers.get("location")
                if not location:
                    raise RuntimeError(f"Content Studio redirect HTTP {resp.status_code} missing Location header.")
                current = _validate_https_url(urljoin(current, location), label="redirect")
                continue
            if resp.status_code >= 400:
                body_preview = (await resp.aread()).decode("utf-8", errors="replace")[:200]
                raise RuntimeError(f"Content Studio export download failed (HTTP {resp.status_code}): {body_preview}")
            cl_hdr = resp.headers.get("content-length")
            if cl_hdr:
                try:
                    if int(cl_hdr) > max_bytes:
                        raise RuntimeError(
                            f"Content Studio export exceeds max allowed size ({int(cl_hdr)} > {max_bytes} bytes)."
                        )
                except ValueError:
                    pass
            dest_path.parent.mkdir(parents=True, exist_ok=True)
            tmp_path = dest_path.with_suffix(dest_path.suffix + ".part")
            total = 0
            try:
                with open(tmp_path, "wb") as out_f:
                    async for chunk in resp.aiter_bytes(_DOWNLOAD_CHUNK_BYTES):
                        if chunk:
                            total += len(chunk)
                            if total > max_bytes:
                                raise RuntimeError(
                                    f"Content Studio export exceeded max download limit ({max_bytes} bytes)."
                                )
                            out_f.write(chunk)
                os.replace(tmp_path, dest_path)
            except Exception:
                tmp_path.unlink(missing_ok=True)
                raise
            return total
    raise RuntimeError("Content Studio export download exceeded maximum redirect count.")


def _extract_data(body: Dict[str, Any]) -> Dict[str, Any]:
    nested = body.get("data")
    return nested if isinstance(nested, dict) else body


class SarvamContentStudioAdapter:
    def __init__(self, cache: RequestCache, settings: Optional[Settings] = None) -> None:
        self.cache = cache
        self.settings = settings or get_settings()

    async def _set_cs_progress(
        self,
        project_id: str,
        *,
        status: str,
        step: str,
        pct: int,
        mode: Optional[str] = None,
        job_id: Optional[str] = None,
        error: Optional[str] = None,
    ) -> None:
        sets = ["cs_status=?", "cs_progress_step=?", "cs_progress_pct=?", "cs_error_message=?"]
        safe_err = sanitize_secret(error, self.settings.sarvam_api_key) if error else None
        vals: List[Any] = [status, step, pct, safe_err]
        if job_id is not None:
            sets.append("cs_job_id=?")
            vals.append(job_id)
        if mode is not None:
            sets.append("cs_mode=?")
            vals.append(mode)
        vals.append(project_id)
        async with open_db(self.settings.db_path) as db:
            await db.execute(f"UPDATE projects SET {', '.join(sets)} WHERE id=?", vals)
            await db.commit()

    async def claim_processing_slot(self, project_id: str, mode: str) -> bool:
        """
        Atomically transition cs_status to 'processing' only if not already processing.
        Prevents duplicate concurrent jobs / double-billing on double-click.
        """
        async with open_db(self.settings.db_path) as db:
            cur = await db.execute(
                """
                UPDATE projects
                SET cs_status='processing', cs_mode=?, cs_progress_step=?, cs_progress_pct=5, cs_error_message=NULL
                WHERE id=? AND COALESCE(cs_status, '') != 'processing'
                """,
                (mode, f"Queued Content Studio {mode} dub...", project_id),
            )
            await db.commit()
            return int(cur.rowcount or 0) == 1

    async def _download_and_finalize_exports(
        self,
        client: httpx.AsyncClient,
        *,
        project_id: str,
        job_id: str,
        mode: str,
        video_path: Path,
        base_url: str,
        out_mp4: Path,
        out_wav: Path,
        out_srt: Path,
        max_export_polls: int = 30,
    ) -> Dict[str, Optional[str]]:
        primary_export = "audio" if mode == "audio" else "video"
        await self._set_cs_progress(
            project_id,
            status="processing",
            mode=mode,
            step=f"Checking Content Studio {primary_export} export...",
            pct=93,
        )
        exports_list: List[Dict[str, Any]] = []
        primary_ready = False
        grace_polls_for_srt = 0

        for _ in range(max_export_polls):
            try:
                r_exp = await client.get(
                    f"{base_url}/dubbing/jobs/{job_id}/export-status",
                    headers={"api-subscription-key": self.settings.sarvam_api_key},
                    timeout=30.0,
                )
            except httpx.TransportError as exc:
                logger.warning("Content Studio export-status transport blip (%s); retrying.", exc)
                await asyncio.sleep(CONTENT_STUDIO_POLL_INTERVAL_SEC)
                continue
            if r_exp.status_code in (401, 403, 404):
                raise RuntimeError(f"Content Studio export-status failed (HTTP {r_exp.status_code}).")
            if r_exp.status_code < 400:
                try:
                    exp_data = _extract_data(r_exp.json())
                except ValueError:
                    await asyncio.sleep(CONTENT_STUDIO_POLL_INTERVAL_SEC)
                    continue
                exports_list = exp_data.get("exports") or []
                primary_ready = any(
                    e.get("export_type") in ((primary_export, "audio_vocals") if mode == "audio" else (primary_export,))
                    and e.get("status") == "completed"
                    and e.get("download_url")
                    for e in exports_list
                )
                if any(
                    e.get("export_type") == primary_export and e.get("status") == "failed"
                    for e in exports_list
                ):
                    raise RuntimeError(f"Content Studio {primary_export} export failed.")
                srt_ready = any(
                    e.get("export_type") == "srt" and e.get("status") == "completed" and e.get("download_url")
                    for e in exports_list
                )
                srt_pending = any(
                    e.get("export_type") == "srt" and e.get("status") not in ("completed", "failed")
                    for e in exports_list
                )
                if primary_ready and (srt_ready or not srt_pending or grace_polls_for_srt >= 2):
                    break
                if primary_ready and srt_pending:
                    grace_polls_for_srt += 1
            await asyncio.sleep(CONTENT_STUDIO_POLL_INTERVAL_SEC)

        saved_mp4: Optional[str] = None
        saved_wav: Optional[str] = None
        saved_srt: Optional[str] = None
        dl_errors: List[str] = []

        for e in exports_list:
            if e.get("status") != "completed" or not e.get("download_url"):
                continue
            etype = e.get("export_type")
            dl_url = str(e["download_url"])
            try:
                if etype == "video" and not saved_mp4:
                    await _safe_stream_download(client, dl_url, out_mp4, base_url=base_url, api_key=self.settings.sarvam_api_key)
                    saved_mp4 = str(out_mp4)
                elif etype in ("audio", "audio_vocals") and not saved_wav:
                    await _safe_stream_download(client, dl_url, out_wav, base_url=base_url, api_key=self.settings.sarvam_api_key)
                    saved_wav = str(out_wav)
                elif etype == "srt" and not saved_srt:
                    await _safe_stream_download(client, dl_url, out_srt, base_url=base_url, api_key=self.settings.sarvam_api_key)
                    saved_srt = str(out_srt)
            except Exception as exc:
                msg = sanitize_secret(str(exc), self.settings.sarvam_api_key)
                logger.warning("Content Studio %s download failed for job %s: %s", etype, job_id, msg)
                dl_errors.append(f"{etype}: {msg[:120]}")

        if mode == "audio" and saved_wav:
            await self._set_cs_progress(
                project_id,
                status="processing",
                mode=mode,
                step="Remuxing dubbed audio onto video locally...",
                pct=97,
            )
            await mux_video_with_audio(video_path, out_wav, out_mp4)
            saved_mp4 = str(out_mp4)

        if not saved_mp4:
            detail = f" ({'; '.join(dl_errors)})" if dl_errors else ""
            raise RuntimeError(
                f"Content Studio finished, but no {primary_export} export URL was available yet{detail}."
            )

        async with open_db(self.settings.db_path) as db:
            await db.execute(
                """
                UPDATE projects
                SET cs_status='completed', cs_mode=?, cs_progress_step='Ready', cs_progress_pct=100,
                    cs_error_message=NULL, cs_video_path=?, cs_audio_path=?, cs_srt_path=?
                WHERE id=?
                """,
                (mode, saved_mp4, saved_wav, saved_srt, project_id),
            )
            await db.commit()

        return {"mp4": saved_mp4, "wav": saved_wav, "srt": saved_srt}

    async def sync_existing_job(self, project_id: str) -> Dict[str, Any]:
        """
        Poll an existing Content Studio job_id and download completed exports (0 extra credits).
        Recovers stranded jobs left behind by server restarts.
        """
        lock = _CS_SYNC_LOCKS.setdefault(project_id, asyncio.Lock())
        if lock.locked():
            raise RuntimeError("Content Studio sync is already running for this project.")
        async with lock:
            async with open_db(self.settings.db_path) as db:
                db.row_factory = aiosqlite.Row
                cur = await db.execute("SELECT * FROM projects WHERE id = ?", (project_id,))
                row = await cur.fetchone()
            if not row:
                raise KeyError(f"Project not found: {project_id}")
            proj = dict(row)
            job_id = str(proj.get("cs_job_id") or "").strip()
            if not job_id:
                raise ValueError("No Content Studio job ID found for this project yet.")

            mode = "video" if proj.get("cs_mode") == "video" else "audio"
            video_path = Path(proj["original_video_path"])
            out_mp4 = self.settings.exports_dir / f"{project_id}_cs_dubbed.mp4"
            out_wav = self.settings.exports_dir / f"{project_id}_cs_dubbed.wav"
            out_srt = self.settings.exports_dir / f"{project_id}_cs_dubbed.srt"

            if self.settings.dry_run or job_id.startswith("mock-cs-"):
                if out_mp4.exists():
                    await self._set_cs_progress(
                        project_id,
                        status="completed",
                        mode=mode,
                        step=f"Ready ({mode.upper()} · DRY RUN)",
                        pct=100,
                    )
                    return {"status": "completed", "job_id": job_id, "recovered": True}
                return {"status": proj.get("cs_status") or "idle", "job_id": job_id, "recovered": False}

            base_url = self.settings.sarvam_base_url.rstrip("/")
            async with httpx.AsyncClient(timeout=httpx.Timeout(120.0, connect=20.0)) as client:
                r_live = await client.get(
                    f"{base_url}/dubbing/jobs/{job_id}/live-status",
                    headers={"api-subscription-key": self.settings.sarvam_api_key},
                    timeout=30.0,
                )
                if r_live.status_code in (401, 403, 404):
                    raise RuntimeError(f"Content Studio sync failed (HTTP {r_live.status_code}).")
                if r_live.status_code < 400:
                    try:
                        live = _extract_data(r_live.json())
                    except ValueError as exc:
                        raise RuntimeError("Content Studio live-status returned invalid JSON.") from exc
                    st = str(live.get("status") or "").lower()
                    pct = max(30, min(90, _parse_progress_pct(live.get("progress"), default=40)))
                    label = str(live.get("current_step_label") or live.get("current_step") or "Dubbing...")
                    if st == "failed":
                        err_msg = str(live.get("error_message") or "Content Studio dubbing job failed.")
                        await self._set_cs_progress(project_id, status="error", mode=mode, step="Failed", pct=0, error=err_msg)
                        return {"status": "error", "job_id": job_id, "error": err_msg}
                    if st != "completed":
                        await self._set_cs_progress(project_id, status="processing", mode=mode, step=label, pct=pct)
                        return {"status": "processing", "job_id": job_id, "progress_pct": pct, "step": label}

                await self._download_and_finalize_exports(
                    client,
                    project_id=project_id,
                    job_id=job_id,
                    mode=mode,
                    video_path=video_path,
                    base_url=base_url,
                    out_mp4=out_mp4,
                    out_wav=out_wav,
                    out_srt=out_srt,
                    max_export_polls=5,
                )
                return {"status": "completed", "job_id": job_id, "recovered": True}

    async def run_dub_job(
        self,
        project_id: str,
        *,
        input_mode: Literal["audio", "video"] = "audio",
        source_language: Optional[str] = None,
        target_language: Optional[str] = None,
        voice_cloning: bool = True,
        voice_id: Optional[str] = None,
        num_speakers: int = 1,
        register: str = "auto",
    ) -> None:
        """Run opt-in Content Studio dubbing job in 'audio' (fast upload + local mux) or 'video' mode."""
        mode = "video" if input_mode == "video" else "audio"
        temp_m4a: Optional[Path] = None
        slot_id = 0
        remote_created = False
        try:
            async with open_db(self.settings.db_path) as db:
                db.row_factory = aiosqlite.Row
                cur = await db.execute("SELECT * FROM projects WHERE id = ?", (project_id,))
                row = await cur.fetchone()
            if not row:
                raise KeyError(f"Project not found: {project_id}")
            proj = dict(row)

            video_path = Path(proj["original_video_path"])
            if not video_path.exists():
                raise RuntimeError("Original video file is missing; please re-upload the clip.")

            src_lang = map_lang_for_content_studio(
                source_language if source_language else proj.get("source_language"),
                is_source=True,
            )
            tgt_lang = map_lang_for_content_studio(
                target_language if target_language else proj.get("target_language"),
                is_source=False,
            )
            safe_speakers = _normalize_num_speakers(num_speakers)
            safe_register = (register or "auto").strip().lower()
            if safe_register not in CONTENT_STUDIO_REGISTERS:
                safe_register = "auto"
            clean_voice_id = (voice_id or "").strip().lower() or None

            out_mp4 = self.settings.exports_dir / f"{project_id}_cs_dubbed.mp4"
            out_wav = self.settings.exports_dir / f"{project_id}_cs_dubbed.wav"
            out_srt = self.settings.exports_dir / f"{project_id}_cs_dubbed.srt"
            out_mp4.parent.mkdir(parents=True, exist_ok=True)

            if self.settings.dry_run:
                await self._set_cs_progress(
                    project_id,
                    status="processing",
                    mode=mode,
                    step=f"DRY RUN: Creating Content Studio {mode} job",
                    pct=25,
                    job_id=f"mock-cs-{mode}-{project_id[:8]}",
                )
                await asyncio.sleep(0.35)
                await self._set_cs_progress(
                    project_id,
                    status="processing",
                    mode=mode,
                    step=(
                        "DRY RUN: Generating audio dub + remuxing locally"
                        if mode == "audio"
                        else "DRY RUN: Generating Content Studio video dub"
                    ),
                    pct=70,
                )
                await asyncio.sleep(0.35)
                saved_wav: Optional[str] = None
                if proj.get("dubbed_wav_path") and Path(proj["dubbed_wav_path"]).exists():
                    shutil.copy2(proj["dubbed_wav_path"], out_wav)
                    saved_wav = str(out_wav)
                saved_srt: Optional[str] = None
                if proj.get("exported_srt_path") and Path(proj["exported_srt_path"]).exists():
                    shutil.copy2(proj["exported_srt_path"], out_srt)
                    saved_srt = str(out_srt)
                if mode == "audio" and saved_wav:
                    await mux_video_with_audio(video_path, out_wav, out_mp4)
                else:
                    src_demo_mp4 = Path(proj["exported_mp4_path"]) if proj.get("exported_mp4_path") else video_path
                    shutil.copy2(src_demo_mp4 if src_demo_mp4.exists() else video_path, out_mp4)

                await self.cache.record_ledger(
                    product="content_studio", model=f"dubbing-api-{mode}", cache_hit=False, is_mock=True
                )
                async with open_db(self.settings.db_path) as db:
                    await db.execute(
                        """
                        UPDATE projects
                        SET cs_status='completed', cs_mode=?, cs_progress_step=?, cs_progress_pct=100,
                            cs_error_message=NULL, cs_video_path=?, cs_audio_path=?, cs_srt_path=?
                        WHERE id=?
                        """,
                        (
                            mode,
                            f"Ready ({mode.upper()} · DRY RUN)",
                            str(out_mp4),
                            saved_wav,
                            saved_srt,
                            project_id,
                        ),
                    )
                    await db.commit()
                return

            # LIVE Content Studio Dubbing REST API (strictly editor_flow=false to avoid 2x cost)
            slot_id = await self.cache.reserve_live_slot(
                product="content_studio", model=f"dubbing-api-{mode}"
            )
            base_url = self.settings.sarvam_base_url.rstrip("/")
            auth_headers = {
                "api-subscription-key": self.settings.sarvam_api_key,
                "Content-Type": "application/json",
            }
            if mode == "audio":
                await self._set_cs_progress(
                    project_id,
                    status="processing",
                    mode=mode,
                    step="Extracting compact audio track (.m4a)...",
                    pct=8,
                )
                temp_m4a = self.settings.exports_dir / f"{project_id}_{uuid.uuid4().hex[:8]}_cs_input.m4a"
                await extract_compact_audio(video_path, temp_m4a, bitrate="128k")
                upload_path = temp_m4a
                upload_mime = "audio/mp4"
                export_options = ["audio", "srt"]
            else:
                upload_path = video_path
                upload_mime = mimetypes.guess_type(video_path.name)[0] or "video/mp4"
                export_options = ["video", "audio", "srt"]

            create_payload: Dict[str, Any] = {
                "job_name": f"dubsync-{mode}-{project_id[:10]}",
                "src_lang": src_lang,
                "target_langs": [tgt_lang],
                "export_options": export_options,
                "voice_cloning": bool(voice_cloning),
                "num_speakers": safe_speakers,
                "editor_flow": False,
            }
            if safe_register != "auto":
                create_payload["register"] = safe_register
            if not voice_cloning and clean_voice_id:
                create_payload["voice_id"] = clean_voice_id

            await self._set_cs_progress(
                project_id,
                status="processing",
                mode=mode,
                step=f"Creating Content Studio {mode} job...",
                pct=12,
            )

            async with httpx.AsyncClient(timeout=httpx.Timeout(120.0, connect=20.0)) as client:
                r_create = await client.post(
                    f"{base_url}/dubbing/jobs",
                    headers=auth_headers,
                    json=create_payload,
                    timeout=45.0,
                )
                if r_create.status_code == 402:
                    raise RuntimeError(
                        "Sarvam Content Studio quota exceeded (HTTP 402 insufficient_quota_error)."
                    )
                if r_create.status_code >= 400:
                    raise RuntimeError(
                        f"Content Studio job creation failed (HTTP {r_create.status_code}): {r_create.text[:400]}"
                    )
                created = _extract_data(r_create.json())
                job_id = str(created.get("job_id") or "")
                upload_url = str(created.get("upload_url") or "")
                if not job_id or not upload_url:
                    raise RuntimeError(
                        f"Content Studio did not return job_id/upload_url: {r_create.text[:300]}"
                    )
                remote_created = True

                # Step 2: Stream upload directly from disk with explicit Content-Length (never leak API key!)
                _validate_https_url(upload_url, label="upload")
                file_size = upload_path.stat().st_size
                size_mb = file_size / (1024 * 1024)
                await self._set_cs_progress(
                    project_id,
                    status="processing",
                    mode=mode,
                    step=f"Uploading {mode} ({size_mb:.1f} MB) to Content Studio...",
                    pct=20,
                    job_id=job_id,
                )
                put_headers = {
                    "Content-Type": upload_mime,
                    "Content-Length": str(file_size),
                }
                upload_host = (urlparse(upload_url).hostname or "").lower()
                if upload_host.endswith(".blob.core.windows.net"):
                    put_headers["x-ms-blob-type"] = "BlockBlob"
                r_put = await client.put(
                    upload_url,
                    headers=put_headers,
                    content=_iter_file_chunks(upload_path),
                    follow_redirects=False,
                    timeout=httpx.Timeout(300.0, connect=20.0),
                )
                if r_put.status_code >= 400:
                    raise RuntimeError(
                        f"Content Studio media upload failed (HTTP {r_put.status_code}): {r_put.text[:300]}"
                    )

                # Step 3: Start job
                await self._set_cs_progress(
                    project_id,
                    status="processing",
                    mode=mode,
                    step="Starting Content Studio pipeline...",
                    pct=28,
                )
                r_start = await client.post(
                    f"{base_url}/dubbing/jobs/{job_id}/start",
                    headers={"api-subscription-key": self.settings.sarvam_api_key},
                    timeout=45.0,
                )
                if r_start.status_code == 402:
                    raise RuntimeError(
                        "Sarvam Content Studio quota exceeded (HTTP 402 insufficient_quota_error)."
                    )
                if r_start.status_code >= 400:
                    raise RuntimeError(
                        f"Content Studio start failed (HTTP {r_start.status_code}): {r_start.text[:300]}"
                    )

                # Step 4: Poll live-status until completed/failed using wall-clock monotonic deadline
                deadline = time.monotonic() + CONTENT_STUDIO_MAX_WAIT_SEC
                consecutive_transient = 0
                while time.monotonic() < deadline:
                    try:
                        r_live = await client.get(
                            f"{base_url}/dubbing/jobs/{job_id}/live-status",
                            headers={"api-subscription-key": self.settings.sarvam_api_key},
                            timeout=30.0,
                        )
                    except httpx.TransportError as exc:
                        consecutive_transient += 1
                        if consecutive_transient >= _MAX_CONSECUTIVE_POLL_5XX:
                            raise RuntimeError(
                                f"Content Studio live-status transport error ({consecutive_transient}x): {exc}. "
                                "Click Sync Status later to recover this job without re-billing."
                            ) from exc
                        await asyncio.sleep(CONTENT_STUDIO_POLL_INTERVAL_SEC)
                        continue
                    if r_live.status_code in (401, 403, 404):
                        raise RuntimeError(
                            f"Content Studio live-status failed (HTTP {r_live.status_code}); check API key or job ID."
                        )
                    if r_live.status_code >= 500 or r_live.status_code == 429:
                        consecutive_transient += 1
                        if consecutive_transient >= _MAX_CONSECUTIVE_POLL_5XX:
                            raise RuntimeError(
                                f"Content Studio returned HTTP {r_live.status_code} repeatedly ({consecutive_transient}x). "
                                "Click Sync Status later to recover this job without re-billing."
                            )
                    elif r_live.status_code >= 400:
                        raise RuntimeError(
                            f"Content Studio live-status failed (HTTP {r_live.status_code}): {r_live.text[:240]}"
                        )
                    elif r_live.status_code < 400:
                        try:
                            live = _extract_data(r_live.json())
                        except ValueError:
                            consecutive_transient += 1
                            if consecutive_transient >= _MAX_CONSECUTIVE_POLL_5XX:
                                raise RuntimeError(
                                    "Content Studio live-status returned invalid JSON repeatedly. "
                                    "Click Sync Status later to recover outputs."
                                )
                            await asyncio.sleep(CONTENT_STUDIO_POLL_INTERVAL_SEC)
                            continue
                        consecutive_transient = 0
                        st = str(live.get("status") or "").lower()
                        pct = _parse_progress_pct(live.get("progress"), default=35)
                        label = str(live.get("current_step_label") or live.get("current_step") or "Dubbing...")
                        await self._set_cs_progress(
                            project_id,
                            status="processing",
                            mode=mode,
                            step=label,
                            pct=max(30, min(90, pct)),
                        )
                        if st == "failed":
                            raise RuntimeError(
                                str(live.get("error_message") or "Content Studio dubbing job failed.")
                            )
                        if st == "completed":
                            break
                    await asyncio.sleep(CONTENT_STUDIO_POLL_INTERVAL_SEC)
                else:
                    raise RuntimeError(
                        "Content Studio dubbing timed out after 10 minutes. Click Sync Status later to recover outputs."
                    )

                await self._download_and_finalize_exports(
                    client,
                    project_id=project_id,
                    job_id=job_id,
                    mode=mode,
                    video_path=video_path,
                    base_url=base_url,
                    out_mp4=out_mp4,
                    out_wav=out_wav,
                    out_srt=out_srt,
                )
            await self.cache.finalize_live_slot(slot_id, status="ok")

        except asyncio.CancelledError:
            if slot_id:
                await self.cache.finalize_live_slot(slot_id, status="failed" if remote_created else "cancelled")
            logger.info("Content Studio job for project %s cancelled.", project_id)
            raise
        except LiveBudgetExceededError as exc:
            await self._set_cs_progress(
                project_id, status="error", mode=mode, step="Limit reached", pct=0, error=str(exc)
            )
        except Exception as exc:
            if slot_id:
                await self.cache.finalize_live_slot(slot_id, status="failed")
            err_text = sanitize_secret(str(exc).strip() or type(exc).__name__, self.settings.sarvam_api_key)
            logger.exception("Content Studio job failed for project %s", project_id)
            await self._set_cs_progress(
                project_id, status="error", mode=mode, step="Failed", pct=0, error=err_text
            )
        finally:
            if temp_m4a is not None:
                try:
                    temp_m4a.unlink(missing_ok=True)
                except OSError:
                    pass
