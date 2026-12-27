"""Sarvam bulbul:v4-pro (Beta) and bulbul:v4-flash (Public Baseline) TTS adapter."""

from __future__ import annotations

import base64
import io
import json
import logging
import math
import re
import struct
import wave
from dataclasses import dataclass
from pathlib import Path
from typing import Any, Dict, List, Literal, Optional, Tuple

import numpy as np

from backend.adapters.base import build_sanitized_json_curl, post_json_raw
from backend.adapters.mock_provider import mock_synthesize_wav
from backend.analysis.audio_qa import analyze_tts_audio
from backend.config import (
    BASELINE_MAX_CHARS,
    DEFAULT_SPEAKER_BY_LANG,
    DICT_ID_RE,
    PRO_EMOTION_TAGS,
    PRO_MAX_CHARS,
    PRO_REST_SAMPLE_RATES,
    PRO_SOUND_TAGS,
    PRO_STREAM_SAMPLE_RATES,
    Settings,
    get_settings,
    resolve_tts_model_for_speaker,
    sanitize_secret,
    supports_emotion_tags,
    validate_speaker_for_model,
)
from backend.core.cache import RequestCache, compute_cache_key

logger = logging.getLogger("dubsync.tts")

_TAG_STRIP_RE = re.compile(
    r"</?(?:happy|sad|angry|fear|confused|lust|whisper|shout)\s*>"
    r"|\[/?(?:LAUGH|CRY|SIGH|COUGH|YAWN|CHUCKLE|GASP|GROAN|WHISPER|SHOUT|LAUGHING|CRYING|SIGHING|COUGHING|PAUSE|BREATH)\]"
    r"|\((?:whispering|laughing|crying|sighing|coughing|shouting|angry|sad|happy|pause|chuckles)\)"
    r"|\*[^*\n]{1,24}\*",
    re.IGNORECASE,
)


class SilentTTSAudioError(RuntimeError):
    """Raised when Sarvam TTS returns corrupt, truncated, or silent WAV audio."""


@dataclass(frozen=True)
class WavValidationResult:
    duration_ms: float
    sample_rate: int
    channels: int
    peak_dbfs: float
    rms_dbfs: float


def validate_wav_payload(
    audio_bytes: bytes,
    *,
    min_duration_ms: float = 40.0,
    min_peak_dbfs: float = -60.0,
    min_rms_dbfs: float = -65.0,
) -> WavValidationResult:
    """Read-only PCM validation. Never mutates audio_bytes (preserves Exact Clean Voice)."""
    if not audio_bytes or len(audio_bytes) < 44 or audio_bytes[:4] != b"RIFF" or audio_bytes[8:12] != b"WAVE":
        raise SilentTTSAudioError("Invalid or truncated WAV header")

    try:
        with wave.open(io.BytesIO(audio_bytes), "rb") as wf:
            nchannels = wf.getnchannels()
            sampwidth = wf.getsampwidth()
            framerate = wf.getframerate()
            nframes = wf.getnframes()
            raw_frames = wf.readframes(nframes)
    except (wave.Error, EOFError, OSError) as exc:
        raise SilentTTSAudioError(f"Unreadable WAV container: {exc}") from exc

    if nframes <= 0 or framerate < 8000 or nchannels not in (1, 2) or sampwidth not in (2, 3, 4):
        raise SilentTTSAudioError(
            f"Invalid WAV format (frames={nframes}, sr={framerate}, ch={nchannels}, width={sampwidth})"
        )

    expected_bytes = nframes * nchannels * sampwidth
    if len(raw_frames) != expected_bytes:
        raise SilentTTSAudioError(
            f"Truncated WAV body (got {len(raw_frames)} bytes, expected {expected_bytes})"
        )

    duration_ms = (nframes / framerate) * 1000.0
    if duration_ms < min_duration_ms:
        raise SilentTTSAudioError(f"WAV duration too short ({duration_ms:.1f} ms)")

    if sampwidth == 2:
        samples = np.frombuffer(raw_frames, dtype="<i2").astype(np.float32) / 32768.0
    elif sampwidth == 4:
        samples = np.frombuffer(raw_frames, dtype="<i4").astype(np.float32) / 2147483648.0
    else:
        raw_u8 = np.frombuffer(raw_frames, dtype=np.uint8).reshape(-1, 3)
        signed = (
            raw_u8[:, 0].astype(np.int32)
            | (raw_u8[:, 1].astype(np.int32) << 8)
            | (raw_u8[:, 2].astype(np.int32) << 16)
        )
        signed = np.where(signed >= 0x800000, signed - 0x1000000, signed)
        samples = signed.astype(np.float32) / 8388608.0

    if samples.size == 0 or not np.all(np.isfinite(samples)):
        raise SilentTTSAudioError("WAV contains NaN/Inf or zero samples")

    peak = float(np.max(np.abs(samples)))
    rms = float(np.sqrt(np.mean(samples * samples)))
    peak_dbfs = 20.0 * math.log10(peak) if peak > 0.0 else -120.0
    rms_dbfs = 20.0 * math.log10(rms) if rms > 0.0 else -120.0

    if peak == 0.0 or peak_dbfs < min_peak_dbfs or rms_dbfs < min_rms_dbfs:
        raise SilentTTSAudioError(
            f"Silent WAV response (peak={peak_dbfs:.1f} dBFS, rms={rms_dbfs:.1f} dBFS, dur={duration_ms:.0f} ms)"
        )

    return WavValidationResult(
        duration_ms=duration_ms,
        sample_rate=framerate,
        channels=nchannels,
        peak_dbfs=round(peak_dbfs, 2),
        rms_dbfs=round(rms_dbfs, 2),
    )


def format_tagged_text(dub_text: str, pro_params: Dict[str, Any]) -> str:
    """
    Build exact bulbul:v4-pro tagged script per docs/bulbul_v4_pro.md:
    - At most 1 emotion tag placed BEFORE the sentence.
    - At most 2 sound tags (never closed).
    - Strip any pre-existing duplicate tags from dub_text first.
    """
    clean = _TAG_STRIP_RE.sub("", dub_text or "").strip()
    if not clean:
        return ""

    emotion = pro_params.get("emotion_tag")
    sounds = [s for s in (pro_params.get("sound_tags") or []) if s in PRO_SOUND_TAGS][:2]

    prefix = f"<{emotion}>" if emotion in PRO_EMOTION_TAGS else ""
    sound_str = (" " + " ".join(f"[{s}]" for s in sounds)) if sounds else ""

    result = f"{prefix}{clean}{sound_str}".strip()
    if len(result) > PRO_MAX_CHARS:
        # Preserve tags while truncating cleanly at a word boundary under 500 chars
        # (hard-slice when no space exists before budget)
        budget = max(1, PRO_MAX_CHARS - len(prefix) - len(sound_str))
        head = clean[:budget]
        trimmed = head.rsplit(" ", 1)[0] if " " in head else head
        result = f"{prefix}{trimmed}{sound_str}".strip()
    return result


def repair_wav_header_sizes(wav_bytes: bytes) -> bytes:
    """
    Patch placeholder/streaming RIFF & data chunk sizes (e.g. 0xFFFFFFFF or 0) in PCM WAV bytes
    so stdlib `wave`, ffprobe, and browsers all see the true byte length.
    """
    if len(wav_bytes) < 44 or wav_bytes[:4] != b"RIFF" or wav_bytes[8:12] != b"WAVE":
        return wav_bytes
    total_len = len(wav_bytes)
    buf = bytearray(wav_bytes)
    declared_riff = struct.unpack_from("<I", buf, 4)[0]
    if declared_riff != total_len - 8:
        struct.pack_into("<I", buf, 4, total_len - 8)
    pos = 12
    while pos + 8 <= total_len:
        chunk_id = bytes(buf[pos : pos + 4])
        chunk_size = struct.unpack_from("<I", buf, pos + 4)[0]
        data_start = pos + 8
        remaining = total_len - data_start
        if chunk_id == b"data":
            if chunk_size == 0 or chunk_size > remaining:
                patched_size = remaining
                if chunk_size == 0 and remaining > 8:
                    # Avoid folding trailing RIFF metadata chunks (e.g. LIST/INFO/PEAK) into PCM audio
                    _trailing_tags = (b"LIST", b"INFO", b"PEAK", b"cue ", b"smpl", b"id3 ", b"JUNK", b"bext", b"fact")
                    scan_start = max(data_start, total_len - min(remaining, 131072))
                    # Align scan to 2-byte boundary relative to data_start
                    if (scan_start - data_start) & 1:
                        scan_start += 1
                    for cand_pos in range(scan_start, total_len - 8, 2):
                        if bytes(buf[cand_pos : cand_pos + 4]) in _trailing_tags:
                            cand_size = struct.unpack_from("<I", buf, cand_pos + 4)[0]
                            cand_end = cand_pos + 8 + cand_size + (cand_size & 1)
                            if cand_end == total_len or (
                                cand_end + 8 <= total_len
                                and bytes(buf[cand_end : cand_end + 4]) in _trailing_tags
                            ):
                                patched_size = cand_pos - data_start
                                break
                struct.pack_into("<I", buf, pos + 4, patched_size)
            break
        # Advance to next chunk (chunks are 2-byte aligned)
        if chunk_size > remaining:
            break
        pos = data_start + chunk_size + (chunk_size & 1)
    return bytes(buf)


_EMAIL_RE = re.compile(r"\b([A-Za-z0-9._%+-]+)@([A-Za-z0-9.-]+)\.([A-Za-z]{2,})\b")


def normalize_spoken_tokens_for_tts(text: str, language_code: str) -> str:
    """Prevent Bulbul Indic G2P from spelling raw ASCII emails slowly letter-by-letter."""
    if not text or "@" not in text or (language_code or "").startswith("en"):
        return text
    if (language_code or "").startswith("hi"):
        return _EMAIL_RE.sub(
            lambda m: f"{m.group(1)} ऐट {m.group(2).replace('.', ' डॉट ')} डॉट {m.group(3)}",
            text,
        )
    return _EMAIL_RE.sub(
        lambda m: f"{m.group(1)} at {m.group(2).replace('.', ' dot ')} dot {m.group(3)}",
        text,
    )


def strip_pro_tags(text: str) -> str:
    """Strip Pro emotion/sound tags before calling public baseline (so tags aren't read aloud)."""
    return re.sub(r"\s+", " ", _TAG_STRIP_RE.sub("", text or "")).strip()


class SarvamTTSAdapter:
    def __init__(self, cache: RequestCache, settings: Optional[Settings] = None) -> None:
        self.cache = cache
        self.settings = settings or get_settings()

    async def synthesize_segment(
        self,
        *,
        dub_text: str,
        language_code: str,
        speaker_id: Optional[str],
        pro_params: Optional[Dict[str, Any]] = None,
        target: Literal["beta", "baseline"] = "beta",
        model_override: Optional[str] = None,
        target_duration_ms: Optional[int] = None,
        force_refresh: bool = False,
    ) -> Tuple[str, Path, Dict[str, Any]]:
        """
        Synthesize one segment via bulbul:v4-pro, bulbul:v4-flash, or bulbul:v3.
        Tags are STRICTLY sent ONLY to bulbul:v4-pro and ALWAYS stripped for Flash/v3.
        Returns (cache_key, wav_path, qa_metrics_dict).
        """
        params = dict(pro_params or {})
        speaker = speaker_id or DEFAULT_SPEAKER_BY_LANG.get(language_code, "rehan_hi_social")
        model = resolve_tts_model_for_speaker(
            speaker,
            target=target,
            model_override=model_override,
            beta_model=self.settings.sarvam_tts_beta_model,
            baseline_model=self.settings.sarvam_tts_baseline_model,
            enabled_models=self.settings.enabled_tts_models_list,
        )
        validate_speaker_for_model(speaker, model)
        use_pro_tags = supports_emotion_tags(model)

        # Normalize raw ASCII emails BEFORE length truncation so expansion never exceeds PRO_MAX_CHARS
        normalized_dub_text = normalize_spoken_tokens_for_tts(dub_text, language_code)

        if use_pro_tags:
            text_to_send = format_tagged_text(normalized_dub_text, params)
            if not text_to_send:
                raise ValueError("Cannot synthesize empty text on bulbul:v4-pro (returns 400).")
        else:
            text_to_send = strip_pro_tags(normalized_dub_text)
            if len(text_to_send) > BASELINE_MAX_CHARS:
                head = text_to_send[:BASELINE_MAX_CHARS]
                text_to_send = head.rsplit(" ", 1)[0] if " " in head else head
            if not text_to_send:
                raise ValueError(f"Cannot synthesize empty text on {model}.")

        use_stream = bool(use_pro_tags and self.settings.enable_pro_streaming)
        default_sr = 24000 if use_stream else 44100
        requested_sr = int(params.get("speech_sample_rate") or default_sr)
        allowed_srs = PRO_STREAM_SAMPLE_RATES if use_stream else PRO_REST_SAMPLE_RATES
        if requested_sr not in allowed_srs:
            logger.warning("Sample rate %d unsupported for %s; clamping to %d.", requested_sr, "stream" if use_stream else "REST", default_sr)
            requested_sr = default_sr

        # Build exact request payload per docs/SCHEMA_NOTES.md
        # (Explicitly excludes temperature, enable_preprocessing, enable_cached_responses — no effect on Pro!)
        payload: Dict[str, Any] = {
            "text": text_to_send,
            "language_code": language_code,
            "model": model,
            "speaker": speaker,
            "pace": round(max(0.5, min(2.0, float(params.get("pace", 1.0) or 1.0))), 2),
            "pitch": round(max(-0.5, min(0.5, float(params.get("pitch", 0.0) or 0.0))), 2),
            "loudness": round(max(0.1, min(2.5, float(params.get("loudness", 1.0) or 1.0))), 2),
            "speech_sample_rate": requested_sr,
            "output_audio_codec": "wav",
        }
        # Only v4 models support pronunciation dictionaries (dict_id must match ^p_[0-9a-f]{8}$)
        raw_dict_id = params.get("dict_id")
        if raw_dict_id and model.startswith("bulbul:v4"):
            clean_dict_id = str(raw_dict_id).strip()
            if not DICT_ID_RE.match(clean_dict_id):
                raise ValueError(f"Invalid dict_id '{clean_dict_id}'. Expected format ^p_[0-9a-f]{{8}}$.")
            payload["dict_id"] = clean_dict_id

        endpoint_path = "/text-to-speech/stream" if use_stream else "/text-to-speech"
        endpoint = f"{self.settings.sarvam_base_url.rstrip('/')}{endpoint_path}"
        cache_key = compute_cache_key("tts", model, endpoint, payload)

        if not force_refresh:
            cached = await self.cache.get(cache_key)
            if cached and cached.audio_path and (self.settings.dry_run or not cached.is_mock):
                await self.cache.record_ledger(
                    product="tts", model=model, cache_hit=True, is_mock=cached.is_mock
                )
                qa = analyze_tts_audio(
                    Path(cached.audio_path),
                    ttfa_ms=cached.ttfa_ms,
                    total_latency_ms=cached.total_latency_ms,
                    warnings=cached.warnings,
                    request_id=cached.request_id,
                    cache_hit=True,
                    is_mock=cached.is_mock,
                    model=model,
                    repro_curl=cached.repro_curl,
                    response_status=cached.response_status,
                    response_headers=cached.response_headers,
                    raw_request=payload,
                )
                return cached.cache_key, Path(cached.audio_path), qa

        if self.settings.dry_run:
            wav_bytes = mock_synthesize_wav(
                text=text_to_send,
                model=model,
                speaker=speaker,
                emotion_tag=params.get("emotion_tag") if use_pro_tags else None,
                pace=payload["pace"],
                pitch=payload["pitch"],
                loudness=payload["loudness"],
                sample_rate=payload["speech_sample_rate"],
                target_duration_ms=target_duration_ms,
            )
            mock_ttfa = 165.0 if use_pro_tags else 110.0
            mock_total = 420.0 if use_pro_tags else 260.0
            mock_warnings: List[Any] = []
            mock_req_id = f"mock-tts-{cache_key[:8]}"
            sanitized_curl = build_sanitized_json_curl(
                endpoint, payload, timeout_sec=self.settings.sarvam_tts_timeout_sec
            )
            entry = await self.cache.put(
                cache_key=cache_key,
                product="tts",
                model=model,
                endpoint=endpoint,
                request_json=payload,
                response_status=200,
                response_headers={"x-mock": "true", "content-type": "application/json"},
                response_body={"request_id": mock_req_id, "warnings": mock_warnings, "audio_bytes_len": len(wav_bytes)},
                audio_bytes=wav_bytes,
                audio_ext="wav",
                ttfa_ms=mock_ttfa,
                total_latency_ms=mock_total,
                repro_curl=sanitized_curl,
                warnings=mock_warnings,
                request_id=mock_req_id,
                is_mock=True,
            )
            await self.cache.record_ledger(product="tts", model=model, cache_hit=False, is_mock=True)
            assert entry.audio_path is not None
            qa = analyze_tts_audio(
                Path(entry.audio_path),
                ttfa_ms=mock_ttfa,
                total_latency_ms=mock_total,
                warnings=mock_warnings,
                request_id=mock_req_id,
                cache_hit=False,
                is_mock=True,
                model=model,
                repro_curl=sanitized_curl,
                response_status=200,
                response_headers=entry.response_headers,
                raw_request=payload,
            )
            return entry.cache_key, Path(entry.audio_path), qa

        # LIVE CALL (strictly gated atomically by MAX_LIVE_API_CALLS)
        # Validates WAV read-only before caching; retries once via non-streaming REST if streaming
        # fails with transport/5xx/non-WAV/corrupt/silent output (while preserving requested cache_key).
        class _StreamFallbackError(RuntimeError):
            pass

        async def _live_tts_attempt(
            stream_mode: bool, reuse_slot_id: Optional[int] = None
        ) -> Tuple[Any, bytes, List[Any], Optional[str], Dict[str, Any], int]:
            attempt_ep_path = "/text-to-speech/stream" if stream_mode else "/text-to-speech"
            attempt_ep = f"{self.settings.sarvam_base_url.rstrip('/')}{attempt_ep_path}"
            slot_id = reuse_slot_id if reuse_slot_id is not None else await self.cache.reserve_live_slot(product="tts", model=model)
            try:
                raw_resp = await post_json_raw(
                    attempt_ep,
                    payload,
                    api_key=self.settings.sarvam_api_key,
                    timeout_sec=self.settings.sarvam_tts_timeout_sec,
                    stream_bytes=stream_mode,
                )
            except Exception as exc:
                safe_msg = sanitize_secret(str(exc), self.settings.sarvam_api_key)
                if stream_mode:
                    raise _StreamFallbackError(f"{slot_id}::{safe_msg}") from exc
                await self.cache.finalize_live_slot(slot_id, status="failed")
                raise RuntimeError(safe_msg) from exc

            try:
                if stream_mode:
                    if raw_resp.status_code >= 400:
                        err = sanitize_secret(
                            raw_resp.body_bytes.decode("utf-8", errors="replace"),
                            self.settings.sarvam_api_key,
                        )
                        msg = f"Sarvam TTS stream failed (HTTP {raw_resp.status_code}): {err}"
                        if raw_resp.status_code >= 500 or raw_resp.status_code == 429:
                            raise _StreamFallbackError(f"{slot_id}::{msg}")
                        raise RuntimeError(msg)
                    if raw_resp.body_bytes[:4] != b"RIFF":
                        ctype = raw_resp.headers.get("content-type", "unknown")
                        raise _StreamFallbackError(
                            f"{slot_id}::Sarvam TTS stream returned non-WAV payload (content-type={ctype})."
                        )
                    warnings_hdr = raw_resp.headers.get("x-tts-warnings", "[]")
                    try:
                        warns = json.loads(warnings_hdr)
                    except Exception:
                        warns = [warnings_hdr] if warnings_hdr else []
                    wav_data = repair_wav_header_sizes(raw_resp.body_bytes)
                    req_id = raw_resp.headers.get("x-request-id")
                    meta_body: Dict[str, Any] = {
                        "request_id": req_id,
                        "warnings": warns,
                        "audio_bytes_len": len(wav_data),
                    }
                else:
                    body = raw_resp.json()
                    if raw_resp.status_code >= 400:
                        raise RuntimeError(
                            f"Sarvam TTS failed (HTTP {raw_resp.status_code}): "
                            f"{sanitize_secret(str(body), self.settings.sarvam_api_key)}"
                        )
                    audios = body.get("audios") or []
                    if not audios:
                        raise RuntimeError(f"Sarvam TTS returned no audio data: {body}")
                    try:
                        decoded = base64.b64decode(audios[0])
                    except Exception as exc:
                        raise RuntimeError(f"Sarvam TTS returned invalid base64 audio: {exc}") from exc
                    wav_data = repair_wav_header_sizes(decoded)
                    warns = body.get("warnings") or []
                    req_id = body.get("request_id") or raw_resp.headers.get("x-request-id")
                    meta_body = {
                        "request_id": req_id,
                        "warnings": warns,
                        "audio_bytes_len": len(wav_data),
                        "extra_keys": [k for k in body.keys() if k not in ("audios", "warnings", "request_id")],
                    }
                try:
                    validate_wav_payload(wav_data)
                except SilentTTSAudioError:
                    # Silent stream payload keeps its own failed ledger entry before REST retries
                    raise
                return raw_resp, wav_data, warns, req_id, meta_body, slot_id
            except _StreamFallbackError:
                raise
            except Exception:
                await self.cache.finalize_live_slot(slot_id, status="failed")
                raise

        try:
            raw, audio_bytes, warnings, request_id, stored_body, slot_id = await _live_tts_attempt(use_stream)
        except SilentTTSAudioError as first_err:
            if not use_stream:
                raise
            logger.warning(
                "Sarvam TTS stream returned invalid/silent WAV (%s); retrying non-streaming REST once under original cache key.",
                first_err,
            )
            try:
                raw, audio_bytes, warnings, request_id, stored_body, slot_id = await _live_tts_attempt(False)
            except Exception as fallback_err:
                raise RuntimeError(f"{first_err} (REST fallback also failed: {fallback_err})") from fallback_err
            stored_body["fallback_used"] = True
            stored_body["fallback_from_endpoint"] = endpoint
            stored_body["resolved_endpoint"] = f"{self.settings.sarvam_base_url.rstrip('/')}/text-to-speech"
        except _StreamFallbackError as first_err:
            raw_msg = str(first_err)
            reused_slot: Optional[int] = None
            clean_msg = raw_msg
            if "::" in raw_msg:
                prefix, clean_msg = raw_msg.split("::", 1)
                if prefix.isdigit():
                    reused_slot = int(prefix)
            if not use_stream:
                if reused_slot is not None:
                    await self.cache.finalize_live_slot(reused_slot, status="failed")
                raise RuntimeError(clean_msg) from first_err
            logger.warning(
                "Sarvam TTS stream failed (%s); retrying non-streaming REST once under original cache key.",
                clean_msg,
            )
            try:
                raw, audio_bytes, warnings, request_id, stored_body, slot_id = await _live_tts_attempt(
                    False, reuse_slot_id=reused_slot
                )
            except Exception as fallback_err:
                raise RuntimeError(f"{clean_msg} (REST fallback also failed: {fallback_err})") from fallback_err
            stored_body["fallback_used"] = True
            stored_body["fallback_from_endpoint"] = endpoint
            stored_body["resolved_endpoint"] = f"{self.settings.sarvam_base_url.rstrip('/')}/text-to-speech"
        audio_ext = "wav"
        await self.cache.finalize_live_slot(slot_id, status="ok")
        if warnings:
            logger.warning("TTS warnings model=%s request_id=%s warnings=%s", model, request_id, warnings)

        entry = await self.cache.put(
            cache_key=cache_key,
            product="tts",
            model=model,
            endpoint=endpoint,
            request_json=payload,
            response_status=raw.status_code,
            response_headers=raw.headers,
            response_body=stored_body,
            audio_bytes=audio_bytes,
            audio_ext=audio_ext,
            ttfa_ms=raw.ttfa_ms,
            total_latency_ms=raw.total_latency_ms,
            repro_curl=raw.repro_curl,
            warnings=warnings,
            request_id=request_id,
            is_mock=False,
        )
        assert entry.audio_path is not None
        qa = analyze_tts_audio(
            Path(entry.audio_path),
            ttfa_ms=raw.ttfa_ms,
            total_latency_ms=raw.total_latency_ms,
            warnings=warnings,
            request_id=request_id,
            cache_hit=False,
            is_mock=False,
            model=model,
            repro_curl=entry.repro_curl,
            response_status=raw.status_code,
            response_headers=entry.response_headers,
            raw_request=payload,
        )
        return entry.cache_key, Path(entry.audio_path), qa
