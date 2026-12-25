"""Gate 1 unit tests for local DSP prosody extraction and audio QA checks."""

from __future__ import annotations

import wave
from pathlib import Path

import numpy as np

from backend.analysis.audio_qa import analyze_tts_audio
from backend.analysis.prosody import extract_prosody_for_segments


def _write_mono_wav(path: Path, samples: np.ndarray, sr: int = 16000) -> Path:
    pcm = np.clip(samples * 32767.0, -32768.0, 32767.0).astype(np.int16)
    with wave.open(str(path), "wb") as wf:
        wf.setnchannels(1)
        wf.setsampwidth(2)
        wf.setframerate(sr)
        wf.writeframes(pcm.tobytes())
    return path


def test_prosody_distinguishes_quiet_slow_vs_loud_fast(tmp_path: Path) -> None:
    sr = 16000
    t1 = np.linspace(0, 2.0, sr * 2, endpoint=False)
    t2 = np.linspace(0, 2.0, sr * 2, endpoint=False)
    t3 = np.linspace(0, 2.0, sr * 2, endpoint=False)

    # Quiet steady tone
    seg1 = 0.04 * np.sin(2 * np.pi * 150 * t1)
    # Normal tone
    seg2 = 0.16 * np.sin(2 * np.pi * 180 * t2)
    # Loud expressive pitch-swept tone
    f_sweep = 200 + 80 * np.sin(2 * np.pi * 3 * t3)
    seg3 = 0.55 * np.sin(2 * np.pi * np.cumsum(f_sweep) / sr)

    gap = np.zeros(int(sr * 0.4))
    audio = np.concatenate([seg1, gap, seg2, gap, seg3]).astype(np.float32)
    wav_path = _write_mono_wav(tmp_path / "prosody.wav", audio, sr)

    segments = [
        {"start_ms": 0, "end_ms": 2000, "source_text": "Quiet secret."},
        {"start_ms": 2400, "end_ms": 4400, "source_text": "This is a normal paced sentence."},
        {"start_ms": 4800, "end_ms": 6800, "source_text": "Whoa stop right now look at this incredible launch!"},
    ]
    hints = extract_prosody_for_segments(wav_path, segments)

    assert len(hints) == 3
    assert hints[0]["energy_level"] == "quiet_intimate"
    assert hints[0]["pace_level"] == "slow_deliberate"
    assert hints[0]["pause_after_ms"] == 400

    assert hints[1]["energy_level"] == "normal"
    assert hints[1]["pause_before_ms"] == 400

    assert hints[2]["energy_level"] == "energetic_loud"
    assert hints[2]["pace_level"] == "fast_urgent"
    assert hints[2]["pitch_variance"] == "highly_expressive"
    assert hints[2]["suggested_emotion_tag"] in ("shout", "happy")


def test_audio_qa_detects_clipping_and_abrupt_cutoff(tmp_path: Path) -> None:
    sr = 22050
    t = np.linspace(0, 1.0, sr, endpoint=False)
    # Hard-clipped signal ending abruptly at full amplitude
    clipped = np.clip(1.8 * np.sin(2 * np.pi * 220 * t), -1.0, 1.0).astype(np.float32)
    clipped_path = _write_mono_wav(tmp_path / "clipped.wav", clipped, sr)

    qa = analyze_tts_audio(clipped_path, total_latency_ms=420.0, ttfa_ms=210.0)
    assert qa["clipping_flag"] is True
    assert qa["clipping_count"] >= 3
    assert qa["abrupt_cutoff_flag"] is True
    assert len(qa["waveform_peaks"]) == 80
    assert qa["rtf"] is not None and qa["rtf"] > 0


def test_audio_qa_clean_clip_passes(tmp_path: Path) -> None:
    sr = 22050
    t = np.linspace(0, 1.0, sr, endpoint=False)
    clean = (0.3 * np.sin(2 * np.pi * 220 * t)).astype(np.float32)
    padded = np.concatenate([clean, np.zeros(int(sr * 0.08), dtype=np.float32)])
    clean_path = _write_mono_wav(tmp_path / "clean.wav", padded, sr)

    qa = analyze_tts_audio(clean_path, total_latency_ms=500.0)
    assert qa["clipping_flag"] is False
    assert qa["abrupt_cutoff_flag"] is False
    assert qa["dead_air_flag"] is False
    assert qa["trailing_silence_ms"] >= 50


def test_streaming_wav_placeholder_header_does_not_oom(tmp_path: Path) -> None:
    """Streaming TTS WAVs often carry 0xFFFFFFFF or 0 placeholder chunk sizes."""
    import struct
    from backend.adapters.sarvam_tts import repair_wav_header_sizes

    sr = 22050
    t = np.linspace(0, 0.5, int(sr * 0.5), endpoint=False)
    pcm = (0.3 * np.sin(2 * np.pi * 220 * t) * 32767.0).astype(np.int16).tobytes()
    fmt = struct.pack("<HHIIHH", 1, 1, sr, sr * 2, 2, 16)

    for bogus_size in (0xFFFFFFFF, 0x00000000):
        bad_wav = (
            b"RIFF"
            + struct.pack("<I", bogus_size)
            + b"WAVEfmt "
            + struct.pack("<I", len(fmt))
            + fmt
            + b"data"
            + struct.pack("<I", bogus_size)
            + pcm
        )
        raw_path = tmp_path / f"streaming_{bogus_size:x}.wav"
        raw_path.write_bytes(bad_wav)
        if bogus_size == 0xFFFFFFFF:
            qa = analyze_tts_audio(raw_path, total_latency_ms=300.0)
            assert 480 <= qa["duration_ms"] <= 520

        fixed = repair_wav_header_sizes(bad_wav)
        fixed_path = tmp_path / f"fixed_{bogus_size:x}.wav"
        fixed_path.write_bytes(fixed)
        with wave.open(str(fixed_path), "rb") as wf:
            assert wf.getnframes() == len(pcm) // 2
        qa_fixed = analyze_tts_audio(fixed_path, total_latency_ms=300.0)
        assert 480 <= qa_fixed["duration_ms"] <= 520
