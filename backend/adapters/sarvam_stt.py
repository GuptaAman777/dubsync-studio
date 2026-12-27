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


def normalize_diarized_entries(raw_entries: List[Dict[str, Any]]) -> List[Dict[str, Any]]:
    """Normalize diarized_transcript.entries speaker IDs to speaker_0..speaker_3 by first appearance."""
    mapping: Dict[str, str] = {}
    out: List[Dict[str, Any]] = []
    for entry in raw_entries or []:
        if not isinstance(entry, dict):
            continue
        raw_spk = str(entry.get("speaker_id") if entry.get("speaker_id") is not None else "0").strip() or "0"
        if raw_spk not in mapping:
            idx = min(3, len(mapping))
            mapping[raw_spk] = f"speaker_{idx}"
        s_raw = entry.get("start_time_seconds", entry.get("start", 0.0))
        e_raw = entry.get("end_time_seconds", entry.get("end", 0.0))
        try:
            start_s = max(0.0, float(s_raw or 0.0))
            end_s = max(start_s, float(e_raw or start_s))
        except (TypeError, ValueError):
            continue
        text = str(entry.get("transcript") or entry.get("text") or "").strip()
        out.append(
            {
                "transcript": text,
                "start_time_seconds": round(start_s, 3),
                "end_time_seconds": round(end_s, 3),
                "speaker_id": mapping[raw_spk],
            }
        )
    return out


def assign_speaker_to_words(
    words: List[Dict[str, Any]], entries: List[Dict[str, Any]]
) -> List[Dict[str, Any]]:
    """Assign each word a `source_speaker_label` by max temporal overlap with diarized entries."""
    if not words or not entries:
        return words
    out: List[Dict[str, Any]] = []
    for w in words:
        ws = float(w.get("start") or 0.0)
        we = max(ws, float(w.get("end") or ws))
        best_spk = str(w.get("source_speaker_label") or "")
        best_ov = 0.0
        for e in entries:
            es = float(e.get("start_time_seconds") or 0.0)
            ee = max(es, float(e.get("end_time_seconds") or es))
            ov = min(we, ee) - max(ws, es)
            if ov > best_ov:
                best_ov = ov
                best_spk = str(e.get("speaker_id") or "")
        if not best_spk:
            mid = 0.5 * (ws + we)
            nearest = min(
                entries,
                key=lambda e: abs(mid - 0.5 * (float(e.get("start_time_seconds") or 0.0) + float(e.get("end_time_seconds") or 0.0))),
            )
            best_spk = str(nearest.get("speaker_id") or "speaker_0")
        out.append({**w, "source_speaker_label": best_spk})
    return out


def group_diarized_words_by_entry(
    words: List[Dict[str, Any]],
    entries: List[Dict[str, Any]],
    *,
    fallback_duration_ms: int = 4000,
    pause_split_ms: int = 500,
    target_max_ms: int = 12500,
    min_seg_ms: int = 1200,
    max_chars: int = 220,
) -> Optional[List[Dict[str, Any]]]:
    """
    Align Saaras Batch `words` sequentially to `diarized_transcript.entries` when they match 1:1.
    Saaras v4 emits words in speaker-turn order when speakers overlap, so global `start` timestamps
    can jump backward between turns. Grouping inside each entry keeps speakers pure and monotonic.
    Returns None if `words` and `entries` do not align 1:1 sequentially.
    """
    import unicodedata

    if not words or not entries:
        return None

    def _norm(s: Any) -> str:
        return unicodedata.normalize("NFC", str(s or "").strip())

    slices: List[tuple[Dict[str, Any], List[Dict[str, Any]]]] = []
    cursor = 0
    for entry in entries:
        toks = [_norm(t) for t in str(entry.get("transcript") or "").split() if _norm(t)]
        if not toks:
            continue
        if cursor + len(toks) > len(words):
            return None
        chunk = words[cursor : cursor + len(toks)]
        if any(_norm(w.get("text")) != tok for w, tok in zip(chunk, toks)):
            return None
        slices.append((entry, chunk))
        cursor += len(toks)

    if cursor != len(words) or not slices:
        return None

    combined: List[tuple[int, Dict[str, Any]]] = []
    for entry_idx, (entry, chunk) in enumerate(slices):
        spk = str(entry.get("speaker_id") or "speaker_0")
        # Keep timestamps monotonic inside a single entry defensively.
        tagged_chunk: List[Dict[str, Any]] = []
        prev_start = 0.0
        for w in chunk:
            try:
                ws = max(0.0, float(w.get("start") or 0.0))
                we = max(ws, float(w.get("end") or ws))
            except (TypeError, ValueError):
                continue
            if tagged_chunk and ws < prev_start:
                ws = prev_start
                we = max(ws, we)
            prev_start = ws
            tagged_chunk.append(
                {
                    **w,
                    "start": ws,
                    "end": we,
                    "source_speaker_label": spk,
                }
            )
        if not tagged_chunk:
            continue
        try:
            entry_segs = group_words_into_segments(
                tagged_chunk,
                fallback_transcript=str(entry.get("transcript") or ""),
                fallback_duration_ms=fallback_duration_ms,
                pause_split_ms=pause_split_ms,
                target_max_ms=target_max_ms,
                min_seg_ms=min_seg_ms,
                max_chars=max_chars,
            )
        except ValueError:
            entry_segs = split_diarized_entries_into_segments(
                [entry], max_chars=max_chars, target_max_ms=target_max_ms
            )
        for seg in entry_segs:
            seg["source_speaker_label"] = spk
            combined.append((entry_idx, seg))

    combined.sort(key=lambda item: (int(item[1]["start_ms"]), int(item[1]["end_ms"]), item[0]))
    out: List[Dict[str, Any]] = []
    for idx, (_, seg) in enumerate(combined):
        seg["order_index"] = idx
        out.append(seg)
    return out


def _words_are_monotonic(words: List[Dict[str, Any]]) -> bool:
    prev = -1.0
    for w in words:
        try:
            a = float(w.get("start") or 0.0)
            b = float(w.get("end") or a)
        except (TypeError, ValueError):
            return False
        if a < 0.0 or b < a or a < prev:
            return False
        prev = a
    return True


def split_diarized_entries_into_segments(
    entries: List[Dict[str, Any]],
    *,
    max_chars: int = 220,
    target_max_ms: int = 12500,
) -> List[Dict[str, Any]]:
    """Fallback when batch diarization omits word timestamps: split long turns by sentence/duration."""
    import re

    segments: List[Dict[str, Any]] = []
    for e in entries:
        text = str(e.get("transcript") or "").strip()
        if not text:
            continue
        spk = str(e.get("speaker_id") or "speaker_0")
        start_ms = int(round(float(e.get("start_time_seconds") or 0.0) * 1000))
        end_ms = max(start_ms + 300, int(round(float(e.get("end_time_seconds") or 0.0) * 1000)))
        dur_ms = end_ms - start_ms

        if len(text) <= max_chars and dur_ms <= target_max_ms:
            segments.append(
                {
                    "order_index": len(segments),
                    "start_ms": start_ms,
                    "end_ms": end_ms,
                    "source_text": text,
                    "source_speaker_label": spk,
                }
            )
            continue

        parts = [p.strip() for p in re.split(r"(?<=[.!?।॥])\s+", text) if p.strip()]
        chunks: List[str] = []
        cur = ""
        for p in parts:
            cand = f"{cur} {p}".strip() if cur else p
            if cur and len(cand) > max_chars:
                chunks.append(cur)
                cur = p
            else:
                cur = cand
        if cur:
            chunks.append(cur)

        total_chars = max(1, sum(len(c) for c in chunks))
        cursor = start_ms
        for idx, c in enumerate(chunks):
            span = int(round(dur_ms * len(c) / total_chars)) if idx < len(chunks) - 1 else (end_ms - cursor)
            seg_end = max(cursor + 200, end_ms if idx == len(chunks) - 1 else min(end_ms, cursor + span))
            segments.append(
                {
                    "order_index": len(segments),
                    "start_ms": cursor,
                    "end_ms": seg_end,
                    "source_text": c,
                    "source_speaker_label": spk,
                }
            )
            cursor = seg_end
    return segments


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
    Group word-level timestamps [{text, start, end, source_speaker_label?}] into bounded,
    natural dubbing sentences. Forces a boundary whenever `source_speaker_label` changes.
    Handles titles, initials, split decimals, double danda, closing quotes, and Indic weak connectors.
    Raises ValueError for invalid timestamps or indivisible text exceeding max_chars.
    """
    import math
    import re
    import unicodedata

    if max_chars < 1 or min_seg_ms < 0 or target_max_ms < 1:
        raise ValueError("invalid grouping limits")
    rows: List[tuple[str, int, int, Optional[str]]] = []
    segments: List[Dict[str, Any]] = []
    # Seed lists only; keep locale-specific review open for Indic connectors.
    weak = {
        "और", "या", "लेकिन", "क्योंकि", "के", "की", "का", "कि",
        "மற்றும்", "அல்லது", "మరియు", "లేదా", "ଏବଂ", "କିମ୍ବା", "അല്ലെങ്കിൽ", "പക്ഷേ",
    }
    closers = "\"'”’»)]}"
    strong = (".", "!", "?", "।", "॥", "…", "؟", "。", "！", "？")
    clause = (",", ";", ":", "—", "،", "؛")

    def clean(t: Any) -> str:
        return unicodedata.normalize("NFC", str(t or "").strip())

    def joined(items: List[tuple[str, int, int, Optional[str]]]) -> str:
        text = " ".join(t for t, _, _, _ in items)
        return re.sub(r" +([.,!?;:।॥…؟،؛。！？’”\)\]])", r"\1", text)

    def ms(t: Any) -> int:
        value = float(t)
        if not math.isfinite(value) or value < 0:
            raise ValueError("invalid timestamp")
        return round(value * 1000)

    for w in words or []:
        tok = clean(w.get("text"))
        if not tok:
            continue
        a, b = ms(w["start"]), ms(w["end"])
        if b < a or (rows and a < rows[-1][1]):
            raise ValueError("timestamps must be ordered")
        spk = str(w.get("source_speaker_label")).strip() if w.get("source_speaker_label") else None
        rows.append((tok, a, b, spk))

    if not rows:
        fallback = clean(fallback_transcript)
        if not fallback:
            return []
        if len(fallback) > max_chars:
            raise ValueError("untimed transcript needs aligned chunks")
        return [
            {
                "order_index": 0,
                "start_ms": 0,
                "end_ms": max(1000, fallback_duration_ms),
                "source_text": fallback,
            }
        ]

    # Repair split decimal tokens across tight timing gaps (<= 80 ms),
    # and strip spurious dangling-word periods before lowercase words across normal gaps (< pause_split_ms).
    merged: List[tuple[str, int, int, Optional[str]]] = []
    for i, (tok, a, b, spk) in enumerate(rows):
        if merged:
            prev, start, end, prev_spk = merged[-1]
            same_spk = prev_spk == spk
            gap_ms = a - end
            if same_spk and gap_ms <= 80:
                if (
                    re.fullmatch(r"\d+", prev)
                    and tok == "."
                    and i + 1 < len(rows)
                    and rows[i + 1][0][:1].isdecimal()
                    and rows[i + 1][1] - b <= 80
                ):
                    merged[-1] = (prev + tok, start, max(end, b), prev_spk)
                    continue
                if re.fullmatch(r"\d+\.", prev) and tok[:1].isdecimal():
                    merged[-1] = (prev + tok, start, max(end, b), prev_spk)
                    continue
            if (
                same_spk
                and gap_ms < pause_split_ms
                and prev.endswith(".")
                and not prev.endswith("...")
                and _bare_lower(prev) in _DANGLING_WORDS
                and _bare_lower(prev) != "then"
                and tok[0].islower()
            ):
                merged[-1] = (prev[:-1], start, end, prev_spk)
        merged.append((tok, a, b, spk))
    rows = merged

    def boundary(i: int) -> tuple[int, bool]:
        tok, _, end, _ = rows[i]
        tok = tok.rstrip(closers)
        nxt = rows[i + 1] if i + 1 < len(rows) else None
        gap = max(0, nxt[1] - end) if nxt else 0
        title = tok.casefold() in {"dr.", "mr.", "mrs.", "ms.", "prof.", "डॉ."}
        initial = re.fullmatch(r"(?:[A-Za-z]\.)+", tok)
        abbrev = bool(nxt and (title or (initial and gap < pause_split_ms)))
        dangling = _is_dangling_token(tok) or tok.rstrip(".,;:") in weak
        if abbrev or (dangling and not tok.endswith(("।", "॥", "!", "?"))):
            return -1, False
        sentence = tok.endswith(strong)
        part = tok.endswith(clause)
        score = (10 if sentence else 6 if part else 0) + min(5, gap // 100)
        return score, sentence or gap >= pause_split_ms or (part and gap >= 350)

    i = 0
    while i < len(rows):
        seg_spk = rows[i][3]
        best: Optional[tuple[int, int]] = None
        j = i
        end = rows[i][1]
        speaker_changed = False
        while j < len(rows):
            if j > i and rows[j][3] != seg_spk:
                speaker_changed = True
                break
            text = joined(rows[i : j + 1])
            if len(text) > max_chars:
                break
            end = max(end, rows[j][2])
            duration = end - rows[i][1]
            score, natural = boundary(j)
            j += 1
            if duration >= min_seg_ms and score >= 0:
                best = max(best or (-1, i), (score, j))
                if natural:
                    best = (score, j)
                    break
            if duration >= target_max_ms:
                break
        if j == i:
            raise ValueError(f"token {i} exceeds the character cap")
        stop = j if speaker_changed or j == len(rows) or best is None else best[1]
        text = joined(rows[i:stop])
        start = rows[i][1]
        seg_end = max(t[2] for t in rows[i:stop])
        if stop < len(rows):
            seg_end = min(seg_end, rows[stop][1])
        if seg_end <= start:
            raise ValueError("cannot assign a positive interval to this group")
        seg_obj: Dict[str, Any] = {
            "order_index": len(segments),
            "start_ms": start,
            "end_ms": seg_end,
            "source_text": text,
        }
        if seg_spk:
            seg_obj["source_speaker_label"] = seg_spk
        segments.append(seg_obj)
        i = stop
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
        with_diarization: bool = False,
        num_speakers: Optional[int] = None,
        poll_interval_sec: float = 1.5,
        timeout_sec: float = 180.0,
    ) -> Dict[str, Any]:
        """
        Transcribe audio in ONE full-context pass via Sarvam Saaras Batch API
        (`/speech-to-text/job/v1`), eliminating 28s chunk-edge sentence breaks and
        optionally enabling native speaker diarization (`with_diarization`, `num_speakers` 1-4).
        Lifecycle: init -> upload-files -> PUT blob -> start -> poll status -> download-files -> GET JSON.
        """
        audio_bytes = wav_path.read_bytes()
        audio_hash = hash_bytes(audio_bytes)
        base_url = self.settings.sarvam_base_url.rstrip("/")
        model = self.settings.sarvam_stt_model
        endpoint = f"{base_url}/speech-to-text/job/v1"
        safe_num_speakers = max(1, min(4, int(num_speakers))) if num_speakers is not None else None
        job_params: Dict[str, Any] = {
            "model": model,
            "mode": mode,
            "language_code": language_code or "unknown",
            "timestamp_granularity": "word",
        }
        if with_diarization:
            job_params["with_diarization"] = True
            if safe_num_speakers is not None:
                job_params["num_speakers"] = safe_num_speakers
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

        if self.settings.dry_run:
            dur_ms = await get_audio_duration_ms(wav_path)
            body = mock_transcribe_words(
                dur_ms,
                language_code=language_code,
                with_diarization=with_diarization,
                num_speakers=safe_num_speakers,
            )
            await self.cache.put(
                cache_key=cache_key,
                product="stt",
                model=model,
                endpoint=endpoint,
                request_json={"audio_sha256": audio_hash, **job_params},
                response_status=200,
                response_headers={"x-mock": "true", "x-stt-mode": "batch"},
                response_body=body,
                ttfa_ms=65.0,
                total_latency_ms=65.0,
                repro_curl=f"# DRY_RUN mock batch STT on {endpoint}",
                request_id=body.get("request_id"),
                is_mock=True,
            )
            await self.cache.record_ledger(product="stt", model=model, cache_hit=False, is_mock=True)
            if on_progress:
                await on_progress(1, 1)
            return self._offset_response(body, 0, cache_hit=False, is_mock=True)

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

                # 5. Poll job status until Completed / Failed (tolerate transient 5xx/429/network blips)
                deadline = time.monotonic() + timeout_sec
                status_body: Dict[str, Any] = {}
                consecutive_transient = 0
                while True:
                    if time.monotonic() > deadline:
                        raise RuntimeError(f"STT batch job {job_id} timed out after {int(timeout_sec)}s.")
                    await asyncio.sleep(poll_interval_sec)
                    try:
                        r_st = await client.get(f"{endpoint}/{job_id}/status", headers=api_headers)
                    except httpx.TransportError as exc:
                        consecutive_transient += 1
                        if consecutive_transient >= 5:
                            raise RuntimeError(f"STT batch status transport error ({consecutive_transient}x): {exc}") from exc
                        continue
                    if r_st.status_code in (429, 500, 502, 503, 504):
                        consecutive_transient += 1
                        if consecutive_transient >= 5:
                            raise RuntimeError(
                                f"STT batch status HTTP {r_st.status_code} repeatedly ({consecutive_transient}x): {r_st.text[:300]}"
                            )
                        continue
                    consecutive_transient = 0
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
        if (
            str(body.get("transcript") or "").strip()
            or (body.get("words") or [])
            or (body.get("segments") or [])
            or ((body.get("diarized_transcript") or {}).get("entries") or [])
        ):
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
        *,
        with_diarization: bool = False,
        num_speakers: Optional[int] = None,
    ) -> Dict[str, Any]:
        """
        Transcribe arbitrary-length WAV:
        - When `with_diarization=True`: ALWAYS use Sarvam Saaras Batch API (`/speech-to-text/job/v1`)
          even for <=28s clips (and never fall back to chunked REST, which breaks speaker IDs).
        - >30s live solo clips: single-pass Batch API (falls back to chunked REST on error).
        - <=30s solo clips (or DRY_RUN solo): fast REST `/speech-to-text`.
        """
        total_ms = await get_audio_duration_ms(wav_path)
        safe_num_speakers = max(1, min(4, int(num_speakers))) if num_speakers is not None else None
        if with_diarization:
            batch_res = await self.transcribe_file_batch(
                wav_path,
                language_code=language_code,
                on_progress=on_progress,
                with_diarization=True,
                num_speakers=safe_num_speakers,
            )
            batch_transcript = str(batch_res.get("transcript") or "").strip()
            batch_words = batch_res.get("words") or []
            batch_entries = (batch_res.get("diarized_transcript") or {}).get("entries") or []
            batch_lang = batch_res.get("language_code") or language_code
            if batch_words and batch_entries:
                segments = group_diarized_words_by_entry(
                    batch_words,
                    batch_entries,
                    fallback_duration_ms=total_ms,
                )
                if segments is None:
                    if _words_are_monotonic(batch_words):
                        tagged_words = assign_speaker_to_words(batch_words, batch_entries)
                        segments = group_words_into_segments(
                            tagged_words,
                            fallback_transcript=batch_transcript,
                            fallback_duration_ms=total_ms,
                        )
                    else:
                        logger.info(
                            "Saaras diarized words are non-monotonic and not 1:1 with entries; using entry-level splitting."
                        )
                        segments = split_diarized_entries_into_segments(batch_entries)
            elif batch_entries:
                segments = split_diarized_entries_into_segments(batch_entries)
            else:
                segments = group_words_into_segments(
                    batch_words,
                    fallback_transcript=batch_transcript,
                    fallback_duration_ms=total_ms,
                )
                for seg in segments:
                    seg.setdefault("source_speaker_label", "speaker_0")
            return {
                "language_code": batch_lang,
                "transcript": batch_transcript,
                "words": batch_words,
                "diarized_transcript": {"entries": batch_entries},
                "segments": segments,
                "cache_hit": bool(batch_res.get("cache_hit")),
            }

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

        # Defensively clamp minor backward timestamp jumps across chunk boundaries
        monotonic_words: List[Dict[str, Any]] = []
        prev_start = 0.0
        for w in all_words:
            try:
                ws = max(0.0, float(w.get("start") or 0.0))
                we = max(ws, float(w.get("end") or ws))
            except (TypeError, ValueError):
                continue
            if monotonic_words and ws < prev_start:
                ws = prev_start
                we = max(ws, we)
            prev_start = ws
            monotonic_words.append({**w, "start": round(ws, 3), "end": round(we, 3)})

        full_transcript = " ".join(transcripts).strip()
        segments = group_words_into_segments(
            monotonic_words, fallback_transcript=full_transcript, fallback_duration_ms=total_ms
        )
        return {
            "language_code": detected_lang,
            "transcript": full_transcript,
            "words": monotonic_words,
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
            w_item: Dict[str, Any] = {
                "text": w.get("text", ""),
                "start": round(float(w.get("start") or 0.0) + offset_sec, 3),
                "end": round(float(w.get("end") or 0.0) + offset_sec, 3),
            }
            if w.get("source_speaker_label"):
                w_item["source_speaker_label"] = str(w["source_speaker_label"])
            words.append(w_item)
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
        raw_diarized = (body.get("diarized_transcript") or {}).get("entries") or []
        norm_entries = normalize_diarized_entries(raw_diarized)
        if offset_sec and norm_entries:
            for e in norm_entries:
                e["start_time_seconds"] = round(e["start_time_seconds"] + offset_sec, 3)
                e["end_time_seconds"] = round(e["end_time_seconds"] + offset_sec, 3)
        res_out: Dict[str, Any] = {
            "request_id": body.get("request_id"),
            "transcript": body.get("transcript", ""),
            "language_code": body.get("language_code"),
            "words": words,
            "cache_hit": cache_hit,
            "is_mock": is_mock,
        }
        if norm_entries:
            res_out["diarized_transcript"] = {"entries": norm_entries}
        return res_out
