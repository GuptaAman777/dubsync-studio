"""FFmpeg media engine: probe, extract, silence-chunk, normalize, align, mix, mux, and SRT export."""

from __future__ import annotations

import asyncio
import json
import math
import re
import tempfile
import wave
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

import numpy as np

from backend.analysis.prosody import read_wav_frames_safely, read_wav_mono_float32


class MediaEngineError(RuntimeError):
    """Raised when FFmpeg / FFprobe operations fail or input lacks audio."""


async def _run_proc(*args: str) -> Tuple[int, str, str]:
    proc = await asyncio.create_subprocess_exec(
        *args,
        stdout=asyncio.subprocess.PIPE,
        stderr=asyncio.subprocess.PIPE,
    )
    out, err = await proc.communicate()
    return (
        proc.returncode or 0,
        out.decode("utf-8", errors="replace"),
        err.decode("utf-8", errors="replace"),
    )


async def probe_video(video_path: Path) -> Dict[str, Any]:
    """Run ffprobe and validate video has an audio stream."""
    rc, out, err = await _run_proc(
        "ffprobe",
        "-v",
        "quiet",
        "-print_format",
        "json",
        "-show_format",
        "-show_streams",
        str(video_path),
    )
    if rc != 0:
        raise MediaEngineError(f"ffprobe failed for {video_path.name}: {err.strip()}")

    data = json.loads(out or "{}")
    streams = data.get("streams", [])
    fmt = data.get("format", {})

    video_stream = next((s for s in streams if s.get("codec_type") == "video"), None)
    audio_stream = next((s for s in streams if s.get("codec_type") == "audio"), None)

    if not video_stream:
        raise MediaEngineError("Uploaded file contains no video stream.")
    if not audio_stream:
        raise MediaEngineError("Uploaded video contains no audio stream to transcribe or dub.")

    duration_sec = float(fmt.get("duration") or video_stream.get("duration") or audio_stream.get("duration") or 0.0)
    duration_ms = int(round(duration_sec * 1000))

    fps_raw = video_stream.get("avg_frame_rate") or video_stream.get("r_frame_rate") or "0/1"
    if "/" in fps_raw:
        num, den = fps_raw.split("/", 1)
        fps = float(num) / float(den) if float(den) > 0 else 0.0
    else:
        fps = float(fps_raw or 0.0)

    return {
        "duration_ms": duration_ms,
        "width": int(video_stream.get("width") or 0),
        "height": int(video_stream.get("height") or 0),
        "fps": round(fps, 3),
        "audio_sample_rate": int(audio_stream.get("sample_rate") or 44100),
    }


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
    )
    if rc != 0 or not out.strip():
        return 0
    return int(round(float(out.strip()) * 1000))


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


def _build_atempo_chain(speed_ratio: float) -> str:
    """Build valid FFmpeg atempo filter string for any speed ratio >= 0.5."""
    ratio = max(0.5, speed_ratio)
    parts: List[str] = []
    while ratio > 2.0:
        parts.append("atempo=2.0")
        ratio /= 2.0
    parts.append(f"atempo={ratio:.4f}")
    return ",".join(parts)


def _normalize_segment_array(samples: np.ndarray, target_rms_dbfs: float = -16.0) -> np.ndarray:
    """RMS-normalize audio to target dBFS with soft peak limiting."""
    if samples.size == 0:
        return samples
    rms = float(np.sqrt(np.mean(np.square(samples, dtype=np.float64))))
    if rms <= 1e-6:
        return samples
    target_rms = 10.0 ** (target_rms_dbfs / 20.0)
    gain = min(target_rms / rms, 8.0)
    norm = samples * gain
    # Soft tanh limiter above 0.92 so peaks stay clean without hard clipping
    peak = float(np.max(np.abs(norm)))
    if peak > 0.95:
        norm = np.tanh(norm * 0.95) / math.tanh(0.95) * 0.95
    return np.clip(norm, -0.99, 0.99).astype(np.float32)


def _write_wav_stereo_int16(path: Path, stereo: np.ndarray, sample_rate: int) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    pcm = np.clip(stereo * 32767.0, -32768.0, 32767.0).astype(np.int16)
    with wave.open(str(path), "wb") as wf:
        wf.setnchannels(2)
        wf.setsampwidth(2)
        wf.setframerate(sample_rate)
        wf.writeframes(pcm.tobytes())


async def _resample_and_tempo_wav(
    src_wav: Path,
    dst_wav: Path,
    target_sr: int,
    speed_factor: float,
) -> None:
    filters: List[str] = []
    if speed_factor > 1.005:
        filters.append(_build_atempo_chain(speed_factor))
    args = ["ffmpeg", "-y", "-i", str(src_wav)]
    if filters:
        args += ["-filter:a", ",".join(filters)]
    args += ["-ac", "1", "-ar", str(target_sr), "-acodec", "pcm_s16le", str(dst_wav)]
    rc, _, err = await _run_proc(*args)
    if rc != 0:
        raise MediaEngineError(f"FFmpeg atempo/resample failed: {err.strip()}")


async def build_master_dubbed_wav(
    *,
    segments: List[Dict[str, Any]],
    video_duration_ms: int,
    out_wav_path: Path,
    original_wav_path: Optional[Path] = None,
    original_duck_volume: float = 0.08,
    master_sample_rate: int = 44100,
    dub_only_wav_path: Optional[Path] = None,
) -> Tuple[Path, List[Dict[str, Any]]]:
    """
    Place all dubbed segment WAVs onto a master timeline with anti-overlap atempo
    alignment clamped to [1.0, 1.25], normalize loudness, and optionally mix in
    a ducked original ambient audio bed.

    Returns (out_wav_path, timing_updates[{id, speed_factor_applied, timing_overflow_warning}]).
    """
    sorted_segs = sorted(segments, key=lambda s: int(s["start_ms"]))
    canvas_len = max(1, int(round(video_duration_ms * master_sample_rate / 1000.0)))
    voice_canvas = np.zeros(canvas_len, dtype=np.float32)

    timing_updates: List[Dict[str, Any]] = []

    with tempfile.TemporaryDirectory(prefix="dubsync_align_") as tmp:
        tmp_dir = Path(tmp)
        for idx, seg in enumerate(sorted_segs):
            audio_path = seg.get("audio_path")
            seg_id = seg["id"]
            start_ms = max(0, int(seg["start_ms"]))

            if not audio_path or not Path(audio_path).exists():
                timing_updates.append(
                    {"id": seg_id, "speed_factor_applied": 1.0, "timing_overflow_warning": False}
                )
                continue

            if idx < len(sorted_segs) - 1:
                next_start_ms = int(sorted_segs[idx + 1]["start_ms"])
                max_slot_ms = max(200, next_start_ms - start_ms - 60)
            else:
                max_slot_ms = max(200, video_duration_ms - start_ms)

            dub_duration_ms = await get_audio_duration_ms(Path(audio_path))
            speed_factor = 1.0
            overflow = False
            if dub_duration_ms > max_slot_ms and max_slot_ms > 0:
                ratio = dub_duration_ms / float(max_slot_ms)
                if ratio > 1.25:
                    speed_factor = 1.25
                    overflow = True
                else:
                    speed_factor = round(ratio, 3)

            aligned_wav = tmp_dir / f"seg_{idx:04d}.wav"
            await _resample_and_tempo_wav(Path(audio_path), aligned_wav, master_sample_rate, speed_factor)
            mono, _ = read_wav_mono_float32(aligned_wav)
            mono = _normalize_segment_array(mono, target_rms_dbfs=-16.0)

            insert_idx = min(canvas_len, int(round(start_ms * master_sample_rate / 1000.0)))
            end_idx = min(canvas_len, insert_idx + len(mono))
            clip_len = max(0, end_idx - insert_idx)
            if clip_len > 0:
                chunk = mono[:clip_len]
                # Tiny 8ms fade in/out to avoid clicks
                fade = min(int(master_sample_rate * 0.008), clip_len // 4)
                if fade > 1:
                    chunk = chunk.copy()
                    chunk[:fade] *= np.linspace(0.0, 1.0, fade, dtype=np.float32)
                    chunk[-fade:] *= np.linspace(1.0, 0.0, fade, dtype=np.float32)
                voice_canvas[insert_idx:end_idx] += chunk

            timing_updates.append(
                {
                    "id": seg_id,
                    "speed_factor_applied": speed_factor,
                    "timing_overflow_warning": overflow,
                }
            )

    voice_canvas = np.clip(voice_canvas, -0.99, 0.99)
    stereo = np.stack([voice_canvas, voice_canvas], axis=1)

    if dub_only_wav_path is not None:
        _write_wav_stereo_int16(dub_only_wav_path, stereo, master_sample_rate)

    duck = max(0.0, min(0.5, float(original_duck_volume)))
    if duck > 0.001 and original_wav_path and Path(original_wav_path).exists():
        orig_stereo = _read_wav_stereo_float32(Path(original_wav_path), master_sample_rate, canvas_len)
        stereo = np.clip(stereo + orig_stereo * duck, -0.99, 0.99)

    _write_wav_stereo_int16(out_wav_path, stereo, master_sample_rate)
    return out_wav_path, timing_updates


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
    """Lossless video copy (-c:v copy) muxed with AAC dubbed audio track."""
    output_mp4_path.parent.mkdir(parents=True, exist_ok=True)
    rc, _, err = await _run_proc(
        "ffmpeg", "-y",
        "-i", str(original_video_path),
        "-i", str(dubbed_wav_path),
        "-map", "0:v:0",
        "-map", "1:a:0",
        "-c:v", "copy",
        "-c:a", "aac",
        "-b:a", "192k",
        "-movflags", "+faststart",
        "-shortest",
        str(output_mp4_path),
    )
    if rc != 0:
        raise MediaEngineError(f"FFmpeg MP4 mux failed: {err.strip()}")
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
