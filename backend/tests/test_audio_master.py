"""Tests for collision-free elastic timeline, pause compression & acoustic-match FIR mastering."""

from __future__ import annotations

import math
import wave
from pathlib import Path

import numpy as np
import pytest

from backend.core.audio_master import (
    SPECTRAL_BANDS,
    _rms_db,
    _vocal_suppressed_bed,
    compress_internal_pauses,
    compute_dynamic_duck_envelope,
    compute_spectral_profile_db,
    match_spectral_eq,
    soft_peak_limit,
    solve_collision_free_schedule,
    trim_edge_silence_adaptive,
)
from backend.core.media_engine import build_master_dubbed_wav


def _write_mono_wav(path: Path, samples: np.ndarray, sr: int = 24000) -> Path:
    pcm = np.clip(samples * 32767.0, -32768.0, 32767.0).astype(np.int16)
    with wave.open(str(path), "wb") as wf:
        wf.setnchannels(1)
        wf.setsampwidth(2)
        wf.setframerate(sr)
        wf.writeframes(pcm.tobytes())
    return path


def _write_stereo_wav(path: Path, stereo: np.ndarray, sr: int = 44100) -> Path:
    pcm = np.clip(stereo * 32767.0, -32768.0, 32767.0).astype(np.int16)
    with wave.open(str(path), "wb") as wf:
        wf.setnchannels(2)
        wf.setsampwidth(2)
        wf.setframerate(sr)
        wf.writeframes(pcm.tobytes())
    return path


def _make_speech_like_signal(sr: int, duration_sec: float, tilt: str = "studio") -> np.ndarray:
    rng = np.random.default_rng(42)
    n = int(sr * duration_sec)
    t = np.arange(n, dtype=np.float32) / sr
    # Fundamental + harmonics modulated with syllable envelope
    env = 0.55 + 0.45 * np.sin(2.0 * math.pi * 3.8 * t)
    # Realistic broadband speech-like spectrum (pink noise shaped)
    raw_noise = rng.standard_normal(n).astype(np.float32)
    spec = np.fft.rfft(raw_noise)
    freqs = np.fft.rfftfreq(n, 1.0 / sr)
    if tilt == "phone":
        # Band-limited telephone curve (350-3200 Hz)
        shape = np.exp(-0.5 * ((np.log2(np.maximum(freqs, 40.0) / 1100.0)) / 0.65) ** 2)
    else:
        # Warm, bright studio condenser curve
        shape = (
            1.4 * np.exp(-0.5 * ((np.log2(np.maximum(freqs, 40.0) / 180.0)) / 0.9) ** 2)
            + 0.7 * np.exp(-0.5 * ((np.log2(np.maximum(freqs, 40.0) / 1200.0)) / 1.2) ** 2)
            + 0.65 * np.exp(-0.5 * ((np.log2(np.maximum(freqs, 40.0) / 6500.0)) / 0.9) ** 2)
        )
    sig = np.fft.irfft(spec * shape, n=n).astype(np.float32)
    sig /= max(1e-6, float(np.std(sig)))
    return (sig * env * 0.18).astype(np.float32)


def test_scheduler_guarantees_zero_overlaps_on_30_crowded_segments() -> None:
    items = [
        {
            "id": f"seg_{i:02d}",
            "start_ms": i * 1000,
            "end_ms": i * 1000 + 950,
            "effective_dur_ms": 1650 if i % 2 == 0 else 1350,
        }
        for i in range(30)
    ]
    plans = solve_collision_free_schedule(items, video_duration_ms=32000, min_gap_ms=45)
    assert len(plans) == 30
    for i in range(len(plans) - 1):
        assert plans[i].scheduled_end_ms <= plans[i + 1].scheduled_start_ms, (
            f"Overlap between {plans[i].seg_id} (end={plans[i].scheduled_end_ms}) "
            f"and {plans[i + 1].seg_id} (start={plans[i + 1].scheduled_start_ms})"
        )


def test_pause_compression_and_adaptive_edge_trim() -> None:
    sr = 24000
    lead = np.zeros(int(sr * 0.25), dtype=np.float32)
    a = _make_speech_like_signal(sr, 0.7)
    mid_sil = np.zeros(int(sr * 0.65), dtype=np.float32)
    b = _make_speech_like_signal(sr, 0.7)
    trail = np.zeros(int(sr * 0.30), dtype=np.float32)
    sig = np.concatenate([lead, a, mid_sil, b, trail])

    trimmed, trim_ms = trim_edge_silence_adaptive(sig, sr, pad_ms=20)
    assert trim_ms >= 450
    comp, comp_ms = compress_internal_pauses(trimmed, sr, aggressiveness=0.85, min_pause_ms=160, target_pause_ms=90)
    assert comp_ms >= 400
    assert comp.size < trimmed.size


def test_unity_gain_limiter_zero_shift_below_knee() -> None:
    quiet = np.linspace(-0.3, 0.3, 1000, dtype=np.float32)
    out_q = soft_peak_limit(quiet, ceiling_db=-1.5)
    assert np.allclose(quiet, out_q, atol=1e-6)

    hot = np.array([-3.0, -1.2, 0.0, 0.5, 1.8, 3.0], dtype=np.float32)
    out_h = soft_peak_limit(hot, ceiling_db=-1.5)
    ceiling = 10.0 ** (-1.5 / 20.0)
    assert float(np.max(np.abs(out_h))) <= ceiling + 1e-5
    # Verify monotonic ordering preserved (no foldback distortion)
    assert np.all(np.diff(out_h) >= 0)


def test_spectral_match_eq_dramatically_reduces_rmse() -> None:
    sr = 44100
    phone_orig = _make_speech_like_signal(sr, 4.0, tilt="phone")
    studio_dub = _make_speech_like_signal(sr, 4.0, tilt="studio")

    # strength=0.0 must be strictly untouched (bit-exact passthrough)
    untouched, empty_eq = match_spectral_eq(studio_dub, phone_orig, sr, strength=0.0)
    assert empty_eq == {}
    np.testing.assert_array_equal(untouched, studio_dub)

    keys = [bn for bn, _, _ in SPECTRAL_BANDS if bn != "sub<80"]
    p_orig = compute_spectral_profile_db(phone_orig, sr)
    p_before = compute_spectral_profile_db(studio_dub, sr)
    rmse_before = math.sqrt(sum((p_before[k] - p_orig[k]) ** 2 for k in keys) / len(keys))

    matched, eq_bands = match_spectral_eq(studio_dub, phone_orig, sr, strength=0.90)
    p_after = compute_spectral_profile_db(matched, sr)
    rmse_after = math.sqrt(sum((p_after[k] - p_orig[k]) ** 2 for k in keys) / len(keys))

    assert eq_bands
    # Gentle 1-pass EQ improves match while refusing destructive -18 dB phone-muffling cuts
    assert rmse_after < rmse_before, f"Expected RMSE improvement: {rmse_before:.2f} -> {rmse_after:.2f}"
    assert min(eq_bands.values()) >= -10.05
    assert max(eq_bands.values()) <= 5.05


def test_vocal_suppress_bed_and_dynamic_duck_envelope() -> None:
    sr = 44100
    t = np.arange(sr * 2, dtype=np.float32) / sr
    # Mix 120 Hz bass ambience + 1200 Hz source voice tone
    bass = 0.25 * np.sin(2.0 * math.pi * 120 * t)
    voice = 0.25 * np.sin(2.0 * math.pi * 1200 * t)
    orig = np.stack([bass + voice, bass + voice], axis=1).astype(np.float32)
    suppressed = _vocal_suppressed_bed(orig, sr, atten_db=-10.0)
    assert _rms_db(suppressed[:, 0]) < _rms_db(orig[:, 0]) - 2.0

    # Dynamic ducking lowers bed during speech and swells during silence
    dub = np.zeros(sr * 2, dtype=np.float32)
    s_i, e_i = int(sr * 0.5), int(sr * 1.2)
    dub[s_i:e_i] = 0.3 * np.sin(2.0 * math.pi * 440 * t[: e_i - s_i])
    env = compute_dynamic_duck_envelope(dub, sr, duck_level=0.08, idle_level=0.30)
    assert float(np.mean(env[int(sr * 0.7) : int(sr * 1.0)])) < 0.12
    assert float(np.mean(env[: int(sr * 0.3)])) > 0.25


@pytest.mark.asyncio
async def test_build_master_dubbed_wav_collision_free_and_qa(tmp_path: Path) -> None:
    sr = 24000
    s0 = _write_mono_wav(tmp_path / "s0.wav", _make_speech_like_signal(sr, 2.2, tilt="studio"), sr=sr)
    s1 = _write_mono_wav(tmp_path / "s1.wav", _make_speech_like_signal(sr, 2.0, tilt="studio"), sr=sr)
    orig_mono = _make_speech_like_signal(44100, 5.0, tilt="phone")
    orig_wav = _write_stereo_wav(tmp_path / "orig.wav", np.stack([orig_mono, orig_mono], axis=1), sr=44100)
    out_master = tmp_path / "master.wav"
    out_dub = tmp_path / "dub_only.wav"

    _, updates, qa = await build_master_dubbed_wav(
        segments=[
            {"id": "seg_0", "start_ms": 100, "end_ms": 1700, "audio_path": str(s0)},
            {"id": "seg_1", "start_ms": 1750, "end_ms": 3800, "audio_path": str(s1)},
        ],
        video_duration_ms=5000,
        out_wav_path=out_master,
        original_wav_path=orig_wav,
        original_duck_volume=0.08,
        dub_only_wav_path=out_dub,
        advanced_filters=True,
    )
    assert out_master.exists() and out_dub.exists()
    assert len(updates) == 2
    assert qa["overlap_count"] == 0
    assert qa["master_peak_dbfs"] <= -1.4
    assert qa["spectral_rmse_vs_orig_db"] is not None


@pytest.mark.asyncio
async def test_build_master_default_is_exact_raw_passthrough(tmp_path: Path) -> None:
    sr = 44100
    raw0 = _make_speech_like_signal(sr, 0.8, tilt="studio") * 0.6
    s0 = _write_mono_wav(tmp_path / "raw0.wav", raw0, sr=sr)
    out_master = tmp_path / "clean_master.wav"
    out_dub = tmp_path / "clean_dub_only.wav"

    _, updates, qa = await build_master_dubbed_wav(
        segments=[{"id": "seg_0", "start_ms": 200, "end_ms": 900, "audio_path": str(s0)}],
        video_duration_ms=2000,
        out_wav_path=out_master,
        dub_only_wav_path=out_dub,
    )
    assert qa["advanced_filters"] is False
    assert qa["sample_rate"] == sr
    assert qa["total_trimmed_ms"] == 0 and qa["total_pause_compressed_ms"] == 0
    assert qa["loudness_gain_db"] == 0.0 and qa["eq_match_strength"] == 0.0
    assert qa["vocal_suppress_bed"] is False and qa["dynamic_ducking"] is False
    assert updates[0]["speed_factor_applied"] == 1.0

    # Verify bit-exact PCM equality (within int16 rounding) against the raw segment
    import wave as _wave
    with _wave.open(str(s0), "rb") as wf:
        raw_pcm = np.frombuffer(wf.readframes(wf.getnframes()), dtype=np.int16)
    with _wave.open(str(out_dub), "rb") as wf:
        out_ch = wf.getnchannels()
        out_sr = wf.getframerate()
        out_pcm = np.frombuffer(wf.readframes(wf.getnframes()), dtype=np.int16).reshape(-1, out_ch)[:, 0]
    assert out_sr == sr
    start_idx = int(round(0.2 * sr))
    np.testing.assert_array_equal(out_pcm[start_idx : start_idx + raw_pcm.size], raw_pcm)
