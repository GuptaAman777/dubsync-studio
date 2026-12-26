"""End-to-end async video dubbing orchestrator with live SQLite progress tracking."""

from __future__ import annotations

import asyncio
import json
import logging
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
from backend.core.cache import RequestCache
from backend.core.media_engine import (
    build_master_dubbed_wav,
    export_srt,
    extract_audio_tracks,
    mux_video_with_audio,
)
from backend.core.segment_pipeline import SegmentPipeline
from backend.db.database import open_db


logger = logging.getLogger("dubsync.runner")
_REBUILD_LOCKS: Dict[str, asyncio.Lock] = {}


def _measure_wav_ms(wav_path: Path, fallback_ms: int = 0) -> int:
    try:
        with wave.open(str(wav_path), "rb") as wf:
            sr = wf.getframerate()
            if sr > 0:
                return int(round(wf.getnframes() * 1000.0 / sr))
    except Exception:
        pass
    return int(fallback_ms or 0)


def _compute_slot_ms(ordered_segs: List[Dict[str, Any]], idx: int, video_duration_ms: int) -> int:
    start_ms = max(0, int(ordered_segs[idx]["start_ms"]))
    if idx < len(ordered_segs) - 1:
        next_start = max(start_ms + 400, int(ordered_segs[idx + 1]["start_ms"]))
        return max(400, next_start - start_ms - 50)
    if video_duration_ms > start_ms:
        return max(400, video_duration_ms - start_ms - 30)
    return max(400, int(ordered_segs[idx]["end_ms"]) - start_ms)


class JobRunner:
    def __init__(self, cache: RequestCache, settings: Optional[Settings] = None) -> None:
        self.settings = settings or get_settings()
        self.cache = cache
        self.pipeline = SegmentPipeline(cache, self.settings)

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

    async def run_auto_dub(
        self,
        project_id: str,
        *,
        target_language: Optional[str] = None,
        localization_style: Optional[str] = None,
        default_speaker_id: Optional[str] = None,
        default_tts_model: Optional[str] = None,
        source_language: Optional[str] = None,
    ) -> None:
        """Execute Steps 1–6 end-to-end and persist all telemetry & outputs to SQLite."""
        current_step = "Starting pipeline"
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

            async with open_db(self.settings.db_path) as db:
                await db.execute(
                    "UPDATE projects SET target_language=?, localization_style=?, default_speaker_id=?, default_tts_model=?, source_language=? WHERE id=?",
                    (tgt_lang, style, speaker, tts_model, src_lang, project_id),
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

            # Step 2 + Step 3: Transcribe (Saaras) + Prosody DSP
            stt_base = f"Transcribing ({self.settings.sarvam_stt_model})"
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
                stt_wav, source_language=src_lang, on_progress=_on_stt_progress
            )
            await self._set_progress(project_id, "processing", "Analyzing Prosody (DSP)", 46)
            if not enriched:
                raise RuntimeError("No speech detected in the uploaded video audio.")

            for idx, seg in enumerate(enriched):
                seg["id"] = f"{project_id}_seg_{idx:03d}"

            # Step 4a: Dedicated translation pass (Mayura / Sarvam Translate) when enabled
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

            use_tags = supports_emotion_tags(tts_model)
            prepared: List[Dict[str, Any]] = []
            for seg in enriched:
                loc = localized_map.get(seg["id"], {})
                pro_p = dict(loc.get("pro_params") or {})
                prism_s = prism_scores_by_id.get(seg["id"]) or {}
                emo_label = loc.get("emotion_label") or "neutral"
                emo_conf: Optional[float] = None
                pro_p["speech_sample_rate"] = (
                    24000
                    if (use_tags and self.settings.enable_pro_streaming)
                    else (48000 if int(proj.get("audio_sample_rate") or 44100) >= 48000 else 44100)
                )
                if prism_s:
                    emo_conf = prism_s.get("emotion_confidence")
                    emo_choice = prism_s.get("emotion_choice") or "none"
                    emo_label = prism_s.get("emotion_tag") or ("neutral" if emo_choice == "none" else emo_choice)
                    pro_p["pace"] = prism_s.get("suggested_pace", pro_p.get("pace", 1.0))
                    pro_p["loudness"] = prism_s.get("suggested_loudness", pro_p.get("loudness", 1.0))
                    if use_tags:
                        pro_p["emotion_tag"] = prism_s.get("emotion_tag")
                        pro_p["sound_tags"] = prism_s.get("sound_tags") or []
                if not use_tags:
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
                        # Keep user's selected voice so speaker & tts_model never mismatch
                        "speaker_id": speaker,
                        "tts_model": tts_model,
                        "pro_params": pro_p,
                    }
                )

            # Step 5: Cached Expressive TTS
            tts_base = f"Dubbing ({tts_model})"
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
            await self._autofit_overflow_segments(
                project_id=project_id,
                prepared=prepared,
                synth_by_id=synth_by_id,
                video_duration_ms=video_dur_ms,
                target_language=tgt_lang,
                localization_style=style,
                tts_model=tts_model,
                set_step=lambda label, pct: self._set_progress(project_id, "processing", label, pct),
            )

            # Persist segments before final timeline alignment
            async with open_db(self.settings.db_path) as db:
                await db.execute("DELETE FROM segments WHERE project_id = ?", (project_id,))
                for s in prepared:
                    ck, wp, qa = synth_by_id[s["id"]]
                    s["beta_cache_key"] = ck
                    s["audio_path"] = str(wp)
                    s["qa_metrics"] = qa
                    resolved_model = qa.get("model") or tts_model
                    await db.execute(
                        """
                        INSERT INTO segments (
                            id, project_id, order_index, start_ms, end_ms,
                            source_text, dub_text, prosody_json, emotion_label,
                            emotion_confidence, prism_scores_json, translated_draft_text, translate_model,
                            speaker_id, tts_model, pro_params_json, beta_cache_key,
                            qa_metrics_json, speed_factor_applied, timing_overflow_warning
                        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1.0, 0)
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

            # Step 6: Align, mix, mux, and export SRT
            current_step = "Muxing Video (FFmpeg)"
            await self._set_progress(project_id, "processing", current_step, 90)
            await self.rebuild_and_export(
                project_id,
                original_duck_volume=0.0,
                srt_mode="dub",
                eq_match_strength=0.0,
                vocal_suppress_bed=False,
                dynamic_ducking=False,
                advanced_filters=False,
            )
            await self._set_progress(project_id, "completed", "Ready", 100)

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
        localization_style: str,
        tts_model: str,
        set_step: Any,
    ) -> None:
        """
        Keep 100% pure raw Bulbul voice (0 FFmpeg filters) while staying synced to the video:
        1. Measure every Pass-1 WAV against its true slot (`next.start_ms - cur.start_ms - 50`).
        2. Ask sarvam-105B in ONE batched call to trim only the overflowing lines.
        3. Re-synthesize changed/overflowing lines with native Bulbul `pace` (capped at 1.50).
        4. One final native-`pace` polish pass (capped at 1.75) for any remaining stragglers.
        """
        if not prepared:
            return

        overflow_items: List[Dict[str, Any]] = []
        slot_by_id: Dict[str, int] = {}
        wav_ms_by_id: Dict[str, int] = {}
        for idx, s in enumerate(prepared):
            sid = str(s["id"])
            slot_ms = _compute_slot_ms(prepared, idx, video_duration_ms)
            slot_by_id[sid] = slot_ms
            _, wp, qa = synth_by_id[sid]
            wav_ms = _measure_wav_ms(wp, int(qa.get("duration_ms") or 0))
            wav_ms_by_id[sid] = wav_ms
            if wav_ms > int(slot_ms * 1.05):
                cur_text = str(s["dub_text"] or "").strip()
                chars_per_sec = max(6.0, len(cur_text) / max(0.3, wav_ms / 1000.0))
                # Allow gentle native Bulbul pace (~1.25x) so AI doesn't over-cut factual meaning
                effective_cps = chars_per_sec * 1.25
                target_max_chars = max(10, int(round((slot_ms / 1000.0) * effective_cps * 0.96)))
                cur_words = max(1, len(cur_text.split()))
                target_max_words = max(2, int(round(cur_words * (target_max_chars / max(1, len(cur_text))))))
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

        if not overflow_items:
            return

        async def _remaining_live() -> int:
            if self.settings.dry_run:
                return 999999
            summary = await self.cache.ledger_summary()
            return int(summary.get("live_remaining") or 0)

        if await _remaining_live() <= 0:
            logger.warning(
                "Skipping AI auto-fit on project %s (%d overflowing lines): live API budget exhausted.",
                project_id,
                len(overflow_items),
            )
            return

        await set_step(f"Dubbing — Tightening {len(overflow_items)} long lines ({self.settings.sarvam_llm_model})", 89)
        tightened_by_id = await self.pipeline.tighten_overflow_segments(
            overflow_items,
            target_language=target_language,
            localization_style=localization_style,
            tts_model=tts_model,
        )

        # Build Pass-2 native-pace re-synthesis batch strictly for overflowing lines
        overflow_ids = {it["id"] for it in overflow_items}
        pass2_batch: List[Dict[str, Any]] = []
        for s in prepared:
            sid = str(s["id"])
            if sid not in overflow_ids:
                continue
            slot_ms = slot_by_id[sid]
            old_wav_ms = wav_ms_by_id[sid]
            old_text = str(s["dub_text"] or "").strip()
            new_text = tightened_by_id.get(sid, old_text)
            old_pace = float((s.get("pro_params") or {}).get("pace") or 1.0)
            est_ms = old_wav_ms * (len(new_text) / max(1, len(old_text)))
            if est_ms > slot_ms * 1.02:
                new_pace = min(1.50, max(old_pace, round(old_pace * (est_ms / slot_ms) * 1.03, 2)))
            else:
                new_pace = old_pace
            if new_text == old_text and abs(new_pace - old_pace) < 0.02:
                continue
            s["dub_text"] = new_text
            s["pro_params"] = {**(s.get("pro_params") or {}), "pace": new_pace}
            pass2_batch.append(s)

        if pass2_batch:
            rem = await _remaining_live()
            if rem <= 0:
                logger.warning("Skipping Pass-2 native pace fit on %s: live budget exhausted.", project_id)
                return
            if not self.settings.dry_run and len(pass2_batch) > rem:
                logger.warning(
                    "Live budget allows %d/%d Pass-2 native pace re-synths on %s; fitting worst overflows first.",
                    rem,
                    len(pass2_batch),
                    project_id,
                )
                pass2_batch.sort(
                    key=lambda seg: wav_ms_by_id[str(seg["id"])] / max(1.0, float(slot_by_id[str(seg["id"])])),
                    reverse=True,
                )
                pass2_batch = pass2_batch[:rem]

            async def _on_fit_prog(done: int, total: int) -> None:
                if total <= 0:
                    return
                sub_pct = int(round((done / total) * 100))
                overall = 89 + int(round((done / total) * 4))
                await set_step(f"Dubbing — Re-fitting {len(pass2_batch)} lines (native pace) — {done}/{total} ({sub_pct}%)", overall)

            try:
                p2_res = await self.pipeline.synthesize_batch(
                    pass2_batch, target_language=target_language, on_progress=_on_fit_prog
                )
                for sid, ck, wp, qa in p2_res:
                    synth_by_id[sid] = (ck, wp, qa)
                    wav_ms_by_id[sid] = _measure_wav_ms(wp, int(qa.get("duration_ms") or 0))
            except Exception as exc:
                logger.warning("Pass-2 native pace fit stopped cleanly (%s); keeping best available audio.", exc)
                return

        # Pass 3: Final native-`pace` polish ONLY for stubborn stragglers still > 1.06x slot (cap 1.75)
        stragglers: List[Dict[str, Any]] = []
        for s in prepared:
            sid = str(s["id"])
            slot_ms = slot_by_id[sid]
            cur_ms = wav_ms_by_id[sid]
            cur_pace = float((s.get("pro_params") or {}).get("pace") or 1.0)
            if cur_ms > int(slot_ms * 1.06) and cur_pace < 1.72:
                next_pace = min(1.75, round(cur_pace * (cur_ms / slot_ms) * 1.02, 2))
                if next_pace - cur_pace >= 0.04:
                    s["pro_params"] = {**(s.get("pro_params") or {}), "pace": next_pace}
                    stragglers.append(s)

        if stragglers:
            rem = await _remaining_live()
            if rem > 0:
                if not self.settings.dry_run and len(stragglers) > rem:
                    stragglers.sort(
                        key=lambda seg: wav_ms_by_id[str(seg["id"])] / max(1.0, float(slot_by_id[str(seg["id"])])),
                        reverse=True,
                    )
                    stragglers = stragglers[:rem]
                await set_step(f"Dubbing — Fine-tuning pace on {len(stragglers)} lines", 93)
                try:
                    p3_res = await self.pipeline.synthesize_batch(stragglers, target_language=target_language)
                    for sid, ck, wp, qa in p3_res:
                        synth_by_id[sid] = (ck, wp, qa)
                except Exception as exc:
                    logger.warning("Pass-3 native pace polish stopped cleanly (%s); keeping Pass-2 audio.", exc)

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
        advanced_filters: bool = False,
        skip_video_mux: bool = False,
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
                advanced_filters=advanced_filters,
                skip_video_mux=skip_video_mux,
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
        advanced_filters: bool = False,
        skip_video_mux: bool = False,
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
        _, timing_updates, mix_qa = await build_master_dubbed_wav(
            segments=align_inputs,
            video_duration_ms=int(proj["duration_ms"]),
            out_wav_path=master_wav,
            original_wav_path=Path(proj["original_wav_path"]) if proj.get("original_wav_path") else None,
            original_duck_volume=original_duck_volume,
            master_sample_rate=master_sr,
            dub_only_wav_path=dub_only_wav,
            eq_match_strength=eq_match_strength,
            vocal_suppress_bed=vocal_suppress_bed,
            dynamic_ducking=dynamic_ducking,
            advanced_filters=advanced_filters,
        )
        if not skip_video_mux:
            await mux_video_with_audio(Path(proj["original_video_path"]), master_wav, out_mp4)
            export_srt(align_inputs, out_srt, mode=srt_mode)

        async with open_db(self.settings.db_path) as db:
            for t in timing_updates:
                await db.execute(
                    "UPDATE segments SET speed_factor_applied=?, timing_overflow_warning=? WHERE id=?",
                    (t["speed_factor_applied"], 1 if t["timing_overflow_warning"] else 0, t["id"]),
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
                        original_duck_volume,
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
                        original_duck_volume,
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
