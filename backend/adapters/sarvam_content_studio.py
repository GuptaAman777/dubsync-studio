"""Sarvam Content Studio — Dubbing REST API adapter (6th Sarvam product, opt-in benchmark).

Verified strictly against docs.sarvam.ai:
1. POST /dubbing/jobs  -> {job_id, upload_url} (keeps editor_flow=false so cost is NOT doubled!)
2. PUT  <upload_url>   -> raw media bytes (x-ms-blob-type: BlockBlob on Azure Blob URLs; no API key sent!)
3. POST /dubbing/jobs/{job_id}/start
4. GET  /dubbing/jobs/{job_id}/live-status   (progress signal only)
5. GET  /dubbing/jobs/{job_id}/export-status (source of truth for signed download_url outputs)
"""

from __future__ import annotations

import asyncio
import mimetypes
import shutil
from pathlib import Path
from typing import Any, Dict, Optional

import aiosqlite
import httpx

from backend.config import Settings, get_settings
from backend.core.cache import LiveBudgetExceededError, RequestCache

CONTENT_STUDIO_POLL_INTERVAL_SEC = 3.0
CONTENT_STUDIO_MAX_WAIT_SEC = 600.0


def map_lang_for_content_studio(lang_code: Optional[str], *, is_source: bool = False) -> str:
    """Map DubSync BCP-47 codes to Content Studio Dubbing API codes ('od-IN' -> 'or-IN', unknown -> 'auto')."""
    raw = (lang_code or "").strip()
    if is_source and (not raw or raw == "unknown"):
        return "auto"
    if raw == "od-IN":
        return "or-IN"
    return raw or ("auto" if is_source else "hi-IN")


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
        job_id: Optional[str] = None,
        error: Optional[str] = None,
    ) -> None:
        async with aiosqlite.connect(str(self.settings.db_path)) as db:
            if job_id is not None:
                await db.execute(
                    """
                    UPDATE projects
                    SET cs_job_id=?, cs_status=?, cs_progress_step=?, cs_progress_pct=?, cs_error_message=?
                    WHERE id=?
                    """,
                    (job_id, status, step, pct, error, project_id),
                )
            else:
                await db.execute(
                    """
                    UPDATE projects
                    SET cs_status=?, cs_progress_step=?, cs_progress_pct=?, cs_error_message=?
                    WHERE id=?
                    """,
                    (status, step, pct, error, project_id),
                )
            await db.commit()

    async def run_dub_job(
        self,
        project_id: str,
        *,
        voice_cloning: bool = True,
        num_speakers: int = 1,
    ) -> None:
        """Run opt-in Content Studio dubbing job for `project_id` and save local MP4/audio/SRT."""
        try:
            async with aiosqlite.connect(str(self.settings.db_path)) as db:
                db.row_factory = aiosqlite.Row
                cur = await db.execute("SELECT * FROM projects WHERE id = ?", (project_id,))
                row = await cur.fetchone()
            if not row:
                raise KeyError(f"Project not found: {project_id}")
            proj = dict(row)

            video_path = Path(proj["original_video_path"])
            if not video_path.exists():
                raise RuntimeError("Original video file is missing; please re-upload the clip.")

            src_lang = map_lang_for_content_studio(proj.get("source_language"), is_source=True)
            tgt_lang = map_lang_for_content_studio(proj.get("target_language"), is_source=False)

            out_mp4 = self.settings.exports_dir / f"{project_id}_cs_dubbed.mp4"
            out_wav = self.settings.exports_dir / f"{project_id}_cs_dubbed.wav"
            out_srt = self.settings.exports_dir / f"{project_id}_cs_dubbed.srt"
            out_mp4.parent.mkdir(parents=True, exist_ok=True)

            if self.settings.dry_run:
                await self._set_cs_progress(
                    project_id,
                    status="processing",
                    step="DRY RUN: Creating Content Studio job",
                    pct=25,
                    job_id=f"mock-cs-{project_id[:8]}",
                )
                await asyncio.sleep(0.4)
                await self._set_cs_progress(
                    project_id,
                    status="processing",
                    step="DRY RUN: Generating Content Studio dub",
                    pct=70,
                )
                await asyncio.sleep(0.4)
                src_demo_mp4 = Path(proj["exported_mp4_path"]) if proj.get("exported_mp4_path") else video_path
                shutil.copy2(src_demo_mp4 if src_demo_mp4.exists() else video_path, out_mp4)
                saved_wav: Optional[str] = None
                if proj.get("dubbed_wav_path") and Path(proj["dubbed_wav_path"]).exists():
                    shutil.copy2(proj["dubbed_wav_path"], out_wav)
                    saved_wav = str(out_wav)
                saved_srt: Optional[str] = None
                if proj.get("exported_srt_path") and Path(proj["exported_srt_path"]).exists():
                    shutil.copy2(proj["exported_srt_path"], out_srt)
                    saved_srt = str(out_srt)

                await self.cache.record_ledger(
                    product="content_studio", model="dubbing-api", cache_hit=False, is_mock=True
                )
                async with aiosqlite.connect(str(self.settings.db_path)) as db:
                    await db.execute(
                        """
                        UPDATE projects
                        SET cs_status='completed', cs_progress_step='Ready (DRY RUN)', cs_progress_pct=100,
                            cs_error_message=NULL, cs_video_path=?, cs_audio_path=?, cs_srt_path=?
                        WHERE id=?
                        """,
                        (str(out_mp4), saved_wav, saved_srt, project_id),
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
            create_payload: Dict[str, Any] = {
                "job_name": f"dubsync-{project_id[:10]}",
                "src_lang": src_lang,
                "target_langs": [tgt_lang],
                "export_options": ["video", "audio", "srt"],
                "voice_cloning": bool(voice_cloning),
                "num_speakers": max(1, min(10, int(num_speakers or 1))),
                "editor_flow": False,
            }

            await self._set_cs_progress(
                project_id,
                status="processing",
                step="Creating Content Studio job...",
                pct=10,
            )

            async with httpx.AsyncClient(timeout=httpx.Timeout(120.0)) as client:
                # Step 1: Create job
                r_create = await client.post(
                    f"{base_url}/dubbing/jobs", headers=auth_headers, json=create_payload
                )
                await self.cache.record_ledger(
                    product="content_studio", model="dubbing-api", cache_hit=False, is_mock=False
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
                await self._set_cs_progress(
                    project_id,
                    status="processing",
                    step="Uploading video to Content Studio...",
                    pct=20,
                    job_id=job_id,
                )
                mime = mimetypes.guess_type(video_path.name)[0] or "video/mp4"
                put_headers = {"Content-Type": mime}
                if "blob.core.windows.net" in upload_url:
                    put_headers["x-ms-blob-type"] = "BlockBlob"
                video_bytes = video_path.read_bytes()
                r_put = await client.put(upload_url, headers=put_headers, content=video_bytes)
                if r_put.status_code >= 400:
                    raise RuntimeError(
                        f"Content Studio media upload failed (HTTP {r_put.status_code}): {r_put.text[:300]}"
                    )

                # Step 3: Start job
                await self._set_cs_progress(
                    project_id,
                    status="processing",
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
                            step=label,
                            pct=max(30, min(92, pct)),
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
                await self._set_cs_progress(
                    project_id,
                    status="processing",
                    step="Downloading Content Studio exports...",
                    pct=95,
                )
                exports_list = []
                for _ in range(30):
                    r_exp = await client.get(
                        f"{base_url}/dubbing/jobs/{job_id}/export-status",
                        headers={"api-subscription-key": self.settings.sarvam_api_key},
                    )
                    if r_exp.status_code < 400:
                        exp_data = _extract_data(r_exp.json())
                        exports_list = exp_data.get("exports") or []
                        vid_exp = next(
                            (e for e in exports_list if e.get("export_type") == "video" and e.get("status") == "completed" and e.get("download_url")),
                            None,
                        )
                        if vid_exp:
                            break
                        if any(e.get("export_type") == "video" and e.get("status") == "failed" for e in exports_list):
                            raise RuntimeError("Content Studio video export failed.")
                    await asyncio.sleep(CONTENT_STUDIO_POLL_INTERVAL_SEC)

                saved_mp4: Optional[str] = None
                saved_wav: Optional[str] = None
                saved_srt: Optional[str] = None
                for e in exports_list:
                    if e.get("status") != "completed" or not e.get("download_url"):
                        continue
                    etype = e.get("export_type")
                    dl_url = str(e["download_url"])
                    dl_headers = (
                        {"api-subscription-key": self.settings.sarvam_api_key}
                        if dl_url.startswith(base_url)
                        else {}
                    )
                    r_dl = await client.get(dl_url, headers=dl_headers, follow_redirects=True)
                    if r_dl.status_code >= 400:
                        continue
                    if etype == "video" and not saved_mp4:
                        out_mp4.write_bytes(r_dl.content)
                        saved_mp4 = str(out_mp4)
                    elif etype == "audio" and not saved_wav:
                        out_wav.write_bytes(r_dl.content)
                        saved_wav = str(out_wav)
                    elif etype == "srt" and not saved_srt:
                        out_srt.write_bytes(r_dl.content)
                        saved_srt = str(out_srt)

                if not saved_mp4:
                    raise RuntimeError("Content Studio finished, but no video export URL was available yet.")

                async with aiosqlite.connect(str(self.settings.db_path)) as db:
                    await db.execute(
                        """
                        UPDATE projects
                        SET cs_status='completed', cs_progress_step='Ready', cs_progress_pct=100,
                            cs_error_message=NULL, cs_video_path=?, cs_audio_path=?, cs_srt_path=?
                        WHERE id=?
                        """,
                        (saved_mp4, saved_wav, saved_srt, project_id),
                    )
                    await db.commit()

        except LiveBudgetExceededError as exc:
            await self._set_cs_progress(project_id, status="error", step="Limit reached", pct=0, error=str(exc))
        except Exception as exc:
            err_text = str(exc).strip() or type(exc).__name__
            await self._set_cs_progress(project_id, status="error", step="Failed", pct=0, error=err_text)
