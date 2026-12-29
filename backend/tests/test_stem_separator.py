"""Unit tests for local AI stem separation, GPU/CPU fallback, and stem remixing."""

from __future__ import annotations

import errno
import math
import sys
import wave
from pathlib import Path
from typing import List

import numpy as np
import pytest

from backend.core import stem_separator
from backend.core.audio_master import mix_dub_with_background_stem
from backend.core.media_engine import build_master_dubbed_wav
from backend.core.stem_separator import (
    read_wav_float32_any,
    separate_voice_and_bed,
    write_wav_float32,
)


def _write_pcm16_mono(path: Path, samples: np.ndarray, sr: int = 44100) -> Path:
    pcm = np.clip(samples * 32767.0, -32768.0, 32767.0).astype(np.int16)
    with wave.open(str(path), "wb") as wf:
        wf.setnchannels(1)
        wf.setsampwidth(2)
        wf.setframerate(sr)
        wf.writeframes(pcm.tobytes())
    return path


def _sine(freq_hz: float, dur_sec: float, sr: int = 44100, amp: float = 0.25) -> np.ndarray:
    t = np.arange(int(round(dur_sec * sr)), dtype=np.float32) / sr
    return (amp * np.sin(2.0 * math.pi * freq_hz * t)).astype(np.float32)


def test_float32_wav_roundtrip(tmp_path: Path) -> None:
    sr = 44100
    stereo = np.stack([_sine(440.0, 0.25, sr, 0.3), _sine(660.0, 0.25, sr, 0.2)], axis=1)
    p = tmp_path / "stem.wav"
    write_wav_float32(p, stereo, sr)
    loaded, out_sr = read_wav_float32_any(p)
    assert out_sr == sr
    assert loaded.shape == stereo.shape
    assert np.allclose(loaded, stereo, atol=1e-6)


def test_separate_voice_and_bed_uses_cache(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    stems_dir = tmp_path / "proj_stems"
    vocals = stems_dir / "vocals.wav"
    bg = stems_dir / "background.wav"
    sig = _sine(220.0, 0.1, 44100, 0.1)
    write_wav_float32(vocals, np.stack([sig, sig], axis=1), 44100)
    write_wav_float32(bg, np.stack([sig * 0.5, sig * 0.5], axis=1), 44100)
    orig = tmp_path / "orig.wav"
    write_wav_float32(orig, np.stack([sig, sig], axis=1), 44100)

    calls: List[List[str]] = []

    def _boom(*args, **kwargs):
        calls.append(["unexpected"])
        raise AssertionError("Inference must NOT run when cached stems already exist.")

    monkeypatch.setattr(stem_separator, "_run_separation_once", _boom)

    out_v, out_b = separate_voice_and_bed(orig, stems_dir, device="gpu")
    assert out_v == vocals
    assert out_b == bg
    assert calls == []


def test_separate_device_cpu_and_gpu_fallback(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    orig = tmp_path / "orig.wav"
    sig = _sine(300.0, 0.2, 44100, 0.2)
    write_wav_float32(orig, np.stack([sig, sig], axis=1), 44100)

    monkeypatch.setattr(stem_separator, "detect_gpu_execution_provider", lambda: "ROCMExecutionProvider")

    # 1. device="cpu" forces CPUExecutionProvider even when ROCm GPU is detected
    seen_providers: List[List[str]] = []
    releases = 0

    def _fake_release() -> None:
        nonlocal releases
        releases += 1

    def _fake_run(orig_wav, out_dir, v_dst, b_dst, providers):
        seen_providers.append(list(providers))
        write_wav_float32(v_dst, np.stack([sig, sig], axis=1), 44100)
        write_wav_float32(b_dst, np.stack([sig * 0.2, sig * 0.2], axis=1), 44100)
        return v_dst, b_dst

    monkeypatch.setattr(stem_separator, "release_separator", _fake_release)
    monkeypatch.setattr(stem_separator, "_run_separation_once", _fake_run)

    cpu_dir = tmp_path / "cpu_stems"
    separate_voice_and_bed(orig, cpu_dir, device="cpu")
    assert seen_providers == [["CPUExecutionProvider"]]
    assert releases >= 1

    # 2. device="gpu" tries ROCm first, catches error, falls back cleanly to CPU, and frees session
    seen_providers.clear()
    releases = 0

    def _gpu_fails_then_cpu(orig_wav, out_dir, v_dst, b_dst, providers):
        seen_providers.append(list(providers))
        if providers[0] == "ROCMExecutionProvider":
            raise RuntimeError("Simulated ROCm OOM")
        write_wav_float32(v_dst, np.stack([sig, sig], axis=1), 44100)
        write_wav_float32(b_dst, np.stack([sig * 0.3, sig * 0.3], axis=1), 44100)
        return v_dst, b_dst

    monkeypatch.setattr(stem_separator, "_run_separation_once", _gpu_fails_then_cpu)
    gpu_dir = tmp_path / "gpu_stems"
    out_v, out_b = separate_voice_and_bed(orig, gpu_dir, device="gpu")
    assert out_v.is_file() and out_b.is_file()
    assert seen_providers == [
        ["ROCMExecutionProvider", "CPUExecutionProvider"],
        ["CPUExecutionProvider"],
    ]
    assert releases >= 2  # released after GPU failure and again in finally


def test_mix_dub_with_background_stem_alignment_duck_and_ceiling() -> None:
    sr = 44100
    ceiling = 10.0 ** (-1.0 / 20.0)

    # 1s dub with 0.5s silence then 0.5s speech
    dub_mono = np.concatenate([
        np.zeros(int(sr * 0.5), dtype=np.float32),
        _sine(500.0, 0.5, sr, amp=0.85),
    ])

    # Shorter background stem (0.7s, loud 0.75) -> must pad to len(dub_mono) and stay <= -1.0 dBFS
    short_bg = np.stack([_sine(180.0, 0.7, sr, 0.75), _sine(240.0, 0.7, sr, 0.75)], axis=1)
    mixed_short = mix_dub_with_background_stem(
        dub_mono, short_bg, sr, bg_gain=1.0, duck_db=-4.5, ceiling_db=-1.0
    )
    assert mixed_short.shape == (dub_mono.size, 2)
    assert float(np.max(np.abs(mixed_short))) <= ceiling + 1e-4

    # Longer background stem (1.5s) -> must slice cleanly to len(dub_mono) and stay <= -1.0 dBFS
    long_bg = np.stack([_sine(180.0, 1.5, sr, 0.75), _sine(240.0, 1.5, sr, 0.75)], axis=1)
    mixed_long = mix_dub_with_background_stem(
        dub_mono, long_bg, sr, bg_gain=1.0, duck_db=-4.5, ceiling_db=-1.0
    )
    assert mixed_long.shape == (dub_mono.size, 2)
    assert float(np.max(np.abs(mixed_long))) <= ceiling + 1e-4

    # Verify -4.5 dB ducking attenuation during active dub speech (using low-level signals so limiter stays unity)
    dub_quiet_then_active = np.concatenate([
        np.zeros(int(sr * 0.6), dtype=np.float32),
        _sine(440.0, 0.6, sr, amp=0.18),
    ])
    const_bg = np.full((dub_quiet_then_active.size, 2), 0.1, dtype=np.float32)
    mixed_duck = mix_dub_with_background_stem(
        dub_quiet_then_active, const_bg, sr, bg_gain=1.0, duck_db=-4.5, ceiling_db=-1.0
    )
    # Idle region (0.10..0.30s) has untouched background = 0.1
    idle_mean = float(np.mean(mixed_duck[int(sr * 0.1) : int(sr * 0.3), 0]))
    # Active region (0.85..1.10s): remove centered dub sine to isolate ducked background
    active_bg = mixed_duck[int(sr * 0.85) : int(sr * 1.1), 0] - dub_quiet_then_active[int(sr * 0.85) : int(sr * 1.1)]
    expected_duck = 0.1 * (10.0 ** (-4.5 / 20.0))
    assert abs(idle_mean - 0.1) < 1e-3
    assert abs(float(np.mean(active_bg)) - expected_duck) < 5e-3


@pytest.mark.asyncio
async def test_exact_clean_voice_is_bit_exact_and_stems_remix_capped(tmp_path: Path) -> None:
    sr = 44100
    seg_wav = tmp_path / "seg1.wav"
    raw_voice = _sine(330.0, 0.8, sr, amp=0.6)
    _write_pcm16_mono(seg_wav, raw_voice, sr)

    bg_wav = tmp_path / "background.wav"
    bg_stereo = np.stack([_sine(110.0, 1.0, sr, 0.6), _sine(165.0, 1.0, sr, 0.6)], axis=1)
    write_wav_float32(bg_wav, bg_stereo, sr)

    segments = [{"id": "s1", "start_ms": 0, "end_ms": 800, "audio_path": str(seg_wav)}]

    # 1. Exact Clean Voice (disabled): output must be bit-exact untouched Bulbul PCM
    clean_out = tmp_path / "clean.wav"
    clean_dub_only = tmp_path / "clean_dub_only.wav"
    _, _, qa_clean = await build_master_dubbed_wav(
        segments=segments,
        video_duration_ms=1000,
        out_wav_path=clean_out,
        master_sample_rate=sr,
        dub_only_wav_path=clean_dub_only,
        advanced_filters=False,
        preserve_background_stems=False,
        background_stem_path=bg_wav,
    )
    assert qa_clean["bed_source"] == "none"
    assert qa_clean["preserve_background_stems"] is False
    expected_int16 = np.clip(raw_voice * 32767.0, -32768.0, 32767.0).astype(np.int16)
    with wave.open(str(clean_out), "rb") as wf:
        actual = np.frombuffer(wf.readframes(wf.getnframes()), dtype=np.int16).reshape(-1, 2)
    assert np.array_equal(actual[: expected_int16.size, 0], expected_int16)
    assert np.array_equal(actual[: expected_int16.size, 1], expected_int16)
    assert np.all(actual[expected_int16.size :] == 0)

    # 2. Preserve Original Background (AI Stems): dub_only stays untouched, master has stem & peak <= -1.0 dBFS
    stem_out = tmp_path / "stem_mix.wav"
    stem_dub_only = tmp_path / "stem_dub_only.wav"
    _, _, qa_stem = await build_master_dubbed_wav(
        segments=segments,
        video_duration_ms=1000,
        out_wav_path=stem_out,
        master_sample_rate=sr,
        dub_only_wav_path=stem_dub_only,
        advanced_filters=False,
        preserve_background_stems=True,
        background_stem_path=bg_wav,
        stem_device="cpu",
    )
    assert qa_stem["bed_source"] == "ai_stems"
    assert qa_stem["stem_device_used"] == "cpu"
    assert qa_stem["master_peak_dbfs"] <= -0.99  # allow tiny int16 rounding (< 0.01 dB)

    mixed_arr, _ = read_wav_float32_any(stem_out)
    # Tail (0.85..0.95s) is silent in dub, so background stem must be audible there!
    assert float(np.max(np.abs(mixed_arr[int(sr * 0.85) : int(sr * 0.95)]))) > 0.1
    # Pure dub-only stem remains bit-exact untouched (zero background bleed!)
    with wave.open(str(stem_dub_only), "rb") as wf:
        dub_only_arr = np.frombuffer(wf.readframes(wf.getnframes()), dtype=np.int16).reshape(-1, 2)
    assert np.all(dub_only_arr[expected_int16.size :] == 0)


def test_run_separation_once_survives_deleted_pty_eio(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    class _BrokenPTY:
        def write(self, _s: str) -> int:
            raise OSError(errno.EIO, "Input/output error")

        def flush(self) -> None:
            raise OSError(errno.EIO, "Input/output error")

    sig = _sine(220.0, 0.1, 44100, 0.2)
    stereo = np.stack([sig, sig], axis=1)
    orig = tmp_path / "orig.wav"
    write_wav_float32(orig, stereo, 44100)
    stems_dir = tmp_path / "stems"
    stems_dir.mkdir()

    class _FakeSep:
        def __init__(self, output_dir: Path) -> None:
            self.output_dir = str(output_dir)

        def separate(self, _path: str) -> List[str]:
            # Mimics tqdm writing to sys.stderr and print writing to sys.stdout
            sys.stderr.write("50%|#####|\r")
            sys.stdout.write("separating...\n")
            v = Path(self.output_dir) / "sample_(Vocals).wav"
            b = Path(self.output_dir) / "sample_(Instrumental).wav"
            write_wav_float32(v, stereo, 44100)
            write_wav_float32(b, stereo * 0.5, 44100)
            return [str(v), str(b)]

    monkeypatch.setattr(stem_separator, "is_stem_separator_available", lambda: True)
    monkeypatch.setattr(
        stem_separator,
        "_build_separator_instance",
        lambda out_dir, _providers: _FakeSep(out_dir),
    )
    monkeypatch.setattr(sys, "stderr", _BrokenPTY())
    monkeypatch.setattr(sys, "stdout", _BrokenPTY())

    try:
        v_dst, b_dst = stem_separator._run_separation_once(
            orig,
            stems_dir,
            stems_dir / "vocals.wav",
            stems_dir / "background.wav",
            ["CPUExecutionProvider"],
        )
        assert v_dst.is_file() and b_dst.is_file()
    finally:
        stem_separator.release_separator()


@pytest.mark.asyncio
async def test_rebuild_does_not_auto_enable_stems_from_duck_volume(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    from backend.config import Settings
    from backend.core.cache import RequestCache
    from backend.core.job_runner import JobRunner
    from backend.db.database import init_db, open_db

    settings = Settings(
        DATA_DIR=str(tmp_path / "data"),
        DRY_RUN=True,
        PUBLIC_DEMO_MODE=False,
    )
    settings.ensure_dirs()
    await init_db(settings.db_path)

    pid = "ducknostem01"
    sr = 44100
    orig_wav = settings.uploads_dir / f"{pid}_original.wav"
    sig_orig = _sine(180.0, 0.8, sr, amp=0.5)
    write_wav_float32(orig_wav, np.stack([sig_orig, sig_orig], axis=1), sr)

    # Pre-populate cached stems to verify even cached stems are NOT auto-enabled when preserve_background_stems=False
    stems_dir = settings.uploads_dir / f"{pid}_stems"
    write_wav_float32(stems_dir / "vocals.wav", np.stack([sig_orig, sig_orig], axis=1), sr)
    write_wav_float32(stems_dir / "background.wav", np.stack([sig_orig * 0.6, sig_orig * 0.6], axis=1), sr)

    seg_key = "seg_duck_test_key"
    cache = RequestCache(settings.db_path, settings.cache_audio_dir, max_live_calls=10, owner_id="legacy")
    seg_wav = cache.audio_file_path(seg_key, "wav")
    seg_wav.parent.mkdir(parents=True, exist_ok=True)
    _write_pcm16_mono(seg_wav, _sine(440.0, 0.5, sr, amp=0.4), sr)

    fake_video = settings.uploads_dir / f"{pid}.mp4"
    fake_video.write_bytes(b"\x00" * 64)

    async with open_db(settings.db_path) as db:
        await db.execute(
            """
            INSERT INTO projects (
                id, owner_id, title, original_video_path, original_wav_path,
                duration_ms, audio_sample_rate, original_duck_volume, status, created_at
            ) VALUES (?, 'legacy', 'NoAutoStem', ?, ?, 800, 44100, 0.5, 'completed', '2026-12-27T00:00:00Z')
            """,
            (pid, str(fake_video), str(orig_wav)),
        )
        await db.execute(
            """
            INSERT INTO segments (
                id, project_id, order_index, start_ms, end_ms,
                source_text, dub_text, speaker_id, tts_model, beta_cache_key
            ) VALUES ('seg1', ?, 0, 0, 500, 'Hi', 'नमस्ते', 'rehan_hi_social', 'bulbul:v4-pro', ?)
            """,
            (pid, seg_key),
        )
        await db.commit()

    def _boom(*_args, **_kwargs):
        raise AssertionError("separate_voice_and_bed must not run when preserve_background_stems=False")

    monkeypatch.setattr(stem_separator, "separate_voice_and_bed", _boom)

    runner = JobRunner(cache, settings)
    res = await runner.rebuild_and_export(
        pid,
        original_duck_volume=0.5,
        preserve_background_stems=False,
        advanced_filters=False,
        skip_video_mux=True,
    )
    assert res["mix_qa"]["preserve_background_stems"] is False
    assert res["mix_qa"]["bed_source"] == "none"

    proj_after = await runner._get_project(pid)
    assert float(proj_after["original_duck_volume"]) == 0.0


def test_cross_platform_gpu_lib_placeholder_and_detection(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    # POSIX fallback + env var detection
    monkeypatch.setattr(stem_separator.os, "name", "posix")
    for var in ("ROCM_PATH", "HIP_PATH", "CUDA_PATH"):
        monkeypatch.delenv(var, raising=False)
    posix_ph = stem_separator.get_gpu_lib_placeholder()
    assert posix_ph.startswith("e.g. /")
    assert "dubsync-ml" not in posix_ph

    fake_rocm = tmp_path / "rocm"
    (fake_rocm / "lib").mkdir(parents=True)
    monkeypatch.setenv("ROCM_PATH", str(fake_rocm))
    assert stem_separator.get_gpu_lib_placeholder() == f"e.g. {fake_rocm / 'lib'}"

    # Windows placeholder fallback + DLL detection
    monkeypatch.setattr(stem_separator.os, "name", "nt")
    monkeypatch.delenv("ROCM_PATH", raising=False)
    assert stem_separator.get_gpu_lib_placeholder() == r"e.g. C:\path\to\gpu\bin"

    from pathlib import PosixPath

    dll_dir = tmp_path / "win_gpu_bin"
    dll_dir.mkdir()
    monkeypatch.setattr(stem_separator, "Path", PosixPath)
    assert stem_separator.has_gpu_libs_in_dir(str(dll_dir)) is False
    (dll_dir / "amdhip64_6.dll").write_bytes(b"")
    assert stem_separator.has_gpu_libs_in_dir(str(dll_dir)) is True

    # POSIX browse roots return dynamic OS shortcuts without hardcoded missing dirs
    monkeypatch.setattr(stem_separator.os, "name", "posix")
    roots = stem_separator.get_fs_browse_roots()
    labels = [r["label"] for r in roots]
    assert "~" in labels and "/" in labels
    for r in roots:
        assert Path(r["path"]).is_dir()

