"""End-to-end async video dubbing orchestrator with live SQLite progress tracking."""

from __future__ import annotations

import asyncio
import json
import logging
import time
import uuid
import wave
from pathlib import Path
from typing import Any, Dict, List, Literal, Optional

import aiosqlite

from backend.config import (
    DEFAULT_SPEAKER_BY_LANG,
    Settings,
    get_settings,
    is_v3_only_speaker,
    resolve_tts_model_for_speaker,
    supports_emotion_tags,
)
from backend.core.cache import LiveBudgetExceededError, RequestCache
from backend.core.media_engine import (
    _read_wav_mono_float32_any,
    build_master_dubbed_wav,
    export_srt,
    extract_audio_tracks,
    mux_video_with_audio,
)
from backend.core.segment_pipeline import SegmentPipeline
from backend.db.database import open_db


logger = logging.getLogger("dubsync.runner")
_REBUILD_LOCKS: Dict[str, asyncio.Lock] = {}


def release_rebuild_lock(project_id: str) -> None:
    """Drop an idle per-project rebuild lock when its project is deleted."""
    lock = _REBUILD_LOCKS.get(project_id)
    if lock is not None and not lock.locked():
        _REBUILD_LOCKS.pop(project_id, None)


class ProjectDeletedError(RuntimeError):
    """Raised internally to abort a background dub job cleanly if its project was deleted."""


def _measure_wav_ms(wav_path: Path, fallback_ms: int = 0) -> int:
    try:
        mono, sr = _read_wav_mono_float32_any(wav_path)
        if sr > 0 and mono.size > 0:
            return int(round(mono.size * 1000.0 / sr))
    except Exception:
        pass
    try:
        with wave.open(str(wav_path), "rb") as wf:
            sr = wf.getframerate()
            if sr > 0:
                return int(round(wf.getnframes() * 1000.0 / sr))
    except Exception:
        pass
    return int(fallback_ms or 0)


def _compute_slot_ms(
    ordered_segs: List[Dict[str, Any]],
    idx: int,
    video_duration_ms: int,
    effective_start_ms: Optional[int] = None,
) -> int:
    cur = ordered_segs[idx]
    orig_start = max(0, int(cur["start_ms"]))
    orig_end = max(orig_start + 200, int(cur.get("end_ms") or (orig_start + 1000)))
    start_ms = max(orig_start, int(effective_start_ms)) if effective_start_ms is not None else orig_start
    cur_spk = cur.get("source_speaker_label") or "__solo__"

    # Hard ceiling: next turn from the SAME speaker (equals next segment when solo).
    # Soft ceiling: next non-overlapping turn from any other speaker (+150 ms breath allowance).
    next_same_start: Optional[int] = None
    next_seq_start: Optional[int] = None
    for j in range(idx + 1, len(ordered_segs)):
        nxt = ordered_segs[j]
        nxt_start = int(nxt["start_ms"])
        nxt_spk = nxt.get("source_speaker_label") or "__solo__"
        if next_same_start is None and nxt_spk == cur_spk:
            next_same_start = nxt_start
        if next_seq_start is None and nxt_start >= orig_end - 80:
            next_seq_start = nxt_start
        if next_same_start is not None and next_seq_start is not None:
            break

    ceilings: List[int] = []
    if next_same_start is not None:
        ceilings.append(next_same_start - 50)
    if next_seq_start is not None:
        ceilings.append(next_seq_start + 150)
    if video_duration_ms > 0:
        ceilings.append(video_duration_ms - 30)

    if ceilings:
        return max(400, min(ceilings) - start_ms)
    return max(400, orig_end - start_ms)


class JobRunner:
    def __init__(self, cache: RequestCache, settings: Optional[Settings] = None) -> None:
        self.settings = settings or get_settings()
        self.cache = cache
        self.pipeline = SegmentPipeline(cache, self.settings)

    async def claim_dub_slot(self, project_id: str) -> bool:
        """Atomically transition status to 'processing' so double-clicks cannot spawn duplicate jobs."""
        async with open_db(self.settings.db_path) as db:
            cur = await db.execute(
                """
                UPDATE projects
                SET status='processing', progress_step='Starting pipeline', progress_pct=5, error_message=NULL
                WHERE id=? AND COALESCE(status, '') != 'processing'
                """,
                (project_id,),
            )
            await db.commit()
            return int(cur.rowcount or 0) == 1

    async def _set_progress(
        self,
        project_id: str,
        status: str,
        step: str,
        pct: int,
        error: Optional[str] = None,
    ) -> None:
        async with open_db(self.settings.db_path) as db:
            await db.execute(
                "UPDATE projects SET status=?, progress_step=?, progress_pct=?, error_message=? WHERE id=?",
                (status, step, pct, error, project_id),
            )
            await db.commit()

    async def _ensure_project_exists(self, project_id: str) -> None:
        async with open_db(self.settings.db_path) as db:
            cur = await db.execute("SELECT 1 FROM projects WHERE id = ?", (project_id,))
            if await cur.fetchone() is None:
                raise ProjectDeletedError(f"Project {project_id} was deleted; stopping background job.")

    async def _get_project(self, project_id: str) -> Dict[str, Any]:
        async with open_db(self.settings.db_path) as db:
            db.row_factory = aiosqlite.Row
            cur = await db.execute("SELECT * FROM projects WHERE id = ?", (project_id,))
            row = await cur.fetchone()
        if not row:
            raise KeyError(f"Project not found: {project_id}")
        return dict(row)

    async def _get_segments(self, project_id: str) -> List[Dict[str, Any]]:
        async with open_db(self.settings.db_path) as db:
            db.row_factory = aiosqlite.Row
            cur = await db.execute(
                "SELECT * FROM segments WHERE project_id = ? ORDER BY order_index ASC",
                (project_id,),
            )
            rows = await cur.fetchall()
        out: List[Dict[str, Any]] = []
        for r in rows:
            d = dict(r)
            d["prosody"] = json.loads(d.pop("prosody_json") or "{}")
            d["pro_params"] = json.loads(d.pop("pro_params_json") or "{}")
            d["qa_metrics"] = json.loads(d.pop("qa_metrics_json") or "{}")
            d["baseline_qa_metrics"] = json.loads(d.pop("baseline_qa_metrics_json") or "{}")
            d["prism_scores"] = json.loads(d.pop("prism_scores_json", "{}") or "{}")
            d["timing_overflow_warning"] = bool(d["timing_overflow_warning"])
            out.append(d)
        return out

    async def _build_speaker_preview_clips(
        self,
        project_id: str,
        segments: List[Dict[str, Any]],
        source_audio_path: Path,
        out_dir: Path,
    ) -> List[Dict[str, Any]]:
        """Slice one 3-5s WAV preview clip per detected source speaker label (0 credits)."""
        from backend.core.media_engine import _run_proc

        grouped: Dict[str, List[Dict[str, Any]]] = {}
        order: List[str] = []
        for s in segments:
            lbl = str(s.get("source_speaker_label") or "speaker_0")
            if lbl not in grouped:
                grouped[lbl] = []
                order.append(lbl)
            grouped[lbl].append(s)

        out_dir.mkdir(parents=True, exist_ok=True)
        detected: List[Dict[str, Any]] = []
        for lbl in order:
            segs = grouped[lbl]
            best = max(segs, key=lambda x: max(0, int(x["end_ms"]) - int(x["start_ms"])))
            start_ms = max(0, int(best["start_ms"]))
            seg_dur_ms = max(500, int(best["end_ms"]) - start_ms)
            clip_dur_sec = min(5.0, max(1.0, seg_dur_ms / 1000.0))
            preview_path = out_dir / f"{project_id}_spk_{lbl}.wav"
            try:
                rc, _, err = await _run_proc(
                    "ffmpeg", "-y",
                    "-ss", f"{start_ms / 1000.0:.3f}",
                    "-t", f"{clip_dur_sec:.3f}",
                    "-i", str(source_audio_path),
                    "-vn", "-ac", "1", "-ar", "24000", "-acodec", "pcm_s16le",
                    str(preview_path),
                    timeout_sec=30.0,
                )
                if rc != 0:
                    logger.warning("Failed slicing preview clip for %s: %s", lbl, err[-160:])
            except Exception as exc:
                logger.warning("Preview clip error for %s: %s", lbl, exc)

            idx_num = lbl.split("_")[-1]
            display_num = int(idx_num) + 1 if idx_num.isdigit() else (len(detected) + 1)
            detected.append(
                {
                    "label": lbl,
                    "display_name": f"Speaker {display_num}",
                    "segment_count": len(segs),
                    "total_duration_ms": sum(max(0, int(x["end_ms"]) - int(x["start_ms"])) for x in segs),
                    "sample_text": str(best.get("source_text") or ""),
                    "preview_url": f"/api/projects/{project_id}/speakers/{lbl}/preview" if preview_path.is_file() else None,
                }
            )
        return detected

    async def run_auto_dub(
        self,
        project_id: str,
        *,
        target_language: Optional[str] = None,
        localization_style: Optional[str] = None,
        default_speaker_id: Optional[str] = None,
        default_tts_model: Optional[str] = None,
        source_language: Optional[str] = None,
        num_speakers: Optional[int] = None,
        preserve_background_stems: Optional[bool] = None,
    ) -> None:
        """Execute dubbing pipeline.

        - `num_speakers == 1`: single-shot flow unchanged (Steps 1-6).
        - `num_speakers > 1` (Phase A): extract -> diarized Batch STT + prosody ->
          slice per-speaker preview clips -> pause at `status="awaiting_voices"`.
        """
        current_step = "Starting pipeline"
        phase_b_started = False
        try:
            proj = await self._get_project(project_id)
            tgt_lang = target_language or proj["target_language"]
            style = localization_style or proj["localization_style"]
            speaker = (
                default_speaker_id
                or proj["default_speaker_id"]
                or DEFAULT_SPEAKER_BY_LANG.get(tgt_lang, "rehan_hi_social")
            )
            tts_model = resolve_tts_model_for_speaker(
                speaker,
                target="beta",
                model_override=default_tts_model or proj.get("default_tts_model") or None,
                beta_model=self.settings.sarvam_tts_beta_model,
                baseline_model=self.settings.sarvam_tts_baseline_model,
                enabled_models=self.settings.enabled_tts_models_list,
            )
            src_lang = source_language or proj["source_language"] or "unknown"
            safe_num_speakers = max(1, min(4, int(num_speakers if num_speakers is not None else (proj.get("num_speakers") or 1))))

            async with open_db(self.settings.db_path) as db:
                await db.execute(
                    "UPDATE projects SET target_language=?, localization_style=?, default_speaker_id=?, default_tts_model=?, source_language=?, num_speakers=? WHERE id=?",
                    (tgt_lang, style, speaker, tts_model, src_lang, safe_num_speakers, project_id),
                )
                await db.commit()

            # Step 1: Extract audio tracks
            current_step = "Extracting Audio (FFmpeg)"
            await self._set_progress(project_id, "processing", current_step, 12)
            video_path = Path(proj["original_video_path"])
            stt_wav = self.settings.uploads_dir / f"{project_id}_stt_16k.wav"
            orig_wav = self.settings.uploads_dir / f"{project_id}_original.wav"
            await extract_audio_tracks(
                video_path,
                stt_wav,
                orig_wav,
                original_sample_rate=int(proj.get("audio_sample_rate") or 44100),
            )
            async with open_db(self.settings.db_path) as db:
                await db.execute(
                    "UPDATE projects SET stt_wav_path=?, original_wav_path=? WHERE id=?",
                    (str(stt_wav), str(orig_wav), project_id),
                )
                await db.commit()

            # Step 1b: Optional AI background stem separation inside the processing window
            # (0 credits; cached once per project and feeds clean vocals.wav into STT/Prosody!)
            try:
                prev_mix_qa = json.loads(proj.get("mix_qa_json") or "{}")
            except (TypeError, ValueError):
                prev_mix_qa = {}
            from backend.core.stem_separator import (
                is_stem_separator_available,
                resolve_active_stem_device,
                separate_voice_and_bed,
            )

            stem_sep_available = is_stem_separator_available()
            stems_dir = self.settings.uploads_dir / f"{project_id}_stems"
            cached_vocals = stems_dir / "vocals.wav"
            cached_bg = stems_dir / "background.wav"
            has_cached_stems = (
                cached_vocals.is_file()
                and cached_vocals.stat().st_size > 44
                and cached_bg.is_file()
                and cached_bg.stat().st_size > 44
            )
            if preserve_background_stems is not None:
                want_stems = bool(preserve_background_stems)
            elif "preserve_background_stems" in prev_mix_qa:
                want_stems = bool(prev_mix_qa["preserve_background_stems"]) and (
                    stem_sep_available or has_cached_stems
                )
            else:
                want_stems = (not self.settings.dry_run) and stem_sep_available

            if (
                preserve_background_stems is not None
                or "preserve_background_stems" not in prev_mix_qa
                or bool(prev_mix_qa.get("preserve_background_stems")) != want_stems
            ):
                had_stem_pref = "preserve_background_stems" in prev_mix_qa
                prev_mix_qa["preserve_background_stems"] = want_stems
                raw_duck = proj.get("original_duck_volume")
                cur_duck = float(raw_duck) if raw_duck is not None else 0.0
                is_legacy_default = (not had_stem_pref) and abs(cur_duck - 0.08) < 1e-4
                next_duck = (
                    (0.5 if cur_duck <= 0.001 or is_legacy_default else cur_duck)
                    if want_stems
                    else 0.0
                )
                async with open_db(self.settings.db_path) as db:
                    await db.execute(
                        "UPDATE projects SET mix_qa_json=?, original_duck_volume=? WHERE id=?",
                        (json.dumps(prev_mix_qa, ensure_ascii=False), next_duck, project_id),
                    )
                    await db.commit()
                proj["mix_qa_json"] = json.dumps(prev_mix_qa, ensure_ascii=False)
                proj["original_duck_volume"] = next_duck

            await self._ensure_project_exists(project_id)
            if want_stems and not has_cached_stems and stem_sep_available:
                stem_dev = resolve_active_stem_device(self.settings.effective_stem_device)
                current_step = f"Separating Background Stems (MDX-Net · {stem_dev.upper()})"
                await self._set_progress(project_id, "processing", current_step, 22)
                try:
                    await asyncio.to_thread(
                        separate_voice_and_bed,
                        orig_wav,
                        stems_dir,
                        self.settings.effective_stem_device,
                    )
                except Exception as exc:
                    logger.warning(
                        "Inline stem separation failed for %s (%s); continuing without stems.",
                        project_id,
                        exc,
                    )

            # Step 2 + Step 3: Transcribe (Saaras) + Prosody DSP
            # Prefer clean AI-separated vocals.wav when already cached for this project
            stt_source_wav = stt_wav
            if cached_vocals.is_file() and cached_vocals.stat().st_size > 44:
                vocals_16k = self.settings.uploads_dir / f"{project_id}_stems" / "vocals_16k.wav"
                try:
                    from backend.core.media_engine import _run_proc

                    rc_v, _, _ = await _run_proc(
                        "ffmpeg", "-y", "-i", str(cached_vocals),
                        "-vn", "-ac", "1", "-ar", "16000", "-acodec", "pcm_s16le",
                        str(vocals_16k),
                    )
                    if rc_v == 0 and vocals_16k.is_file():
                        stt_source_wav = vocals_16k
                        logger.info("Feeding cached AI vocals stem into STT & Prosody DSP for %s", project_id)
                except Exception as exc:
                    logger.warning("Could not resample vocals.wav for STT (%s); using original mix.", exc)

            await self._ensure_project_exists(project_id)
            use_diarization = safe_num_speakers > 1
            stt_base = (
                f"Transcribing & Diarizing ({self.settings.sarvam_stt_model})"
                if use_diarization
                else f"Transcribing ({self.settings.sarvam_stt_model})"
            )
            current_step = stt_base
            await self._set_progress(project_id, "processing", current_step, 30)

            async def _on_stt_progress(done: int, total: int) -> None:
                nonlocal current_step
                if total <= 0:
                    return
                sub_pct = int(round((done / total) * 100))
                overall = 30 + int(round((done / total) * 14))
                current_step = f"{stt_base} — {done}/{total} ({sub_pct}%)"
                await self._set_progress(project_id, "processing", current_step, overall)

            detected_lang, enriched = await self.pipeline.transcribe_and_analyze(
                stt_source_wav,
                source_language=src_lang,
                on_progress=_on_stt_progress,
                with_diarization=use_diarization,
                num_speakers=safe_num_speakers if use_diarization else None,
            )
            await self._set_progress(project_id, "processing", "Scoring Prosody (DSP)", 46)
            if not enriched:
                raise RuntimeError("No speech detected in the uploaded video audio.")

            for idx, seg in enumerate(enriched):
                seg["id"] = f"{project_id}_seg_{idx:03d}"
                if use_diarization:
                    seg.setdefault("source_speaker_label", "speaker_0")
                    seg["speaker_id"] = speaker
                    seg["tts_model"] = tts_model

            if use_diarization:
                preview_src = cached_vocals if (cached_vocals.is_file() and cached_vocals.stat().st_size > 44) else orig_wav
                detected_speakers = await self._build_speaker_preview_clips(
                    project_id, enriched, preview_src, self.settings.uploads_dir
                )
                try:
                    prev_meta = json.loads(proj.get("speaker_map_json") or "{}")
                except (TypeError, ValueError):
                    prev_meta = {}
                speaker_meta = {
                    "detected": detected_speakers,
                    "assignments": prev_meta.get("assignments") or {},
                }
                async with open_db(self.settings.db_path) as db:
                    await db.execute("DELETE FROM segments WHERE project_id = ?", (project_id,))
                    for s in enriched:
                        await db.execute(
                            """
                            INSERT INTO segments (
                                id, project_id, order_index, start_ms, end_ms,
                                source_text, dub_text, prosody_json, emotion_label,
                                speaker_id, source_speaker_label, tts_model, pro_params_json,
                                qa_metrics_json, speed_factor_applied, timing_overflow_warning
                            ) VALUES (?, ?, ?, ?, ?, ?, '', ?, 'neutral', ?, ?, ?, '{}', '{}', 1.0, 0)
                            """,
                            (
                                s["id"],
                                project_id,
                                s["order_index"],
                                s["start_ms"],
                                s["end_ms"],
                                s["source_text"],
                                json.dumps(s.get("prosody") or {}, ensure_ascii=False),
                                speaker,
                                str(s.get("source_speaker_label") or "speaker_0"),
                                tts_model,
                            ),
                        )
                    await db.execute(
                        """
                        UPDATE projects
                        SET source_language=?, speaker_map_json=?, status='awaiting_voices',
                            progress_step='Awaiting Voice Assignment', progress_pct=48, error_message=NULL
                        WHERE id=?
                        """,
                        (
                            detected_lang if detected_lang and detected_lang != "unknown" else src_lang,
                            json.dumps(speaker_meta, ensure_ascii=False),
                            project_id,
                        ),
                    )
                    await db.commit()
                return

            phase_b_started = True
            await self._run_phase_b_from_enriched(
                project_id=project_id,
                proj=proj,
                enriched=enriched,
                detected_lang=detected_lang,
                tgt_lang=tgt_lang,
                style=style,
                default_speaker=speaker,
                default_tts_model=tts_model,
                preserve_segment_voices=False,
            )
        except (asyncio.CancelledError, ProjectDeletedError):
            logger.info("Auto-dub job for project %s cancelled/aborted.", project_id)
            raise
        except Exception as exc:
            if not phase_b_started:
                err_text = str(exc).strip() or type(exc).__name__
                await self._set_progress(project_id, "error", "Failed", 0, error=f"[{current_step}] {err_text}")
            raise

    async def run_phase_b_dub(self, project_id: str) -> None:
        """Phase B for multi-speaker projects: translate -> emotion -> localize -> TTS -> autofit -> mux."""
        current_step = "Preparing multi-speaker dub"
        phase_b_started = False
        try:
            proj = await self._get_project(project_id)
            segs = await self._get_segments(project_id)
            if not segs:
                raise RuntimeError("No transcribed segments found for this project.")
            phase_b_started = True
            await self._run_phase_b_from_enriched(
                project_id=project_id,
                proj=proj,
                enriched=segs,
                detected_lang=proj.get("source_language") or "unknown",
                tgt_lang=proj["target_language"],
                style=proj["localization_style"],
                default_speaker=proj["default_speaker_id"] or DEFAULT_SPEAKER_BY_LANG.get(proj["target_language"], "rehan_hi_social"),
                default_tts_model=proj.get("default_tts_model") or "bulbul:v4-pro",
                preserve_segment_voices=True,
            )
        except (asyncio.CancelledError, ProjectDeletedError):
            logger.info("Phase-B dub job for project %s cancelled/aborted.", project_id)
            raise
        except Exception as exc:
            if not phase_b_started:
                err_text = str(exc).strip() or type(exc).__name__
                await self._set_progress(project_id, "error", "Failed", 0, error=f"[{current_step}] {err_text}")
            raise

    async def _run_phase_b_from_enriched(
        self,
        *,
        project_id: str,
        proj: Dict[str, Any],
        enriched: List[Dict[str, Any]],
        detected_lang: str,
        tgt_lang: str,
        style: str,
        default_speaker: str,
        default_tts_model: str,
        preserve_segment_voices: bool,
    ) -> None:
        """Shared Phase B steps (4a translate -> 4b emotion -> 4c LLM -> 5 TTS -> 5b autofit -> 6 mux)."""
        current_step = "Translating"
        try:
            speaker = default_speaker
            tts_model = default_tts_model

            # Step 4a: Dedicated translation pass (Mayura / Sarvam Translate) when enabled
            await self._ensure_project_exists(project_id)
            trans_model = self.settings.sarvam_translate_model
            translated_drafts: Dict[str, str] = {}
            used_translate_model = ""
            if trans_model != "sarvam-105b":
                current_step = f"Translating ({trans_model})"
                await self._set_progress(project_id, "processing", current_step, 52)
                trans_res = await self.pipeline.translate_segments(
                    enriched,
                    source_language=detected_lang,
                    target_language=tgt_lang,
                    localization_style=style,
                    speaker_id=speaker,
                )
                translated_drafts = trans_res.get("translations") or {}
                if translated_drafts and not trans_res.get("skipped"):
                    used_translate_model = str(trans_res.get("model") or trans_model)

            # Step 4b: Calibrated emotion & sound-cue classification (Sarvam Prism or zero-credit Local DSP)
            await self._ensure_project_exists(project_id)
            prism_scores_by_id: Dict[str, Dict[str, Any]] = {}
            if self.settings.sarvam_emotion_engine in ("sarvam-prism", "local_dsp"):
                label = (
                    "Scoring Emotions (Local DSP · 0 credits)"
                    if self.settings.sarvam_emotion_engine == "local_dsp"
                    else f"Scoring Emotions ({self.settings.sarvam_prism_model})"
                )
                current_step = label
                await self._set_progress(project_id, "processing", label, 58)

                async def _on_prism_progress(done: int, total: int) -> None:
                    nonlocal current_step
                    if total <= 0:
                        return
                    sub_pct = int(round((done / total) * 100))
                    overall = 58 + int(round((done / total) * 5))
                    current_step = f"{label} — {done}/{total} ({sub_pct}%)"
                    await self._set_progress(project_id, "processing", current_step, overall)

                prism_res = await self.pipeline.classify_emotions(
                    enriched,
                    translated_by_id=translated_drafts or None,
                    on_progress=_on_prism_progress,
                )
                if not prism_res.get("fallback"):
                    prism_scores_by_id = prism_res.get("scores_by_id") or {}

            # Step 4c: Batched duration-aware polish & cultural adaptation (Sarvam 105B)
            await self._ensure_project_exists(project_id)
            current_step = f"Localizing ({self.settings.sarvam_llm_model})"
            await self._set_progress(project_id, "processing", current_step, 64)
            localized_map = await self.pipeline.localize_segments(
                enriched,
                target_language=tgt_lang,
                localization_style=style,
                default_speaker_id=speaker,
                source_language=detected_lang,
                tts_model=tts_model,
                translated_drafts=translated_drafts or None,
                skip_emotion_selection=bool(prism_scores_by_id),
            )

            prepared: List[Dict[str, Any]] = []
            for seg in enriched:
                loc = localized_map.get(seg["id"], {})
                pro_p = dict(loc.get("pro_params") or {})
                prism_s = prism_scores_by_id.get(seg["id"]) or {}
                seg_speaker = (
                    str(seg.get("speaker_id") or speaker)
                    if preserve_segment_voices
                    else speaker
                )
                seg_model = (
                    str(seg.get("tts_model") or tts_model)
                    if preserve_segment_voices
                    else tts_model
                )
                seg_use_tags = supports_emotion_tags(seg_model)
                emo_label = loc.get("emotion_label") or "neutral"
                emo_conf: Optional[float] = None
                pro_p["speech_sample_rate"] = (
                    24000
                    if (seg_use_tags and self.settings.enable_pro_streaming)
                    else (48000 if int(proj.get("audio_sample_rate") or 44100) >= 48000 else 44100)
                )
                if prism_s:
                    emo_conf = prism_s.get("emotion_confidence")
                    emo_choice = prism_s.get("emotion_choice") or "none"
                    emo_label = prism_s.get("emotion_tag") or ("neutral" if emo_choice == "none" else emo_choice)
                    pro_p["pace"] = prism_s.get("suggested_pace", pro_p.get("pace", 1.0))
                    pro_p["loudness"] = prism_s.get("suggested_loudness", pro_p.get("loudness", 1.0))
                    if seg_use_tags:
                        pro_p["emotion_tag"] = prism_s.get("emotion_tag")
                        pro_p["sound_tags"] = prism_s.get("sound_tags") or []
                if not seg_use_tags:
                    pro_p["emotion_tag"] = None
                    pro_p["sound_tags"] = []
                draft_txt = translated_drafts.get(seg["id"], "")
                prepared.append(
                    {
                        "id": seg["id"],
                        "project_id": project_id,
                        "order_index": seg["order_index"],
                        "start_ms": seg["start_ms"],
                        "end_ms": seg["end_ms"],
                        "source_text": seg["source_text"],
                        "dub_text": loc.get("dub_text") or draft_txt or seg["source_text"],
                        "translated_draft_text": draft_txt,
                        "translate_model": used_translate_model,
                        "prosody": seg.get("prosody") or {},
                        "emotion_label": emo_label,
                        "emotion_confidence": emo_conf,
                        "prism_scores": prism_s,
                        # Preserve per-segment assigned voice/model in multi-speaker mode
                        "speaker_id": seg_speaker,
                        "source_speaker_label": seg.get("source_speaker_label"),
                        "tts_model": seg_model,
                        "pro_params": pro_p,
                    }
                )

            # Step 5: Cached Expressive TTS
            await self._ensure_project_exists(project_id)
            unique_seg_models = sorted({str(s.get("tts_model") or tts_model) for s in prepared})
            tts_base = f"Dubbing ({unique_seg_models[0]})" if len(unique_seg_models) == 1 else "Dubbing (Mixed models)"
            current_step = tts_base
            await self._set_progress(project_id, "processing", current_step, 76)

            async def _on_tts_progress(done: int, total: int) -> None:
                nonlocal current_step
                if total <= 0:
                    return
                sub_pct = int(round((done / total) * 100))
                overall = 76 + int(round((done / total) * 13))
                current_step = f"{tts_base} — {done}/{total} ({sub_pct}%)"
                await self._set_progress(project_id, "processing", current_step, overall)

            synth_results = await self.pipeline.synthesize_batch(
                prepared, target_language=tgt_lang, on_progress=_on_tts_progress
            )
            synth_by_id = {sid: (ck, wp, qa) for sid, ck, wp, qa in synth_results}

            # Step 5b: Closed-loop AI self-trim + native Bulbul `pace` auto-fit (0 FFmpeg filters!)
            video_dur_ms = int(proj.get("duration_ms") or 0)

            async def _set_autofit_step(label: str, pct: int) -> None:
                nonlocal current_step
                current_step = label
                await self._set_progress(project_id, "processing", label, pct)

            await self._ensure_project_exists(project_id)
            fit_state = await self._autofit_overflow_segments(
                project_id=project_id,
                prepared=prepared,
                synth_by_id=synth_by_id,
                video_duration_ms=video_dur_ms,
                target_language=tgt_lang,
                source_language=detected_lang,
                localization_style=style,
                tts_model=tts_model,
                set_step=_set_autofit_step,
            )

            # Persist segments before final timeline alignment
            await self._ensure_project_exists(project_id)
            async with open_db(self.settings.db_path) as db:
                await db.execute("DELETE FROM segments WHERE project_id = ?", (project_id,))
                for s in prepared:
                    ck, wp, qa = synth_by_id[s["id"]]
                    s["beta_cache_key"] = ck
                    s["audio_path"] = str(wp)
                    s["qa_metrics"] = qa
                    resolved_model = qa.get("model") or s.get("tts_model") or tts_model
                    await db.execute(
                        """
                        INSERT INTO segments (
                            id, project_id, order_index, start_ms, end_ms,
                            source_text, dub_text, prosody_json, emotion_label,
                            emotion_confidence, prism_scores_json, translated_draft_text, translate_model,
                            speaker_id, source_speaker_label, tts_model, pro_params_json, beta_cache_key,
                            qa_metrics_json, speed_factor_applied, timing_overflow_warning
                        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1.0, 0)
                        """,
                        (
                            s["id"],
                            project_id,
                            s["order_index"],
                            s["start_ms"],
                            s["end_ms"],
                            s["source_text"],
                            s["dub_text"],
                            json.dumps(s["prosody"], ensure_ascii=False),
                            s["emotion_label"],
                            s.get("emotion_confidence"),
                            json.dumps(s.get("prism_scores") or {}, ensure_ascii=False),
                            s.get("translated_draft_text") or "",
                            s.get("translate_model") or "",
                            s["speaker_id"],
                            s.get("source_speaker_label"),
                            resolved_model,
                            json.dumps(s["pro_params"], ensure_ascii=False),
                            ck,
                            json.dumps(qa, ensure_ascii=False),
                        ),
                    )
                if detected_lang and detected_lang != "unknown":
                    await db.execute(
                        "UPDATE projects SET source_language=? WHERE id=?",
                        (detected_lang, project_id),
                    )
                await db.commit()

            # Step 6: Align, mix, mux, and export SRT (preserve prior stem opt-in if enabled)
            await self._ensure_project_exists(project_id)
            try:
                prev_mix_qa = json.loads(proj.get("mix_qa_json") or "{}")
            except Exception:
                prev_mix_qa = {}
            keep_stems = bool(prev_mix_qa.get("preserve_background_stems"))
            raw_prev_duck = proj.get("original_duck_volume")
            prev_duck = (0.5 if raw_prev_duck is None else float(raw_prev_duck)) if keep_stems else 0.0
            current_step = "Muxing Video (FFmpeg)"
            await self._set_progress(project_id, "processing", current_step, 94)
            await self.rebuild_and_export(
                project_id,
                original_duck_volume=prev_duck,
                srt_mode="dub",
                eq_match_strength=0.0,
                vocal_suppress_bed=False,
                dynamic_ducking=keep_stems,
                preserve_background_stems=keep_stems,
                advanced_filters=False,
                fit_state=fit_state,
            )
            await self._set_progress(project_id, "completed", "Ready", 100)

        except (asyncio.CancelledError, ProjectDeletedError):
            logger.info("Phase-B processing for project %s cancelled/aborted.", project_id)
            raise
        except Exception as exc:
            err_text = str(exc).strip() or type(exc).__name__
            await self._set_progress(project_id, "error", "Failed", 0, error=f"[{current_step}] {err_text}")
            raise

    async def _autofit_overflow_segments(
        self,
        *,
        project_id: str,
        prepared: List[Dict[str, Any]],
        synth_by_id: Dict[str, Any],
        video_duration_ms: int,
        target_language: str,
        source_language: str = "unknown",
        localization_style: str,
        tts_model: str,
        set_step: Any,
    ) -> str:
        """
        Keep 100% pure raw Bulbul voice (0 FFmpeg filters) while staying synced to the video:
        1. Measure every Pass-1 WAV against its true slot (`next.start_ms - cur.start_ms - 50`).
        2. Build speaker/model/language pace cohort and decide pace eligibility independently.
        3. Ask sarvam-105B (in bounded batches) to trim only rewrite-eligible overflowing lines.
        4. Re-synthesize candidates with native Bulbul `pace` (capped at 1.20 / 1.25 for new increases)
           and accept a replacement ONLY when it is valid, non-silent, and strictly better.
        Returns persisted fit_state string.
        """
        if not prepared:
            return "not_run"

        import math
        import statistics
        import wave
        from collections import Counter, defaultdict

        overflow_items: List[Dict[str, Any]] = []
        slot_by_id: Dict[str, int] = {}
        own_slot_by_id: Dict[str, int] = {}
        intrinsic_fill_by_id: Dict[str, float] = {}
        wav_ms_by_id: Dict[str, int] = {}
        rates: Dict[tuple[str, str, str], List[float]] = defaultdict(list)
        pace_ids: set[str] = set()
        relax_ids: set[str] = set()

        def cohort(s: Dict[str, Any]) -> Optional[tuple[str, str, str]]:
            params = s.get("pro_params") or {}
            speaker = s.get("speaker") or params.get("speaker") or s.get("speaker_id")
            seg_model = str(s.get("tts_model") or tts_model)
            return (seg_model, target_language, str(speaker)) if speaker else None

        def pace_of(s: Dict[str, Any]) -> float:
            return float((s.get("pro_params") or {}).get("pace") or 1.0)

        # Sort identically to media_engine so slot budgets match actual placement order
        ordered = sorted(
            prepared,
            key=lambda s: (int(s["start_ms"]), int(s.get("order_index", 0)), str(s["id"])),
        )
        sim_spk_cursor: Dict[str, int] = {}
        for idx, s in enumerate(ordered):
            sid = str(s["id"])
            if sid in slot_by_id:
                raise ValueError(f"duplicate segment id: {sid}")
            spk_key = str(s.get("source_speaker_label") or "__solo__")
            orig_start = max(0, int(s["start_ms"]))
            orig_end = max(orig_start + 200, int(s.get("end_ms") or (orig_start + 1000)))
            own_slot_ms = _compute_slot_ms(ordered, idx, video_duration_ms)
            own_slot_by_id[sid] = own_slot_ms
            _, wp, qa = synth_by_id[sid]
            ms = _measure_wav_ms(wp, int(qa.get("duration_ms") or 0))
            wav_ms_by_id[sid] = ms
            intrinsic_fill_by_id[sid] = ms / max(1.0, float(own_slot_ms))

            # Evaluate intrinsic overflow against the segment's own unshifted slot first.
            # When queued for Pass-2 autofit, advance sim_spk_cursor to its projected post-fix
            # end_ms instead of raw Pass-1 overflow so upstream debt never cascades downstream.
            eff_start = max(orig_start, sim_spk_cursor.get(spk_key, 0))
            slot_by_id[sid] = _compute_slot_ms(
                ordered, idx, video_duration_ms, effective_start_ms=eff_start
            )
            if own_slot_ms > 0 and ms > own_slot_ms * 1.05:
                sim_spk_cursor[spk_key] = min(orig_end, orig_start + own_slot_ms)
            else:
                sim_spk_cursor[spk_key] = eff_start + ms

            text = str(s["dub_text"] or "").strip()
            key = cohort(s)
            p_val = pace_of(s)
            if key and ms >= 1000 and len(text) >= 8 and 0.8 <= p_val <= 1.25:
                rates[key].append(len(text) * 1000.0 / (ms * p_val))

        import numpy as np

        upstream_overflow_by_spk: set[str] = set()
        for s in ordered:
            sid = str(s["id"])
            spk_key = str(s.get("source_speaker_label") or "__solo__")
            own_slot_ms = own_slot_by_id[sid]
            slot_ms, wav_ms = slot_by_id[sid], wav_ms_by_id[sid]
            cur_text = str(s["dub_text"] or "").strip()
            if slot_ms <= 0 or not cur_text:
                continue
            p_val = pace_of(s)
            intrinsic_overflow = own_slot_ms > 0 and wav_ms > own_slot_ms * 1.05
            # Under-filled line (< 80% of own slot) with pace > 0.95: gently relax pace to 0.95-1.00
            # Skip relax only when an earlier same-speaker line overflows severely (> 1.6x)
            # and is unlikely to fit after Pass-2 tightening (avoids Pass-2 slow -> Pass-3 bump)
            if (
                not intrinsic_overflow
                and spk_key not in upstream_overflow_by_spk
                and own_slot_ms >= 3000
                and intrinsic_fill_by_id[sid] < 0.80
                and p_val > 0.95
                and wav_ms <= slot_ms * 1.05
            ):
                relax_ids.add(sid)
                continue
            if wav_ms <= slot_ms * 1.05:
                continue
            pace_ids.add(sid)
            if own_slot_ms > 0 and wav_ms > own_slot_ms * 1.6:
                upstream_overflow_by_spk.add(spk_key)
            local = len(cur_text) * 1000.0 / (max(1, wav_ms) * p_val)
            key = cohort(s)
            history = rates[key] if key else []
            cohort_med = statistics.median(history) if len(history) >= 3 else local
            # Use the stricter of cohort rate vs actual line rate so slow ASCII/email outliers enter auto-fit
            natural = min(local, 0.7 * local + 0.3 * cohort_med)
            raw_target = math.floor(slot_ms / 1000.0 * natural * 1.15 * 0.97)
            floor_chars = max(4, math.ceil(len(cur_text) * 0.45))
            # Clamp severe >2.2x overflows to the safe floor instead of silently skipping them
            target_max_chars = max(floor_chars, raw_target)
            cur_words = max(1, len(cur_text.split()))
            target_max_words = max(1, round(cur_words * target_max_chars / max(1, len(cur_text))))
            if target_max_chars < len(cur_text):
                overflow_items.append(
                    {
                        "id": sid,
                        "dub_text": cur_text,
                        "source_text": str(s.get("source_text") or ""),
                        "actual_ms": wav_ms,
                        "slot_ms": slot_ms,
                        "current_words": cur_words,
                        "current_chars": len(cur_text),
                        "target_max_words": target_max_words,
                        "target_max_chars": target_max_chars,
                    }
                )

        if not pace_ids and not relax_ids:
            return "no_improvement"

        improved_any = False

        def accept_batch(
            rows: Any,
            sent: List[Dict[str, Any]],
            staged: Dict[str, Any],
            pass_number: int,
            active_slots: Dict[str, int],
        ) -> None:
            nonlocal improved_any
            allowed = {str(s["id"]) for s in sent}
            rows_list = list(rows)
            counts = Counter(str(row[0]) for row in rows_list if isinstance(row, (tuple, list)) and len(row) == 4)
            for row in rows_list:
                if not isinstance(row, (tuple, list)) or len(row) != 4:
                    continue
                raw_id, ck, wp, qa = row
                sid = str(raw_id)
                if sid not in allowed or counts[sid] != 1 or not isinstance(qa, dict):
                    continue
                if qa.get("valid") is False or qa.get("error") or str(wp) == str(synth_by_id[sid][1]):
                    continue
                try:
                    mono_arr, rate = _read_wav_mono_float32_any(Path(wp))
                    count = int(mono_arr.size)
                    if (
                        not count
                        or rate <= 0
                        or count > rate * 300
                        or not bool(np.all(np.isfinite(mono_arr)))
                        or float(np.max(np.abs(mono_arr))) <= 1e-6
                    ):
                        continue
                    ms = round(count * 1000 / rate)
                except (OSError, EOFError, ValueError, wave.Error):
                    continue
                old_ms, slot = wav_ms_by_id[sid], active_slots[sid]
                if pass_number == 2:
                    original, text, pace = staged[sid]
                else:
                    original, pace = staged[sid]
                    text = original["dub_text"]
                if sid in relax_ids and pass_number == 2:
                    # For under-filled relaxation candidates, accept longer audio up to 1.02x slot
                    if ms <= old_ms or ms > slot * 1.02:
                        continue
                else:
                    # Reject suspicious collapses and regressions. A small gain wins only if it crosses into fit.
                    if ms <= 0 or ms < min(slot, old_ms) * 0.45 or ms >= old_ms:
                        continue
                    if ms > slot and old_ms - ms < max(40, 0.03 * slot):
                        continue
                new_params = {**(original.get("pro_params") or {}), "pace": pace}
                synth_by_id[sid] = (ck, wp, {**qa, "duration_ms": ms})
                wav_ms_by_id[sid] = ms
                original.update(dub_text=text, pro_params=new_params)
                improved_any = True

        async def _remaining_live() -> int:
            if self.settings.dry_run:
                return 999999
            summary = await self.cache.ledger_summary()
            return int(summary.get("live_remaining") or 0)

        if await _remaining_live() <= 0:
            logger.warning(
                "Skipping AI auto-fit on project %s (%d overflowing lines): live API budget exhausted.",
                project_id,
                len(pace_ids),
            )
            return "budget_exhausted"

        tightened_by_id: Dict[str, str] = {}
        if overflow_items:
            await set_step(f"Dubbing — Tightening {len(overflow_items)} long lines ({self.settings.sarvam_llm_model})", 89)
            try:
                # Split large rewrite lists so each call fits comfortably inside max_tokens=8192
                chunk_size = 20
                for start in range(0, len(overflow_items), chunk_size):
                    chunk = overflow_items[start : start + chunk_size]
                    res = await self.pipeline.tighten_overflow_segments(
                        chunk,
                        target_language=target_language,
                        source_language=source_language,
                        localization_style=localization_style,
                        tts_model=tts_model,
                    )
                    tightened_by_id.update(res)
            except LiveBudgetExceededError:
                logger.warning(
                    "Skipping AI auto-fit on project %s: live API budget exhausted during tighten call.",
                    project_id,
                )
                return "budget_exhausted"

        # Build Pass-2 native-pace re-synthesis batch strictly for overflowing lines
        # plus gentle relaxation (0.95-1.00) on under-filled (<80%) lines that started with pace > 1.0.
        overflow_ids = pace_ids
        pass2_candidates: List[Dict[str, Any]] = []
        staged_p2: Dict[str, tuple[Dict[str, Any], str, float]] = {}
        for s in prepared:
            sid = str(s["id"])
            if sid not in overflow_ids and sid not in relax_ids:
                continue
            slot_ms = slot_by_id[sid]
            old_wav_ms = wav_ms_by_id[sid]
            old_text = str(s["dub_text"] or "").strip()
            old_pace = float((s.get("pro_params") or {}).get("pace") or 1.0)
            if sid in relax_ids:
                new_text = old_text
                relaxed = round(max(0.95, min(1.00, old_pace * (old_wav_ms / max(1.0, slot_ms * 0.90)))), 2)
                if old_pace - relaxed < 0.02:
                    continue
                new_pace = relaxed
            else:
                new_text = tightened_by_id.get(sid, old_text)
                est_ms = old_wav_ms * (len(new_text) / max(1, len(old_text)))
                if est_ms > slot_ms * 1.02:
                    ratio = est_ms / max(1.0, float(slot_ms))
                    proposed_pace = max(old_pace, min(1.20, round(old_pace * ratio * 1.01, 2)))
                    # Avoid over-compressing mild overflows (e.g. 1.12x -> 1.20x)
                    if ratio < 1.15:
                        mild_cap = round(min(1.16 if old_pace <= 1.08 else 1.20, old_pace + 0.08), 2)
                        proposed_pace = min(proposed_pace, mild_cap)
                    # Guard: never bump pace in Pass 2 if intrinsic fill < 0.90 (wait for post-Pass-2 collision check)
                    new_pace = old_pace if intrinsic_fill_by_id[sid] < 0.90 else proposed_pace
                else:
                    new_pace = old_pace
            if new_text == old_text and abs(new_pace - old_pace) < 0.02:
                continue
            staged_p2[sid] = (s, new_text, new_pace)
            pass2_candidates.append(
                {
                    **s,
                    "dub_text": new_text,
                    "pro_params": {**(s.get("pro_params") or {}), "pace": new_pace},
                }
            )

        if pass2_candidates:
            rem = await _remaining_live()
            if rem <= 0:
                logger.warning("Skipping Pass-2 native pace fit on %s: live budget exhausted.", project_id)
                return "budget_exhausted"
            if not self.settings.dry_run and len(pass2_candidates) > rem:
                logger.warning(
                    "Live budget allows %d/%d Pass-2 native pace re-synths on %s; fitting worst overflows first.",
                    rem,
                    len(pass2_candidates),
                    project_id,
                )
                pass2_candidates.sort(
                    key=lambda seg: wav_ms_by_id[str(seg["id"])] / max(1.0, float(slot_by_id[str(seg["id"])])),
                    reverse=True,
                )
                pass2_candidates = pass2_candidates[:rem]

            async def _on_fit_prog(done: int, total: int) -> None:
                if total <= 0:
                    return
                sub_pct = int(round((done / total) * 100))
                overall = 89 + int(round((done / total) * 3))
                await set_step(f"Dubbing — Re-fitting {len(pass2_candidates)} lines (native pace) — {done}/{total} ({sub_pct}%)", overall)

            try:
                p2_res = await self.pipeline.synthesize_batch(
                    pass2_candidates, target_language=target_language, on_progress=_on_fit_prog
                )
                accept_batch(p2_res, pass2_candidates, staged_p2, 2, slot_by_id)
            except Exception as exc:
                logger.warning("Pass-2 native pace fit stopped cleanly (%s); keeping best available audio.", exc)
                return "failed"

        # Recompute post-Pass-2 speaker cursor using actual accepted WAV durations so Pass 3
        # only bumps pace when an upstream segment is genuinely STILL colliding after Pass 2.
        post_p2_slot_by_id: Dict[str, int] = {}
        post_p2_colliding: set[str] = set()
        post_spk_cursor: Dict[str, int] = {}
        for idx, s in enumerate(ordered):
            sid = str(s["id"])
            spk_key = str(s.get("source_speaker_label") or "__solo__")
            orig_start = max(0, int(s["start_ms"]))
            eff_start = max(orig_start, post_spk_cursor.get(spk_key, 0))
            if eff_start > orig_start:
                post_p2_colliding.add(sid)
            post_p2_slot_by_id[sid] = _compute_slot_ms(
                ordered, idx, video_duration_ms, effective_start_ms=eff_start
            )
            post_spk_cursor[spk_key] = eff_start + wav_ms_by_id[sid]

        # Pass 3: Final native-`pace` polish ONLY for stubborn stragglers still > 1.06x slot (cap 1.25)
        stragglers: List[Dict[str, Any]] = []
        staged_p3: Dict[str, tuple[Dict[str, Any], float]] = {}
        for s in prepared:
            sid = str(s["id"])
            slot_ms = post_p2_slot_by_id[sid]
            cur_ms = wav_ms_by_id[sid]
            cur_pace = float((s.get("pro_params") or {}).get("pace") or 1.0)
            still_blocked = sid in post_p2_colliding or (sid in pace_ids and intrinsic_fill_by_id[sid] >= 0.90)
            if still_blocked and cur_ms > slot_ms * 1.06 and cur_pace < 1.25:
                next_pace = min(1.25, round(cur_pace * (cur_ms / slot_ms) * 1.02, 2))
                if next_pace - cur_pace >= 0.04:
                    staged_p3[sid] = (s, next_pace)
                    stragglers.append(
                        {
                            **s,
                            "pro_params": {**(s.get("pro_params") or {}), "pace": next_pace},
                        }
                    )

        if stragglers:
            rem = await _remaining_live()
            if rem > 0:
                if not self.settings.dry_run and len(stragglers) > rem:
                    stragglers.sort(
                        key=lambda seg: wav_ms_by_id[str(seg["id"])] / max(1.0, float(post_p2_slot_by_id[str(seg["id"])])),
                        reverse=True,
                    )
                    stragglers = stragglers[:rem]
                await set_step(f"Dubbing — Fine-tuning pace on {len(stragglers)} lines", 92)
                try:
                    p3_res = await self.pipeline.synthesize_batch(stragglers, target_language=target_language)
                    accept_batch(p3_res, stragglers, staged_p3, 3, post_p2_slot_by_id)
                except Exception as exc:
                    logger.warning("Pass-3 native pace polish stopped cleanly (%s); keeping Pass-2 audio.", exc)
                    return "completed" if improved_any else "failed"

        return "completed" if improved_any else "no_improvement"

    async def redub_single_segment(
        self,
        segment_id: str,
        *,
        target: Literal["beta", "baseline"] = "beta",
        dub_text: Optional[str] = None,
        emotion_label: Optional[str] = None,
        speaker_id: Optional[str] = None,
        tts_model: Optional[str] = None,
        language_code: Optional[str] = None,
        pro_params: Optional[Dict[str, Any]] = None,
        force_refresh: bool = False,
    ) -> Dict[str, Any]:
        """Re-synthesize only ONE segment (0 credits for unchanged lines)."""
        async with open_db(self.settings.db_path) as db:
            db.row_factory = aiosqlite.Row
            cur = await db.execute("SELECT * FROM segments WHERE id = ?", (segment_id,))
            seg_row = await cur.fetchone()
            if not seg_row:
                raise KeyError(f"Segment not found: {segment_id}")
            seg = dict(seg_row)

        proj = await self._get_project(seg["project_id"])
        new_dub_text = dub_text if dub_text is not None else seg["dub_text"]
        new_emotion = emotion_label if emotion_label is not None else seg["emotion_label"]
        target_lang = language_code or proj["target_language"]
        if target == "baseline":
            desired_model = tts_model or self.settings.sarvam_tts_baseline_model or "bulbul:v4-flash"
            if speaker_id is not None:
                new_speaker = speaker_id
            elif desired_model == "bulbul:v3":
                new_speaker = seg["speaker_id"] if is_v3_only_speaker(seg["speaker_id"]) else "shubh"
            else:
                new_speaker = (
                    seg["speaker_id"]
                    if not is_v3_only_speaker(seg["speaker_id"])
                    else DEFAULT_SPEAKER_BY_LANG.get(target_lang, "rehan_hi_social")
                )
        else:
            new_speaker = speaker_id if speaker_id is not None else seg["speaker_id"]
            desired_model = (
                tts_model
                or seg.get("tts_model")
                or proj.get("default_tts_model")
                or None
            )
        cur_params = json.loads(seg["pro_params_json"] or "{}")
        new_params = {**cur_params, **(pro_params or {})}
        dur_ms = max(400, int(seg["end_ms"]) - int(seg["start_ms"]))

        cache_key, wav_path, qa = await self.pipeline.synthesize_one(
            dub_text=new_dub_text,
            target_language=target_lang,
            speaker_id=new_speaker,
            pro_params=new_params,
            target=target,
            model_override=desired_model,
            target_duration_ms=dur_ms,
            force_refresh=force_refresh,
        )
        qa["speaker_id"] = new_speaker
        qa["language_code"] = target_lang
        actual_model = qa.get("model") or desired_model or "bulbul:v4-pro"

        async with open_db(self.settings.db_path) as db:
            if target == "beta":
                await db.execute(
                    """
                    UPDATE segments
                    SET dub_text=?, emotion_label=?, speaker_id=?, tts_model=?, pro_params_json=?,
                        beta_cache_key=?, qa_metrics_json=?
                    WHERE id=?
                    """,
                    (
                        new_dub_text,
                        new_emotion,
                        new_speaker,
                        actual_model,
                        json.dumps(new_params, ensure_ascii=False),
                        cache_key,
                        json.dumps(qa, ensure_ascii=False),
                        segment_id,
                    ),
                )
            else:
                await db.execute(
                    """
                    UPDATE segments
                    SET baseline_cache_key=?, baseline_qa_metrics_json=?
                    WHERE id=?
                    """,
                    (cache_key, json.dumps(qa, ensure_ascii=False), segment_id),
                )
            await db.commit()

        return {"segment_id": segment_id, "target": target, "cache_key": cache_key, "audio_path": str(wav_path), "qa_metrics": qa}

    async def rebuild_and_export(
        self,
        project_id: str,
        *,
        original_duck_volume: float = 0.0,
        srt_mode: str = "dub",
        eq_match_strength: float = 0.0,
        vocal_suppress_bed: bool = False,
        dynamic_ducking: bool = False,
        preserve_background_stems: bool = False,
        advanced_filters: bool = False,
        skip_video_mux: bool = False,
        fit_state: Optional[str] = None,
    ) -> Dict[str, Any]:
        """Rebuild master dubbed WAV, lossless MP4 mux, and SRT purely from cached audio (0 credits!)."""
        lock = _REBUILD_LOCKS.setdefault(project_id, asyncio.Lock())
        async with lock:
            return await self._rebuild_and_export_locked(
                project_id,
                original_duck_volume=original_duck_volume,
                srt_mode=srt_mode,
                eq_match_strength=eq_match_strength,
                vocal_suppress_bed=vocal_suppress_bed,
                dynamic_ducking=dynamic_ducking,
                preserve_background_stems=preserve_background_stems,
                advanced_filters=advanced_filters,
                skip_video_mux=skip_video_mux,
                fit_state=fit_state,
            )

    async def _rebuild_and_export_locked(
        self,
        project_id: str,
        *,
        original_duck_volume: float = 0.0,
        srt_mode: str = "dub",
        eq_match_strength: float = 0.0,
        vocal_suppress_bed: bool = False,
        dynamic_ducking: bool = False,
        preserve_background_stems: bool = False,
        advanced_filters: bool = False,
        skip_video_mux: bool = False,
        fit_state: Optional[str] = None,
    ) -> Dict[str, Any]:
        proj = await self._get_project(project_id)
        segs = await self._get_segments(project_id)

        align_inputs: List[Dict[str, Any]] = []
        missing_audio = 0
        expected_audio = 0
        for s in segs:
            ck = s.get("beta_cache_key")
            audio_path: Optional[str] = None
            if ck:
                expected_audio += 1
                candidate = self.cache.audio_file_path(ck, "wav")
                if not candidate.exists():
                    async with open_db(self.settings.db_path) as db:
                        cur = await db.execute(
                            "SELECT audio_path FROM api_cache WHERE cache_key = ? AND owner_id = ?",
                            (ck, self.cache.owner_id),
                        )
                        row = await cur.fetchone()
                    if row and row[0] and Path(row[0]).exists():
                        candidate = Path(row[0])
                if candidate.exists():
                    audio_path = str(candidate)
                else:
                    missing_audio += 1
            align_inputs.append({**s, "audio_path": audio_path})

        if expected_audio > 0 and missing_audio == expected_audio:
            raise RuntimeError(
                f"Synthesized audio files missing for all {expected_audio} segments. "
                "Please click Re-Dub to regenerate the audio."
            )

        master_wav = self.settings.exports_dir / f"{project_id}_dubbed_master.wav"
        dub_only_wav = self.settings.exports_dir / f"{project_id}_dub_only.wav"
        out_mp4 = self.settings.exports_dir / f"{project_id}_dubbed.mp4"
        out_srt = self.settings.exports_dir / f"{project_id}_{srt_mode}.srt"

        master_sr = 48000 if int(proj.get("audio_sample_rate") or 44100) >= 48000 else 44100
        orig_wav_path = Path(proj["original_wav_path"]) if proj.get("original_wav_path") else None
        stems_dir = (
            orig_wav_path.parent / f"{project_id}_stems"
            if orig_wav_path
            else self.settings.uploads_dir / f"{project_id}_stems"
        )
        bg_stem_path: Optional[Path] = None
        stem_warning: Optional[str] = None
        active_stem_device: Optional[str] = None
        from backend.core.stem_separator import (
            StemSeparationError,
            get_active_stem_device,
            resolve_active_stem_device,
            separate_voice_and_bed,
        )

        cached_bg = stems_dir / "background.wav"
        cached_voc = stems_dir / "vocals.wav"
        # Only load/separate stems when explicitly requested; never let a stale original_duck_volume auto-enable them.
        want_stems = bool(preserve_background_stems)
        effective_duck_volume = (
            float(original_duck_volume)
            if (preserve_background_stems or advanced_filters)
            else 0.0
        )
        if want_stems:
            preferred_dev = self.settings.effective_stem_device
            active_stem_device = resolve_active_stem_device(preferred_dev)
            if cached_bg.is_file() and cached_voc.is_file() and cached_bg.stat().st_size > 44:
                bg_stem_path = cached_bg
            elif orig_wav_path and orig_wav_path.is_file():
                try:
                    _, bg_stem_path = await asyncio.to_thread(
                        separate_voice_and_bed,
                        orig_wav_path,
                        stems_dir,
                        preferred_dev,
                    )
                    active_stem_device = get_active_stem_device(active_stem_device)
                except StemSeparationError as exc:
                    stem_warning = str(exc)
                    logger.warning("AI stem separation unavailable/failed for %s: %s", project_id, exc)
                except Exception as exc:
                    stem_warning = f"Stem separation failed: {exc}"
                    logger.warning("AI stem separation error for %s: %s", project_id, exc)

        _, timing_updates, mix_qa = await build_master_dubbed_wav(
            segments=align_inputs,
            video_duration_ms=int(proj["duration_ms"]),
            out_wav_path=master_wav,
            original_wav_path=orig_wav_path,
            original_duck_volume=effective_duck_volume,
            master_sample_rate=master_sr,
            dub_only_wav_path=dub_only_wav,
            eq_match_strength=eq_match_strength,
            vocal_suppress_bed=vocal_suppress_bed,
            dynamic_ducking=dynamic_ducking,
            preserve_background_stems=preserve_background_stems,
            background_stem_path=bg_stem_path,
            stem_device=active_stem_device,
            advanced_filters=advanced_filters,
        )
        if stem_warning:
            mix_qa["stem_warning"] = stem_warning
        if not skip_video_mux:
            timing_by_id = {str(t["id"]): t for t in timing_updates}
            srt_inputs = [
                {
                    **seg,
                    "scheduled_start_ms": timing_by_id.get(str(seg["id"]), {}).get("scheduled_start_ms"),
                    "scheduled_end_ms": timing_by_id.get(str(seg["id"]), {}).get("scheduled_end_ms"),
                }
                for seg in align_inputs
            ]
            await mux_video_with_audio(Path(proj["original_video_path"]), master_wav, out_mp4)
            export_srt(srt_inputs, out_srt, mode=srt_mode)

        try:
            prev_qa = json.loads(proj.get("mix_qa_json") or "{}")
        except Exception:
            prev_qa = {}
        eff_fit_state = fit_state or prev_qa.get("fit_state") or "unknown"
        pace_limited = 0
        for s in segs:
            try:
                pp = json.loads(s.get("pro_params_json") or "{}") if isinstance(s.get("pro_params_json"), str) else (s.get("pro_params") or {})
            except Exception:
                pp = {}
            if float(pp.get("pace") or 1.0) >= 1.24:
                pace_limited += 1
        pace_limited = max(pace_limited, sum(1 for t in timing_updates if float(t.get("speed_factor_applied") or 1.0) >= 1.219))
        mix_qa["fit_state"] = eff_fit_state
        mix_qa["pace_limited_lines"] = pace_limited
        mix_qa["revision"] = f"{project_id}:{int(time.time() * 1000)}"
        mix_qa["export_stale"] = bool(skip_video_mux)

        await self._ensure_project_exists(project_id)
        async with open_db(self.settings.db_path) as db:
            for t in timing_updates:
                await db.execute(
                    """
                    UPDATE segments
                    SET speed_factor_applied=?, timing_overflow_warning=?,
                        scheduled_start_ms=?, scheduled_end_ms=?
                    WHERE id=?
                    """,
                    (
                        t["speed_factor_applied"],
                        1 if t["timing_overflow_warning"] else 0,
                        t.get("scheduled_start_ms"),
                        t.get("scheduled_end_ms"),
                        t["id"],
                    ),
                )
            if skip_video_mux:
                await db.execute(
                    """
                    UPDATE projects
                    SET dubbed_wav_path=?, mix_qa_json=?, original_duck_volume=?
                    WHERE id=?
                    """,
                    (
                        str(master_wav),
                        json.dumps(mix_qa, ensure_ascii=False),
                        effective_duck_volume,
                        project_id,
                    ),
                )
            else:
                await db.execute(
                    """
                    UPDATE projects
                    SET dubbed_wav_path=?, exported_mp4_path=?, exported_srt_path=?, last_srt_mode=?,
                        mix_qa_json=?, original_duck_volume=?
                    WHERE id=?
                    """,
                    (
                        str(master_wav),
                        str(out_mp4),
                        str(out_srt),
                        srt_mode,
                        json.dumps(mix_qa, ensure_ascii=False),
                        effective_duck_volume,
                        project_id,
                    ),
                )
            await db.commit()

        return {
            "dubbed_wav_path": str(master_wav),
            "exported_mp4_path": str(out_mp4),
            "exported_srt_path": str(out_srt),
            "timing_updates": timing_updates,
            "mix_qa": mix_qa,
        }


def new_project_id() -> str:
    return uuid.uuid4().hex[:12]
