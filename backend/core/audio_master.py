"""
Broadcast-grade local audio mastering & collision-free timeline engine (0 credits).

Solves the two core causes of "overlapping / out-of-place" AI dubs measured directly
against real Sarvam Content Studio outputs:
1. Collision-free elastic timeline scheduling:
   - Edge silence trimming (keeps natural breath padding)
   - Proportional internal pause compression (reclaims dead air inside TTS sentences)
   - Elastic gap borrowing (shifts lines slightly into adjacent silence)
   - Formant-preserving pitch-neutral time-stretching (FFmpeg rubberband -> atempo fallback)
   - Hard non-overlapping guarantee (0 samples of two dubbed voices talking simultaneously)
2. Acoustic scene matching (makes the dubbed voice sit naturally in the original video):
   - Active-speech-only LTAS spectral-matching linear-phase FIR EQ (1/3-octave smoothed)
   - Dynamic speech-aware ducking + mid-band vocal suppression on the ducked original bed
     (eliminates source-language "ghost voice" leak while keeping natural ambience/music)
   - Continuous subtle room-tone matching so pauses never drop to artificial digital silence
   - Active-speech RMS loudness matching & linked sample peak limiting
"""

from __future__ import annotations

import logging
import math
import shutil
import wave
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

import numpy as np

logger = logging.getLogger("dubsync.audio_master")

# Default mastering targets: keep clean generated TTS voice untouched unless user enables tone match
DEFAULT_MIN_GAP_MS = 50
DEFAULT_MAX_SHIFT_MS = 380
DEFAULT_MAX_SPEED_RATIO = 1.22
DEFAULT_TARGET_PEAK_DB = -1.0
DEFAULT_EQ_MATCH_STRENGTH = 0.0
DEFAULT_EQ_MAX_CUT_DB = 4.5
DEFAULT_EQ_MAX_BOOST_DB = 3.0

SPECTRAL_BANDS: Tuple[Tuple[str, float, float], ...] = (
    ("sub<80", 20.0, 80.0),
    ("warm80-250", 80.0, 250.0),
    ("mud250-500", 250.0, 500.0),
    ("mid500-2k", 500.0, 2000.0),
    ("pres2k-5k", 2000.0, 5000.0),
    ("sib5k-9k", 5000.0, 9000.0),
    ("air9k+", 9000.0, 20000.0),
)


@dataclass
class SegmentAudioPlan:
    seg_id: str
    orig_start_ms: int
    orig_end_ms: int
    raw_dur_ms: int
    trimmed_ms: int = 0
    pause_compressed_ms: int = 0
    effective_dur_ms: int = 0
    scheduled_start_ms: int = 0
    scheduled_end_ms: int = 0
    shift_ms: int = 0
    speed_factor: float = 1.0
    fit_ratio: float = 1.0
    overlap_prevented_ms: int = 0
    hard_faded_ms: int = 0
    timing_overflow_warning: bool = False
    recommended_max_words: int = 0
    start_frame: int = 0
    end_frame: int = 0
    limit_frame: int = 0


def _rms_db(x: np.ndarray) -> float:
    if x.size == 0:
        return -96.0
    flat = np.asarray(x, dtype=np.float32).ravel()
    rms = float(np.sqrt(np.einsum("i,i->", flat, flat, dtype=np.float64) / flat.size))
    return -96.0 if rms <= 1e-8 else max(-96.0, 20.0 * math.log10(rms))


def _active_speech_rms_db(mono: np.ndarray, sr: int, window_ms: int = 40) -> float:
    """Measure energy RMS over frames within 22 dB of audible 95th percentile (-96 = none)."""
    if mono.size == 0 or sr <= 0:
        return -96.0
    hop = max(1, int(sr * window_ms / 1000))
    offsets = np.arange(0, mono.size, hop)
    full_n = mono.size // hop
    if full_n > 0:
        blocks = mono[: full_n * hop].reshape(full_n, hop)
        energy = np.einsum("ij,ij->i", blocks, blocks, dtype=np.float64)
    else:
        energy = np.empty(0, dtype=np.float64)
    if mono.size % hop:
        tail = mono[full_n * hop :]
        energy = np.append(energy, float(np.square(tail, dtype=np.float64).sum()))
    counts = np.minimum(hop, mono.size - offsets)
    db = 10.0 * np.log10(np.maximum(energy / counts, 1e-16))
    audible = db[db >= -45.0]
    if not audible.size:
        return -96.0
    active = db >= max(-45.0, float(np.percentile(audible, 95)) - 22.0)
    return float(10.0 * np.log10(energy[active].sum() / counts[active].sum()))


def trim_edge_silence_adaptive(
    samples: np.ndarray,
    sr: int,
    *,
    rel_threshold_db: float = -34.0,
    min_abs_db: float = -54.0,
    pad_ms: Optional[int] = None,
    pre_pad_ms: float = 35.0,
    post_pad_ms: float = 65.0,
    fade_ms: float = 10.0,
) -> Tuple[np.ndarray, int]:
    """
    Transparent edge-silence trimmer using a 10ms RMS envelope + 6 dB hysteresis
    and raised-cosine (Hann) micro-fades so breaths, fricatives (s/f/h), and plosive
    tails stay intact with mathematically click-free boundaries.
    """
    x = np.asarray(samples, dtype=np.float32)
    win = max(1, int(sr * 0.010))  # 10ms RMS window
    hop = max(1, int(sr * 0.002))  # 2ms resolution
    if x.size <= win or sr <= 0:
        return x, 0

    sq = np.concatenate(([0.0], np.cumsum(x.astype(np.float64) ** 2)))
    starts = np.arange(0, x.size - win + 1, hop)
    rms = np.sqrt(np.maximum(0.0, (sq[starts + win] - sq[starts]) / win))
    rms_db = 20.0 * np.log10(rms + 1e-12)

    active_db = float(np.percentile(rms_db, 85))
    thresh_high = max(min_abs_db, min(-42.0, active_db + rel_threshold_db))
    thresh_low = thresh_high - 6.0  # 6 dB hysteresis preserves soft tails

    above_high = np.flatnonzero(rms_db > thresh_high)
    if above_high.size == 0:
        return x, 0

    first_idx = int(above_high[0])
    while first_idx > 0 and rms_db[first_idx - 1] > thresh_low:
        first_idx -= 1

    last_idx = int(above_high[-1])
    while last_idx < rms_db.size - 1 and rms_db[last_idx + 1] > thresh_low:
        last_idx += 1

    eff_pre = float(pad_ms) if pad_ms is not None else float(pre_pad_ms)
    eff_post = float(pad_ms) if pad_ms is not None else float(post_pad_ms)
    start_samp = max(0, int(starts[first_idx]) - int(sr * eff_pre / 1000.0))
    end_samp = min(x.size, int(starts[last_idx] + win) + int(sr * eff_post / 1000.0))
    removed = x.size - (end_samp - start_samp)
    if removed <= int(sr * 0.015):
        return x, 0

    out = x[start_samp:end_samp].copy()
    fade_n = min(int(sr * fade_ms / 1000.0), out.size // 4)
    if fade_n > 1:
        ramp = 0.5 * (1.0 - np.cos(math.pi * np.arange(fade_n, dtype=np.float32) / fade_n))
        if start_samp > 0:
            out[:fade_n] *= ramp
        if end_samp < x.size:
            out[-fade_n:] *= ramp[::-1]
    return out, int(round(removed / sr * 1000.0))


def compress_internal_pauses(
    samples: np.ndarray,
    sr: int,
    *,
    aggressiveness: float = 0.45,
    min_pause_ms: int = 320,
    target_pause_ms: int = 180,
    crossfade_ms: int = 16,
) -> Tuple[np.ndarray, int]:
    """
    Conservative internal dead-air trimmer (preserves breaths, plosives & natural cadence):
    - Uses a quiet threshold (clamped to [-56, -44] dBFS) so soft consonants are never cut.
    - Guards strictly against overlapping fade windows (`right_start - left_end >= 2 * xfade`).
    - Uses Hann crossfades (no +3 dB equal-power bump on near-silence).
    """
    if samples.size < int(sr * 0.5) or sr <= 0 or aggressiveness <= 0.0:
        return samples, 0

    speech_db = _active_speech_rms_db(samples, sr)
    sil_thresh = 10.0 ** (max(-56.0, min(-44.0, speech_db - 34.0)) / 20.0)
    hop = max(1, int(sr * 0.010))  # 10ms frames
    n_frames = samples.size // hop
    if n_frames < 10:
        return samples, 0

    frames = samples[: n_frames * hop].reshape(n_frames, hop)
    frms = np.sqrt(np.mean(np.square(frames, dtype=np.float64), axis=1))
    is_sil = frms < sil_thresh

    min_frames = max(3, int(round(min_pause_ms / 10.0)))
    tgt_frames = max(2, int(round(target_pause_ms / 10.0)))
    keep_ratio = max(0.0, min(1.0, 1.0 - aggressiveness))
    xfade = max(8, min(int(sr * crossfade_ms / 1000.0), tgt_frames * hop // 2))

    # Locate contiguous internal silence runs (never touch first/last active edge)
    spans: List[Tuple[int, int, int]] = []
    i = 0
    while i < n_frames:
        if not is_sil[i]:
            i += 1
            continue
        j = i
        while j < n_frames and is_sil[j]:
            j += 1
        is_internal = i > 1 and j < n_frames - 1
        run_len = j - i
        if is_internal and run_len >= min_frames:
            keep = max(tgt_frames, int(round(tgt_frames + (run_len - tgt_frames) * keep_ratio)))
            if run_len - keep >= 3:
                spans.append((i, j, keep))
        i = j

    if not spans:
        return samples, 0

    pieces: List[np.ndarray] = []
    cursor = 0
    removed_samples = 0
    for s_f, e_f, keep_f in spans:
        s_idx = s_f * hop
        e_idx = e_f * hop
        keep_samp = keep_f * hop
        head_keep = keep_samp // 2
        tail_keep = keep_samp - head_keep

        # Crossfade the retained margin with the missing duration centered
        # in the run. One overlap of xfade samples removes exactly run - keep.
        left_end = s_idx + head_keep
        right_start = e_idx - tail_keep
        if right_start - left_end < 2 * xfade:
            continue
        if cursor < left_end:
            pieces.append(samples[cursor:left_end])
        fade_l = samples[left_end : left_end + xfade]
        fade_r = samples[right_start : right_start + xfade]
        t = 0.5 * (1.0 - np.cos(np.linspace(0.0, math.pi, xfade, dtype=np.float32)))
        pieces.append(fade_l * (1.0 - t) + fade_r * t)
        removed_samples += right_start - left_end
        cursor = right_start + xfade

    if cursor < samples.size:
        pieces.append(samples[cursor:])
    if removed_samples <= 0:
        return samples, 0
    out = np.concatenate(pieces).astype(np.float32)
    return out, int(round(removed_samples / sr * 1000.0))


def solve_collision_free_schedule(
    segs_info: List[Dict[str, Any]],
    video_duration_ms: int,
    *,
    min_gap_ms: int = DEFAULT_MIN_GAP_MS,
    max_shift_ms: int = DEFAULT_MAX_SHIFT_MS,
    max_speed_ratio: float = DEFAULT_MAX_SPEED_RATIO,
    sample_rate: int = 1000,
) -> List[SegmentAudioPlan]:
    """
    Reserve the minimum duration of every future voice on the integer output clock.

    Millisecond fields are display values. [start_frame, limit_frame) is the actual
    writable region. Missing items do not reserve time.
    """
    if sample_rate <= 0 or min_gap_ms < 0 or max_shift_ms < 0 or video_duration_ms < 0:
        raise ValueError("invalid schedule bounds")
    if not 1 <= max_speed_ratio <= DEFAULT_MAX_SPEED_RATIO:
        raise ValueError("speed cap is outside the renderer's range")
    sr = sample_rate
    end = round(video_duration_ms * sr / 1000)
    gap = math.ceil(min_gap_ms * sr / 1000)
    shift = math.floor(max_shift_ms * sr / 1000)
    plans: List[SegmentAudioPlan] = []
    active: List[Tuple[SegmentAudioPlan, int, int]] = []
    seen = set()
    for row in segs_info:
        sid, t = str(row["id"]), int(row["start_ms"])
        if sid in seen or t < 0 or (plans and t < plans[-1].orig_start_ms):
            raise ValueError("need unique, time-ordered, nonnegative cues")
        seen.add(sid)
        d = max(0, int(row["effective_dur_ms"]))
        p = SegmentAudioPlan(
            sid,
            t,
            int(row["end_ms"]),
            int(row.get("raw_dur_ms") or d),
            int(row.get("trimmed_ms") or 0),
            int(row.get("pause_compressed_ms") or 0),
            d,
        )
        plans.append(p)
        orig = round(t * sr / 1000)
        p.start_frame = p.end_frame = p.limit_frame = min(orig, end)
        p.scheduled_start_ms = p.scheduled_end_ms = round(p.start_frame * 1000 / sr)
        n = math.ceil(d * sr / 1000)
        if row.get("samples") is not None:
            rate = int(row["sr"])
            if rate <= 0:
                raise ValueError("invalid input rate")
            n = (len(row["samples"]) * sr + rate - 1) // rate
        if n:
            active.append((p, orig, n))
    if not active:
        return plans

    def reserve(speed: float) -> Tuple[bool, List[int]]:
        # The latest permissible start of i bounds the end of i-1.
        latest, bound, feasible = [0] * len(active), end, True
        for i in range(len(active) - 1, -1, -1):
            _, orig, n = active[i]
            lower = max(0, orig - shift)
            limit = min(orig + shift, bound - math.ceil(n / speed - 1e-9))
            if limit < lower:
                feasible = False
            latest[i] = min(end, max(lower, limit))
            bound = latest[i] - gap
        return feasible, latest

    # Prefer an untouched timeline. Otherwise minimize worst required tempo
    # to within one 0.0001 atempo step when the whole timeline is feasible.
    lo, hi = 10000, math.floor(10000 * max_speed_ratio + 1e-9)
    if reserve(1.0)[0]:
        hi = lo
    elif reserve(hi / 10000)[0]:
        while lo < hi:
            mid = (lo + hi) // 2
            if reserve(mid / 10000)[0]:
                hi = mid
            else:
                lo = mid + 1
    _, latest = reserve(hi / 10000)
    cursor = 0
    for i, (p, orig, n) in enumerate(active):
        bound = latest[i + 1] - gap if i + 1 < len(active) else end
        lower = max(cursor, orig - shift, 0)
        # Prefer original anchors, including the next one, if the voice fits.
        preferred = min(bound, active[i + 1][1] - gap) if i + 1 < len(active) else end
        start = min(end, max(lower, min(orig, preferred - n)))
        if orig > end or start > orig + shift or start >= bound:
            start = min(end, max(0, orig))
            p.start_frame = p.end_frame = p.limit_frame = start
            p.scheduled_start_ms = p.scheduled_end_ms = round(start * 1000 / sr)
            p.hard_faded_ms = round(n * 1000 / sr)
            p.timing_overflow_warning = True
            continue
        room = bound - start
        ticks = min(hi, max(10000, (n * 10000 + room - 1) // room))
        p.speed_factor = ticks / 10000
        est = (n * 10000 + ticks - 1) // ticks
        p.start_frame, p.end_frame = start, start + min(room, est)
        p.scheduled_start_ms = round(start * 1000 / sr)
        p.scheduled_end_ms = round(p.end_frame * 1000 / sr)
        p.shift_ms = p.scheduled_start_ms - p.orig_start_ms
        p.fit_ratio = round(n / room, 4)
        p.overlap_prevented_ms = round(max(0, n - room) * 1000 / sr)
        p.recommended_max_words = max(1, math.floor(room * 2.1 / sr))
        p.hard_faded_ms = round(max(0, est - room) * 1000 / sr)
        p.timing_overflow_warning = est > room
        cursor = p.end_frame + gap

    # Give actual FFmpeg output all unused safe space up to the NEXT placed start.
    bound = end
    for p, _, _ in reversed(active):
        if p.end_frame > p.start_frame:
            p.limit_frame = bound
            bound = p.start_frame - gap
    return plans


def _compute_active_ltas_db(
    mono: np.ndarray,
    sr: int,
    n_fft: int = 2048,
) -> Tuple[np.ndarray, np.ndarray]:
    """Compute Welch-style Long-Term Average Spectrum strictly over active speech frames."""
    freqs = np.fft.rfftfreq(n_fft, d=1.0 / sr)
    if mono.size < n_fft:
        padded = np.zeros(n_fft, dtype=np.float32)
        padded[: mono.size] = mono
        spec = np.abs(np.fft.rfft(padded * np.hanning(n_fft))) ** 2
        return freqs, 10.0 * np.log10(np.maximum(spec, 1e-12))

    hop = n_fft // 2
    win = np.hanning(n_fft).astype(np.float32)
    frames = []
    energies = []
    for start in range(0, mono.size - n_fft + 1, hop):
        fr = mono[start : start + n_fft]
        e = float(np.sqrt(np.mean(fr * fr)))
        energies.append(e)
        frames.append(fr)
    e_arr = np.array(energies, dtype=np.float64)
    edb = 20.0 * np.log10(np.maximum(e_arr, 1e-8))
    ref = float(np.percentile(edb, 95))
    keep = np.flatnonzero(edb >= max(-45.0, ref - 22.0))
    if keep.size < 2:
        keep = np.arange(len(frames))

    acc = np.zeros(n_fft // 2 + 1, dtype=np.float64)
    for idx in keep:
        sp = np.abs(np.fft.rfft(frames[idx] * win)) ** 2
        acc += sp
    acc /= max(1, keep.size)
    db = 10.0 * np.log10(np.maximum(acc, 1e-12))
    return freqs, db


def _smooth_log_freq(freqs: np.ndarray, curve_db: np.ndarray, octaves: float = 0.35) -> np.ndarray:
    """1/3-octave Gaussian smoothing in log-frequency so EQ stays natural and never comb-filters."""
    out = np.zeros_like(curve_db)
    safe_f = np.maximum(freqs, 20.0)
    log_f = np.log2(safe_f)
    sigma = octaves / 2.0
    for i, lf in enumerate(log_f):
        w = np.exp(-0.5 * ((log_f - lf) / sigma) ** 2)
        ws = float(np.sum(w))
        out[i] = float(np.sum(w * curve_db) / ws) if ws > 1e-12 else curve_db[i]
    return out


def match_spectral_eq(
    dub_mono: np.ndarray,
    orig_mono: np.ndarray,
    sr: int,
    *,
    strength: float = DEFAULT_EQ_MATCH_STRENGTH,
    max_cut_db: float = DEFAULT_EQ_MAX_CUT_DB,
    max_boost_db: float = DEFAULT_EQ_MAX_BOOST_DB,
    fir_taps: int = 513,
) -> Tuple[np.ndarray, Dict[str, float]]:
    """
    Gentle 1-pass smoothed linear-phase FIR EQ for opt-in mic/room matching.
    Avoids aggressive multi-pass -18 dB cuts, air truncation (>7 kHz), and heavy
    pre-ringing on clean studio TTS.
    """
    if dub_mono.size < 2048 or orig_mono.size < 2048 or strength <= 0.01:
        return dub_mono, {}
    if fir_taps < 3 or fir_taps % 2 == 0 or fir_taps > 2047:
        raise ValueError("need odd taps between 3 and 2047")
    if min(_active_speech_rms_db(x, sr) for x in (dub_mono, orig_mono)) <= -96.0:
        return dub_mono, {}
    strength = min(1.0, float(strength))
    n_fft = 2048
    freqs, orig_db = _compute_active_ltas_db(orig_mono, sr, n_fft=n_fft)
    core = (freqs >= 450.0) & (freqs <= 2200.0)
    orig_rel = orig_db - float(np.median(orig_db[core]))

    work = dub_mono.astype(np.float32).copy()
    _, cur_db = _compute_active_ltas_db(work, sr, n_fft=n_fft)
    cur_rel = cur_db - float(np.median(cur_db[core]))

    # Scale allowed cut/boost cleanly by user strength (mild at 0.25-0.35, stronger only when pushed high)
    eff_cut = max_cut_db * min(1.0, 0.4 + 0.6 * strength)
    eff_boost = max_boost_db * min(1.0, 0.4 + 0.6 * strength)
    diff_db = np.clip(orig_rel - cur_rel, -eff_cut * 1.25, eff_boost * 1.25)
    smooth_db = _smooth_log_freq(freqs, diff_db, octaves=0.65) * strength
    pass_db = np.clip(smooth_db, -eff_cut, eff_boost)
    # Only prevent boosting sub-rumble (<55 Hz)
    pass_db = np.where(freqs < 55.0, np.minimum(pass_db, 0.0), pass_db)

    mag = 10.0 ** (pass_db / 20.0)
    ir = np.fft.irfft(mag, n=n_fft)
    half = fir_taps // 2
    kernel = (np.concatenate([ir[-half:], ir[: half + 1]]) * np.hanning(fir_taps)).astype(np.float32)
    # Block overlap-add: identical centered crop to full convolution with bounded memory.
    nfft = 65536
    step = nfft - len(kernel) + 1
    transfer = np.fft.rfft(kernel, n=nfft)
    out = np.zeros_like(work)
    for start in range(0, work.size, step):
        buf = work[start : start + step]
        block = np.fft.irfft(np.fft.rfft(buf, nfft) * transfer, n=nfft)
        lo, hi = max(0, start - half), min(work.size, start + len(buf) + half)
        out[lo:hi] += block[lo - start + half : hi - start + half]
    work = out

    realized_db = 20.0 * np.log10(np.maximum(1e-12, np.abs(np.fft.rfft(kernel, n_fft))))
    band_eq: Dict[str, float] = {}
    for bname, lo, hi in SPECTRAL_BANDS:
        m = (freqs >= lo) & (freqs < hi)
        if np.any(m):
            band_eq[bname] = round(float(np.mean(realized_db[m])), 1)
    return work, band_eq


def _vocal_suppressed_bed(orig_stereo: np.ndarray, sr: int, atten_db: float = -8.0) -> np.ndarray:
    """
    Click-free Mid/Side overlap-add STFT vocal attenuation (n_fft=2048, hop=512, Hann):
    Attenuates center-panned speech (Mid channel) flat across 420..3200 Hz with cosine
    tapers at 220..420 and 3200..4400 Hz while leaving stereo Side untouched.
    """
    n = orig_stereo.shape[0]
    if n < 2048 or sr <= 0:
        return orig_stereo

    n_fft = 2048
    hop = 512
    win = np.hanning(n_fft).astype(np.float32)
    freqs = np.fft.rfftfreq(n_fft, d=1.0 / sr)

    gain_db = np.zeros_like(freqs)
    lo_t = (freqs >= 220.0) & (freqs < 420.0)
    mid_b = (freqs >= 420.0) & (freqs <= 3200.0)
    hi_t = (freqs > 3200.0) & (freqs <= 4400.0)
    gain_db[lo_t] = atten_db * 0.5 * (1.0 - np.cos(math.pi * (freqs[lo_t] - 220.0) / 200.0))
    gain_db[mid_b] = atten_db
    gain_db[hi_t] = atten_db * 0.5 * (1.0 + np.cos(math.pi * (freqs[hi_t] - 3200.0) / 1200.0))
    mag = (10.0 ** (gain_db / 20.0)).astype(np.float32)

    # Batch consecutive STFT frames; frames at the same phase mod 4 never overlap.
    total = (n + hop - 1) // hop + 1
    out = np.empty((n, 2), dtype=np.float32)
    tail = n_fft - hop
    carry = np.zeros(tail, dtype=np.float32)
    weights = np.zeros_like(carry)
    w2 = win * win
    for first in range(0, total, 256):
        count = min(256, total - first)
        offset = first * hop - n_fft // 2
        size = count * hop + tail
        lo, hi = max(0, offset), min(n, offset + size)
        buf = np.zeros(size, dtype=np.float32)
        buf[lo - offset : hi - offset] = orig_stereo[lo:hi].mean(axis=1)
        frames = np.lib.stride_tricks.sliding_window_view(buf, n_fft)[::hop]
        rec = np.fft.irfft(np.fft.rfft(frames * win, axis=1) * mag, n=n_fft, axis=1)
        rec = rec.astype(np.float32) * win
        acc = np.zeros_like(buf)
        norm = np.zeros_like(buf)
        acc[:tail], norm[:tail] = carry, weights
        for b in range(4):
            rows = rec[b::4]
            if rows.size:
                sl = slice(b * hop, b * hop + rows.size)
                acc[sl].reshape(-1, n_fft)[:] += rows
                norm[sl].reshape(-1, n_fft)[:] += w2
        carry, weights = acc[-tail:].copy(), norm[-tail:].copy()
        out_hi = min(n, offset + (size if first + count == total else count * hop))
        if out_hi > lo:
            sl = slice(lo - offset, out_hi - offset)
            delta = acc[sl] / np.maximum(norm[sl], 1e-6) - buf[sl]
            out[lo:out_hi] = orig_stereo[lo:out_hi] + delta[:, None]
    return out


def compute_dynamic_duck_envelope(
    dub_mono: np.ndarray,
    sr: int,
    *,
    duck_level: float = 0.08,
    idle_level: float = 0.32,
    attack_ms: float = 25.0,
    release_ms: float = 400.0,
    lookahead_ms: float = 25.0,
    hold_ms: float = 180.0,
    thresh_db: float = -40.0,
) -> np.ndarray:
    """
    Smooth bidirectional lookahead sidechain ducking envelope:
    - Expands each active detection by lookahead_ms before and hold_ms after.
    - Guarantees idle_level >= duck_level and initializes from target_gain[0].
    - Smooth attack/release at ~100 Hz control rate with blocked interpolation.
    """
    n = dub_mono.size
    if n == 0 or sr <= 0:
        return np.full(n, duck_level, dtype=np.float32)

    hop = max(1, int(sr * 0.010))  # 10ms control rate
    n_fr = (n + hop - 1) // hop
    active = np.empty(n_fr, dtype=bool)
    thresh_pow = 10.0 ** (thresh_db / 10.0)
    for i in range(0, n_fr, 512):
        buf = dub_mono[i * hop : (i + 512) * hop]
        idx_starts = np.arange(0, buf.size, hop)
        energy = np.add.reduceat(np.square(buf, dtype=np.float64), idx_starts)
        counts = np.minimum(hop, buf.size - idx_starts)
        active[i : i + len(energy)] = energy > counts * thresh_pow

    frame_ms = 1000.0 * hop / sr
    pre = max(0, math.ceil(lookahead_ms / frame_ms))
    post = max(0, math.ceil(hold_ms / frame_ms))
    idx = np.flatnonzero(active)
    events = np.zeros(n_fr + 1, dtype=np.int32)
    if idx.size:
        np.add.at(events, np.maximum(0, idx - pre), 1)
        np.add.at(events, np.minimum(n_fr, idx + post + 1), -1)
    held = np.cumsum(events[:-1]) > 0
    safe_idle = max(float(idle_level), float(duck_level))
    target_gain = np.where(held, float(duck_level), safe_idle)
    att = math.exp(-frame_ms / max(1.0, attack_ms))
    rel = math.exp(-frame_ms / max(1.0, release_ms))
    env = np.empty(n_fr, dtype=np.float32)
    cur = float(target_gain[0])
    for k in range(n_fr):
        tgt = target_gain[k]
        coeff = att if tgt < cur else rel
        cur = coeff * cur + (1.0 - coeff) * tgt
        env[k] = cur

    out = np.empty(n, dtype=np.float32)
    for i in range(0, n, 262144):
        stop = min(n, i + 262144)
        lo, hi = i // hop, min(n_fr, stop // hop + 2)
        out[i:stop] = np.interp(np.arange(i, stop), np.arange(lo, hi) * hop, env[lo:hi])
    return out


def mix_dub_with_background_stem(
    dub_mono: np.ndarray,
    background_stereo: np.ndarray,
    sr: int,
    *,
    bg_gain: float = 1.0,
    duck_db: float = -4.5,
    ceiling_db: float = DEFAULT_TARGET_PEAK_DB,
    lookahead_ms: float = 25.0,
    hold_ms: float = 180.0,
    attack_ms: float = 25.0,
    release_ms: float = 400.0,
) -> np.ndarray:
    """
    Align AI-separated stereo background stem to `dub_mono` (pad or slice), apply
    lookahead ducking (default -4.5 dB while Bulbul speaks), sum with untouched
    centered Bulbul dub, and finish with the transparent lookahead peak limiter.
    """
    dub = np.asarray(dub_mono, dtype=np.float32).ravel()
    target_len = dub.size
    if target_len == 0:
        return np.zeros((0, 2), dtype=np.float32)

    bg = np.asarray(background_stereo, dtype=np.float32)
    if bg.ndim == 1:
        bg = np.stack([bg, bg], axis=1)
    elif bg.shape[1] == 1:
        bg = np.repeat(bg, 2, axis=1)
    elif bg.shape[1] > 2:
        bg = bg[:, :2]

    # Align background.wav sample length exactly to dub_mono (pad or slice)
    aligned_bg = np.zeros((target_len, 2), dtype=np.float32)
    if bg.shape[0] > 0:
        copy_n = min(target_len, bg.shape[0])
        aligned_bg[:copy_n] = bg[:copy_n]

    idle_level = max(0.0, float(bg_gain))
    duck_ratio = 10.0 ** (float(duck_db) / 20.0)
    duck_level = min(idle_level, idle_level * duck_ratio)

    env = compute_dynamic_duck_envelope(
        dub,
        sr,
        duck_level=duck_level,
        idle_level=idle_level,
        attack_ms=attack_ms,
        release_ms=release_ms,
        lookahead_ms=lookahead_ms,
        hold_ms=hold_ms,
    )
    dub_stereo = np.stack([dub, dub], axis=1)
    mixed = dub_stereo + aligned_bg * env[:, None]
    return soft_peak_limit(mixed, ceiling_db=ceiling_db, sr=sr)


def _sliding_window_max_forward(arr: np.ndarray, window: int) -> np.ndarray:
    """Exact O(N) pure-NumPy forward sliding max over [i, min(N, i + window))."""
    n = arr.size
    if window <= 1 or n == 0:
        return arr
    w = min(window, n)
    # Pad tail so array divides evenly into blocks of size w
    n_blocks = (n + w - 1) // w
    pad = n_blocks * w - n
    padded = np.pad(arr, (0, pad), mode="constant", constant_values=0.0) if pad else arr
    blocks = padded.reshape(n_blocks, w)
    prefix = np.maximum.accumulate(blocks, axis=1)
    suffix = np.maximum.accumulate(blocks[:, ::-1], axis=1)[:, ::-1]
    out = np.empty_like(padded)
    if n_blocks == 1:
        out[:] = suffix[0]
    else:
        out[: (n_blocks - 1) * w] = np.maximum(
            suffix[:-1],
            np.concatenate([np.zeros((n_blocks - 1, 1), dtype=arr.dtype), prefix[1:, :-1]], axis=1),
        ).reshape(-1)
        out[(n_blocks - 1) * w :] = suffix[-1]
    return out[:n]


def _release_scan(target: np.ndarray, alpha: float, step: float, g: float = 1.0) -> Tuple[np.ndarray, float]:
    """Exact vectorized release smoother matching scalar g[i] = min(t[i], a*g[i-1] + (1-a)*t[i])."""
    size = min(32768, max(1, int(8.0 / step)))
    power = np.exp(-step * np.arange(1, min(size, target.size) + 1, dtype=np.float64))
    gain = np.empty_like(target, dtype=np.float32)
    for i in range(0, target.size, size):
        t = target[i : i + size]
        p = power[: t.size]
        q = t / p
        b = np.cumsum((1.0 - alpha) * q)
        values = p * (b + np.minimum(g, np.minimum.accumulate(q - b)))
        gain[i : i + t.size] = values
        g = float(values[-1])
    return gain, g


def soft_peak_limit(
    samples: np.ndarray,
    ceiling_db: float = DEFAULT_TARGET_PEAK_DB,
    *,
    sr: int = 44100,
    lookahead_ms: float = 5.0,
    release_ms: float = 50.0,
) -> np.ndarray:
    """Linked lookahead brickwall sample peak limiter for (N,) and (N, C). No dBTP claim."""
    x = np.asarray(samples, dtype=np.float32)
    if x.size == 0:
        return x
    if sr <= 0 or x.ndim not in (1, 2) or not math.isfinite(ceiling_db):
        raise ValueError("invalid sample rate, layout or ceiling")
    ceiling = 10.0 ** (ceiling_db / 20.0)
    la = max(1, int(sr * lookahead_ms / 1000.0))
    step = 1.0 / max(1.0, sr * release_ms / 1000.0)
    alpha, g = math.exp(-step), 1.0
    out = np.empty_like(x)
    for i in range(0, len(x), 262144):
        j = min(i + 262144, len(x))
        peaks = np.abs(x[i : j + la - 1])
        if x.ndim == 2:
            peaks = peaks.max(axis=1)
        top = float(np.max(peaks))
        if not math.isfinite(top):
            raise ValueError("nonfinite PCM")
        if top <= ceiling and g == 1.0:
            out[i:j] = x[i:j]
            continue
        env = _sliding_window_max_forward(peaks, la)[: j - i]
        target = np.minimum(1.0, ceiling / np.maximum(env, 1e-12)).astype(np.float32)
        gain, g = _release_scan(target, alpha, step, g)
        out[i:j] = x[i:j] * (gain[:, None] if x.ndim == 2 else gain)
    return out


def peak_4x_estimate(samples: np.ndarray) -> float:
    """Optional 4x windowed-sinc intersample peak estimate (zero outside file)."""
    x = np.asarray(samples)
    if x.ndim == 1:
        x = x[:, None]
    if x.ndim != 2:
        raise ValueError("expected time x channels")
    radius = 24
    k = np.arange(-radius, radius + 1)
    kernels = []
    for phase in (0.25, 0.50, 0.75):
        h = np.sinc(phase - k) * np.kaiser(k.size, 8.6)
        kernels.append(h / h.sum())
    peak = 0.0
    for i in range(0, len(x), 65536):
        j = min(i + 65536, len(x))
        start, end = max(0, i - radius), min(len(x), j + radius)
        for c in range(x.shape[1]):
            v = x[start:end, c].astype(np.float64)
            if not np.isfinite(v).all():
                raise ValueError("nonfinite PCM")
            peak = max(peak, float(np.abs(v).max()))
            v = np.pad(v, (radius - (i - start), radius - (end - j)))
            for kernel in kernels:
                peak = max(peak, float(np.abs(np.correlate(v, kernel, "valid")).max()))
    return peak


def aac_headroom(samples: np.ndarray, target_db: float = -2.0) -> Tuple[np.ndarray, float]:
    """Optional AAC delivery copy headroom attenuation (never boosts)."""
    peak = peak_4x_estimate(samples)
    factor = min(1.0, 10.0 ** (target_db / 20.0) / max(peak, 1e-12))
    return (samples if factor == 1.0 else (samples * factor).astype(np.float32)), 20.0 * math.log10(factor)


def match_active_loudness(
    dub_mono: np.ndarray,
    orig_mono: Optional[np.ndarray],
    sr: int,
    *,
    fallback_target_db: float = -18.0,
) -> Tuple[np.ndarray, float]:
    """Match dubbed voice gated active-energy RMS to original (single static bus gain)."""
    if dub_mono.size == 0:
        return dub_mono, 0.0
    dub_db = _active_speech_rms_db(dub_mono, sr)
    if dub_db <= -96.0:
        return dub_mono, 0.0
    ref = _active_speech_rms_db(orig_mono, sr) if orig_mono is not None and orig_mono.size > 0 else -96.0
    target_db = max(-22.0, min(-15.5, ref)) if ref > -96.0 else fallback_target_db
    gain_db = max(-8.0, min(6.0, target_db - dub_db))
    return (dub_mono * (10.0 ** (gain_db / 20.0))).astype(np.float32), round(gain_db, 2)


def build_rubberband_filter(speed_ratio: float) -> str:
    """
    Build speech-safe FFmpeg rubberband filter using crisp transients and compound
    detector (never smooth/soft which smear consonant attacks).
    """
    ratio = max(0.5, min(2.0, float(speed_ratio)))
    return (
        f"rubberband=tempo={ratio:.5f}:formant=preserved:pitchq=quality"
        ":transients=crisp:detector=compound"
    )


def build_stretch_filter(
    speed_factor: float,
    sr: int,
    *,
    use_rubberband: bool = False,
) -> Optional[str]:
    """
    Clean speech time-stretch router — honors the scheduled tempo, including small required changes.
    Hard capped at 1.22x to avoid chipmunk artifacts.
    """
    if speed_factor <= 1.0:
        return None
    r = min(float(speed_factor), DEFAULT_MAX_SPEED_RATIO)
    if r <= 1.15 or not use_rubberband:
        return build_atempo_chain(r)
    return (
        f"rubberband=tempo={r:.5f}:engine=finer:formant=preserved"
        ":pitchq=quality:transients=crisp:detector=compound"
    )


def build_atempo_chain(speed_ratio: float) -> str:
    ratio = max(0.5, float(speed_ratio))
    parts: List[str] = []
    while ratio > 2.0:
        parts.append("atempo=2.0")
        ratio /= 2.0
    parts.append(f"atempo={ratio:.4f}")
    return ",".join(parts)


def compute_spectral_profile_db(mono: np.ndarray, sr: int) -> Dict[str, float]:
    """Compute relative 7-band energy profile (dB) sampled across the full track (bounded memory)."""
    if mono.size == 0 or sr <= 0:
        return {bn: -96.0 for bn, _, _ in SPECTRAL_BANDS}
    win_n = min(mono.size, 8192)
    if win_n < 16:
        return {bn: -96.0 for bn, _, _ in SPECTRAL_BANDS}
    if mono.size <= sr * 30:
        spec = np.abs(np.fft.rfft(mono * np.hanning(mono.size))) ** 2
        freqs = np.fft.rfftfreq(mono.size, 1.0 / sr)
    else:
        win = np.hanning(win_n).astype(np.float32)
        n_slices = min(32, max(1, mono.size // win_n))
        starts = np.linspace(0, mono.size - win_n, n_slices, dtype=np.int64)
        spec = np.zeros(win_n // 2 + 1, dtype=np.float64)
        for st in starts:
            spec += np.abs(np.fft.rfft(mono[st : st + win_n] * win)) ** 2
        freqs = np.fft.rfftfreq(win_n, 1.0 / sr)
    tot = float(np.sum(spec))
    if tot <= 1e-12:
        return {bn: -96.0 for bn, _, _ in SPECTRAL_BANDS}
    out: Dict[str, float] = {}
    for bname, lo, hi in SPECTRAL_BANDS:
        m = (freqs >= lo) & (freqs < hi)
        out[bname] = round(10.0 * math.log10((float(np.sum(spec[m])) + 1e-12) / tot), 1)
    return out


def compute_mix_qa(
    *,
    dub_mono: np.ndarray,
    master_stereo: np.ndarray,
    orig_stereo: Optional[np.ndarray],
    sr: int,
    plans: List[SegmentAudioPlan],
) -> Dict[str, Any]:
    """Compute objective dubbing mix QA: overlaps, loudness diff, sample peak dBFS & spectral RMSE vs original."""
    overlaps = 0
    max_overlap_ms = 0
    for i in range(len(plans) - 1):
        ov = plans[i].scheduled_end_ms - plans[i + 1].scheduled_start_ms
        if ov > 0:
            overlaps += 1
            max_overlap_ms = max(max_overlap_ms, ov)

    master_mono = master_stereo.mean(axis=1) if master_stereo.ndim == 2 else master_stereo
    master_rms_db = round(_rms_db(master_mono), 2)
    master_peak_db = (
        round(20.0 * math.log10(max(1e-8, float(np.max(np.abs(master_stereo))))), 2)
        if master_stereo.size
        else -96.0
    )

    rms_diff_db: Optional[float] = None
    spectral_rmse_db: Optional[float] = None
    if orig_stereo is not None and orig_stereo.shape[0] > 0:
        orig_mono = orig_stereo.mean(axis=1)
        orig_rms_db = _rms_db(orig_mono)
        if orig_rms_db > -96.0 and master_rms_db > -96.0:
            rms_diff_db = round(master_rms_db - orig_rms_db, 2)
            p_orig = compute_spectral_profile_db(orig_mono, sr)
            p_mast = compute_spectral_profile_db(master_mono, sr)
            keys = [bn for bn, _, _ in SPECTRAL_BANDS if bn != "sub<80"]
            errs = [(p_mast[k] - p_orig[k]) ** 2 for k in keys]
            spectral_rmse_db = round(math.sqrt(sum(errs) / max(1, len(errs))), 2)

    return {
        "overlap_count": overlaps,
        "max_overlap_ms": max_overlap_ms,
        "total_trimmed_ms": sum(p.trimmed_ms for p in plans),
        "total_pause_compressed_ms": sum(p.pause_compressed_ms for p in plans),
        "total_hard_faded_ms": sum(p.hard_faded_ms for p in plans),
        "overflow_segments": sum(1 for p in plans if p.timing_overflow_warning),
        "master_rms_dbfs": master_rms_db,
        "master_peak_dbfs": master_peak_db,
        "rms_diff_vs_orig_db": rms_diff_db,
        "spectral_rmse_vs_orig_db": spectral_rmse_db,
    }
