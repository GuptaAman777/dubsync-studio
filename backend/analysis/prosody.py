"""Zero-credit local Python DSP prosody extractor & calibrated emotion classifier."""

from __future__ import annotations

import math
import wave
from pathlib import Path
from typing import Any, Dict, List, Tuple

import numpy as np

MAX_WAV_BYTES = 128 * 1024 * 1024  # 128 MB hard safety cap against corrupt streaming headers


def read_wav_frames_safely(
    wf: wave.Wave_read,
    chunk_frames: int = 16384,
    max_bytes: int = MAX_WAV_BYTES,
) -> bytes:
    """Read WAV PCM frames in bounded chunks so bogus/streaming headers (e.g. 0xFFFFFFFF) never OOM."""
    chunks: List[bytes] = []
    total = 0
    while True:
        chunk = wf.readframes(chunk_frames)
        if not chunk:
            break
        total += len(chunk)
        if total > max_bytes:
            raise ValueError(f"WAV payload exceeds safety cap ({max_bytes // (1024 * 1024)} MB).")
        chunks.append(chunk)
    return b"".join(chunks)


def _decode_pcm_int24_le(raw: bytes) -> np.ndarray:
    """Decode signed 24-bit little-endian PCM bytes to float32 in [-1.0, 1.0]."""
    arr = np.frombuffer(raw, dtype=np.uint8).reshape(-1, 3)
    vals = (
        arr[:, 0].astype(np.int32)
        | (arr[:, 1].astype(np.int32) << 8)
        | (arr[:, 2].astype(np.int32) << 16)
    )
    vals = np.where(vals >= 0x800000, vals - 0x1000000, vals)
    return (vals.astype(np.float32) / 8388608.0)


def read_wav_mono_float32(wav_path: Path) -> Tuple[np.ndarray, int]:
    """Read a PCM WAV file (8/16/24/32-bit) into mono float32 array in [-1.0, 1.0]."""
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
    elif sampwidth == 3:
        data = _decode_pcm_int24_le(raw)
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


def _zero_crossing_rate(samples: np.ndarray) -> float:
    if samples.size < 2:
        return 0.0
    signs = np.signbit(samples)
    return float(np.mean(signs[1:] != signs[:-1]))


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
    if any(tok in lower for tok in ("haha", "lol", "funny", "hilarious", "joke", "crazy!", "मज़ाक", "हँसी")):
        sound_tags.append("LAUGH")
    if any(tok in lower for tok in ("sigh", "tired", "ugh", "exhausted", "unfortunately", "थक", "उफ्फ")):
        sound_tags.append("SIGH")

    if energy_level == "quiet_intimate" and pace_level == "slow_deliberate":
        return "intimate_whisper", "whisper", sound_tags[:1]
    if energy_level == "energetic_loud" and pace_level == "fast_urgent":
        if "!" in text or any(w in lower for w in ("warning", "stop", "watch out", "urgent", "now!", "रुक", "ध्यान")):
            return "urgent_shout", "shout", sound_tags[:1]
        return "hyped_fast", "happy", sound_tags[:1]
    if energy_level == "energetic_loud" and pitch_variance == "highly_expressive":
        return "excited_expressive", "happy", sound_tags[:1]
    if energy_level == "energetic_loud":
        return "energetic", "happy", sound_tags[:1]
    if "?" in text and pitch_variance in ("conversational", "highly_expressive"):
        return "curious_question", "confused", sound_tags[:1]
    if energy_level == "quiet_intimate":
        return "soft_calm", "sad" if any(w in lower for w in ("sad", "sorry", "goodbye", "miss", "दुख", "माफ")) else "whisper", sound_tags[:1]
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

        zcr = round(_zero_crossing_rate(seg_samples), 4)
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
                "zero_crossing_rate": zcr,
                "pause_before_ms": pause_before_ms,
                "pause_after_ms": pause_after_ms,
                "suggested_emotion_tag": suggested_tag,
                "suggested_sound_tags": suggested_sounds,
                "summary": f"{energy_pretty} · {pace_pretty} · {sign}{energy_delta:.1f} dB",
            }
        )

    return results


# Zero-credit EN / HI / Hinglish lexical cues for Local DSP Emotion Engine
_LEXICAL_CUES: Dict[str, Tuple[str, ...]] = {
    "happy": (
        "awesome", "amazing", "love", "great", "congrats", "excited", "win", "best", "happy",
        "yay", "fantastic", "incredible", "mast", "zabardast", "badhiya", "khush", "shandar",
        "मज़ेदार", "मस्त", "शानदार", "बढ़िया", "खुश", "वाह", "अच्छा",
    ),
    "angry": (
        "angry", "hate", "terrible", "worst", "idiot", "scam", "fraud", "furious", "ridiculous",
        "bakwas", "gussa", "bekar", "faltu", "गुस्सा", "बकवास", "बेकार", "फालतू",
    ),
    "sad": (
        "sad", "sorry", "lost", "heartbroken", "cry", "miss you", "unfortunately", "goodbye",
        "dukh", "afsos", "dukhi", "दुख", "दुखी", "अफसोस", "अलविदा", "माफ",
    ),
    "fear": (
        "scared", "danger", "warning", "watch out", "afraid", "panic", "terrified", "careful",
        "dar", "khatra", "savdhan", "डर", "खतरा", "सावधान",
    ),
    "confused": (
        "why", "what?", "really?", "how?", "confused", "wait what", "weird", "kya?", "kyun",
        "kaise?", "क्या", "क्यों", "कैसे", "अरे",
    ),
    "whisper": (
        "secret", "quiet", "shh", "whisper", "don't tell", "listen closely", "chupke", "raaz",
        "चुपके", "राज़", "धीरे",
    ),
    "shout": (
        "stop!", "hey!", "now!", "urgent", "listen!", "fire!", "run!", "ruko!", "jaldi!",
        "रुको", "जल्दी", "सुनो!",
    ),
}

_SOUND_CUES: Dict[str, Tuple[str, ...]] = {
    "LAUGH": ("haha", "hahaha", "lol", "funny", "hilarious", "joke", "hasna", "मज़ाक", "हाहा"),
    "SIGH": ("sigh", "ugh", "exhausted", "tired", "phew", "thak", "उफ्फ", "हाय"),
    "CRY": ("crying", "sobbing", "tears", "ro raha", "रो रहा", "आंसू"),
    "COUGH": ("cough", "ahem", "*cough*", "खांस"),
}


def _softmax(logits: Dict[str, float]) -> Dict[str, float]:
    max_v = max(logits.values()) if logits else 0.0
    exps = {k: math.exp(v - max_v) for k, v in logits.items()}
    total = sum(exps.values()) or 1.0
    return {k: round(v / total, 3) for k, v in exps.items()}


def classify_emotions_local_dsp(
    segments: List[Dict[str, Any]],
    *,
    emotion_min_prob: float = 0.34,
) -> Dict[str, Any]:
    """
    Zero-credit calibrated local emotion & intensity classifier combining:
    - Relative RMS energy (dB vs clip median)
    - Pitch spread (autocorrelation F0 std Hz)
    - Speech rate (words/sec) & pause density
    - Zero-crossing rate (sharp/fricative energy vs soft voiced tone)
    - Punctuation & EN/HI/Hinglish lexical cues

    Returns the exact same schema as SarvamPrismAdapter so it drops right into the pipeline.
    """
    scores_by_id: Dict[str, Dict[str, Any]] = {}

    for seg in segments:
        sid = str(seg["id"])
        pros = seg.get("prosody") or {}
        text = str(seg.get("source_text") or "")
        low = text.lower()

        e_delta = float(pros.get("energy_delta_db") or 0.0)
        wps = float(pros.get("words_per_sec") or 2.2)
        pitch_std = float(pros.get("pitch_std_hz") or 24.0)
        zcr = float(pros.get("zero_crossing_rate") or 0.06)
        pause_before = int(pros.get("pause_before_ms") or 0)
        exclaim = text.count("!")
        question = "?" in text or "؟" in text

        # Unnormalized log-odds starting from a neutral prior
        logits: Dict[str, float] = {
            "none": 1.15,
            "happy": 0.15,
            "sad": 0.0,
            "angry": -0.1,
            "fear": -0.15,
            "confused": -0.05,
            "whisper": -0.1,
            "shout": -0.25,
        }

        # Acoustic evidence
        if e_delta >= 3.0:
            logits["happy"] += 0.9
            logits["shout"] += 0.85
            logits["angry"] += 0.45
            logits["none"] -= 0.45
        elif e_delta <= -3.5:
            logits["whisper"] += 1.25
            logits["sad"] += 0.65
            logits["none"] -= 0.3

        if pitch_std > 40.0:
            logits["happy"] += 0.65
            logits["confused"] += 0.4
            logits["angry"] += 0.25
            logits["none"] -= 0.3
        elif pitch_std < 16.0:
            logits["sad"] += 0.45
            logits["none"] += 0.25

        if wps > 3.1:
            logits["shout"] += 0.55
            logits["fear"] += 0.45
            logits["happy"] += 0.35
        elif wps < 1.75:
            logits["whisper"] += 0.5
            logits["sad"] += 0.45

        if zcr > 0.13 and e_delta >= 1.5:
            logits["angry"] += 0.35
            logits["shout"] += 0.3
        if pause_before >= 650:
            logits["whisper"] += 0.25
            logits["sad"] += 0.2

        # Punctuation evidence
        if exclaim >= 1:
            boost = min(1.2, 0.55 * exclaim)
            logits["happy"] += boost * 0.7
            logits["shout"] += boost * 0.85 if e_delta >= 2.0 else boost * 0.25
            logits["none"] -= 0.35
        if question:
            logits["confused"] += 1.15
            logits["none"] -= 0.25

        # Multilingual lexical cues (EN / HI / Hinglish)
        for emo, words in _LEXICAL_CUES.items():
            hits = sum(1 for w in words if w in low)
            if hits:
                logits[emo] += min(1.8, hits * 0.85)
                logits["none"] -= min(0.8, hits * 0.35)

        probs = _softmax(logits)
        top_three = dict(sorted(probs.items(), key=lambda kv: kv[1], reverse=True)[:3])
        best_choice, best_prob = max(probs.items(), key=lambda kv: kv[1])
        applied_emotion = (
            best_choice
            if best_choice != "none" and best_prob >= emotion_min_prob
            else None
        )

        # Conservative sound cue detection
        sound_tags: List[str] = []
        sound_choice = "none"
        sound_conf = 0.0
        for stag, cues in _SOUND_CUES.items():
            if any(c in low for c in cues):
                sound_tags = [stag]
                sound_choice = stag
                sound_conf = 0.68
                break

        # Intensity on 0.0..4.0 scale (matches Sarvam Prism intensity mapping)
        raw_intensity = (
            2.0
            + (e_delta / 4.0) * 0.9
            + ((wps - 2.3) / 1.5) * 0.65
            + ((pitch_std - 26.0) / 30.0) * 0.45
            + min(0.6, exclaim * 0.35)
        )
        intensity_score = round(max(0.0, min(4.0, raw_intensity)), 3)
        pace = round(0.92 + (intensity_score / 4.0) * 0.24, 2)
        loudness = round(0.92 + (intensity_score / 4.0) * 0.26, 2)

        scores_by_id[sid] = {
            "model": "local_dsp",
            "emotion_choice": best_choice,
            "emotion_tag": applied_emotion,
            "emotion_confidence": round(best_prob, 3),
            "emotion_probabilities": top_three,
            "sound_choice": sound_choice,
            "sound_tags": sound_tags,
            "sound_confidence": sound_conf,
            "intensity_score": intensity_score,
            "intensity_confidence": 0.72,
            "suggested_pace": pace,
            "suggested_loudness": loudness,
        }

    return {
        "scores_by_id": scores_by_id,
        "model": "local_dsp",
        "skipped": False,
        "fallback": False,
        "cache_hit": False,
    }
