"""Gate 1 unit tests for FFmpeg extraction, atempo alignment, SRT export, and MP4 mux."""

from __future__ import annotations

import asyncio
import subprocess
from pathlib import Path

import pytest

from backend.adapters.mock_provider import mock_synthesize_wav
from backend.core.media_engine import (
    MediaEngineError,
    build_master_dubbed_wav,
    export_srt,
    extract_audio_tracks,
    get_audio_duration_ms,
    mux_video_with_audio,
    probe_video,
)


def _generate_test_mp4(path: Path, duration_sec: int = 5, with_audio: bool = True) -> Path:
    cmd = [
        "ffmpeg", "-y",
        "-f", "lavfi", "-i", f"testsrc=duration={duration_sec}:size=320x240:rate=24",
    ]
    if with_audio:
        cmd += ["-f", "lavfi", "-i", f"sine=frequency=440:duration={duration_sec}"]
    cmd += ["-c:v", "libx264", "-pix_fmt", "yuv420p", "-shortest"]
    if with_audio:
        cmd += ["-c:a", "aac"]
    cmd += [str(path)]
    subprocess.run(cmd, check=True, stdout=subprocess.PIPE, stderr=subprocess.PIPE)
    return path


@pytest.mark.asyncio
async def test_ffmpeg_extract_align_srt_and_mux(tmp_path: Path) -> None:
    video_path = _generate_test_mp4(tmp_path / "sample.mp4", duration_sec=5, with_audio=True)
    meta = await probe_video(video_path)
    assert meta["duration_ms"] >= 4500
    assert meta["width"] == 320
    assert meta["height"] == 240

    stt_wav = tmp_path / "stt_16k.wav"
    orig_wav = tmp_path / "orig.wav"
    await extract_audio_tracks(video_path, stt_wav, orig_wav, meta["audio_sample_rate"])
    assert stt_wav.exists() and stt_wav.stat().st_size > 1000
    assert orig_wav.exists() and orig_wav.stat().st_size > 1000

    # Create two mock TTS segments; make the first intentionally too long to trigger overflow (>1.48x rubberband cap)
    seg1_wav = tmp_path / "seg1.wav"
    seg2_wav = tmp_path / "seg2.wav"
    seg1_wav.write_bytes(
        mock_synthesize_wav(
            text="A" * 120,
            model="bulbul:v4-pro",
            speaker="rehan_hi_social",
            target_duration_ms=None,
        )
    )
    seg2_wav.write_bytes(
        mock_synthesize_wav(
            text="Short line.",
            model="bulbul:v4-pro",
            speaker="rehan_hi_social",
            target_duration_ms=1200,
        )
    )

    segments = [
        {"id": "s1", "start_ms": 0, "end_ms": 1500, "source_text": "Hello", "dub_text": "नमस्ते", "audio_path": str(seg1_wav)},
        {"id": "s2", "start_ms": 1600, "end_ms": 4000, "source_text": "World", "dub_text": "दुनिया", "audio_path": str(seg2_wav)},
    ]

    master_wav = tmp_path / "dubbed_master.wav"
    _, timing, mix_qa = await build_master_dubbed_wav(
        segments=segments,
        video_duration_ms=meta["duration_ms"],
        out_wav_path=master_wav,
        original_wav_path=orig_wav,
        original_duck_volume=0.1,
        advanced_filters=True,
    )
    assert mix_qa["overlap_count"] == 0
    assert master_wav.exists()
    master_dur = await get_audio_duration_ms(master_wav)
    assert abs(master_dur - meta["duration_ms"]) < 250
    t_map = {t["id"]: t for t in timing}
    assert t_map["s1"]["speed_factor_applied"] == 1.22
    assert t_map["s1"]["timing_overflow_warning"] is True
    assert t_map["s2"]["timing_overflow_warning"] is False

    out_mp4 = tmp_path / "dubbed_output.mp4"
    await mux_video_with_audio(video_path, master_wav, out_mp4)
    out_meta = await probe_video(out_mp4)
    assert out_mp4.exists() and out_mp4.stat().st_size > 1000
    assert out_meta["width"] == 320 and out_meta["height"] == 240

    srt_dub = export_srt(segments, tmp_path / "dub.srt", mode="dub")
    srt_bi = export_srt(segments, tmp_path / "bi.srt", mode="bilingual")
    assert "नमस्ते" in srt_dub.read_text(encoding="utf-8")
    assert "-->" in srt_dub.read_text(encoding="utf-8")
    assert "Hello" in srt_bi.read_text(encoding="utf-8")


@pytest.mark.asyncio
async def test_probe_rejects_video_without_audio(tmp_path: Path) -> None:
    silent_mp4 = _generate_test_mp4(tmp_path / "no_audio.mp4", duration_sec=2, with_audio=False)
    with pytest.raises(MediaEngineError, match="no audio stream"):
        await probe_video(silent_mp4)


@pytest.mark.asyncio
async def test_run_proc_falls_back_when_asyncio_subprocess_unsupported(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    from backend.core import media_engine

    async def _unsupported(*_args, **_kwargs):
        raise NotImplementedError("Windows SelectorEventLoop does not support subprocesses")

    monkeypatch.setattr(asyncio, "create_subprocess_exec", _unsupported)
    rc, out, _ = await media_engine._run_proc("ffprobe", "-version", timeout_sec=10)
    assert rc == 0
    assert "ffprobe version" in out.lower()
