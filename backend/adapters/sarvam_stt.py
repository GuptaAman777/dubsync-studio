"""Sarvam Saaras (saaras:v4) STT adapter with silence chunking and natural segment grouping."""

from __future__ import annotations

import asyncio
import logging
import tempfile
import time
from pathlib import Path
from typing import Any, Awaitable, Callable, Dict, List, Optional
from urllib.parse import urlparse

import httpx

from backend.adapters.base import post_multipart_raw
from backend.adapters.mock_provider import mock_transcribe_words
from backend.config import SAARAS_REST_MAX_SEC, Settings, get_settings, sanitize_secret
from backend.core.cache import LiveBudgetExceededError, RequestCache, compute_cache_key, hash_bytes
from backend.core.media_engine import get_audio_duration_ms, split_audio_on_silence

logger = logging.getLogger("dubsync.stt")


# Words that should never end a sentence split (also catches spurious periods added at STT chunk edges)
_DANGLING_WORDS = frozenset(
    {
        "a", "an", "the", "to", "of", "for", "from", "by", "with", "in", "on", "at",
        "and", "or", "but", "so", "that", "which", "who", "because", "if", "when",
        "while", "as", "than", "into", "about", "like", "is", "are", "was", "were",
        "be", "been", "being", "will", "would", "could", "should", "can", "may",
        "might", "have", "has", "had", "do", "does", "did", "not", "this", "these",
        "those", "my", "your", "his", "her", "its", "our", "their", "very", "just",
        "really", "still", "even", "only", "also", "then",
    }
)


def _bare_lower(token: str) -> str:
    return token.strip().strip(".,!?;:\"'()[]।").lower()


def _is_dangling_token(token: str) -> bool:
    tok = token.strip()
    if tok.endswith((".", "!", "?", "।")):
        return False
    clean = _bare_lower(tok)
    if not clean:
        return False
    # Avoid breaking between a bare number and its unit (e.g. "60 / times per second", "24 / frames")
    if clean.isdigit():
        return True
    return clean in _DANGLING_WORDS


def group_words_into_segments(
    words: List[Dict[str, Any]],
    fallback_transcript: str = "",
    fallback_duration_ms: int = 4000,
    pause_split_ms: int = 500,
    target_max_ms: int = 12500,
    min_seg_ms: int = 1200,
    max_chars: int = 220,
) -> List[Dict[str, Any]]:
    """
    Group word-level timestamps [{text, start, end}] into COMPLETE, natural dubbing sentences:
    - Never chops mid-clause at 7.5s (waits for sentence end up to `target_max_ms` / `max_chars`).
    - Ignores spurious STT chunk-boundary periods on dangling function words (e.g. "for." -> "for film.").
    - When a run-on sentence exceeds `target_max_ms` or `max_chars`, backtracks to the best
      natural comma/clause/pause boundary instead of breaking mid-phrase.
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

    # Clean spurious periods added at STT chunk edges ONLY when followed by a lowercase word
    # (catches "standard for. film." while preserving real ends like "going on. But...").
    cleaned_words: List[Dict[str, Any]] = []
    for idx, w in enumerate(words):
        tok = str(w.get("text", "")).strip()
        if (
            idx < len(words) - 1
            and tok.endswith(".")
            and not tok.endswith("...")
            and _bare_lower(tok) in _DANGLING_WORDS
        ):
            nxt_tok = str(words[idx + 1].get("text", "")).strip()
            if nxt_tok and nxt_tok[0].islower():
                tok = tok[:-1]
        cleaned_words.append({**w, "text": tok})

    segments: List[Dict[str, Any]] = []
    bucket: List[Dict[str, Any]] = []

    def emit(items: List[Dict[str, Any]]) -> None:
        if not items:
            return
        start_ms = int(round(float(items[0]["start"]) * 1000))
        end_ms = int(round(float(items[-1]["end"]) * 1000))
        text = " ".join(str(w["text"]).strip() for w in items if str(w["text"]).strip())
        if text:
            segments.append(
                {
                    "order_index": len(segments),
                    "start_ms": start_ms,
                    "end_ms": max(start_ms + 300, end_ms),
                    "source_text": text,
                }
            )

    def flush_all() -> None:
        emit(bucket)
        bucket.clear()

    def split_best_boundary() -> None:
        """Split an overlong bucket at the latest clean clause/pause boundary (never dangling)."""
        if len(bucket) < 4:
            flush_all()
            return
        best_cut: Optional[int] = None
        best_score = -1.0
        n = len(bucket)
        b_start = float(bucket[0]["start"])
        for j in range(1, n):
            dur_j = (float(bucket[j - 1]["end"]) - b_start) * 1000.0
            if dur_j < min_seg_ms:
                continue
            tok = str(bucket[j - 1].get("text", "")).strip()
            if _is_dangling_token(tok):
                continue
            gap_ms = max(0.0, (float(bucket[j]["start"]) - float(bucket[j - 1]["end"])) * 1000.0)
            score = 0.0
            if tok.endswith((",", ";", ":", "—", "-")):
                score += 6.0
            elif tok.endswith((".", "!", "?", "।")):
                score += 10.0
            if gap_ms >= 200:
                score += min(5.0, gap_ms / 100.0)
            # Mild preference for balanced later cuts rather than tiny fragments
            pos_ratio = j / float(n)
            if 0.35 <= pos_ratio <= 0.88:
                score += 2.0
            if score > best_score:
                best_score = score
                best_cut = j
        if best_cut is None:
            flush_all()
            return
        emit(bucket[:best_cut])
        del bucket[:best_cut]

    for idx, word in enumerate(cleaned_words):
        bucket.append(word)
        cur_start_ms = int(round(float(bucket[0]["start"]) * 1000))
        cur_end_ms = int(round(float(word["end"]) * 1000))
        cur_dur_ms = cur_end_ms - cur_start_ms
        cur_chars = sum(len(str(w["text"])) + 1 for w in bucket)
        token = str(word.get("text", "")).strip()

        ends_sentence = token.endswith((".", "!", "?", "।")) and not _is_dangling_token(token)
        ends_clause = token.endswith((",", ";", ":")) and not _is_dangling_token(token)
        next_gap_ms = 0
        if idx < len(cleaned_words) - 1:
            next_start_ms = int(round(float(cleaned_words[idx + 1]["start"]) * 1000))
            next_gap_ms = next_start_ms - cur_end_ms

        if ends_sentence and cur_dur_ms >= min_seg_ms:
            flush_all()
        elif ends_clause and next_gap_ms >= 350 and cur_dur_ms >= min_seg_ms:
            flush_all()
        elif next_gap_ms >= pause_split_ms and cur_dur_ms >= min_seg_ms and not _is_dangling_token(token):
            flush_all()
        elif cur_dur_ms >= target_max_ms or cur_chars >= max_chars:
            split_best_boundary()

    flush_all()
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

    async def transcribe_file_batch(
        self,
        wav_path: Path,
        language_code: str = "unknown",
        mode: str = "transcribe",
        on_progress: Optional[Callable[[int, int], Awaitable[None]]] = None,
        *,
        poll_interval_sec: float = 1.5,
        timeout_sec: float = 180.0,
    ) -> Dict[str, Any]:
        """
        Transcribe >30s audio in ONE full-context pass via Sarvam Saaras Batch API
        (`/speech-to-text/job/v1`), eliminating 28s chunk-edge sentence breaks.
        Lifecycle: init -> upload-files -> PUT blob -> start -> poll status -> download-files -> GET JSON.
        """
        audio_bytes = wav_path.read_bytes()
        audio_hash = hash_bytes(audio_bytes)
        base_url = self.settings.sarvam_base_url.rstrip("/")
        model = self.settings.sarvam_stt_model
        endpoint = f"{base_url}/speech-to-text/job/v1"
        job_params: Dict[str, Any] = {
            "model": model,
            "mode": mode,
            "language_code": language_code or "unknown",
            "timestamp_granularity": "word",
        }
        cache_key = compute_cache_key(
            "stt_batch", model, endpoint, {"audio_sha256": audio_hash, **job_params}
        )

        cached = await self.cache.get(cache_key)
        if cached and (self.settings.dry_run or not cached.is_mock):
            await self.cache.record_ledger(
                product="stt", model=model, cache_hit=True, is_mock=cached.is_mock
            )
            if on_progress:
                await on_progress(1, 1)
            return self._offset_response(cached.response_body, 0, cache_hit=True, is_mock=cached.is_mock)

        filename = wav_path.name if wav_path.suffix else f"{wav_path.name}.wav"
        api_headers = {"api-subscription-key": self.settings.sarvam_api_key}
        slot_id = await self.cache.reserve_live_slot(product="stt", model=model)
        t0 = time.monotonic()

        try:
            async with httpx.AsyncClient(timeout=max(30.0, float(self.settings.sarvam_stt_timeout_sec))) as client:
                if on_progress:
                    await on_progress(0, 4)

                # 1. Initialize batch job
                r_init = await client.post(
                    endpoint,
                    json={"job_parameters": job_params},
                    headers=api_headers,
                )
                if r_init.status_code >= 400:
                    raise RuntimeError(f"STT batch init HTTP {r_init.status_code}: {r_init.text[:300]}")
                init_body = r_init.json()
                job_id = str(init_body.get("job_id") or "")
                container_type = str(init_body.get("storage_container_type") or "")
                if not job_id:
                    raise RuntimeError(f"STT batch init returned no job_id: {init_body}")

                # 2. Request pre-signed upload URL
                r_up_links = await client.post(
                    f"{endpoint}/upload-files",
                    json={"job_id": job_id, "files": [filename]},
                    headers=api_headers,
                )
                if r_up_links.status_code >= 400:
                    raise RuntimeError(f"STT batch upload-files HTTP {r_up_links.status_code}: {r_up_links.text[:300]}")
                up_info = (r_up_links.json().get("upload_urls") or {}).get(filename) or {}
                upload_url = str(up_info.get("file_url") or "")
                if urlparse(upload_url).scheme != "https":
                    raise RuntimeError("STT batch upload URL missing or non-HTTPS.")

                # 3. Upload raw WAV bytes directly to storage (never send API key to storage origin!)
                put_headers = {"Content-Type": "audio/wav"}
                if container_type.lower().startswith("azure") or "blob.core.windows.net" in upload_url.lower():
                    put_headers["x-ms-blob-type"] = "BlockBlob"
                r_put = await client.put(upload_url, content=audio_bytes, headers=put_headers)
                if r_put.status_code >= 400:
                    raise RuntimeError(f"STT batch blob PUT HTTP {r_put.status_code}: {r_put.text[:240]}")
                if on_progress:
                    await on_progress(1, 4)

                # 4. Start processing
                r_start = await client.post(f"{endpoint}/{job_id}/start", headers=api_headers)
                if r_start.status_code >= 400:
                    raise RuntimeError(f"STT batch start HTTP {r_start.status_code}: {r_start.text[:300]}")
                if on_progress:
                    await on_progress(2, 4)

                # 5. Poll job status until Completed / Failed
                deadline = time.monotonic() + timeout_sec
                status_body: Dict[str, Any] = {}
                while True:
                    if time.monotonic() > deadline:
                        raise RuntimeError(f"STT batch job {job_id} timed out after {int(timeout_sec)}s.")
                    await asyncio.sleep(poll_interval_sec)
                    r_st = await client.get(f"{endpoint}/{job_id}/status", headers=api_headers)
                    if r_st.status_code >= 400:
                        raise RuntimeError(f"STT batch status HTTP {r_st.status_code}: {r_st.text[:300]}")
                    status_body = r_st.json()
                    state = str(status_body.get("job_state") or "")
                    if state == "Completed":
                        break
                    if state in ("PartiallyCompleted",):
                        if int(status_body.get("successful_files_count") or 0) > 0:
                            break
                        raise RuntimeError(f"STT batch job {job_id} partially completed with 0 succeeded files.")
                    if state == "Failed":
                        raise RuntimeError(
                            f"STT batch job {job_id} failed: {status_body.get('error_message') or status_body}"
                        )
                if on_progress:
                    await on_progress(3, 4)

                # 6. Resolve output filename and download JSON result
                out_name = "0.json"
                details = status_body.get("job_details") or []
                if details and isinstance(details[0], dict):
                    outputs = details[0].get("outputs") or []
                    if outputs and isinstance(outputs[0], dict) and outputs[0].get("file_name"):
                        out_name = str(outputs[0]["file_name"])

                r_dl_links = await client.post(
                    f"{endpoint}/download-files",
                    json={"job_id": job_id, "files": [out_name]},
                    headers=api_headers,
                )
                if r_dl_links.status_code >= 400:
                    raise RuntimeError(f"STT batch download-files HTTP {r_dl_links.status_code}: {r_dl_links.text[:300]}")
                dl_info = (r_dl_links.json().get("download_urls") or {}).get(out_name) or {}
                dl_url = str(dl_info.get("file_url") or "")
                if urlparse(dl_url).scheme != "https":
                    raise RuntimeError("STT batch download URL missing or non-HTTPS.")

                r_res = await client.get(dl_url, follow_redirects=False)
                if r_res.status_code >= 400:
                    raise RuntimeError(f"STT batch result GET HTTP {r_res.status_code}")
                body = r_res.json()
        except Exception as exc:
            await self.cache.finalize_live_slot(slot_id, status="failed")
            raise RuntimeError(sanitize_secret(str(exc), self.settings.sarvam_api_key)) from exc

        elapsed_ms = (time.monotonic() - t0) * 1000.0
        await self.cache.finalize_live_slot(slot_id, status="ok")
        if str(body.get("transcript") or "").strip() or (body.get("words") or []) or (body.get("segments") or []):
            await self.cache.put(
                cache_key=cache_key,
                product="stt",
                model=model,
                endpoint=endpoint,
                request_json={"audio_sha256": audio_hash, **job_params},
                response_status=200,
                response_headers={"x-stt-mode": "batch"},
                response_body=body,
                ttfa_ms=elapsed_ms,
                total_latency_ms=elapsed_ms,
                repro_curl=f"# Batch STT job {job_id} on {endpoint}",
                request_id=str(body.get("request_id") or job_id),
                is_mock=False,
            )
        if on_progress:
            await on_progress(4, 4)
        return self._offset_response(body, 0, cache_hit=False, is_mock=False)

    async def transcribe_file(
        self,
        wav_path: Path,
        language_code: str = "unknown",
        on_progress: Optional[Callable[[int, int], Awaitable[None]]] = None,
    ) -> Dict[str, Any]:
        """
        Transcribe arbitrary-length WAV:
        - >30s live clips: single-pass Sarvam Saaras Batch API (`/speech-to-text/job/v1`) so
          there are ZERO 28s chunk-edge splits (falls back to chunked REST on error).
        - <=30s clips (or DRY_RUN): fast REST `/speech-to-text`.
        """
        total_ms = await get_audio_duration_ms(wav_path)
        if total_ms > int(SAARAS_REST_MAX_SEC * 1000) and not self.settings.dry_run:
            try:
                batch_res = await self.transcribe_file_batch(
                    wav_path, language_code=language_code, on_progress=on_progress
                )
                batch_transcript = str(batch_res.get("transcript") or "").strip()
                batch_words = batch_res.get("words") or []
                batch_lang = batch_res.get("language_code") or language_code
                segments = group_words_into_segments(
                    batch_words,
                    fallback_transcript=batch_transcript,
                    fallback_duration_ms=total_ms,
                )
                return {
                    "language_code": batch_lang,
                    "transcript": batch_transcript,
                    "words": batch_words,
                    "segments": segments,
                    "cache_hit": bool(batch_res.get("cache_hit")),
                }
            except LiveBudgetExceededError:
                raise
            except Exception as exc:
                logger.warning(
                    "Saaras Batch STT unavailable (%s); falling back to chunked REST.",
                    sanitize_secret(str(exc), self.settings.sarvam_api_key)[:240],
                )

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
