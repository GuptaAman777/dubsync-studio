"""FFmpeg media engine: probe, trim, extract, silence-chunk, smart align, normalize, mix, mux & SRT."""

from __future__ import annotations

import asyncio
import json
import logging
import math
import re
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
    compress_internal_pauses,
    compute_dynamic_duck_envelope,
    compute_mix_qa,
    match_active_loudness,
    match_spectral_eq,
    soft_peak_limit,
    solve_collision_free_schedule,
    trim_edge_silence_adaptive,
)

logger = logging.getLogger("dubsync.media")

_RUBBERBAND_AVAILABLE: Optional[bool] = None
_SOXR_AVAILABLE: Optional[bool] = None


async def has_rubberband_filter() -> bool:
    """Detect whether FFmpeg was compiled with lib rubberband for formant-preserving stretching."""
    global _RUBBERBAND_AVAILABLE
    if _RUBBERBAND_AVAILABLE is not None:
        return _RUBBERBAND_AVAILABLE
    try:
        rc, out, _ = await _run_proc("ffmpeg", "-hide_banner", "-filters", timeout_sec=10.0)
        _RUBBERBAND_AVAILABLE = rc == 0 and " rubberband " in out
    except Exception:
        _RUBBERBAND_AVAILABLE = False
    return _RUBBERBAND_AVAILABLE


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


async def _run_proc(*args: str, timeout_sec: float = DEFAULT_FFMPEG_TIMEOUT_SEC) -> Tuple[int, str, str]:
    """Run FFmpeg/FFprobe with hard timeout, clean kill+reap, and bounded stderr tail."""
    proc = await asyncio.create_subprocess_exec(
        *args,
        stdout=asyncio.subprocess.PIPE,
        stderr=asyncio.subprocess.PIPE,
    )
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


async def _resample_and_tempo_wav(
    src_wav: Path,
    dst_wav: Path,
    target_sr: int,
    speed_factor: float,
) -> bool:
    """
    Resample and time-stretch using formant-preserving FFmpeg `rubberband` when available,
    falling back gracefully to chained `atempo`. Applies -6 dB headroom + 55 Hz sub-rumble
    highpass into 24-bit PCM when stretching so overshoots never hard-clip at 0 dBFS.
    """
    use_stretch = speed_factor > 1.02
    use_rb = use_stretch and await has_rubberband_filter()
    use_soxr = await has_soxr_resampler()
    resample_filt = (
        f"aresample={target_sr}:resampler=soxr:precision=28"
        if use_soxr
        else f"aresample={target_sr}"
    )
    filters: List[str] = []
    if use_stretch:
        filters.append("volume=-6dB")
        filters.append("highpass=f=55")
        filters.append(build_rubberband_filter(speed_factor) if use_rb else build_atempo_chain(speed_factor))
    filters.append(resample_filt)
    codec = "pcm_s24le" if use_stretch else "pcm_s16le"
    args = [
        "ffmpeg", "-y", "-i", str(src_wav),
        "-filter:a", ",".join(filters),
        "-ac", "1", "-ar", str(target_sr), "-acodec", codec, str(dst_wav),
    ]
    rc, _, err = await _run_proc(*args)
    if rc != 0 and use_rb:
        logger.warning("rubberband failed (%s); falling back to atempo.", err.strip()[-120:])
        args_fb = [
            "ffmpeg", "-y", "-i", str(src_wav),
            "-filter:a", f"volume=-6dB,highpass=f=55,{build_atempo_chain(speed_factor)},{resample_filt}",
            "-ac", "1", "-ar", str(target_sr), "-acodec", codec, str(dst_wav),
        ]
        rc, _, err = await _run_proc(*args_fb)
    if rc != 0:
        raise MediaEngineError(f"FFmpeg time-stretch/resample failed: {err.strip()}")
    return use_stretch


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
        mono, raw_sr = read_wav_mono_float32(Path(ap))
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
    max_shift_ms = 0
    shifted_segments = 0

    with tempfile.TemporaryDirectory(prefix="dubsync_clean_") as tmp:
        tmp_dir = Path(tmp)
        cursor_idx = 0
        for idx, (seg, mono, raw_sr) in enumerate(loaded):
            seg_id = str(seg["id"])
            if mono is None or mono.size == 0:
                timing_updates.append(
                    {
                        "id": seg_id,
                        "speed_factor_applied": 1.0,
                        "timing_overflow_warning": False,
                        "trimmed_ms": 0,
                        "pause_compressed_ms": 0,
                        "shift_ms": 0,
                        "fit_ratio": 0.0,
                        "recommended_max_words": 0,
                        "overlap_prevented_ms": 0,
                        "hard_faded_ms": 0,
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
                mono, _ = read_wav_mono_float32(res_wav)

            # Place unmodified audio at its original start time, or right after the previous
            # segment finishes if it ran long — so ZERO words get cut off and ZERO filters run!
            start_ms = max(0, int(seg["start_ms"]))
            end_ms = max(start_ms + 200, int(seg.get("end_ms") or (start_ms + 1000)))
            desired_idx = max(0, min(canvas_len, int(round(start_ms * out_sr / 1000.0))))
            insert_idx = max(desired_idx, cursor_idx)
            shift_ms = int(round((insert_idx - desired_idx) / out_sr * 1000.0))
            if shift_ms > max_shift_ms:
                max_shift_ms = shift_ms
            if shift_ms > 150:
                shifted_segments += 1

            raw_len = mono.size
            avail_len = max(0, canvas_len - insert_idx)
            clip_len = min(raw_len, avail_len)
            hard_faded_ms = 0
            overflow = raw_len > avail_len
            if clip_len > 0:
                chunk = mono[:clip_len].astype(np.float32, copy=False)
                if overflow:
                    chunk = chunk.copy()
                    fade_out = min(int(out_sr * 0.010), clip_len // 4)
                    if fade_out > 1:
                        chunk[-fade_out:] *= np.linspace(1.0, 0.0, fade_out, dtype=np.float32)
                    hard_faded_ms = int(round((raw_len - clip_len) / out_sr * 1000.0))
                    hard_faded_total += hard_faded_ms
                    overflow_count += 1
                voice_canvas[insert_idx : insert_idx + clip_len] = chunk
                cursor_idx = insert_idx + clip_len

            slot_ms = max(200, end_ms - start_ms)
            raw_dur_ms = int(round(raw_len / out_sr * 1000.0))
            timing_updates.append(
                {
                    "id": seg_id,
                    "speed_factor_applied": 1.0,
                    "timing_overflow_warning": overflow,
                    "trimmed_ms": 0,
                    "pause_compressed_ms": 0,
                    "shift_ms": shift_ms,
                    "fit_ratio": round(raw_dur_ms / float(slot_ms), 3),
                    "recommended_max_words": 0,
                    "overlap_prevented_ms": shift_ms,
                    "hard_faded_ms": hard_faded_ms,
                }
            )

    dub_stereo = np.stack([voice_canvas, voice_canvas], axis=1)
    if dub_only_wav_path is not None:
        _write_wav_stereo_int16(dub_only_wav_path, dub_stereo, out_sr)
    _write_wav_stereo_int16(out_wav_path, dub_stereo, out_sr)

    peak = float(np.max(np.abs(voice_canvas))) if voice_canvas.size else 0.0
    rms = float(np.sqrt(np.mean(np.square(voice_canvas, dtype=np.float64)))) if voice_canvas.size else 0.0
    qa_summary: Dict[str, Any] = {
        "advanced_filters": False,
        "sample_rate": out_sr,
        "overlap_count": 0,
        "max_overlap_ms": 0,
        "total_trimmed_ms": 0,
        "total_pause_compressed_ms": 0,
        "total_hard_faded_ms": hard_faded_total,
        "overflow_segments": overflow_count,
        "max_shift_ms": max_shift_ms,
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
    original_duck_volume: float = 0.0,
    master_sample_rate: int = 44100,
    dub_only_wav_path: Optional[Path] = None,
    eq_match_strength: float = DEFAULT_EQ_MATCH_STRENGTH,
    vocal_suppress_bed: bool = False,
    dynamic_ducking: bool = False,
    pause_compression: float = 0.48,
    min_gap_ms: int = DEFAULT_MIN_GAP_MS,
    advanced_filters: bool = False,
) -> Tuple[Path, List[Dict[str, Any]], Dict[str, Any]]:
    """
    Build the dubbed master track.
    - Default (`advanced_filters=False`): exact raw Bulbul voice passthrough (ZERO filters,
      ZERO EQ, ZERO trimming, ZERO pause chopping, ZERO time-stretch, ZERO limiting, ZERO bed bleed).
    - Opt-in (`advanced_filters=True`): advanced timeline fitting, optional FIR EQ, loudness
      matching, peak limiting, ghost-voice suppression & dynamic bed ducking.
    """
    sorted_segs = sorted(segments, key=lambda s: int(s["start_ms"]))
    if not advanced_filters:
        return await _build_clean_passthrough_wav(
            sorted_segs=sorted_segs,
            video_duration_ms=video_duration_ms,
            out_wav_path=out_wav_path,
            dub_only_wav_path=dub_only_wav_path,
            fallback_sr=master_sample_rate,
        )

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

        # Pass 1: Read, adaptively trim dead edge silence & tighten long internal pauses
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

            raw_mono, raw_sr = read_wav_mono_float32(Path(audio_path))
            raw_sr = raw_sr or master_sample_rate
            raw_dur_ms = int(round(raw_mono.size / raw_sr * 1000.0)) if raw_mono.size else 0

            trimmed_mono, trimmed_ms = trim_edge_silence_adaptive(raw_mono, raw_sr, pad_ms=22)

            # Estimate natural local slot to decide how aggressively to tighten internal pauses
            next_s = int(sorted_segs[idx + 1]["start_ms"]) if idx < len(sorted_segs) - 1 else video_duration_ms
            rough_slot = max(200, next_s - start_ms - min_gap_ms)
            cur_ms = int(round(trimmed_mono.size / raw_sr * 1000.0)) if trimmed_mono.size else 0
            pause_comp_ms = 0
            if cur_ms > rough_slot and pause_compression > 0.0:
                overflow_ratio = min(1.0, (cur_ms - rough_slot) / max(250.0, rough_slot * 0.35))
                eff_aggr = max(0.35, min(0.80, pause_compression * (0.65 + 0.35 * overflow_ratio)))
                trimmed_mono, pause_comp_ms = compress_internal_pauses(
                    trimmed_mono,
                    raw_sr,
                    aggressiveness=eff_aggr,
                    min_pause_ms=175 if overflow_ratio > 0.4 else 230,
                    target_pause_ms=105 if overflow_ratio > 0.4 else 140,
                )

            eff_dur_ms = int(round(trimmed_mono.size / raw_sr * 1000.0)) if trimmed_mono.size else 0
            prep_wav = tmp_dir / f"prep_{idx:04d}.wav"
            pcm_prep = np.clip(trimmed_mono * 32767.0, -32768.0, 32767.0).astype(np.int16)
            with wave.open(str(prep_wav), "wb") as wf:
                wf.setnchannels(1)
                wf.setsampwidth(2)
                wf.setframerate(raw_sr)
                wf.writeframes(pcm_prep.tobytes())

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

        # Pass 2: Global collision-free elastic timeline scheduler (0 overlaps guaranteed!)
        plans = solve_collision_free_schedule(
            prepared_entries,
            video_duration_ms=video_duration_ms,
            min_gap_ms=min_gap_ms,
        )

        # Pass 3: Formant-preserving stretch, gentle per-segment level balancing & non-overlapping placement
        for idx, (entry, plan) in enumerate(zip(prepared_entries, plans)):
            prep_wav = entry["wav_path"]
            if prep_wav is None:
                timing_updates.append(
                    {
                        "id": plan.seg_id,
                        "speed_factor_applied": 1.0,
                        "timing_overflow_warning": False,
                        "trimmed_ms": 0,
                        "pause_compressed_ms": 0,
                        "shift_ms": 0,
                        "fit_ratio": 0.0,
                        "recommended_max_words": 0,
                        "overlap_prevented_ms": 0,
                        "hard_faded_ms": 0,
                    }
                )
                continue

            # Bypass FFmpeg completely when no stretch or resampling is needed (bit-exact clean TTS!)
            if plan.speed_factor <= 1.02 and int(entry["sr"]) == int(master_sample_rate):
                mono = np.asarray(entry["samples"], dtype=np.float32)
            else:
                aligned_wav = tmp_dir / f"seg_{idx:04d}.wav"
                had_headroom = await _resample_and_tempo_wav(prep_wav, aligned_wav, master_sample_rate, plan.speed_factor)
                mono, _ = read_wav_mono_float32(aligned_wav)
                if had_headroom:
                    mono = mono * (10.0 ** (6.0 / 20.0))
            mono = _normalize_segment_array(mono, target_rms_dbfs=-16.5)

            insert_idx = max(0, min(canvas_len, int(round(plan.scheduled_start_ms * master_sample_rate / 1000.0))))
            hard_end_idx = max(insert_idx, min(canvas_len, int(round(plan.scheduled_end_ms * master_sample_rate / 1000.0))))
            clip_len = min(len(mono), hard_end_idx - insert_idx)
            if clip_len > 0:
                chunk = mono[:clip_len].copy()
                # Smooth fade-in (12ms); longer gentle fade-out (45ms) if hard-boundary trimmed
                fade_in = min(int(master_sample_rate * 0.012), clip_len // 4)
                fade_out_ms = 0.045 if plan.hard_faded_ms > 0 else 0.018
                fade_out = min(int(master_sample_rate * fade_out_ms), clip_len // 3)
                if fade_in > 1:
                    chunk[:fade_in] *= np.linspace(0.0, 1.0, fade_in, dtype=np.float32)
                if fade_out > 1:
                    chunk[-fade_out:] *= np.linspace(1.0, 0.0, fade_out, dtype=np.float32)
                # Direct assignment inside guaranteed non-overlapping window (NEVER sums two voices!)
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
                }
            )

    # Pass 4: Acoustic scene matching — linear-phase FIR EQ to match original creator's mic/room
    applied_eq_bands: Dict[str, float] = {}
    if orig_mono is not None and eq_match_strength > 0.01:
        voice_canvas, applied_eq_bands = match_spectral_eq(
            voice_canvas,
            orig_mono,
            master_sample_rate,
            strength=eq_match_strength,
        )

    # Pass 5: Match active-speech RMS loudness directly to the original video + -1.5 dBTP limiter
    voice_canvas, loudness_gain_db = match_active_loudness(
        voice_canvas, orig_mono, master_sample_rate, fallback_target_db=-17.5
    )
    voice_canvas = soft_peak_limit(voice_canvas, ceiling_db=DEFAULT_TARGET_PEAK_DB)
    dub_stereo = np.stack([voice_canvas, voice_canvas], axis=1)

    if dub_only_wav_path is not None:
        _write_wav_stereo_int16(dub_only_wav_path, dub_stereo, master_sample_rate)

    # Pass 6: Speech-aware dynamic ducking + mid-band vocal suppression on the original bed
    duck = max(0.0, min(0.5, float(original_duck_volume)))
    if duck > 0.001 and orig_stereo is not None:
        bed = _vocal_suppressed_bed(orig_stereo, master_sample_rate, atten_db=-10.0) if vocal_suppress_bed else orig_stereo
        if dynamic_ducking:
            idle_lvl = min(0.42, max(duck, duck * 2.6))
            env = compute_dynamic_duck_envelope(
                voice_canvas,
                master_sample_rate,
                duck_level=duck,
                idle_level=idle_lvl,
                attack_ms=28.0,
                release_ms=320.0,
            )
            mixed = dub_stereo + bed * env[:, None]
        else:
            mixed = dub_stereo + bed * duck
        master_stereo = soft_peak_limit(mixed, ceiling_db=DEFAULT_TARGET_PEAK_DB)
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
    qa_summary["advanced_filters"] = True
    qa_summary["eq_bands_db"] = applied_eq_bands
    qa_summary["loudness_gain_db"] = loudness_gain_db
    qa_summary["eq_match_strength"] = round(float(eq_match_strength), 2)
    qa_summary["vocal_suppress_bed"] = bool(vocal_suppress_bed)
    qa_summary["dynamic_ducking"] = bool(dynamic_ducking)
    logger.info(
        "Master mix built: overlaps=%d eq_gain=%+.1fdB rms_diff=%s peak=%.1fdB spectral_rmse=%s eq_bands=%s",
        qa_summary["overlap_count"],
        loudness_gain_db,
        qa_summary["rms_diff_vs_orig_db"],
        qa_summary["master_peak_dbfs"],
        qa_summary["spectral_rmse_vs_orig_db"],
        applied_eq_bands,
    )
    return out_wav_path, timing_updates, qa_summary


def _read_wav_stereo_float32(wav_path: Path, target_sr: int, target_len: int) -> np.ndarray:
    with wave.open(str(wav_path), "rb") as wf:
        sr = wf.getframerate()
        ch = wf.getnchannels()
        sw = wf.getsampwidth()
        raw = read_wav_frames_safely(wf)
    if not raw or ch <= 0 or sw <= 0:
        return np.zeros((target_len, 2), dtype=np.float32)
    frame_size = ch * sw
    raw = raw[: (len(raw) // frame_size) * frame_size]
    if not raw:
        return np.zeros((target_len, 2), dtype=np.float32)
    if sw == 2:
        data = np.frombuffer(raw, dtype=np.int16).astype(np.float32) / 32768.0
    elif sw == 3:
        arr = np.frombuffer(raw, dtype=np.uint8).reshape(-1, 3)
        vals = (
            arr[:, 0].astype(np.int32)
            | (arr[:, 1].astype(np.int32) << 8)
            | (arr[:, 2].astype(np.int32) << 16)
        )
        vals = np.where(vals >= 0x800000, vals - 0x1000000, vals)
        data = vals.astype(np.float32) / 8388608.0
    else:
        data = np.frombuffer(raw, dtype=np.uint8).astype(np.float32) / 128.0 - 1.0
    if ch == 1:
        stereo = np.stack([data, data], axis=1)
    else:
        stereo = data.reshape(-1, ch)[:, :2]
    if sr != target_sr and len(stereo) > 1:
        x_old = np.linspace(0.0, 1.0, len(stereo))
        new_len = max(1, int(round(len(stereo) * target_sr / sr)))
        x_new = np.linspace(0.0, 1.0, new_len)
        l = np.interp(x_new, x_old, stereo[:, 0])
        r = np.interp(x_new, x_old, stereo[:, 1])
        stereo = np.stack([l, r], axis=1).astype(np.float32)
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
    Mux video with AAC dubbed audio track.
    Tries lossless copy (-c:v copy) first; falls back to libx264 for incompatible codecs (e.g. VP8/VP9 WebM).
    """
    output_mp4_path.parent.mkdir(parents=True, exist_ok=True)
    rc, _, err = await _run_proc(
        "ffmpeg", "-y",
        "-i", str(original_video_path),
        "-i", str(dubbed_wav_path),
        "-map", "0:v:0",
        "-map", "1:a:0",
        "-c:v", "copy",
        "-c:a", "aac",
        "-b:a", "256k",
        "-movflags", "+faststart",
        "-shortest",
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
        "-c:v", "libx264", "-preset", "veryfast", "-crf", "20",
        "-pix_fmt", "yuv420p",
        "-c:a", "aac",
        "-b:a", "256k",
        "-movflags", "+faststart",
        "-shortest",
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
    sorted_segs = sorted(segments, key=lambda s: int(s["start_ms"]))
    lines: List[str] = []
    for i, seg in enumerate(sorted_segs, start=1):
        start_ts = _fmt_srt_time(int(seg["start_ms"]))
        end_ts = _fmt_srt_time(max(int(seg["start_ms"]) + 300, int(seg["end_ms"])))
        dub = strip_pro_tags(str(seg.get("dub_text") or seg.get("source_text") or ""))
        src = strip_pro_tags(str(seg.get("source_text") or ""))
        text_block = f"{dub}\n{src}" if mode == "bilingual" and src and src != dub else dub
        lines.append(f"{i}\n{start_ts} --> {end_ts}\n{text_block}\n")
    out_srt_path.write_text("\n".join(lines), encoding="utf-8")
    return out_srt_path
