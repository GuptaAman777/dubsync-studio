"""Sarvam Content Studio — Dubbing REST API adapter (6th Sarvam product, opt-in benchmark).

Verified strictly against docs.sarvam.ai:
1. POST /dubbing/jobs  -> {job_id, upload_url} (keeps editor_flow=false so cost is NOT doubled!)
2. PUT  <upload_url>   -> raw media bytes (audio-only .m4a or full video; x-ms-blob-type: BlockBlob on Azure; no API key sent!)
3. POST /dubbing/jobs/{job_id}/start
4. GET  /dubbing/jobs/{job_id}/live-status   (progress signal only)
5. GET  /dubbing/jobs/{job_id}/export-status (source of truth for signed download_url outputs)

Audio Only mode uploads a compact 128k stereo AAC .m4a (~16 KB/s) with export_options=["audio", "srt"]
and remuxes the returned dubbed audio back onto the original video locally via FFmpeg (-c:v copy, 0 credits).
"""

from __future__ import annotations

import asyncio
import math
import mimetypes
import shutil
from datetime import date, datetime, timedelta, timezone
from pathlib import Path
from typing import Any, Dict, List, Literal, Optional
from urllib.parse import urljoin, urlparse

import aiosqlite
import httpx

from backend.config import Settings, get_settings
from backend.core.cache import LiveBudgetExceededError, RequestCache
from backend.core.media_engine import extract_compact_audio, mux_video_with_audio
from backend.db.database import open_db

CONTENT_STUDIO_POLL_INTERVAL_SEC = 3.0
CONTENT_STUDIO_MAX_WAIT_SEC = 600.0

# Verified Pay-As-You-Go rates from docs.sarvam.ai (INR / credits, excl. GST; 1 credit = Rs 1)
CS_RATE_PER_MIN_INR = 80.0         # editor_flow=false (regular rate from 1 Jan 2027)
CS_EDITOR_RATE_PER_MIN_INR = 160.0 # editor_flow=true (interactive editor flow — 2x cost)
CS_PROMO_DISCOUNT_PCT = 50         # Limited-time 50% discount: Rs 40/min until 31 Dec 2026
CS_PROMO_END_DATE = date(2026, 12, 31)
_IST = timezone(timedelta(hours=5, minutes=30))
STT_RATE_PER_MIN_INR = 0.49        # saaras:v4
TRANSLATE_RATE_PER_1K_CHARS = 2.0  # mayura:v1 / sarvam-translate:v1
PRISM_RATE_PER_1M_INPUT = 4.0      # sarvam-prism (output tokens Rs 0)
LLM_RATE_PER_1M_INPUT = 10.0       # sarvam-105b introductory
LLM_RATE_PER_1M_OUTPUT = 25.0      # sarvam-105b introductory
TTS_RATE_PER_1K_CHARS = 2.0        # published bulbul:v4-flash rate (used as est. for v4-pro Beta)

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
    # Fallback heuristic (~14 chars/sec spoken) if project hasn't been transcribed yet
    if src_chars == 0:
        src_chars = int(round(billed_sec * 14))
    if dub_chars == 0:
        dub_chars = src_chars

    src_lang = str(proj.get("source_language") or "unknown").strip()
    tgt_lang = str(proj.get("target_language") or "hi-IN").strip()
    same_lang = src_lang not in ("", "unknown", "auto") and src_lang == tgt_lang

    stt_cost = duration_min * STT_RATE_PER_MIN_INR
    translate_cost = 0.0 if same_lang else (src_chars / 1000.0) * TRANSLATE_RATE_PER_1K_CHARS
    # Prism ~550 tokens base + ~80 tokens per segment
    prism_in_tokens = 550 + len(segs) * 80
    prism_cost = (prism_in_tokens / 1_000_000.0) * PRISM_RATE_PER_1M_INPUT
    # LLM ~900 input + ~3.5x char-to-token overhead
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
    # 128 kbps stereo AAC = 16 KB/sec (+ tiny MP4 container overhead)
    est_audio_bytes = int(billed_sec * 16_500)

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
        "note": (
            "Content Studio starts at Rs 40/min with a limited-time 50% discount until 31 Dec 2026 "
            "(will be Rs 80/min regular; whole-sec billing, editor_flow=false, excl. GST). "
            "Audio Only & Video cost the same credits. bulbul:v4-pro Beta has no separate published rate "
            "so v4-flash (Rs 2/1K chars) is used as an estimate."
        ),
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


async def _safe_get_export(
    client: httpx.AsyncClient,
    url: str,
    *,
    base_url: str,
    api_key: str,
    max_redirects: int = 5,
) -> httpx.Response:
    """GET signed export URL without ever leaking api-subscription-key across origins/redirects."""
    current = _validate_https_url(url, label="download")
    for _ in range(max_redirects + 1):
        headers = {"api-subscription-key": api_key} if _is_same_origin(current, base_url) else {}
        resp = await client.get(current, headers=headers, follow_redirects=False)
        if resp.status_code in (301, 302, 303, 307, 308):
            location = resp.headers.get("location")
            if not location:
                return resp
            next_url = urljoin(current, location)
            current = _validate_https_url(next_url, label="redirect")
            continue
        return resp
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
        vals: List[Any] = [status, step, pct, error]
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
            await self.cache.enforce_live_budget()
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
                temp_m4a = self.settings.exports_dir / f"{project_id}_cs_input.m4a"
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

            async with httpx.AsyncClient(timeout=httpx.Timeout(120.0)) as client:
                # Step 1: Create job
                r_create = await client.post(
                    f"{base_url}/dubbing/jobs", headers=auth_headers, json=create_payload
                )
                await self.cache.record_ledger(
                    product="content_studio", model=f"dubbing-api-{mode}", cache_hit=False, is_mock=False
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

                # Step 2: Upload raw media bytes directly to signed upload_url (never leak API key!)
                _validate_https_url(upload_url, label="upload")
                size_mb = upload_path.stat().st_size / (1024 * 1024)
                await self._set_cs_progress(
                    project_id,
                    status="processing",
                    mode=mode,
                    step=f"Uploading {mode} ({size_mb:.1f} MB) to Content Studio...",
                    pct=20,
                    job_id=job_id,
                )
                put_headers = {"Content-Type": upload_mime}
                upload_host = (urlparse(upload_url).hostname or "").lower()
                if upload_host.endswith(".blob.core.windows.net"):
                    put_headers["x-ms-blob-type"] = "BlockBlob"
                media_bytes = upload_path.read_bytes()
                r_put = await client.put(
                    upload_url, headers=put_headers, content=media_bytes, follow_redirects=False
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
                )
                if r_start.status_code == 402:
                    raise RuntimeError(
                        "Sarvam Content Studio quota exceeded (HTTP 402 insufficient_quota_error)."
                    )
                if r_start.status_code >= 400:
                    raise RuntimeError(
                        f"Content Studio start failed (HTTP {r_start.status_code}): {r_start.text[:300]}"
                    )

                # Step 4: Poll live-status until completed/failed
                elapsed = 0.0
                while elapsed < CONTENT_STUDIO_MAX_WAIT_SEC:
                    r_live = await client.get(
                        f"{base_url}/dubbing/jobs/{job_id}/live-status",
                        headers={"api-subscription-key": self.settings.sarvam_api_key},
                    )
                    if r_live.status_code < 400:
                        live = _extract_data(r_live.json())
                        st = str(live.get("status") or "").lower()
                        pct = int(live.get("progress") or 35)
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
                    elapsed += CONTENT_STUDIO_POLL_INTERVAL_SEC
                else:
                    raise RuntimeError("Content Studio dubbing timed out after 10 minutes.")

                # Step 5: Poll export-status (source of truth for signed download URLs)
                primary_export = "audio" if mode == "audio" else "video"
                await self._set_cs_progress(
                    project_id,
                    status="processing",
                    mode=mode,
                    step=f"Downloading Content Studio {primary_export} export...",
                    pct=93,
                )
                exports_list: List[Dict[str, Any]] = []
                for _ in range(30):
                    r_exp = await client.get(
                        f"{base_url}/dubbing/jobs/{job_id}/export-status",
                        headers={"api-subscription-key": self.settings.sarvam_api_key},
                    )
                    if r_exp.status_code < 400:
                        exp_data = _extract_data(r_exp.json())
                        exports_list = exp_data.get("exports") or []
                        primary_ready = next(
                            (
                                e
                                for e in exports_list
                                if e.get("export_type") == primary_export
                                and e.get("status") == "completed"
                                and e.get("download_url")
                            ),
                            None,
                        )
                        if primary_ready:
                            break
                        if mode == "audio" and any(
                            e.get("export_type") == "audio_vocals"
                            and e.get("status") == "completed"
                            and e.get("download_url")
                            for e in exports_list
                        ):
                            break
                        if any(
                            e.get("export_type") == primary_export and e.get("status") == "failed"
                            for e in exports_list
                        ):
                            raise RuntimeError(f"Content Studio {primary_export} export failed.")
                    await asyncio.sleep(CONTENT_STUDIO_POLL_INTERVAL_SEC)

                saved_mp4: Optional[str] = None
                saved_wav: Optional[str] = None
                saved_srt: Optional[str] = None
                for e in exports_list:
                    if e.get("status") != "completed" or not e.get("download_url"):
                        continue
                    etype = e.get("export_type")
                    dl_url = str(e["download_url"])
                    r_dl = await _safe_get_export(
                        client,
                        dl_url,
                        base_url=base_url,
                        api_key=self.settings.sarvam_api_key,
                    )
                    if r_dl.status_code >= 400:
                        continue
                    if etype == "video" and not saved_mp4:
                        out_mp4.write_bytes(r_dl.content)
                        saved_mp4 = str(out_mp4)
                    elif etype == "audio" and not saved_wav:
                        out_wav.write_bytes(r_dl.content)
                        saved_wav = str(out_wav)
                    elif etype == "audio_vocals" and not saved_wav:
                        out_wav.write_bytes(r_dl.content)
                        saved_wav = str(out_wav)
                    elif etype == "srt" and not saved_srt:
                        out_srt.write_bytes(r_dl.content)
                        saved_srt = str(out_srt)

                # In Audio Only mode, remux the returned dubbed WAV onto the original video locally (0 credits)
                if mode == "audio" and saved_wav:
                    await self._set_cs_progress(
                        project_id,
                        status="processing",
                        mode=mode,
                        step="Remuxing dubbed audio onto video locally (-c:v copy)...",
                        pct=97,
                    )
                    await mux_video_with_audio(video_path, out_wav, out_mp4)
                    saved_mp4 = str(out_mp4)

                if not saved_mp4:
                    raise RuntimeError(
                        f"Content Studio finished, but no {primary_export} export URL was available yet."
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

        except LiveBudgetExceededError as exc:
            await self._set_cs_progress(
                project_id, status="error", mode=mode, step="Limit reached", pct=0, error=str(exc)
            )
        except Exception as exc:
            err_text = str(exc).strip() or type(exc).__name__
            await self._set_cs_progress(
                project_id, status="error", mode=mode, step="Failed", pct=0, error=err_text
            )
        finally:
            if temp_m4a is not None:
                try:
                    temp_m4a.unlink(missing_ok=True)
                except OSError:
                    pass
