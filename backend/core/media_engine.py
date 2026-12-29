"""FFmpeg media engine: probe, trim, extract, silence-chunk, smart align, normalize, mix, mux & SRT."""

from __future__ import annotations

import asyncio
import json
import logging
import math
import re
import subprocess
import tempfile
import uuid
import wave
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

import numpy as np

from backend.analysis.prosody import read_wav_frames_safely, read_wav_mono_float32
from backend.core.audio_master import (
    DEFAULT_EQ_MATCH_STRENGTH,
    DEFAULT_MIN_GAP_MS,
    DEFAULT_TARGET_PEAK_DB,
    _vocal_suppressed_bed,
    build_atempo_chain,
    build_rubberband_filter,
    build_stretch_filter,
    compress_internal_pauses,
    compute_dynamic_duck_envelope,
    compute_mix_qa,
    match_active_loudness,
    match_spectral_eq,
    mix_dub_with_background_stem,
    soft_peak_limit,
    solve_collision_free_schedule,
    trim_edge_silence_adaptive,
)
from backend.core.stem_separator import read_wav_float32_any

logger = logging.getLogger("dubsync.media")

_RUBBERBAND_AVAILABLE: Optional[bool] = None
_RUBBERBAND_R3_AVAILABLE: Optional[bool] = None
_SOXR_AVAILABLE: Optional[bool] = None


async def has_rubberband_filter() -> bool:
    """Detect whether FFmpeg was compiled with librubberband."""
    global _RUBBERBAND_AVAILABLE
    if _RUBBERBAND_AVAILABLE is not None:
        return _RUBBERBAND_AVAILABLE
    try:
        rc, out, _ = await _run_proc("ffmpeg", "-hide_banner", "-filters", timeout_sec=10.0)
        _RUBBERBAND_AVAILABLE = rc == 0 and " rubberband " in out
    except Exception:
        _RUBBERBAND_AVAILABLE = False
    return _RUBBERBAND_AVAILABLE


async def has_rubberband_r3_engine() -> bool:
    """Detect whether FFmpeg's librubberband supports R3 (`engine=finer`); R2 sounds phasey on solo voice."""
    global _RUBBERBAND_R3_AVAILABLE
    if _RUBBERBAND_R3_AVAILABLE is not None:
        return _RUBBERBAND_R3_AVAILABLE
    if not await has_rubberband_filter():
        _RUBBERBAND_R3_AVAILABLE = False
        return False
    try:
        rc, out, _ = await _run_proc("ffmpeg", "-hide_banner", "-h", "filter=rubberband", timeout_sec=10.0)
        _RUBBERBAND_R3_AVAILABLE = rc == 0 and "finer" in out
    except Exception:
        _RUBBERBAND_R3_AVAILABLE = False
    return _RUBBERBAND_R3_AVAILABLE


async def has_soxr_resampler() -> bool:
    """Detect whether FFmpeg was compiled with libsoxr for transparent resampling."""
    global _SOXR_AVAILABLE
    if _SOXR_AVAILABLE is not None:
        return _SOXR_AVAILABLE
    try:
        rc, out, _ = await _run_proc("ffmpeg", "-hide_banner", "-h", "filter=aresample", timeout_sec=10.0)
        _SOXR_AVAILABLE = rc == 0 and "soxr" in out
    except Exception:
        _SOXR_AVAILABLE = False
    return _SOXR_AVAILABLE

_STDERR_TAIL_BYTES = 65536
DEFAULT_FFMPEG_TIMEOUT_SEC = 180.0


class MediaEngineError(RuntimeError):
    """Raised when FFmpeg / FFprobe operations fail or input lacks audio."""


def _safe_float(value: Any, default: float = 0.0) -> float:
    if value is None:
        return default
    raw = str(value).strip()
    if not raw or raw.upper() == "N/A":
        return default
    try:
        v = float(raw)
        return v if math.isfinite(v) else default
    except ValueError:
        return default


def _safe_int(value: Any, default: int = 0) -> int:
    return int(round(_safe_float(value, float(default))))


def _run_proc_sync(args: Tuple[str, ...], timeout_sec: float) -> Tuple[int, str, str]:
    """Synchronous subprocess fallback for Windows SelectorEventLoop (e.g. uvicorn --reload)."""
    try:
        completed = subprocess.run(
            list(args),
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            timeout=timeout_sec,
            check=False,
        )
    except subprocess.TimeoutExpired:
        raise MediaEngineError(f"Command '{args[0]}' timed out after {int(timeout_sec)}s.")
    err = completed.stderr or b""
    out = completed.stdout or b""
    err_tail = err[-_STDERR_TAIL_BYTES:] if len(err) > _STDERR_TAIL_BYTES else err
    return (
        completed.returncode or 0,
        out.decode("utf-8", errors="replace"),
        err_tail.decode("utf-8", errors="replace"),
    )


async def _run_proc(*args: str, timeout_sec: float = DEFAULT_FFMPEG_TIMEOUT_SEC) -> Tuple[int, str, str]:
    """Run FFmpeg/FFprobe with hard timeout, clean kill+reap, and bounded stderr tail."""
    try:
        proc = await asyncio.create_subprocess_exec(
            *args,
            stdout=asyncio.subprocess.PIPE,
            stderr=asyncio.subprocess.PIPE,
        )
    except NotImplementedError:
        return await asyncio.to_thread(_run_proc_sync, args, timeout_sec)
    try:
        out, err = await asyncio.wait_for(proc.communicate(), timeout=timeout_sec)
    except asyncio.TimeoutError:
        try:
            proc.kill()
        except ProcessLookupError:
            pass
        await proc.wait()
        raise MediaEngineError(f"Command '{args[0]}' timed out after {int(timeout_sec)}s.")
    err_tail = err[-_STDERR_TAIL_BYTES:] if len(err) > _STDERR_TAIL_BYTES else err
    return (
        proc.returncode or 0,
        out.decode("utf-8", errors="replace"),
        err_tail.decode("utf-8", errors="replace"),
    )


async def probe_video(video_path: Path) -> Dict[str, Any]:
    """Run ffprobe and validate video has an audio stream (safe against 'N/A' fields)."""
    rc, out, err = await _run_proc(
        "ffprobe",
        "-v",
        "quiet",
        "-print_format",
        "json",
        "-show_format",
        "-show_streams",
        str(video_path),
        timeout_sec=30.0,
    )
    if rc != 0:
        raise MediaEngineError(f"ffprobe failed for {video_path.name}: {err.strip()}")

    try:
        data = json.loads(out or "{}")
    except json.JSONDecodeError as exc:
        raise MediaEngineError(f"ffprobe returned unreadable JSON: {exc}")

    streams = data.get("streams", [])
    fmt = data.get("format", {})

    video_stream = next((s for s in streams if s.get("codec_type") == "video"), None)
    audio_stream = next((s for s in streams if s.get("codec_type") == "audio"), None)

    if not video_stream:
        raise MediaEngineError("Uploaded file contains no video stream.")
    if not audio_stream:
        raise MediaEngineError("Uploaded video contains no audio stream to transcribe or dub.")

    duration_sec = (
        _safe_float(fmt.get("duration"))
        or _safe_float(video_stream.get("duration"))
        or _safe_float(audio_stream.get("duration"))
    )
    duration_ms = int(round(duration_sec * 1000))
    if duration_ms <= 0:
        raise MediaEngineError("Could not determine video duration (corrupt or unsupported container).")

    fps_raw = str(video_stream.get("avg_frame_rate") or video_stream.get("r_frame_rate") or "0/1")
    if "/" in fps_raw:
        num_s, den_s = fps_raw.split("/", 1)
        num_f, den_f = _safe_float(num_s), _safe_float(den_s)
        fps = num_f / den_f if den_f > 0 else 0.0
    else:
        fps = _safe_float(fps_raw)

    return {
        "duration_ms": duration_ms,
        "width": _safe_int(video_stream.get("width")),
        "height": _safe_int(video_stream.get("height")),
        "fps": round(fps, 3),
        "audio_sample_rate": _safe_int(audio_stream.get("sample_rate"), default=44100) or 44100,
    }


async def trim_video_lossless(
    src_video: Path,
    dst_video: Path,
    start_ms: int,
    end_ms: int,
) -> Path:
    """
    Trim a video clip locally (0 credits).
    Tries lossless stream copy (-c copy) first, falling back to H.264/AAC re-encode if needed.
    """
    start_sec = max(0.0, start_ms / 1000.0)
    dur_sec = max(0.3, (end_ms - start_ms) / 1000.0)
    dst_video.parent.mkdir(parents=True, exist_ok=True)

    rc, _, err = await _run_proc(
        "ffmpeg", "-y",
        "-ss", f"{start_sec:.3f}",
        "-i", str(src_video),
        "-t", f"{dur_sec:.3f}",
        "-c", "copy",
        "-avoid_negative_ts", "make_zero",
        "-movflags", "+faststart",
        str(dst_video),
    )
    if rc == 0 and dst_video.exists() and dst_video.stat().st_size > 1024:
        actual_ms = await get_audio_duration_ms(dst_video)
        expected_ms = int(round(dur_sec * 1000))
        if abs(actual_ms - expected_ms) <= 350:
            return dst_video
        logger.info(
            "Lossless trim snapped to keyframe (got %dms vs %dms); re-encoding frame-accurately.",
            actual_ms,
            expected_ms,
        )
    else:
        logger.info("Lossless trim failed or produced empty file (%s); re-encoding H.264/AAC.", err.strip()[-180:])

    rc2, _, err2 = await _run_proc(
        "ffmpeg", "-y",
        "-ss", f"{start_sec:.3f}",
        "-i", str(src_video),
        "-t", f"{dur_sec:.3f}",
        "-c:v", "libx264", "-preset", "veryfast", "-crf", "19",
        "-pix_fmt", "yuv420p",
        "-c:a", "aac", "-b:a", "192k",
        "-movflags", "+faststart",
        str(dst_video),
    )
    if rc2 != 0:
        raise MediaEngineError(f"FFmpeg video trim failed: {err2.strip()}")
    return dst_video


async def extract_audio_tracks(
    video_path: Path,
    stt_wav_path: Path,
    original_wav_path: Path,
    original_sample_rate: int = 44100,
) -> Dict[str, Path]:
    """Extract 16kHz mono PCM WAV (STT + DSP) and stereo 44.1/48kHz WAV (ducking bed)."""
    stt_wav_path.parent.mkdir(parents=True, exist_ok=True)
    original_wav_path.parent.mkdir(parents=True, exist_ok=True)
    target_sr = 48000 if original_sample_rate >= 48000 else 44100

    rc1, _, err1 = await _run_proc(
        "ffmpeg", "-y", "-i", str(video_path),
        "-vn", "-ac", "1", "-ar", "16000", "-acodec", "pcm_s16le",
        str(stt_wav_path),
    )
    if rc1 != 0:
        raise MediaEngineError(f"FFmpeg 16kHz STT audio extraction failed: {err1.strip()}")

    rc2, _, err2 = await _run_proc(
        "ffmpeg", "-y", "-i", str(video_path),
        "-vn", "-ac", "2", "-ar", str(target_sr), "-acodec", "pcm_s16le",
        str(original_wav_path),
    )
    if rc2 != 0:
        raise MediaEngineError(f"FFmpeg original stereo extraction failed: {err2.strip()}")

    return {"stt_wav_path": stt_wav_path, "original_wav_path": original_wav_path}


async def extract_compact_audio(
    video_path: Path,
    out_m4a_path: Path,
    bitrate: str = "128k",
) -> Path:
    """Extract a compact stereo AAC .m4a file for fast audio-only cloud uploads."""
    out_m4a_path.parent.mkdir(parents=True, exist_ok=True)
    rc, _, err = await _run_proc(
        "ffmpeg", "-y", "-i", str(video_path),
        "-vn", "-ac", "2", "-c:a", "aac", "-b:a", bitrate,
        "-movflags", "+faststart",
        str(out_m4a_path),
    )
    if rc != 0:
        raise MediaEngineError(f"FFmpeg compact AAC extraction failed: {err.strip()}")
    return out_m4a_path


async def get_audio_duration_ms(audio_path: Path) -> int:
    rc, out, _ = await _run_proc(
        "ffprobe", "-v", "error",
        "-show_entries", "format=duration",
        "-of", "default=noprint_wrappers=1:nokey=1",
        str(audio_path),
        timeout_sec=20.0,
    )
    if rc != 0 or not out.strip():
        return 0
    return int(round(_safe_float(out.strip()) * 1000))


async def split_audio_on_silence(
    wav_path: Path,
    out_dir: Path,
    max_chunk_sec: float = 28.0,
) -> List[Tuple[Path, int]]:
    """
    Split audio longer than `max_chunk_sec` into clean chunks along silence boundaries
    for Sarvam Saaras REST API (30s max). Returns [(chunk_path, offset_ms), ...].
    """
    out_dir.mkdir(parents=True, exist_ok=True)
    total_ms = await get_audio_duration_ms(wav_path)
    max_chunk_ms = int(max_chunk_sec * 1000)

    if total_ms <= max_chunk_ms:
        return [(wav_path, 0)]

    _, _, stderr = await _run_proc(
        "ffmpeg", "-i", str(wav_path),
        "-af", "silencedetect=noise=-35dB:d=0.25",
        "-f", "null", "-",
    )
    silence_mids_ms: List[int] = []
    current_start: Optional[float] = None
    for line in stderr.splitlines():
        m_start = re.search(r"silence_start:\s*([0-9.]+)", line)
        if m_start:
            current_start = float(m_start.group(1))
        m_end = re.search(r"silence_end:\s*([0-9.]+)", line)
        if m_end:
            end_s = float(m_end.group(1))
            if current_start is not None:
                mid = (current_start + end_s) / 2.0
                silence_mids_ms.append(int(round(mid * 1000)))
                current_start = None

    boundaries = [0]
    cursor = 0
    while cursor + max_chunk_ms < total_ms:
        target = cursor + max_chunk_ms
        candidates = [m for m in silence_mids_ms if cursor + 5000 < m <= target]
        split_at = candidates[-1] if candidates else target
        boundaries.append(split_at)
        cursor = split_at
    boundaries.append(total_ms)

    chunks: List[Tuple[Path, int]] = []
    for idx in range(len(boundaries) - 1):
        start_ms = boundaries[idx]
        end_ms = boundaries[idx + 1]
        dur_sec = (end_ms - start_ms) / 1000.0
        if dur_sec <= 0.1:
            continue
        chunk_path = out_dir / f"stt_chunk_{idx:03d}.wav"
        rc, _, err = await _run_proc(
            "ffmpeg", "-y",
            "-ss", f"{start_ms / 1000.0:.3f}",
            "-t", f"{dur_sec:.3f}",
            "-i", str(wav_path),
            "-ac", "1", "-ar", "16000", "-acodec", "pcm_s16le",
            str(chunk_path),
        )
        if rc != 0:
            raise MediaEngineError(f"Chunk split failed: {err.strip()}")
        chunks.append((chunk_path, start_ms))
    return chunks


def _trim_edge_silence(
    samples: np.ndarray,
    sample_rate: int,
    *,
    threshold_dbfs: float = -42.0,
    pad_ms: int = 25,
) -> Tuple[np.ndarray, int]:
    """
    Trim dead leading/trailing silence from synthesized TTS clips while keeping natural
    breath padding (`pad_ms`). Returns (trimmed_samples, trimmed_ms).
    """
    if samples.size == 0 or sample_rate <= 0:
        return samples, 0
    thresh = 10.0 ** (threshold_dbfs / 20.0)
    active = np.flatnonzero(np.abs(samples) > thresh)
    if active.size == 0:
        return samples, 0
    pad = int(sample_rate * pad_ms / 1000.0)
    start = max(0, int(active[0]) - pad)
    end = min(samples.size, int(active[-1]) + pad + 1)
    trimmed_samples = samples.size - (end - start)
    if trimmed_samples <= int(sample_rate * 0.015):
        return samples, 0
    return samples[start:end], int(round(trimmed_samples / sample_rate * 1000.0))


def _soft_peak_limit(samples: np.ndarray, ceiling: float = 0.891) -> np.ndarray:
    """True unity-gain knee limiter: leaves audio strictly unchanged below 72% of ceiling."""
    if samples.size == 0:
        return samples
    peak = float(np.max(np.abs(samples)))
    if peak <= ceiling:
        return samples.astype(np.float32)
    knee = ceiling * 0.72
    span = max(1e-6, ceiling - knee)
    mag = np.abs(samples)
    out_mag = np.where(
        mag <= knee,
        mag,
        knee + span * np.tanh((mag - knee) / span),
    )
    return (np.sign(samples) * np.minimum(out_mag, ceiling)).astype(np.float32)


def _normalize_segment_array(samples: np.ndarray, target_rms_dbfs: float = -16.5) -> np.ndarray:
    """Gently align outlier segments without altering already-balanced studio TTS audio."""
    if samples.size == 0:
        return samples
    rms = float(np.sqrt(np.mean(np.square(samples, dtype=np.float64))))
    if rms <= 1e-6:
        return samples
    cur_db = 20.0 * math.log10(rms)
    if abs(cur_db - target_rms_dbfs) <= 2.0:
        return _soft_peak_limit(samples, ceiling=0.841)
    gain_db = max(-6.0, min(4.0, target_rms_dbfs - cur_db))
    norm = samples * (10.0 ** (gain_db / 20.0))
    return _soft_peak_limit(norm, ceiling=0.841)


def _write_wav_stereo_int16(path: Path, stereo: np.ndarray, sample_rate: int) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    pcm = np.clip(np.rint(stereo * 32768.0), -32768.0, 32767.0).astype(np.int16)
    tmp_path = path.with_name(f"{path.stem}.{uuid.uuid4().hex[:8]}.tmp.wav")
    try:
        with wave.open(str(tmp_path), "wb") as wf:
            wf.setnchannels(2)
            wf.setsampwidth(2)
            wf.setframerate(sample_rate)
            wf.writeframes(pcm.tobytes())
        tmp_path.replace(path)
    finally:
        if tmp_path.exists():
            tmp_path.unlink(missing_ok=True)


def _write_wav_mono_float32(path: Path, mono: np.ndarray, sample_rate: int) -> None:
    """Write float32 PCM WAV via raw float32 frames (zero 16-bit quantization loss mid-pipeline)."""
    path.parent.mkdir(parents=True, exist_ok=True)
    arr = np.asarray(mono, dtype=np.float32)
    # RIFF WAVE IEEE float (format tag 3, 32-bit, mono)
    import struct
    data = arr.tobytes()
    fmt_chunk = struct.pack("<HHIIHH", 3, 1, sample_rate, sample_rate * 4, 4, 32)
    riff_size = 4 + (8 + len(fmt_chunk)) + (8 + len(data))
    with open(path, "wb") as f:
        f.write(b"RIFF" + struct.pack("<I", riff_size) + b"WAVE")
        f.write(b"fmt " + struct.pack("<I", len(fmt_chunk)) + fmt_chunk)
        f.write(b"data" + struct.pack("<I", len(data)) + data)


def _read_wav_mono_float32_any(path: Path) -> Tuple[np.ndarray, int]:
    """Read int16, int24, or IEEE float32 mono WAV safely."""
    import struct
    with open(path, "rb") as f:
        blob = f.read()
    if len(blob) >= 44 and blob[:4] == b"RIFF" and blob[8:12] == b"WAVE":
        pos = 12
        fmt_tag = 1
        sr = 44100
        bits = 16
        ch = 1
        data = b""
        while pos + 8 <= len(blob):
            cid = blob[pos : pos + 4]
            csz = struct.unpack_from("<I", blob, pos + 4)[0]
            body = blob[pos + 8 : pos + 8 + csz]
            if cid == b"fmt " and len(body) >= 16:
                fmt_tag, ch, sr, _, _, bits = struct.unpack_from("<HHIIHH", body, 0)
            elif cid == b"data":
                data = body
                break
            pos += 8 + csz + (csz & 1)
        if fmt_tag == 3 and bits == 32 and data:
            n_frames = len(data) // (4 * max(1, ch))
            arr = np.frombuffer(data[: n_frames * 4 * max(1, ch)], dtype=np.float32)
            if ch > 1:
                arr = arr.reshape(-1, ch).mean(axis=1)
            return arr.astype(np.float32), int(sr)
    return read_wav_mono_float32(path)


async def _resample_and_tempo_wav(
    src_wav: Path,
    dst_wav: Path,
    target_sr: int,
    speed_factor: float,
) -> bool:
    """
    Transparent float32 time-stretch & resample:
    - 1.0x: no stretch (resample only if needed).
    - >1.0x..1.15x: FFmpeg `atempo` (WSOLA, zero phase-vocoder metallic artifacts).
    - 1.15x..1.22x: `rubberband` R3 (`engine=finer`, if available), else `atempo`.
    - Pure `pcm_f32le` end-to-end: NO forced 55 Hz HPF, NO -6 dB attenuation, NO clipping!
    Returns True on success (raises MediaEngineError on failure).
    """
    use_rb_r3 = speed_factor > 1.15 and await has_rubberband_r3_engine()
    stretch_filt = build_stretch_filter(speed_factor, target_sr, use_rubberband=use_rb_r3)
    use_soxr = await has_soxr_resampler()
    resample_filt = (
        f"aresample={target_sr}:resampler=soxr:precision=28"
        if use_soxr
        else f"aresample={target_sr}"
    )
    filters: List[str] = []
    if stretch_filt:
        filters.append(stretch_filt)
    filters.append(resample_filt)
    af_str = ",".join(filters)
    args = [
        "ffmpeg", "-y", "-i", str(src_wav),
        "-filter:a", af_str,
        "-ac", "1", "-ar", str(target_sr), "-acodec", "pcm_f32le", str(dst_wav),
    ]
    rc, _, err = await _run_proc(*args)
    if rc != 0 and use_rb_r3:
        af_fb = f"{build_atempo_chain(min(speed_factor, 1.22))},{resample_filt}"
        logger.warning("rubberband failed (%s); falling back to %s.", err.strip()[-120:], af_fb)
        args_fb = [
            "ffmpeg", "-y", "-i", str(src_wav),
            "-filter:a", af_fb,
            "-ac", "1", "-ar", str(target_sr), "-acodec", "pcm_f32le", str(dst_wav),
        ]
        rc, _, err = await _run_proc(*args_fb)
        af_str = af_fb
    if rc != 0:
        raise MediaEngineError(f"FFmpeg time-stretch/resample failed ({af_str}): {err.strip()}")
    return True


def _segment_sort_key(seg: Dict[str, Any]) -> Tuple[int, int, str]:
    return (
        int(seg.get("start_ms") or 0),
        int(seg.get("order_index") or 0),
        str(seg.get("id") or ""),
    )


def _trim_dead_edge_silence(
    mono: np.ndarray,
    sr: int,
    *,
    threshold_db: float = -50.0,
    release_db: float = -54.0,
    pre_pad_ms: int = 35,
    post_pad_ms: int = 65,
    fade_ms: float = 5.0,
) -> Tuple[np.ndarray, int]:
    """Losslessly trims ONLY outer dead digital silence with hysteresis.
    Never modifies internal samples, timbre, or consonants.
    """
    n = mono.size
    win = max(1, int(sr * 0.010))  # 10 ms RMS window
    if n <= win * 3:
        return mono, 0

    n_frames = n // win
    frames = mono[: n_frames * win].reshape(n_frames, win)
    rms = np.sqrt(np.mean(frames.astype(np.float64) ** 2, axis=1))

    enter_th = 10.0 ** (threshold_db / 20.0)
    hold_th = 10.0 ** (release_db / 20.0)

    # Require 2 consecutive active frames (20 ms) to ignore isolated clicks
    active = rms >= enter_th
    sustained = np.where(active[:-1] & active[1:])[0]
    if sustained.size == 0:
        return mono, 0

    first_frame = int(sustained[0])
    last_frame = int(sustained[-1]) + 1

    while first_frame > 0 and rms[first_frame - 1] >= hold_th:
        first_frame -= 1
    while last_frame < n_frames - 1 and rms[last_frame + 1] >= hold_th:
        last_frame += 1

    start_idx = max(0, first_frame * win - int(sr * pre_pad_ms / 1000.0))
    end_idx = min(n, (last_frame + 1) * win + int(sr * post_pad_ms / 1000.0))
    if start_idx == 0 and end_idx == n:
        return mono, 0

    trimmed = mono[start_idx:end_idx].astype(np.float32, copy=True)
    fade_n = min(int(sr * fade_ms / 1000.0), trimmed.size // 4)
    if fade_n > 1:
        half_hann = 0.5 * (1.0 - np.cos(np.linspace(0.0, np.pi, fade_n, dtype=np.float32)))
        if start_idx > 0:
            trimmed[:fade_n] *= half_hann
        if end_idx < n:
            trimmed[-fade_n:] *= half_hann[::-1]

    trimmed_ms = int(round((n - trimmed.size) / sr * 1000.0))
    return trimmed, trimmed_ms


async def _build_clean_passthrough_wav(
    *,
    sorted_segs: List[Dict[str, Any]],
    video_duration_ms: int,
    out_wav_path: Path,
    dub_only_wav_path: Optional[Path],
    fallback_sr: int,
) -> Tuple[Path, List[Dict[str, Any]], Dict[str, Any]]:
    """
    Exact raw Bulbul voice passthrough (ZERO filters):
    - No edge trimming
    - No pause chopping
    - No rubberband/atempo time-stretching or highpass
    - No RMS normalization or loudness shift
    - No FIR EQ or peak limiter
    - No original audio bed / ghost-voice filter / ducking
    """
    loaded: List[Tuple[Dict[str, Any], Optional[np.ndarray], int]] = []
    seen_srs: List[int] = []
    for seg in sorted_segs:
        ap = seg.get("audio_path")
        if not ap or not Path(ap).exists():
            loaded.append((seg, None, fallback_sr))
            continue
        mono, raw_sr = _read_wav_mono_float32_any(Path(ap))
        raw_sr = int(raw_sr or fallback_sr)
        if mono.size > 0:
            seen_srs.append(raw_sr)
        loaded.append((seg, mono, raw_sr))

    # Preserve Bulbul's native sample rate with zero resampling when segments match
    unique_srs = sorted(set(seen_srs))
    out_sr = unique_srs[0] if len(unique_srs) == 1 else fallback_sr
    canvas_len = max(1, int(round(video_duration_ms * out_sr / 1000.0)))
    voice_canvas = np.zeros(canvas_len, dtype=np.float32)

    timing_updates: List[Dict[str, Any]] = []
    overflow_count = 0
    hard_faded_total = 0
    total_lost_frames = 0
    total_edge_trimmed_ms = 0
    max_shift_ms = 0
    shifted_segments = 0
    missing_audio_ids: List[str] = []
    dropped_ids: List[str] = []
    overflow_segment_ids: List[str] = []
    slot_overflow_count = 0
    truncated_segments: List[Dict[str, Any]] = []

    with tempfile.TemporaryDirectory(prefix="dubsync_clean_") as tmp:
        tmp_dir = Path(tmp)
        speaker_cursors: Dict[str, int] = {}
        placed_history: List[Tuple[int, int, int, str]] = []  # (orig_start_ms, orig_end_ms, actual_end_idx, spk_key)
        cross_overlap_allow_idx = int(round(out_sr * 0.250))  # <=250ms breath overlap across speakers
        overlap_seq_eps_ms = 80
        for idx, (seg, mono, raw_sr) in enumerate(loaded):
            seg_id = str(seg["id"])
            if mono is None or mono.size == 0:
                missing_audio_ids.append(seg_id)
                timing_updates.append(
                    {
                        "id": seg_id,
                        "speed_factor_applied": 1.0,
                        "timing_overflow_warning": False,
                        "missing_audio": True,
                        "trimmed_ms": 0,
                        "pause_compressed_ms": 0,
                        "shift_ms": 0,
                        "fit_ratio": 0.0,
                        "recommended_max_words": 0,
                        "overlap_prevented_ms": 0,
                        "hard_faded_ms": 0,
                        "scheduled_start_ms": int(seg.get("start_ms") or 0),
                        "scheduled_end_ms": int(seg.get("end_ms") or seg.get("start_ms") or 0),
                    }
                )
                continue

            if raw_sr != out_sr:
                res_wav = tmp_dir / f"res_{idx:04d}.wav"
                use_soxr = await has_soxr_resampler()
                af = f"aresample={out_sr}:resampler=soxr:precision=28" if use_soxr else f"aresample={out_sr}"
                rc, _, err = await _run_proc(
                    "ffmpeg", "-y", "-i", str(seg["audio_path"]),
                    "-filter:a", af,
                    "-ac", "1", "-ar", str(out_sr), "-acodec", "pcm_s24le", str(res_wav),
                )
                if rc != 0:
                    raise MediaEngineError(f"FFmpeg resample failed: {err.strip()}")
                mono, _ = _read_wav_mono_float32_any(res_wav)

            # Lossless outer dead-silence trim (<-50 dBFS hysteresis, 35ms pre / 65ms post).
            # Zero internal sample changes, zero EQ, zero time-stretch.
            mono, edge_trimmed_ms = _trim_dead_edge_silence(mono, out_sr)
            total_edge_trimmed_ms += edge_trimmed_ms

            # Same-speaker turns stay strictly sequential; different speakers preserve intentional
            # source overlaps via additive mixing (+=), preventing cascade drift across cross-talk.
            spk_key = str(seg.get("source_speaker_label") or "__solo__")
            start_ms = max(0, int(seg["start_ms"]))
            end_ms = max(start_ms + 200, int(seg.get("end_ms") or (start_ms + 1000)))
            desired_idx = max(0, min(canvas_len, int(round(start_ms * out_sr / 1000.0))))

            same_spk_cursor = speaker_cursors.get(spk_key, 0)
            cross_spk_floor = 0
            for _prev_start, prev_end, prev_actual_end, prev_spk in reversed(placed_history):
                if prev_spk == spk_key:
                    continue
                if start_ms >= prev_end - overlap_seq_eps_ms:
                    cross_spk_floor = max(cross_spk_floor, prev_actual_end - cross_overlap_allow_idx)

            insert_idx = max(desired_idx, same_spk_cursor, cross_spk_floor)
            raw_len = mono.size
            # Gentle pull-back on final segment if it would clip at canvas_len and room exists
            if idx == len(loaded) - 1 and insert_idx + raw_len > canvas_len:
                min_safe_idx = max(same_spk_cursor, cross_spk_floor, max(0, desired_idx - int(out_sr * 0.150)))
                needed_pull = (insert_idx + raw_len) - canvas_len
                insert_idx = max(min_safe_idx, insert_idx - needed_pull)

            shift_ms = int(round((insert_idx - desired_idx) / out_sr * 1000.0))
            if shift_ms > max_shift_ms:
                max_shift_ms = shift_ms
            if shift_ms > 150:
                shifted_segments += 1

            avail_len = max(0, canvas_len - insert_idx)
            clip_len = min(raw_len, avail_len)
            lost_frames = raw_len - clip_len
            hard_faded_ms = 0
            overflow = lost_frames > 0
            if overflow:
                total_lost_frames += lost_frames
                hard_faded_ms = int(round(lost_frames / out_sr * 1000.0))
                hard_faded_total += hard_faded_ms
                overflow_count += 1
                overflow_segment_ids.append(seg_id)
                truncated_segments.append(
                    {
                        "id": seg_id,
                        "order_index": int(seg.get("order_index", idx)),
                        "speaker": spk_key,
                        "lost_ms": round(lost_frames / out_sr * 1000.0, 2),
                    }
                )
                if clip_len == 0:
                    dropped_ids.append(seg_id)
            if clip_len > 0:
                chunk = mono[:clip_len].astype(np.float32, copy=False)
                if overflow:
                    chunk = chunk.copy()
                    fade_out = min(int(out_sr * 0.015), clip_len // 4)
                    if fade_out > 1:
                        chunk[-fade_out:] *= 0.5 * (1.0 + np.cos(np.linspace(0.0, math.pi, fade_out, dtype=np.float32)))
                voice_canvas[insert_idx : insert_idx + clip_len] += chunk
                actual_end_idx = insert_idx + clip_len
                speaker_cursors[spk_key] = actual_end_idx
                placed_history.append((start_ms, end_ms, actual_end_idx, spk_key))

            slot_ms = max(200, end_ms - start_ms)
            raw_dur_ms = int(round(raw_len / out_sr * 1000.0))
            fit_ratio = round(raw_dur_ms / float(slot_ms), 3)
            slot_overflow = bool(fit_ratio > 1.15 or shift_ms > 380)
            if slot_overflow and not overflow:
                slot_overflow_count += 1
            sched_start_ms = int(round(insert_idx * 1000.0 / out_sr))
            sched_end_ms = int(round((insert_idx + clip_len) * 1000.0 / out_sr))
            timing_updates.append(
                {
                    "id": seg_id,
                    "speed_factor_applied": 1.0,
                    "timing_overflow_warning": bool(overflow or slot_overflow),
                    "trimmed_ms": edge_trimmed_ms,
                    "pause_compressed_ms": 0,
                    "shift_ms": shift_ms,
                    "fit_ratio": fit_ratio,
                    "recommended_max_words": 0,
                    "overlap_prevented_ms": shift_ms,
                    "hard_faded_ms": hard_faded_ms,
                    "scheduled_start_ms": sched_start_ms,
                    "scheduled_end_ms": sched_end_ms,
                }
            )

    # Zero-touch Exact Clean Voice passthrough when peak <= -1.0 dBFS; only apply smooth
    # whole-bus lookahead peak limiting if overlapping speakers push peaks above ceiling.
    raw_peak = float(np.max(np.abs(voice_canvas))) if voice_canvas.size else 0.0
    target_ceiling = 10.0 ** (DEFAULT_TARGET_PEAK_DB / 20.0)
    if raw_peak > target_ceiling:
        voice_canvas = soft_peak_limit(voice_canvas, ceiling_db=DEFAULT_TARGET_PEAK_DB, sr=out_sr)

    dub_stereo = np.stack([voice_canvas, voice_canvas], axis=1)
    if dub_only_wav_path is not None:
        _write_wav_stereo_int16(dub_only_wav_path, dub_stereo, out_sr)
    _write_wav_stereo_int16(out_wav_path, dub_stereo, out_sr)

    peak = float(np.max(np.abs(voice_canvas))) if voice_canvas.size else 0.0
    rms = float(np.sqrt(np.mean(np.square(voice_canvas, dtype=np.float64)))) if voice_canvas.size else 0.0
    qa_summary: Dict[str, Any] = {
        "advanced_filters": False,
        "sample_rate": out_sr,
        "render_sample_rate": out_sr,
        "overlap_count": 0,
        "max_overlap_ms": 0,
        "gap_violations": 0,
        "total_trimmed_ms": 0,
        "total_edge_trimmed_ms": total_edge_trimmed_ms,
        "total_pause_compressed_ms": 0,
        "total_hard_faded_ms": hard_faded_total,
        "total_lost_frames": total_lost_frames,
        "overflow_segments": overflow_count,
        "slot_overflow_segments": slot_overflow_count,
        "overflow_segment_ids": overflow_segment_ids,
        "truncated_segments": truncated_segments,
        "missing_audio_ids": missing_audio_ids,
        "dropped_ids": dropped_ids,
        "max_shift_ms": max_shift_ms,
        "max_abs_shift_ms": max_shift_ms,
        "shifted_segments": shifted_segments,
        "master_rms_dbfs": round(-96.0 if rms <= 1e-8 else max(-96.0, 20.0 * math.log10(rms)), 2),
        "master_peak_dbfs": round(-96.0 if peak <= 1e-8 else max(-96.0, 20.0 * math.log10(peak)), 2),
        "rms_diff_vs_orig_db": None,
        "spectral_rmse_vs_orig_db": None,
        "eq_bands_db": {},
        "loudness_gain_db": 0.0,
        "eq_match_strength": 0.0,
        "vocal_suppress_bed": False,
        "dynamic_ducking": False,
    }
    logger.info(
        "Clean passthrough mix built (0 filters): sr=%d peak=%.2fdB rms=%.2fdB overflow=%d",
        out_sr,
        qa_summary["master_peak_dbfs"],
        qa_summary["master_rms_dbfs"],
        overflow_count,
    )
    return out_wav_path, timing_updates, qa_summary


async def build_master_dubbed_wav(
    *,
    segments: List[Dict[str, Any]],
    video_duration_ms: int,
    out_wav_path: Path,
    original_wav_path: Optional[Path] = None,
    original_duck_volume: Optional[float] = None,
    master_sample_rate: int = 44100,
    dub_only_wav_path: Optional[Path] = None,
    eq_match_strength: float = DEFAULT_EQ_MATCH_STRENGTH,
    vocal_suppress_bed: bool = False,
    dynamic_ducking: bool = False,
    preserve_background_stems: bool = False,
    background_stem_path: Optional[Path] = None,
    stem_device: Optional[str] = None,
    pause_compression: float = 0.45,
    min_gap_ms: int = DEFAULT_MIN_GAP_MS,
    advanced_filters: bool = False,
) -> Tuple[Path, List[Dict[str, Any]], Dict[str, Any]]:
    """
    Build the dubbed master track.
    - Default (`advanced_filters=False`, `preserve_background_stems=False`): exact raw Bulbul
      voice passthrough (ZERO filters, bit-exact untouched Bulbul WAV).
    - When `preserve_background_stems=True` (with or without `advanced_filters`): keeps Bulbul
      untouched (in clean mode) and sums AI-separated stereo `background.wav` with lookahead
      -4.5 dB ducking + transparent -1.0 dBFS peak limiter.
    - Opt-in (`advanced_filters=True`): transparent float32 sync engine (RMS+hysteresis edge
      silence trim with Hann fades, elastic gap borrowing, conservative internal pause trim
      only on overflow, WSOLA `atempo` for <=1.15x / crisp `rubberband` for 1.15-1.22x).
      EQ, loudness match, and bed ducking run ONLY when explicitly enabled (> 0)!
    """
    sorted_segs = sorted(segments, key=_segment_sort_key)
    bg_stem_exists = bool(background_stem_path and Path(background_stem_path).is_file())
    if not advanced_filters:
        out_p, t_updates, qa_sum = await _build_clean_passthrough_wav(
            sorted_segs=sorted_segs,
            video_duration_ms=video_duration_ms,
            out_wav_path=out_wav_path,
            dub_only_wav_path=dub_only_wav_path,
            fallback_sr=master_sample_rate,
        )
        qa_sum["preserve_background_stems"] = bool(preserve_background_stems)
        qa_sum["bed_source"] = "none"
        qa_sum["stem_device_used"] = None

        if preserve_background_stems and bg_stem_exists and background_stem_path is not None:
            out_sr = int(qa_sum.get("sample_rate") or master_sample_rate)
            dub_arr, _ = read_wav_float32_any(out_wav_path)
            dub_mono = dub_arr[:, 0] if dub_arr.ndim == 2 else dub_arr
            bg_stereo = _read_wav_stereo_float32(Path(background_stem_path), out_sr, dub_mono.size)
            duck_val = 0.5 if original_duck_volume is None else max(0.0, float(original_duck_volume))
            bg_gain = min(1.0, duck_val * 2.0)
            mixed = mix_dub_with_background_stem(
                dub_mono,
                bg_stereo,
                out_sr,
                bg_gain=bg_gain,
                duck_db=-4.5,
                ceiling_db=DEFAULT_TARGET_PEAK_DB,
                lookahead_ms=25.0,
                hold_ms=180.0,
            )
            _write_wav_stereo_int16(out_wav_path, mixed, out_sr)
            peak = float(np.max(np.abs(mixed))) if mixed.size else 0.0
            rms = float(np.sqrt(np.mean(np.square(mixed, dtype=np.float64)))) if mixed.size else 0.0
            qa_sum["master_rms_dbfs"] = round(-96.0 if rms <= 1e-8 else max(-96.0, 20.0 * math.log10(rms)), 2)
            qa_sum["master_peak_dbfs"] = round(-96.0 if peak <= 1e-8 else max(-96.0, 20.0 * math.log10(peak)), 2)
            qa_sum["bed_source"] = "ai_stems"
            qa_sum["stem_device_used"] = stem_device
            qa_sum["dynamic_ducking"] = True
        elif preserve_background_stems and original_wav_path and Path(original_wav_path).is_file():
            # Fallback to Mid/Side STFT bed when AI stem file is unavailable
            out_sr = int(qa_sum.get("sample_rate") or master_sample_rate)
            dub_arr, _ = read_wav_float32_any(out_wav_path)
            dub_mono = dub_arr[:, 0] if dub_arr.ndim == 2 else dub_arr
            fallback_stereo = _read_wav_stereo_float32(Path(original_wav_path), out_sr, dub_mono.size)
            bed = _vocal_suppressed_bed(fallback_stereo, out_sr, atten_db=-8.0)
            duck_val = 0.25 if original_duck_volume is None else max(0.0, float(original_duck_volume))
            bg_gain = min(0.5, duck_val)
            mixed = mix_dub_with_background_stem(
                dub_mono,
                bed,
                out_sr,
                bg_gain=bg_gain,
                duck_db=-4.5,
                ceiling_db=DEFAULT_TARGET_PEAK_DB,
                lookahead_ms=25.0,
                hold_ms=180.0,
            )
            _write_wav_stereo_int16(out_wav_path, mixed, out_sr)
            peak = float(np.max(np.abs(mixed))) if mixed.size else 0.0
            rms = float(np.sqrt(np.mean(np.square(mixed, dtype=np.float64)))) if mixed.size else 0.0
            qa_sum["master_rms_dbfs"] = round(-96.0 if rms <= 1e-8 else max(-96.0, 20.0 * math.log10(rms)), 2)
            qa_sum["master_peak_dbfs"] = round(-96.0 if peak <= 1e-8 else max(-96.0, 20.0 * math.log10(peak)), 2)
            qa_sum["bed_source"] = "stft_mid_side"
            qa_sum["vocal_suppress_bed"] = True
            qa_sum["dynamic_ducking"] = True

        return out_p, t_updates, qa_sum

    canvas_len = max(1, int(round(video_duration_ms * master_sample_rate / 1000.0)))
    voice_canvas = np.zeros(canvas_len, dtype=np.float32)

    orig_stereo: Optional[np.ndarray] = None
    orig_mono: Optional[np.ndarray] = None
    if original_wav_path and Path(original_wav_path).exists():
        orig_stereo = _read_wav_stereo_float32(Path(original_wav_path), master_sample_rate, canvas_len)
        orig_mono = orig_stereo.mean(axis=1)

    timing_updates: List[Dict[str, Any]] = []

    with tempfile.TemporaryDirectory(prefix="dubsync_align_") as tmp:
        tmp_dir = Path(tmp)
        prepared_entries: List[Dict[str, Any]] = []

        # Pass 1: Read, transparent RMS+hysteresis edge trim, and conservative internal pause trim only on overflow
        for idx, seg in enumerate(sorted_segs):
            audio_path = seg.get("audio_path")
            seg_id = str(seg["id"])
            start_ms = max(0, int(seg["start_ms"]))
            end_ms = max(start_ms + 200, int(seg.get("end_ms") or (start_ms + 1000)))

            if not audio_path or not Path(audio_path).exists():
                prepared_entries.append(
                    {
                        "id": seg_id,
                        "start_ms": start_ms,
                        "end_ms": end_ms,
                        "raw_dur_ms": 0,
                        "trimmed_ms": 0,
                        "pause_compressed_ms": 0,
                        "effective_dur_ms": 0,
                        "wav_path": None,
                        "sr": master_sample_rate,
                    }
                )
                continue

            raw_mono, raw_sr = _read_wav_mono_float32_any(Path(audio_path))
            raw_sr = raw_sr or master_sample_rate
            raw_dur_ms = int(round(raw_mono.size / raw_sr * 1000.0)) if raw_mono.size else 0

            trimmed_mono, trimmed_ms = trim_edge_silence_adaptive(
                raw_mono, raw_sr, pre_pad_ms=35.0, post_pad_ms=65.0, fade_ms=10.0
            )

            # Only touch long internal dead-air pauses (>=320ms below -44..-56 dBFS) when overflowing slot
            next_s = int(sorted_segs[idx + 1]["start_ms"]) if idx < len(sorted_segs) - 1 else video_duration_ms
            rough_slot = max(0, next_s - start_ms - (min_gap_ms if idx + 1 < len(sorted_segs) else 0))
            cur_ms = int(round(trimmed_mono.size / raw_sr * 1000.0)) if trimmed_mono.size else 0
            # Guarded 45 ms post-pad retry from raw waveform only when even next anchor is tight
            if cur_ms > rough_slot and raw_mono.size:
                short, short_ms = trim_edge_silence_adaptive(
                    raw_mono, raw_sr, pre_pad_ms=35.0, post_pad_ms=45.0, fade_ms=10.0
                )
                if len(short) < len(trimmed_mono):
                    trimmed_mono, trimmed_ms = short, short_ms
                    cur_ms = int(round(len(short) * 1000.0 / raw_sr))
            pause_comp_ms = 0
            if cur_ms > rough_slot and pause_compression > 0.0:
                trimmed_mono, pause_comp_ms = compress_internal_pauses(
                    trimmed_mono,
                    raw_sr,
                    aggressiveness=min(0.65, float(pause_compression)),
                    min_pause_ms=320,
                    target_pause_ms=180,
                    crossfade_ms=16,
                )

            eff_dur_ms = int(round(trimmed_mono.size / raw_sr * 1000.0)) if trimmed_mono.size else 0
            prep_wav = tmp_dir / f"prep_{idx:04d}.wav"
            _write_wav_mono_float32(prep_wav, trimmed_mono, raw_sr)

            prepared_entries.append(
                {
                    "id": seg_id,
                    "start_ms": start_ms,
                    "end_ms": end_ms,
                    "raw_dur_ms": raw_dur_ms,
                    "trimmed_ms": trimmed_ms,
                    "pause_compressed_ms": pause_comp_ms,
                    "effective_dur_ms": eff_dur_ms,
                    "wav_path": prep_wav,
                    "sr": raw_sr,
                    "samples": trimmed_mono,
                }
            )

        # Pass 2: Global collision-free elastic timeline scheduler on output frame clock
        plans = solve_collision_free_schedule(
            prepared_entries,
            video_duration_ms=video_duration_ms,
            sample_rate=master_sample_rate,
            min_gap_ms=min_gap_ms,
        )

        render_qc: Dict[str, Dict[str, Any]] = {}
        # Pass 3: Honor scheduled tempo (NO silent <= 1.04 bypass), measure actual rendered frames
        # NO forced per-segment loudness normalization or tanh waveshaping!
        for idx, (entry, plan) in enumerate(zip(prepared_entries, plans)):
            prep_wav = entry["wav_path"]
            if prep_wav is None:
                timing_updates.append(
                    {
                        "id": plan.seg_id,
                        "speed_factor_applied": 1.0,
                        "timing_overflow_warning": False,
                        "missing_audio": True,
                        "trimmed_ms": 0,
                        "pause_compressed_ms": 0,
                        "shift_ms": 0,
                        "fit_ratio": 0.0,
                        "recommended_max_words": 0,
                        "overlap_prevented_ms": 0,
                        "hard_faded_ms": 0,
                        "scheduled_start_ms": int(entry["start_ms"]),
                        "scheduled_end_ms": int(entry["end_ms"]),
                    }
                )
                continue

            requested = plan.speed_factor
            capacity = max(0, plan.limit_frame - plan.start_frame)
            orig_samples = entry.pop("samples", np.empty(0, dtype=np.float32))
            in_sr = int(entry["sr"])
            if not capacity:
                mono = np.empty(0, dtype=np.float32)
                total = (len(orig_samples) * master_sample_rate + in_sr - 1) // in_sr if in_sr > 0 else 0
                plan.speed_factor = 1.0
            elif requested == 1.0 and in_sr == int(master_sample_rate):
                mono = np.asarray(orig_samples, dtype=np.float32)
                total = len(mono)
            else:
                aligned_wav = tmp_dir / f"seg_{idx:04d}.wav"
                await _resample_and_tempo_wav(prep_wav, aligned_wav, master_sample_rate, requested)
                mono, rate = _read_wav_mono_float32_any(aligned_wav)
                if rate != master_sample_rate or not len(mono):
                    raise MediaEngineError(f"Invalid aligned WAV for {plan.seg_id}")
                total = len(mono)

            insert_idx = plan.start_frame
            clip_len = min(total, capacity)
            lost = total - clip_len
            plan.end_frame = insert_idx + clip_len
            plan.scheduled_end_ms = round(plan.end_frame * 1000 / master_sample_rate)
            plan.hard_faded_ms = round(lost * 1000 / master_sample_rate)
            plan.timing_overflow_warning = lost > 0
            render_qc[plan.seg_id] = {
                "start_frame": insert_idx,
                "end_frame": plan.end_frame,
                "lost_frames": lost,
                "dropped": bool(total and not clip_len),
                "requested_tempo": requested,
                "measured_ratio": (
                    round(len(orig_samples) * master_sample_rate / (in_sr * total), 6)
                    if total and capacity and in_sr > 0
                    else None
                ),
            }
            if clip_len:
                chunk = mono[:clip_len]
                if lost:
                    chunk = chunk.copy()
                    fade = min(round(master_sample_rate * 0.010), clip_len // 3)
                    if fade > 1:
                        chunk[-fade:] *= 0.5 + 0.5 * np.cos(np.linspace(0.0, math.pi, fade, dtype=np.float32))
                voice_canvas[insert_idx : insert_idx + clip_len] = chunk

            timing_updates.append(
                {
                    "id": plan.seg_id,
                    "speed_factor_applied": plan.speed_factor,
                    "timing_overflow_warning": plan.timing_overflow_warning,
                    "trimmed_ms": plan.trimmed_ms,
                    "pause_compressed_ms": plan.pause_compressed_ms,
                    "shift_ms": plan.shift_ms,
                    "fit_ratio": plan.fit_ratio,
                    "recommended_max_words": plan.recommended_max_words,
                    "overlap_prevented_ms": plan.overlap_prevented_ms,
                    "hard_faded_ms": plan.hard_faded_ms,
                    "scheduled_start_ms": plan.scheduled_start_ms,
                    "scheduled_end_ms": plan.scheduled_end_ms,
                }
            )

    # Pass 4: Opt-in gentle 1-pass FIR EQ (bypassed completely when eq_match_strength <= 0.01)
    applied_eq_bands: Dict[str, float] = {}
    if orig_mono is not None and eq_match_strength > 0.01:
        voice_canvas, applied_eq_bands = match_spectral_eq(
            voice_canvas,
            orig_mono,
            master_sample_rate,
            strength=eq_match_strength,
        )

    # Pass 5: Single static gated bus gain ONLY when mixing with original bed or EQ is enabled;
    # otherwise preserve Bulbul's exact original dynamics & level (only catch sample peaks > -1.0 dBFS)!
    default_duck = 0.5 if (bg_stem_exists and preserve_background_stems) else 0.0
    duck = default_duck if original_duck_volume is None else max(0.0, min(0.5, float(original_duck_volume)))
    loudness_gain_db = 0.0
    if orig_mono is not None and (eq_match_strength > 0.01 or duck > 0.001):
        voice_canvas, loudness_gain_db = match_active_loudness(
            voice_canvas, orig_mono, master_sample_rate, fallback_target_db=-18.0
        )
    voice_canvas = soft_peak_limit(voice_canvas, ceiling_db=DEFAULT_TARGET_PEAK_DB, sr=master_sample_rate)
    dub_stereo = np.stack([voice_canvas, voice_canvas], axis=1)

    if dub_only_wav_path is not None:
        _write_wav_stereo_int16(dub_only_wav_path, dub_stereo, master_sample_rate)

    # Pass 6: Prefer AI-separated stereo background.wav when available; fallback to Mid/Side STFT
    bed_source = "none"
    use_ai_stem = bool(bg_stem_exists and (preserve_background_stems or duck > 0.001))
    bed_active = bool(use_ai_stem or (duck > 0.001 and orig_stereo is not None))
    effective_vocal_suppress = bool(vocal_suppress_bed and bed_active and not use_ai_stem)
    effective_dynamic_duck = bool((dynamic_ducking or use_ai_stem) and bed_active)
    if use_ai_stem and background_stem_path is not None:
        bg_stereo = _read_wav_stereo_float32(Path(background_stem_path), master_sample_rate, canvas_len)
        bg_gain = min(1.0, duck * 2.0)
        master_stereo = mix_dub_with_background_stem(
            voice_canvas,
            bg_stereo,
            master_sample_rate,
            bg_gain=bg_gain,
            duck_db=-4.5,
            ceiling_db=DEFAULT_TARGET_PEAK_DB,
            lookahead_ms=25.0,
            hold_ms=180.0,
        )
        bed_source = "ai_stems"
    elif bed_active and orig_stereo is not None:
        bed = _vocal_suppressed_bed(orig_stereo, master_sample_rate, atten_db=-8.0) if effective_vocal_suppress else orig_stereo
        if effective_dynamic_duck:
            idle_lvl = max(duck, min(0.42, duck * 2.6))
            env = compute_dynamic_duck_envelope(
                voice_canvas,
                master_sample_rate,
                duck_level=duck,
                idle_level=idle_lvl,
                attack_ms=25.0,
                release_ms=400.0,
                lookahead_ms=25.0,
                hold_ms=180.0,
            )
            mixed = dub_stereo + bed * env[:, None]
        else:
            mixed = dub_stereo + bed * duck
        master_stereo = soft_peak_limit(mixed, ceiling_db=DEFAULT_TARGET_PEAK_DB, sr=master_sample_rate)
        bed_source = "stft_mid_side" if effective_vocal_suppress else "raw_bed"
    else:
        master_stereo = dub_stereo

    _write_wav_stereo_int16(out_wav_path, master_stereo, master_sample_rate)
    qa_summary = compute_mix_qa(
        dub_mono=voice_canvas,
        master_stereo=master_stereo,
        orig_stereo=orig_stereo,
        sr=master_sample_rate,
        plans=plans,
    )
    ordered = [p for p in plans if p.end_frame > p.start_frame]
    gaps = [b.start_frame - a.end_frame for a, b in zip(ordered, ordered[1:])]
    qa_summary["render_qc"] = render_qc
    qa_summary["sample_rate"] = master_sample_rate
    qa_summary["render_sample_rate"] = master_sample_rate
    qa_summary["missing_audio_ids"] = [e["id"] for e in prepared_entries if e["wav_path"] is None]
    qa_summary["dropped_ids"] = [sid for sid, row in render_qc.items() if row["dropped"]]
    qa_summary["total_lost_frames"] = sum(row["lost_frames"] for row in render_qc.values())
    qa_summary["max_abs_shift_ms"] = max((abs(p.shift_ms) for p in ordered), default=0)
    qa_summary["max_shift_ms"] = max([0] + [p.shift_ms for p in ordered])
    qa_summary["shifted_segments"] = sum(abs(p.shift_ms) > 150 for p in ordered)
    qa_summary["overlap_count"] = sum(g < 0 for g in gaps)
    qa_summary["max_overlap_ms"] = round(max([0] + [-g for g in gaps]) * 1000 / master_sample_rate, 3)
    qa_summary["gap_violations"] = sum(1000 * g < min_gap_ms * master_sample_rate for g in gaps)
    qa_summary["advanced_filters"] = True
    qa_summary["eq_bands_db"] = applied_eq_bands
    qa_summary["loudness_gain_db"] = loudness_gain_db
    qa_summary["eq_match_strength"] = round(float(eq_match_strength), 2) if orig_mono is not None and applied_eq_bands else 0.0
    qa_summary["vocal_suppress_bed"] = effective_vocal_suppress
    qa_summary["dynamic_ducking"] = effective_dynamic_duck
    qa_summary["preserve_background_stems"] = bool(preserve_background_stems)
    qa_summary["bed_source"] = bed_source
    qa_summary["stem_device_used"] = stem_device if bed_source == "ai_stems" else None
    logger.info(
        "Master mix built: overlaps=%d gap_viol=%d lost_frames=%d drops=%d missing=%d eq_gain=%+.1fdB rms_diff=%s peak=%.1fdB spectral_rmse=%s",
        qa_summary["overlap_count"],
        qa_summary["gap_violations"],
        qa_summary["total_lost_frames"],
        len(qa_summary["dropped_ids"]),
        len(qa_summary["missing_audio_ids"]),
        loudness_gain_db,
        qa_summary["rms_diff_vs_orig_db"],
        qa_summary["master_peak_dbfs"],
        qa_summary["spectral_rmse_vs_orig_db"],
    )
    return out_wav_path, timing_updates, qa_summary


def _read_wav_stereo_float32(wav_path: Path, target_sr: int, target_len: int) -> np.ndarray:
    try:
        arr, sr = read_wav_float32_any(wav_path)
    except Exception:
        return np.zeros((target_len, 2), dtype=np.float32)
    if arr.size == 0 or sr <= 0:
        return np.zeros((target_len, 2), dtype=np.float32)
    if arr.ndim == 1:
        stereo = np.stack([arr, arr], axis=1)
    elif arr.shape[1] == 1:
        stereo = np.repeat(arr, 2, axis=1)
    else:
        stereo = arr[:, :2]
    if sr != target_sr and len(stereo) > 1:
        from scipy.signal import resample_poly

        g = math.gcd(int(sr), int(target_sr))
        up = int(target_sr) // g
        down = int(sr) // g
        stereo = resample_poly(stereo.astype(np.float32, copy=False), up, down, axis=0).astype(np.float32, copy=False)
    out = np.zeros((target_len, 2), dtype=np.float32)
    n = min(target_len, len(stereo))
    out[:n] = stereo[:n]
    return out


async def mux_video_with_audio(
    original_video_path: Path,
    dubbed_wav_path: Path,
    output_mp4_path: Path,
) -> Path:
    """
    Mux video with AAC dubbed audio track without cutting the video tail short.
    Pads short audio with silence to match video duration; tries lossless copy (-c:v copy)
    first and falls back to even-dimension libx264 for incompatible codecs (e.g. VP8/VP9 WebM).
    """
    output_mp4_path.parent.mkdir(parents=True, exist_ok=True)
    video_dur_sec = 0.0
    try:
        rc_p, out_p, _ = await _run_proc(
            "ffprobe",
            "-v", "quiet",
            "-select_streams", "v:0",
            "-show_entries", "stream=duration:format=duration",
            "-of", "json",
            str(original_video_path),
            timeout_sec=15.0,
        )
        if rc_p == 0 and out_p:
            info = json.loads(out_p)
            streams = info.get("streams") or []
            cand = streams[0].get("duration") if streams else None
            video_dur_sec = _safe_float(cand) or _safe_float((info.get("format") or {}).get("duration"))
    except Exception:
        video_dur_sec = 0.0

    if video_dur_sec > 0.05:
        dur_args = ["-af", f"apad=whole_dur={video_dur_sec:.3f}", "-t", f"{video_dur_sec:.3f}"]
    else:
        dur_args = ["-af", "apad", "-shortest"]

    rc, _, err = await _run_proc(
        "ffmpeg", "-y",
        "-i", str(original_video_path),
        "-i", str(dubbed_wav_path),
        "-map", "0:v:0",
        "-map", "1:a:0",
        "-c:v", "copy",
        *dur_args,
        "-c:a", "aac",
        "-b:a", "256k",
        "-movflags", "+faststart",
        str(output_mp4_path),
    )
    if rc == 0:
        return output_mp4_path

    logger.info("Stream-copy MP4 mux failed (%s); falling back to libx264 re-encode.", err.strip()[-180:])
    rc2, _, err2 = await _run_proc(
        "ffmpeg", "-y",
        "-i", str(original_video_path),
        "-i", str(dubbed_wav_path),
        "-map", "0:v:0",
        "-map", "1:a:0",
        "-vf", "pad=ceil(iw/2)*2:ceil(ih/2)*2",
        "-c:v", "libx264", "-preset", "veryfast", "-crf", "20",
        "-pix_fmt", "yuv420p",
        *dur_args,
        "-c:a", "aac",
        "-b:a", "256k",
        "-movflags", "+faststart",
        str(output_mp4_path),
    )
    if rc2 != 0:
        raise MediaEngineError(f"FFmpeg MP4 mux failed: {err2.strip()}")
    return output_mp4_path


def _fmt_srt_time(ms: int) -> str:
    ms = max(0, int(ms))
    hours, rem = divmod(ms, 3_600_000)
    minutes, rem = divmod(rem, 60_000)
    seconds, millis = divmod(rem, 1000)
    return f"{hours:02d}:{minutes:02d}:{seconds:02d},{millis:03d}"


def export_srt(
    segments: List[Dict[str, Any]],
    out_srt_path: Path,
    mode: str = "dub",
) -> Path:
    """Generate synced .srt file in 'dub' or 'bilingual' mode (always tag-free)."""
    from backend.adapters.sarvam_tts import strip_pro_tags

    out_srt_path.parent.mkdir(parents=True, exist_ok=True)
    sorted_segs = sorted(segments, key=_segment_sort_key)
    lines: List[str] = []
    for i, seg in enumerate(sorted_segs, start=1):
        raw_start = seg.get("scheduled_start_ms")
        raw_end = seg.get("scheduled_end_ms")
        start_ms = int(raw_start) if raw_start is not None else int(seg["start_ms"])
        end_ms = int(raw_end) if raw_end is not None else int(seg["end_ms"])
        start_ts = _fmt_srt_time(start_ms)
        end_ts = _fmt_srt_time(max(start_ms + 300, end_ms))
        dub = strip_pro_tags(str(seg.get("dub_text") or seg.get("source_text") or ""))
        src = strip_pro_tags(str(seg.get("source_text") or ""))
        text_block = f"{dub}\n{src}" if mode == "bilingual" and src and src != dub else dub
        lines.append(f"{i}\n{start_ts} --> {end_ts}\n{text_block}\n")
    out_srt_path.write_text("\n".join(lines), encoding="utf-8")
    return out_srt_path
