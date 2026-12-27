"""Zero-credit deterministic mock provider for DRY_RUN=true development & testing."""

from __future__ import annotations

import hashlib
import io
import math
import wave
from typing import Any, Dict, List, Optional

import numpy as np

from backend.config import DEFAULT_SPEAKER_BY_LANG, PRO_EMOTION_TAGS, PRO_SOUND_TAGS


MOCK_LOCALIZATIONS: Dict[str, List[str]] = {
    "hi-IN": [
        "नमस्ते दोस्तों! आज हम एक कमाल की चीज़ बनाने वाले हैं।",
        "ज़रा सोचिए, अगर आपका वीडियो हर भाषा में उसी energy के साथ बोले!",
        "बस एक click करो और real emotion के साथ dubbing तैयार हो जाएगी।",
        "चलो अब इसका live demo देखते हैं और results check करते हैं!",
    ],
    "bn-IN": [
        "নমস্কার বন্ধুরা! আজ আমরা দারুণ একটা জিনিস বানাতে চলেছি।",
        "একবার ভাবুন তো, আপনার ভিডিও প্রতিটি ভাষায় একই এনার্জিতে কথা বলছে!",
        "মাত্র একটা ক্লিকেই রিয়েল ইমোশনসহ ডাবিং তৈরি হয়ে যাবে।",
        "চলুন এবার লাইভ ডেমো দেখি আর রেজাল্ট চেক করি!",
    ],
    "ta-IN": [
        "வணக்கம் நண்பர்களே! இன்னைக்கு ஒரு சூப்பரான விஷயம் பண்ணப் போறோம்.",
        "உங்க வீடியோ எல்லா மொழியிலும் அதே energy-யோட பேசினா எப்படி இருக்கும்?",
        "ஒரே click-ல real emotion-ஓட dubbing ready ஆயிடும்!",
        "வாங்க இப்போ live demo பார்த்து results check பண்ணலாம்!",
    ],
    "te-IN": [
        "నమస్కారం ఫ్రెండ్స్! ఈరోజు మనం ఒక అద్భుతమైన ప్రాజెక్ట్ చేయబోతున్నాం.",
        "మీ వీడియో ప్రతి భాషలో అదే ఎనర్జీతో మాట్లాడితే ఎలా ఉంటుందో ఆలోచించండి!",
        "ఒకే క్లిక్‌తో రియల్ ఎమోషన్‌తో డబ్బింగ్ రెడీ అయిపోతుంది.",
        "రండి ఇప్పుడు లైవ్ డెమో చూసి రిజల్ట్స్ చెక్ చేద్దాం!",
    ],
    "mr-IN": [
        "नमस्कार मित्रांनो! आज आपण एक भन्नाट गोष्ट बनवणार आहोत.",
        "विचार करा, तुमचा व्हिडिओ प्रत्येक भाषेत त्याच energy मध्ये बोलला तर!",
        "फक्त एका click मध्ये real emotion सह dubbing तयार होईल.",
        "चला आता याचा live demo पाहूया आणि results चेक करूया!",
    ],
    "en-IN": [
        "Hey everyone! Today we are building something genuinely exciting.",
        "Imagine your video speaking every language with the exact same energy!",
        "With one click, emotion-matched dubbing is ready to preview.",
        "Let's jump straight into the live demo and check the results!",
    ],
    "gu-IN": [
        "નમસ્તે મિત્રો! આજે આપણે એક અદ્ભુત પ્રોજેક્ટ બનાવવા જઈ રહ્યા છીએ.",
        "વિચારો, જો તમારો વિડિયો દરેક ભાષામાં એ જ energy સાથે બોલે તો!",
        "બસ એક click કરો અને real emotion સાથે dubbing તૈયાર થઈ જશે.",
        "ચાલો હવે આનો live demo જોઈએ અને results check કરીએ!",
    ],
    "kn-IN": [
        "ನಮಸ್ಕಾರ ಸ್ನೇಹಿತರೆ! ಇಂದು ನಾವು ಒಂದು ಅದ್ಭುತವಾದ ವಿಷಯ ಮಾಡಲಿದ್ದೇವೆ.",
        "ನಿಮ್ಮ ವಿಡಿಯೋ ಪ್ರತಿಯೊಂದು ಭಾಷೆಯಲ್ಲೂ ಅದೇ energy ಯಲ್ಲಿ ಮಾತನಾಡಿದರೆ ಹೇಗಿರುತ್ತದೆ?",
        "ಒಂದೇ ಒಂದು click ನಲ್ಲಿ real emotion ಇರುವ dubbing ಸಿದ್ಧವಾಗುತ್ತದೆ.",
        "ಬನ್ನಿ ಈಗ ಇದರ live demo ನೋಡೋಣ ಮತ್ತು results check ಮಾಡೋಣ!",
    ],
    "ml-IN": [
        "നമസ്കാരം കൂട്ടുകാരെ! ഇന്ന് നമ്മൾ ഒരു അടിപൊളി കാര്യമാണ് ചെയ്യാൻ പോകുന്നത്.",
        "നിങ്ങളുടെ വീഡിയോ എല്ലാ ഭാഷയിലും അതേ energy യോടെ സംസാരിച്ചാൽ എങ്ങനെയുണ്ടാകും?",
        "ഒരു click ചെയ്താൽ real emotion ഉള്ള dubbing ഉടൻ തയ്യാറാകും.",
        "വരൂ, നമുക്ക് ഇപ്പോൾ ഇതിന്റെ live demo കണ്ട് results check ചെയ്യാം!",
    ],
    "pa-IN": [
        "ਸਤਿ ਸ੍ਰੀ ਅਕਾਲ ਦੋਸਤੋ! ਅੱਜ ਅਸੀਂ ਇੱਕ ਕਮਾਲ ਦੀ ਚੀਜ਼ ਬਣਾਉਣ ਜਾ ਰਹੇ ਹਾਂ।",
        "ਜ਼ਰਾ ਸੋਚੋ, ਜੇ ਤੁਹਾਡਾ ਵੀਡੀਓ ਹਰ ਭਾਸ਼ਾ ਵਿੱਚ ਉਸੇ energy ਨਾਲ ਬੋਲੇ!",
        "ਬੱਸ ਇੱਕ click ਕਰੋ ਤੇ real emotion ਨਾਲ dubbing ਤਿਆਰ ਹੋ ਜਾਵੇਗੀ।",
        "ਚਲੋ ਹੁਣ ਇਸ ਦਾ live demo ਦੇਖੀਏ ਤੇ results check ਕਰੀਏ!",
    ],
    "od-IN": [
        "ନମସ୍କାର ବନ୍ଧୁମାନେ! ଆଜି ଆମେ ଏକ ବଢ଼ିଆ ଜିନିଷ ତିଆରି କରିବାକୁ ଯାଉଛୁ।",
        "ଭାବନ୍ତୁ ତ, ଆପଣଙ୍କ ଭିଡିଓ ପ୍ରତ୍ୟେକ ଭାଷାରେ ସମାନ energy ରେ କହିଲେ କେମିତି ହେବ?",
        "ମାତ୍ର ଗୋଟିଏ click ରେ real emotion ସହିତ dubbing ପ୍ରସ୍ତୁତ ହୋଇଯିବ।",
        "ଚାଲନ୍ତୁ ଏବେ ଏହାର live demo ଦେଖିବା ଓ results check କରିବା!",
    ],
}


def mock_transcribe_words(
    duration_ms: int,
    language_code: str = "en-IN",
    *,
    with_diarization: bool = False,
    num_speakers: Optional[int] = None,
) -> Dict[str, Any]:
    """Generate realistic timestamped mock transcript for any video duration.

    When `with_diarization=True` and `num_speakers > 1`, emits deterministic alternating
    `speaker_0`..`speaker_{N-1}` entries inside `diarized_transcript.entries` plus
    per-word `source_speaker_label` so multi-speaker flows can be tested at 0 credits.
    """
    sentences = [
        "Hey everyone, welcome back to the studio today!",
        "Imagine your video speaking every Indian language with real emotion.",
        "Wait, how did it capture that exact pause and excitement?",
        "Let us run the demo right now and hear the difference!",
    ]
    total_ms = max(2000, duration_ms)
    requested_speakers = max(1, min(4, int(num_speakers or 1)))
    if with_diarization and requested_speakers > 1:
        n_segs = max(requested_speakers, min(len(sentences), max(2, round(total_ms / 4000))))
    else:
        n_segs = max(1, min(len(sentences), max(2, round(total_ms / 4000))))
    chosen = sentences[:n_segs]
    slot_ms = total_ms / n_segs

    words: List[Dict[str, Any]] = []
    full_text_parts: List[str] = []
    diarized_entries: List[Dict[str, Any]] = []
    for i, sent in enumerate(chosen):
        seg_start = (i * slot_ms + 150) / 1000.0
        seg_end = ((i + 1) * slot_ms - 350) / 1000.0
        if seg_end <= seg_start + 0.3:
            seg_end = seg_start + 0.6
        spk_label = f"speaker_{i % requested_speakers}" if (with_diarization and requested_speakers > 1) else None
        tokens = sent.split()
        w_step = (seg_end - seg_start) / max(1, len(tokens))
        for j, tok in enumerate(tokens):
            ws = seg_start + j * w_step
            we = ws + w_step * 0.9
            w_obj: Dict[str, Any] = {"text": tok, "start": round(ws, 3), "end": round(we, 3)}
            if spk_label:
                w_obj["source_speaker_label"] = spk_label
            words.append(w_obj)
        if spk_label:
            diarized_entries.append(
                {
                    "transcript": sent,
                    "start_time_seconds": round(seg_start, 3),
                    "end_time_seconds": round(seg_end, 3),
                    "speaker_id": spk_label,
                }
            )
        full_text_parts.append(sent)

    out: Dict[str, Any] = {
        "request_id": f"mock-stt-{hashlib.md5(f'{total_ms}:{requested_speakers}:{with_diarization}'.encode()).hexdigest()[:8]}",
        "transcript": " ".join(full_text_parts),
        "language_code": language_code if language_code != "unknown" else "en-IN",
        "language_probability": 0.98,
        "words": words,
    }
    if diarized_entries:
        out["diarized_transcript"] = {"entries": diarized_entries}
    return out


def mock_localize_segments(
    segments: List[Dict[str, Any]],
    target_language: str,
    localization_style: str,
    default_speaker_id: str,
) -> Dict[str, Any]:
    """Generate mock Sarvam-105B batched duration-aware JSON localization."""
    templates = MOCK_LOCALIZATIONS.get(target_language, MOCK_LOCALIZATIONS["hi-IN"])
    speaker = default_speaker_id or DEFAULT_SPEAKER_BY_LANG.get(target_language, "rehan_hi_social")
    localized: List[Dict[str, Any]] = []

    for i, seg in enumerate(segments):
        prosody = seg.get("prosody") or {}
        suggested_emotion = prosody.get("suggested_emotion_tag")
        if suggested_emotion not in PRO_EMOTION_TAGS:
            suggested_emotion = "happy" if i == 0 else ("confused" if "?" in seg.get("source_text", "") else None)

        sound_tags: List[str] = []
        if i == 0:
            sound_tags = ["LAUGH"]
        elif prosody.get("suggested_sound_tags"):
            sound_tags = [t for t in prosody["suggested_sound_tags"] if t in PRO_SOUND_TAGS][:1]

        pace = 1.08 if prosody.get("pace_level") == "fast_urgent" else (0.94 if prosody.get("pace_level") == "slow_deliberate" else 1.0)
        dub_text = templates[i % len(templates)]
        if localization_style == "formal_explainer":
            dub_text = dub_text.replace("!", ".")

        seg_spk = str(seg.get("speaker_id") or speaker)
        localized.append(
            {
                "id": seg["id"],
                "dub_text": dub_text,
                "emotion_label": suggested_emotion or "neutral",
                "speaker_id": seg_spk,
                "pro_params": {
                    "emotion_tag": suggested_emotion,
                    "sound_tags": sound_tags,
                    "pace": pace,
                    "pitch": 0.05 if suggested_emotion == "happy" else 0.0,
                    "loudness": 1.1 if prosody.get("energy_level") == "energetic_loud" else 1.0,
                    "speech_sample_rate": 22050,
                    "output_audio_codec": "wav",
                    "dict_id": None,
                },
            }
        )

    return {
        "request_id": f"mock-llm-{hashlib.md5(target_language.encode()).hexdigest()[:8]}",
        "model": "sarvam-105b",
        "segments": localized,
    }


def mock_translate_lines(
    lines: List[str],
    target_language: str,
    localization_style: str = "hinglish_creator",
) -> List[str]:
    """Deterministic zero-credit mock for Mayura / Sarvam Translate."""
    templates = MOCK_LOCALIZATIONS.get(target_language, MOCK_LOCALIZATIONS["hi-IN"])
    out: List[str] = []
    for i, _ in enumerate(lines):
        txt = templates[i % len(templates)]
        if localization_style == "formal_explainer":
            txt = txt.replace("!", ".")
        out.append(txt)
    return out


def mock_prism_decisions(
    ordinal_segments: List[Dict[str, Any]],
    model: str = "sarvam-prism",
) -> Dict[str, Any]:
    """Deterministic zero-credit mock matching POST /v2/systemone calibrated response shape."""
    answers: Dict[str, Any] = {}
    for idx, seg in enumerate(ordinal_segments):
        oid = seg.get("id") or f"seg_{idx:03d}"
        prosody = seg.get("prosody_hint") or {}
        src_txt = str(seg.get("source_text") or "")
        suggested = prosody.get("suggested_emotion_tag")
        if suggested in PRO_EMOTION_TAGS:
            chosen_emo = suggested
        elif "?" in src_txt:
            chosen_emo = "confused"
        elif "!" in src_txt or idx == 0:
            chosen_emo = "happy"
        else:
            chosen_emo = "none"

        emo_probs = {k: 0.02 for k in ("none", *PRO_EMOTION_TAGS)}
        emo_probs[chosen_emo] = 0.84
        total = sum(emo_probs.values())
        emo_probs = {k: round(v / total, 4) for k, v in emo_probs.items()}

        snd_choice = "LAUGH" if idx == 0 else "none"
        snd_probs = {k: 0.05 for k in ("none", *PRO_SOUND_TAGS)}
        snd_probs[snd_choice] = 0.80 if snd_choice != "none" else 0.80
        stotal = sum(snd_probs.values())
        snd_probs = {k: round(v / stotal, 4) for k, v in snd_probs.items()}

        intensity = 3.2 if prosody.get("energy_level") == "energetic_loud" else (
            1.4 if prosody.get("energy_level") == "quiet_intimate" else 2.5
        )
        answers[f"{oid}_emotion"] = {
            "type": "choice",
            "choice": chosen_emo,
            "confidence": round(emo_probs[chosen_emo], 4),
            "probabilities": emo_probs,
        }
        answers[f"{oid}_sound"] = {
            "type": "choice",
            "choice": snd_choice,
            "confidence": round(snd_probs[snd_choice], 4),
            "probabilities": snd_probs,
        }
        answers[f"{oid}_intensity"] = {
            "type": "score",
            "score": intensity,
            "confidence": 0.82,
            "legend": {"0": "calm", "1": "mild", "2": "normal", "3": "energetic", "4": "intense"},
            "probabilities": {"0": 0.02, "1": 0.08, "2": 0.25, "3": 0.45, "4": 0.20},
        }

    return {
        "request_id": f"mock-prism-{len(ordinal_segments)}",
        "model": model,
        "answers": answers,
        "usage": {"input_tokens": 120 * max(1, len(ordinal_segments)), "output_tokens": 0},
    }


def mock_synthesize_wav(
    *,
    text: str,
    model: str,
    speaker: str,
    emotion_tag: Optional[str] = None,
    pace: float = 1.0,
    pitch: float = 0.0,
    loudness: float = 1.0,
    sample_rate: int = 22050,
    target_duration_ms: Optional[int] = None,
) -> bytes:
    """
    Generate a clean, speech-cadence synthetic WAV (0 credits) whose pitch/energy/pace
    reflect the requested emotion tag so A/B listening and DSP QA work realistically.
    """
    is_pro = "pro" in model
    seed_int = int(hashlib.md5(f"{model}:{speaker}:{text}".encode("utf-8")).hexdigest()[:8], 16)
    base_freq = 165.0 + (seed_int % 90)
    if not is_pro:
        base_freq *= 0.92
    base_freq *= 1.0 + pitch * 0.35

    emotion_freq_mult = {
        "happy": 1.18,
        "shout": 1.32,
        "angry": 1.12,
        "fear": 1.24,
        "sad": 0.84,
        "whisper": 0.90,
        "confused": 1.08,
        "lust": 0.88,
    }
    if is_pro and emotion_tag in emotion_freq_mult:
        base_freq *= emotion_freq_mult[emotion_tag]

    clean_text = text.replace("<", " ").replace(">", " ").replace("[", " ").replace("]", " ")
    est_sec = max(0.8, min(6.5, len(clean_text.strip()) / (14.5 * max(0.5, pace))))
    if target_duration_ms and target_duration_ms > 500:
        est_sec = max(0.7, min(target_duration_ms / 1000.0 * 0.92, est_sec))

    n = int(sample_rate * est_sec)
    t = np.linspace(0.0, est_sec, n, endpoint=False, dtype=np.float32)

    # Syllable-like amplitude modulation + gentle vibrato for realistic waveform buckets
    syl_rate = 3.8 * max(0.6, pace)
    envelope = 0.55 + 0.45 * np.maximum(0.0, np.sin(2.0 * np.pi * syl_rate * t))
    fade = min(int(sample_rate * 0.04), n // 6)
    if fade > 1:
        envelope[:fade] *= np.linspace(0.0, 1.0, fade, dtype=np.float32)
        envelope[-fade:] *= np.linspace(1.0, 0.0, fade, dtype=np.float32)

    vibrato_depth = 14.0 if is_pro else 3.0
    freq_curve = base_freq + vibrato_depth * np.sin(2.0 * np.pi * 2.1 * t)
    phase = 2.0 * np.pi * np.cumsum(freq_curve) / float(sample_rate)

    amp = 0.28 * max(0.3, min(1.8, loudness))
    if is_pro and emotion_tag == "whisper":
        amp *= 0.45
    elif is_pro and emotion_tag == "shout":
        amp *= 1.3

    signal = (
        0.65 * np.sin(phase)
        + 0.25 * np.sin(2.0 * phase)
        + 0.10 * np.sin(3.0 * phase)
    ) * envelope * amp
    if is_pro and emotion_tag == "whisper":
        rng = np.random.default_rng(seed_int)
        signal = signal * 0.4 + rng.normal(0.0, 0.04, size=n).astype(np.float32) * envelope

    # Clean trailing silence padding (60ms) so abrupt_cutoff_flag is false on healthy clips
    pad_n = int(sample_rate * 0.06)
    full = np.concatenate([signal, np.zeros(pad_n, dtype=np.float32)])
    pcm = np.clip(full * 32767.0, -32767.0, 32767.0).astype(np.int16)

    buf = io.BytesIO()
    with wave.open(buf, "wb") as wf:
        wf.setnchannels(1)
        wf.setsampwidth(2)
        wf.setframerate(sample_rate)
        wf.writeframes(pcm.tobytes())
    return buf.getvalue()
