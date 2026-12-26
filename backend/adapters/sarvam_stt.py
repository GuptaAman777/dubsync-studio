"""Sarvam Saaras (saaras:v4) STT adapter with silence chunking and natural segment grouping."""

from __future__ import annotations

import logging
import tempfile
from pathlib import Path
from typing import Any, Awaitable, Callable, Dict, List, Optional

from backend.adapters.base import post_multipart_raw
from backend.adapters.mock_provider import mock_transcribe_words
from backend.config import SAARAS_REST_MAX_SEC, Settings, get_settings, sanitize_secret
from backend.core.cache import RequestCache, compute_cache_key, hash_bytes
from backend.core.media_engine import get_audio_duration_ms, split_audio_on_silence

logger = logging.getLogger("dubsync.stt")


def group_words_into_segments(
    words: List[Dict[str, Any]],
    fallback_transcript: str = "",
    fallback_duration_ms: int = 4000,
    pause_split_ms: int = 350,
    target_max_ms: int = 7500,
    min_seg_ms: int = 1200,
) -> List[Dict[str, Any]]:
    """
    Group word-level timestamps [{text, start, end}] into natural 2-8s dubbing segments,
    splitting cleanly on punctuation or pauses > 350ms.
    """
    if not words:
        text = (fallback_transcript or "").strip()
        if not text:
            return []
        return [
            {
                "order_index": 0,
                "start_ms": 0,
                "end_ms": max(1000, fallback_duration_ms),
                "source_text": text,
            }
        ]

    segments: List[Dict[str, Any]] = []
    bucket: List[Dict[str, Any]] = []

    def flush() -> None:
        if not bucket:
            return
        start_ms = int(round(float(bucket[0]["start"]) * 1000))
        end_ms = int(round(float(bucket[-1]["end"]) * 1000))
        text = " ".join(str(w["text"]).strip() for w in bucket if str(w["text"]).strip())
        if text:
            segments.append(
                {
                    "order_index": len(segments),
                    "start_ms": start_ms,
                    "end_ms": max(start_ms + 300, end_ms),
                    "source_text": text,
                }
            )
        bucket.clear()

    for idx, word in enumerate(words):
        bucket.append(word)
        cur_start_ms = int(round(float(bucket[0]["start"]) * 1000))
        cur_end_ms = int(round(float(word["end"]) * 1000))
        cur_dur_ms = cur_end_ms - cur_start_ms
        token = str(word.get("text", "")).strip()

        ends_sentence = token.endswith((".", "!", "?", "।"))
        next_gap_ms = 0
        if idx < len(words) - 1:
            next_start_ms = int(round(float(words[idx + 1]["start"]) * 1000))
            next_gap_ms = next_start_ms - cur_end_ms

        if ends_sentence and cur_dur_ms >= min_seg_ms:
            flush()
        elif next_gap_ms >= pause_split_ms and cur_dur_ms >= min_seg_ms:
            flush()
        elif cur_dur_ms >= target_max_ms:
            flush()

    flush()
    return segments


class SarvamSTTAdapter:
    def __init__(self, cache: RequestCache, settings: Optional[Settings] = None) -> None:
        self.cache = cache
        self.settings = settings or get_settings()

    async def transcribe_chunk(
        self,
        wav_path: Path,
        language_code: str = "unknown",
        mode: str = "transcribe",
        offset_ms: int = 0,
    ) -> Dict[str, Any]:
        """Transcribe a single <= 28s WAV chunk using Saaras (or DRY_RUN mock)."""
        audio_bytes = wav_path.read_bytes()
        audio_hash = hash_bytes(audio_bytes)
        endpoint = f"{self.settings.sarvam_base_url.rstrip('/')}/speech-to-text"
        model = self.settings.sarvam_stt_model
        form_fields = {
            "model": model,
            "mode": mode,
            "language_code": language_code or "unknown",
            "timestamp_granularity": "word",
        }
        cache_key = compute_cache_key(
            "stt", model, endpoint, {"audio_sha256": audio_hash, **form_fields}
        )

        cached = await self.cache.get(cache_key)
        if cached and (self.settings.dry_run or not cached.is_mock):
            await self.cache.record_ledger(
                product="stt", model=model, cache_hit=True, is_mock=cached.is_mock
            )
            return self._offset_response(cached.response_body, offset_ms, cache_hit=True, is_mock=cached.is_mock)

        if self.settings.dry_run:
            dur_ms = await get_audio_duration_ms(wav_path)
            body = mock_transcribe_words(dur_ms, language_code=language_code)
            await self.cache.put(
                cache_key=cache_key,
                product="stt",
                model=model,
                endpoint=endpoint,
                request_json={"audio_sha256": audio_hash, **form_fields},
                response_status=200,
                response_headers={"x-mock": "true"},
                response_body=body,
                ttfa_ms=45.0,
                total_latency_ms=45.0,
                repro_curl=f"# DRY_RUN mock for {endpoint}",
                request_id=body.get("request_id"),
                is_mock=True,
            )
            await self.cache.record_ledger(product="stt", model=model, cache_hit=False, is_mock=True)
            return self._offset_response(body, offset_ms, cache_hit=False, is_mock=True)

        slot_id = await self.cache.reserve_live_slot(product="stt", model=model)
        try:
            raw = await post_multipart_raw(
                endpoint,
                file_field=(wav_path.name, audio_bytes, "audio/wav"),
                form_fields=form_fields,
                api_key=self.settings.sarvam_api_key,
                timeout_sec=self.settings.sarvam_stt_timeout_sec,
            )
        except Exception as exc:
            await self.cache.finalize_live_slot(slot_id, status="failed")
            raise RuntimeError(sanitize_secret(str(exc), self.settings.sarvam_api_key)) from exc
        body = raw.json()
        if raw.status_code >= 400:
            await self.cache.finalize_live_slot(slot_id, status="failed")
            raise RuntimeError(
                f"Sarvam Saaras STT failed (HTTP {raw.status_code}): {sanitize_secret(str(body), self.settings.sarvam_api_key)}"
            )
        await self.cache.finalize_live_slot(slot_id, status="ok")

        if str(body.get("transcript") or "").strip() or (body.get("words") or []):
            await self.cache.put(
                cache_key=cache_key,
                product="stt",
                model=model,
                endpoint=endpoint,
                request_json={"audio_sha256": audio_hash, **form_fields},
                response_status=raw.status_code,
                response_headers=raw.headers,
                response_body=body,
                ttfa_ms=raw.ttfa_ms,
                total_latency_ms=raw.total_latency_ms,
                repro_curl=raw.repro_curl,
                request_id=body.get("request_id"),
                is_mock=False,
            )
        else:
            logger.warning("STT returned blank transcript; skipping cache write for %s.", wav_path.name)
        return self._offset_response(body, offset_ms, cache_hit=False, is_mock=False)

    async def transcribe_file(
        self,
        wav_path: Path,
        language_code: str = "unknown",
        on_progress: Optional[Callable[[int, int], Awaitable[None]]] = None,
    ) -> Dict[str, Any]:
        """Transcribe arbitrary-length WAV by chunking on silence boundaries if > 28s."""
        total_ms = await get_audio_duration_ms(wav_path)
        all_words: List[Dict[str, Any]] = []
        transcripts: List[str] = []
        detected_lang = language_code
        any_cache_hit = False

        with tempfile.TemporaryDirectory(prefix="dubsync_stt_") as tmp:
            chunks = await split_audio_on_silence(
                wav_path, Path(tmp), max_chunk_sec=SAARAS_REST_MAX_SEC
            )
            total_chunks = len(chunks)
            if on_progress and total_chunks > 0:
                await on_progress(0, total_chunks)
            for idx, (chunk_path, offset_ms) in enumerate(chunks, start=1):
                res = await self.transcribe_chunk(
                    chunk_path, language_code=language_code, offset_ms=offset_ms
                )
                any_cache_hit = any_cache_hit or bool(res.get("cache_hit"))
                if res.get("transcript"):
                    transcripts.append(str(res["transcript"]).strip())
                if detected_lang == "unknown" and res.get("language_code"):
                    detected_lang = str(res["language_code"])
                all_words.extend(res.get("words") or [])
                if on_progress:
                    await on_progress(idx, total_chunks)

        full_transcript = " ".join(transcripts).strip()
        segments = group_words_into_segments(
            all_words, fallback_transcript=full_transcript, fallback_duration_ms=total_ms
        )
        return {
            "language_code": detected_lang,
            "transcript": full_transcript,
            "words": all_words,
            "segments": segments,
            "cache_hit": any_cache_hit,
        }

    @staticmethod
    def _offset_response(
        body: Dict[str, Any], offset_ms: int, *, cache_hit: bool, is_mock: bool
    ) -> Dict[str, Any]:
        offset_sec = offset_ms / 1000.0
        words = []
        for w in body.get("words") or []:
            words.append(
                {
                    "text": w.get("text", ""),
                    "start": round(float(w.get("start", 0.0)) + offset_sec, 3),
                    "end": round(float(w.get("end", 0.0)) + offset_sec, 3),
                }
            )
        # Fallback to legacy parallel-list timestamps if API returned them
        if not words and isinstance(body.get("timestamps"), dict):
            ts = body["timestamps"]
            w_list = ts.get("words") or []
            starts = ts.get("start_time_seconds") or []
            ends = ts.get("end_time_seconds") or []
            for text, s, e in zip(w_list, starts, ends):
                words.append(
                    {
                        "text": text,
                        "start": round(float(s) + offset_sec, 3),
                        "end": round(float(e) + offset_sec, 3),
                    }
                )
        return {
            "request_id": body.get("request_id"),
            "transcript": body.get("transcript", ""),
            "language_code": body.get("language_code"),
            "words": words,
            "cache_hit": cache_hit,
            "is_mock": is_mock,
        }
