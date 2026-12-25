"""Zero-credit local Python DSP prosody extractor from original audio waveforms."""

from __future__ import annotations

import math
import wave
from pathlib import Path
from typing import Any, Dict, List, Tuple

import numpy as np


def read_wav_frames_safely(wf: wave.Wave_read, chunk_frames: int = 16384) -> bytes:
    """Read WAV PCM frames in bounded chunks so bogus/streaming headers (e.g. 0xFFFFFFFF) never OOM."""
    chunks: List[bytes] = []
    while True:
        chunk = wf.readframes(chunk_frames)
        if not chunk:
            break
        chunks.append(chunk)
    return b"".join(chunks)


def read_wav_mono_float32(wav_path: Path) -> Tuple[np.ndarray, int]:
    """Read a PCM WAV file into mono float32 array in [-1.0, 1.0]."""
    with wave.open(str(wav_path), "rb") as wf:
        sample_rate = wf.getframerate()
        channels = wf.getnchannels()
        sampwidth = wf.getsampwidth()
        raw = read_wav_frames_safely(wf)

    if not raw or channels <= 0 or sampwidth <= 0:
        return np.zeros(0, dtype=np.float32), sample_rate

    frame_size = channels * sampwidth
    usable_len = (len(raw) // frame_size) * frame_size
    if usable_len == 0:
        return np.zeros(0, dtype=np.float32), sample_rate
    raw = raw[:usable_len]

    if sampwidth == 2:
        data = np.frombuffer(raw, dtype=np.int16).astype(np.float32) / 32768.0
    elif sampwidth == 4:
        data = np.frombuffer(raw, dtype=np.int32).astype(np.float32) / 2147483648.0
    elif sampwidth == 1:
        data = (np.frombuffer(raw, dtype=np.uint8).astype(np.float32) - 128.0) / 128.0
    else:
        raise ValueError(f"Unsupported WAV sample width: {sampwidth} bytes")

    if channels > 1:
        data = data.reshape(-1, channels).mean(axis=1)
    return data, sample_rate


def _rms_dbfs(samples: np.ndarray) -> float:
    if samples.size == 0:
        return -96.0
    rms = float(np.sqrt(np.mean(np.square(samples, dtype=np.float64))))
    if rms <= 1e-8:
        return -96.0
    return max(-96.0, 20.0 * math.log10(rms))


def _estimate_f0_std_hz(samples: np.ndarray, sample_rate: int) -> float:
    """Simple autocorrelation-based F0 spread estimation over 30ms voiced frames."""
    if samples.size < int(sample_rate * 0.06):
        return 0.0

    frame_len = int(sample_rate * 0.03)
    hop_len = int(sample_rate * 0.015)
    min_lag = max(1, int(sample_rate / 400.0))  # 400 Hz upper bound
    max_lag = int(sample_rate / 70.0)           # 70 Hz lower bound
    if max_lag >= frame_len:
        max_lag = frame_len - 1

    f0_values: List[float] = []
    window = np.hanning(frame_len).astype(np.float32)

    for start in range(0, len(samples) - frame_len, hop_len):
        frame = samples[start : start + frame_len]
        energy = float(np.sqrt(np.mean(np.square(frame))))
        if energy < 0.015:
            continue
        frame_w = (frame - np.mean(frame)) * window
        spec = np.fft.rfft(frame_w, n=frame_len * 2)
        ac = np.fft.irfft(spec * np.conj(spec))[:frame_len]
        if ac[0] <= 1e-9:
            continue
        ac_norm = ac / ac[0]
        segment = ac_norm[min_lag:max_lag]
        if segment.size == 0:
            continue
        best_idx = int(np.argmax(segment))
        peak_val = float(segment[best_idx])
        if peak_val > 0.35:
            lag = min_lag + best_idx
            f0_values.append(float(sample_rate) / float(lag))

    if len(f0_values) < 2:
        return 0.0
    return float(np.std(np.array(f0_values, dtype=np.float64)))


def _infer_mood_and_tag(
    energy_level: str,
    pace_level: str,
    pitch_variance: str,
    text: str,
) -> Tuple[str, str | None, List[str]]:
    lower = text.lower()
    sound_tags: List[str] = []
    if any(tok in lower for tok in ("haha", "lol", "funny", "hilarious", "joke", "crazy!")):
        sound_tags.append("LAUGH")
    if any(tok in lower for tok in ("sigh", "tired", "ugh", "exhausted", "unfortunately")):
        sound_tags.append("SIGH")

    if energy_level == "quiet_intimate" and pace_level == "slow_deliberate":
        return "intimate_whisper", "whisper", sound_tags[:1]
    if energy_level == "energetic_loud" and pace_level == "fast_urgent":
        if "!" in text or any(w in lower for w in ("warning", "stop", "watch out", "urgent", "now!")):
            return "urgent_shout", "shout", sound_tags[:1]
        return "hyped_fast", "happy", sound_tags[:1]
    if energy_level == "energetic_loud" and pitch_variance == "highly_expressive":
        return "excited_expressive", "happy", sound_tags[:1]
    if energy_level == "energetic_loud":
        return "energetic", "happy", sound_tags[:1]
    if "?" in text and pitch_variance in ("conversational", "highly_expressive"):
        return "curious_question", "confused", sound_tags[:1]
    if energy_level == "quiet_intimate":
        return "soft_calm", "sad" if any(w in lower for w in ("sad", "sorry", "goodbye", "miss")) else "whisper", sound_tags[:1]
    if pace_level == "slow_deliberate":
        return "calm_deliberate", None, sound_tags[:1]
    return "conversational", None, sound_tags[:1]


def extract_prosody_for_segments(
    wav_path: Path,
    segments: List[Dict[str, Any]],
) -> List[Dict[str, Any]]:
    """
    Compute per-segment prosody hints relative to the video's global median energy.
    Returns a list of prosody dicts aligned 1:1 with `segments`.
    """
    samples, sr = read_wav_mono_float32(wav_path)
    total_ms = int(round(len(samples) / sr * 1000)) if sr > 0 else 0

    raw_energies: List[float] = []
    for seg in segments:
        s_idx = max(0, min(len(samples), int(seg["start_ms"] * sr / 1000)))
        e_idx = max(s_idx, min(len(samples), int(seg["end_ms"] * sr / 1000)))
        raw_energies.append(_rms_dbfs(samples[s_idx:e_idx]))

    active_energies = [e for e in raw_energies if e > -80.0]
    median_energy = float(np.median(active_energies)) if active_energies else -24.0

    results: List[Dict[str, Any]] = []
    for i, seg in enumerate(segments):
        start_ms = int(seg["start_ms"])
        end_ms = int(seg["end_ms"])
        dur_sec = max(0.2, (end_ms - start_ms) / 1000.0)
        text = str(seg.get("source_text", ""))

        s_idx = max(0, min(len(samples), int(start_ms * sr / 1000)))
        e_idx = max(s_idx, min(len(samples), int(end_ms * sr / 1000)))
        seg_samples = samples[s_idx:e_idx]

        energy_db = round(raw_energies[i], 2)
        energy_delta = round(energy_db - median_energy, 2)
        if energy_delta <= -3.5:
            energy_level = "quiet_intimate"
        elif energy_delta >= 3.0:
            energy_level = "energetic_loud"
        else:
            energy_level = "normal"

        word_count = len([w for w in text.strip().split() if w])
        wps = round(word_count / dur_sec, 2)
        if wps < 1.8:
            pace_level = "slow_deliberate"
        elif wps > 3.1:
            pace_level = "fast_urgent"
        else:
            pace_level = "normal"

        pitch_std = round(_estimate_f0_std_hz(seg_samples, sr), 2)
        if pitch_std < 18.0:
            pitch_variance = "calm_flat"
        elif pitch_std > 42.0:
            pitch_variance = "highly_expressive"
        else:
            pitch_variance = "conversational"

        pause_before_ms = start_ms if i == 0 else max(0, start_ms - int(segments[i - 1]["end_ms"]))
        pause_after_ms = (
            max(0, total_ms - end_ms)
            if i == len(segments) - 1
            else max(0, int(segments[i + 1]["start_ms"]) - end_ms)
        )

        mood, suggested_tag, suggested_sounds = _infer_mood_and_tag(
            energy_level, pace_level, pitch_variance, text
        )
        sign = "+" if energy_delta >= 0 else ""
        energy_pretty = {"quiet_intimate": "Quiet", "normal": "Normal", "energetic_loud": "Energetic"}[energy_level]
        pace_pretty = {"slow_deliberate": "Slow", "normal": "Steady", "fast_urgent": "Fast"}[pace_level]

        results.append(
            {
                "mood": mood,
                "energy_db": energy_db,
                "energy_delta_db": energy_delta,
                "energy_level": energy_level,
                "words_per_sec": wps,
                "pace_level": pace_level,
                "pitch_std_hz": pitch_std,
                "pitch_variance": pitch_variance,
                "pause_before_ms": pause_before_ms,
                "pause_after_ms": pause_after_ms,
                "suggested_emotion_tag": suggested_tag,
                "suggested_sound_tags": suggested_sounds,
                "summary": f"{energy_pretty} · {pace_pretty} · {sign}{energy_delta:.1f} dB",
            }
        )

    return results
