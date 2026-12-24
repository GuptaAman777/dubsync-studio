"""Zero-credit local DSP Audio QA analyzer for synthesized TTS outputs."""

from __future__ import annotations

import math
from pathlib import Path
from typing import Any, Dict, List, Optional

import numpy as np

from backend.analysis.prosody import read_wav_mono_float32


def _dbfs(val: float) -> float:
    if val <= 1e-8:
        return -96.0
    return max(-96.0, 20.0 * math.log10(val))


def compute_waveform_peaks(samples: np.ndarray, buckets: int = 80) -> List[float]:
    if samples.size == 0:
        return [0.0] * buckets
    chunk_size = max(1, len(samples) // buckets)
    peaks: List[float] = []
    for i in range(buckets):
        start = i * chunk_size
        end = len(samples) if i == buckets - 1 else min(len(samples), start + chunk_size)
        if start >= len(samples):
            peaks.append(0.0)
            continue
        peaks.append(round(float(np.max(np.abs(samples[start:end]))), 4))
    max_peak = max(peaks) if peaks else 0.0
    if max_peak > 0.0:
        peaks = [round(p / max_peak, 3) for p in peaks]
    return peaks


def _leading_trailing_silence_ms(
    samples: np.ndarray, sample_rate: int, threshold_dbfs: float = -42.0
) -> tuple[int, int]:
    if samples.size == 0 or sample_rate <= 0:
        return 0, 0
    thresh = 10.0 ** (threshold_dbfs / 20.0)
    win = max(1, int(sample_rate * 0.01))  # 10ms frames
    n_wins = len(samples) // win
    if n_wins == 0:
        return 0, 0

    frames = samples[: n_wins * win].reshape(n_wins, win)
    frame_rms = np.sqrt(np.mean(np.square(frames, dtype=np.float64), axis=1))
    voiced = np.where(frame_rms > thresh)[0]
    if voiced.size == 0:
        total_ms = int(round(len(samples) / sample_rate * 1000))
        return total_ms, total_ms

    leading_ms = int(voiced[0] * 10)
    trailing_ms = int((n_wins - 1 - voiced[-1]) * 10)
    return leading_ms, trailing_ms


def analyze_tts_audio(
    wav_path: Path,
    *,
    ttfa_ms: Optional[float] = None,
    total_latency_ms: Optional[float] = None,
    warnings: Optional[list] = None,
    request_id: Optional[str] = None,
    cache_hit: bool = False,
    is_mock: bool = False,
    model: Optional[str] = None,
    repro_curl: Optional[str] = None,
    response_status: Optional[int] = None,
    response_headers: Optional[Dict[str, Any]] = None,
    raw_request: Optional[Dict[str, Any]] = None,
) -> Dict[str, Any]:
    """Run local DSP QA checks on a TTS WAV clip (0 credits)."""
    samples, sr = read_wav_mono_float32(wav_path)
    duration_ms = int(round(len(samples) / sr * 1000)) if sr > 0 else 0
    duration_sec = duration_ms / 1000.0

    if samples.size == 0:
        peak = 0.0
        rms = 0.0
        clipping_count = 0
        final_30ms_rms_db = -96.0
    else:
        abs_s = np.abs(samples)
        peak = float(np.max(abs_s))
        rms = float(np.sqrt(np.mean(np.square(samples, dtype=np.float64))))
        clipping_count = int(np.sum(abs_s >= 0.999))
        tail_n = max(1, int(sr * 0.03))
        tail = samples[-tail_n:]
        final_30ms_rms_db = _dbfs(float(np.sqrt(np.mean(np.square(tail, dtype=np.float64)))))

    leading_ms, trailing_ms = _leading_trailing_silence_ms(samples, sr)
    clipping_flag = clipping_count >= 3
    abrupt_cutoff_flag = bool(final_30ms_rms_db > -24.0 and trailing_ms < 25)
    dead_air_flag = bool(duration_ms > 500 and (leading_ms > 600 or trailing_ms > 900))

    rtf: Optional[float] = None
    if total_latency_ms is not None and duration_sec > 0.05:
        rtf = round((total_latency_ms / 1000.0) / duration_sec, 3)

    return {
        "ttfa_ms": round(ttfa_ms, 1) if ttfa_ms is not None else None,
        "total_latency_ms": round(total_latency_ms, 1) if total_latency_ms is not None else None,
        "duration_ms": duration_ms,
        "rtf": rtf,
        "sample_rate": sr,
        "peak_dbfs": round(_dbfs(peak), 2),
        "rms_dbfs": round(_dbfs(rms), 2),
        "clipping_count": clipping_count,
        "clipping_flag": clipping_flag,
        "leading_silence_ms": leading_ms,
        "trailing_silence_ms": trailing_ms,
        "dead_air_flag": dead_air_flag,
        "abrupt_cutoff_flag": abrupt_cutoff_flag,
        "waveform_peaks": compute_waveform_peaks(samples, buckets=80),
        "warnings": warnings or [],
        "request_id": request_id,
        "cache_hit": cache_hit,
        "is_mock": is_mock,
        "model": model,
        "repro_curl": repro_curl,
        "response_status": response_status,
        "response_headers": response_headers or {},
        "raw_request": raw_request or {},
    }
