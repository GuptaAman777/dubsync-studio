"""DubSync Studio configuration, verified Sarvam constants, and FFmpeg checks."""

from __future__ import annotations

import re
import shutil
from functools import lru_cache
from pathlib import Path
from typing import Any, Dict, List, Tuple

from pydantic import Field
from pydantic_settings import BaseSettings, SettingsConfigDict


# Exact 12 tags supported by bulbul:v4-pro (English only — never invent others!)
PRO_EMOTION_TAGS: Tuple[str, ...] = (
    "happy",
    "sad",
    "angry",
    "fear",
    "confused",
    "lust",
    "whisper",
    "shout",
)

PRO_SOUND_TAGS: Tuple[str, ...] = (
    "LAUGH",
    "CRY",
    "SIGH",
    "COUGH",
)

# Exact 11 BCP-47 language codes supported by Bulbul TTS & Mayura v1 (case-sensitive; lowercase rejected by Sarvam)
SUPPORTED_LANGUAGES: Dict[str, str] = {
    "hi-IN": "Hindi",
    "en-IN": "English (India)",
    "bn-IN": "Bengali",
    "ta-IN": "Tamil",
    "te-IN": "Telugu",
    "gu-IN": "Gujarati",
    "kn-IN": "Kannada",
    "ml-IN": "Malayalam",
    "mr-IN": "Marathi",
    "pa-IN": "Punjabi",
    "od-IN": "Odia",
}

# All 23 scheduled Indian languages + Indian English (Saaras v4 STT, Sarvam-Translate v1, Content Studio source)
ALL_INDIC_LANGUAGES: Dict[str, str] = {
    **SUPPORTED_LANGUAGES,
    "as-IN": "Assamese",
    "brx-IN": "Bodo",
    "doi-IN": "Dogri",
    "ks-IN": "Kashmiri",
    "kok-IN": "Konkani",
    "mai-IN": "Maithili",
    "mni-IN": "Manipuri",
    "ne-IN": "Nepali",
    "sa-IN": "Sanskrit",
    "sat-IN": "Santali",
    "sd-IN": "Sindhi",
    "ur-IN": "Urdu",
}

# Content Studio Dubbing API supports 12 target languages (11 Bulbul + Assamese) and all 23 source languages
CONTENT_STUDIO_TARGET_LANGUAGES: Dict[str, str] = {
    **SUPPORTED_LANGUAGES,
    "as-IN": "Assamese",
}
CONTENT_STUDIO_SOURCE_LANGUAGES: Dict[str, str] = ALL_INDIC_LANGUAGES

LOCALIZATION_STYLES: Dict[str, str] = {
    "hinglish_creator": "Natural Hinglish / code-mixed creator vibe (keep English tech/brand words, Indic script for Indic words)",
    "natural_hindi": "Warm, conversational everyday spoken language in native script",
    "formal_explainer": "Crisp, clear, documentary/explainer tone suitable for tutorials and news",
    "regional_colloquial": "Authentic regional spoken idioms, natural rhythm, energetic delivery",
}

# Curated Pro-compatible + Dec 23, 2026 Flash-only regional speaker catalog.
# - Pro-compatible IDs from docs/bulbul_v4_pro.md work on both bulbul:v4-pro and bulbul:v4-flash.
# - The 39 Dec 23, 2026 voices (12 Odia, 10 Telugu, 7 Kannada, 6 Tamil, 4 Malayalam) are
#   strictly verified from docs.sarvam.ai/openapi/apis.json and marked models: ["flash"]
#   because they are bulbul:v4-flash-only (return HTTP 400 on bulbul:v4-pro).
# - Note: Odia speaker IDs use `_or_` while Sarvam TTS `language_code` is `od-IN`.
# - Genders are omitted whenever unverified in Sarvam docs/OpenAPI (never guess).
# - Dec 23, 2026 note: `pace=1.0` is now relative to each voice's natural speed.
ALL_TTS_MODELS: Tuple[str, ...] = ("bulbul:v4-pro", "bulbul:v4-flash", "bulbul:v3")
MODEL_ID_TO_KEY: Dict[str, str] = {
    "bulbul:v4-pro": "pro",
    "bulbul:v4-flash": "flash",
    "bulbul:v3": "v3",
}
DEFAULT_ENABLED_TTS_MODELS = "bulbul:v4-pro,bulbul:v4-flash,bulbul:v3"
SPEAKER_CATALOG: List[Dict[str, Any]] = [
    # Hindi (hi-IN)
    {"id": "rehan_hi_social", "label": "Rehan (Hindi Reels / Social)", "lang": "hi-IN", "use_case": "Reels & Social", "models": ["pro", "flash"], "gender": "Male"},
    {"id": "shalini_hi_social", "label": "Shalini (Hindi Social)", "lang": "hi-IN", "use_case": "Reels & Social", "models": ["pro", "flash"], "gender": "Female"},
    {"id": "ritu_hi_social_lively", "label": "Ritu Lively (Hindi Social)", "lang": "hi-IN", "use_case": "Reels & Social", "models": ["pro", "flash"], "gender": "Female"},
    {"id": "sunny_hi_reels", "label": "Sunny (Hindi Reels)", "lang": "hi-IN", "use_case": "Reels & Social", "models": ["pro", "flash"], "gender": "Male"},
    {"id": "ratan_hi_social", "label": "Ratan (Hindi Host)", "lang": "hi-IN", "use_case": "Host / Ads", "models": ["pro", "flash"], "gender": "Male"},
    {"id": "simran_hi_conversation", "label": "Simran (Hindi Conversational)", "lang": "hi-IN", "use_case": "Podcast", "models": ["pro", "flash"], "gender": "Female"},
    {"id": "mohit_hi_conversational", "label": "Mohit (Hindi Conversational)", "lang": "hi-IN", "use_case": "Podcast", "models": ["pro", "flash"], "gender": "Male"},
    {"id": "roopa_hi_conversational", "label": "Roopa (Hindi Conversational)", "lang": "hi-IN", "use_case": "Podcast", "models": ["pro", "flash"], "gender": "Female"},
    {"id": "shubh_enhi_companion", "label": "Shubh (Hinglish Companion)", "lang": "hi-IN", "use_case": "Companion", "models": ["pro", "flash"], "gender": "Male"},
    {"id": "anand_hi_documentary", "label": "Anand (Hindi Documentary)", "lang": "hi-IN", "use_case": "Documentary", "models": ["pro", "flash"], "gender": "Male"},
    {"id": "mahesh_hi_documentary", "label": "Mahesh (Hindi Documentary)", "lang": "hi-IN", "use_case": "Documentary", "models": ["pro", "flash"], "gender": "Male"},
    {"id": "simran_hi_latenight", "label": "Simran Soft (Whisper-like)", "lang": "hi-IN", "use_case": "Soft / Whisper", "models": ["pro", "flash"], "gender": "Female"},
    {"id": "ratan_hi_latenight_warm", "label": "Ratan Warm (Whisper-like)", "lang": "hi-IN", "use_case": "Soft / Whisper", "models": ["pro", "flash"], "gender": "Male"},
    {"id": "roopa_hi_narration", "label": "Roopa (Hindi Narration)", "lang": "hi-IN", "use_case": "Soft / Whisper", "models": ["pro", "flash"], "gender": "Female"},
    {"id": "mukul_hi_suspense", "label": "Mukul (Hindi Suspense)", "lang": "hi-IN", "use_case": "Suspense", "models": ["pro", "flash"], "gender": "Male"},
    {"id": "ratan_hi_sports", "label": "Ratan (Hindi Sports)", "lang": "hi-IN", "use_case": "Sports", "models": ["pro", "flash"], "gender": "Male"},
    {"id": "ishita_hi_edtech", "label": "Ishita (Hindi EdTech)", "lang": "hi-IN", "use_case": "EdTech", "models": ["pro", "flash"], "gender": "Female"},
    {"id": "shruti_hi_edtech", "label": "Shruti (Hindi EdTech)", "lang": "hi-IN", "use_case": "EdTech", "models": ["pro", "flash"], "gender": "Female"},
    {"id": "ashok_hi_news", "label": "Ashok (Hindi News Anchor)", "lang": "hi-IN", "use_case": "News & Anchor", "models": ["pro", "flash"], "gender": "Male"},
    {"id": "sanchita_hi_romantic", "label": "Sanchita (Hindi Romantic)", "lang": "hi-IN", "use_case": "Romantic Story", "models": ["pro", "flash"], "gender": "Female"},
    {"id": "ishita_hi_ads_informal", "label": "Ishita (Hindi Ads & Promos)", "lang": "hi-IN", "use_case": "Ads & Promos", "models": ["pro", "flash"], "gender": "Female"},
    {"id": "chhavi_hi_kids", "label": "Chhavi (Hindi Kids)", "lang": "hi-IN", "use_case": "Kids & Stories", "models": ["pro", "flash"], "gender": "Female"},
    # English (India) (en-IN)
    {"id": "aparna_en_companion", "label": "Aparna (English Companion)", "lang": "en-IN", "use_case": "Companion", "models": ["pro", "flash"], "gender": "Female"},
    {"id": "dev_en_conversational", "label": "Dev (English Conversational)", "lang": "en-IN", "use_case": "Podcast", "models": ["pro", "flash"], "gender": "Male"},
    {"id": "girish_en_documentary", "label": "Girish (English Documentary)", "lang": "en-IN", "use_case": "Documentary", "models": ["pro", "flash"], "gender": "Male"},
    {"id": "shubh_en_narration", "label": "Shubh (English Narration)", "lang": "en-IN", "use_case": "Documentary", "models": ["pro", "flash"], "gender": "Male"},
    {"id": "ashwin_en_sports_energetic", "label": "Ashwin (Sports Energetic)", "lang": "en-IN", "use_case": "Sports", "models": ["pro", "flash"], "gender": "Male"},
    {"id": "payal_en_edtech", "label": "Payal (English EdTech)", "lang": "en-IN", "use_case": "EdTech", "models": ["pro", "flash"], "gender": "Female"},
    {"id": "rustom_en_suspense", "label": "Rustom (English Suspense)", "lang": "en-IN", "use_case": "Suspense", "models": ["pro", "flash"], "gender": "Male"},
    {"id": "chandrika_en_stories", "label": "Chandrika (English Stories)", "lang": "en-IN", "use_case": "Soft / Whisper", "models": ["pro", "flash"], "gender": "Female"},
    {"id": "varun_en_ads", "label": "Varun (English Ads)", "lang": "en-IN", "use_case": "Ads & Promos", "models": ["pro", "flash"], "gender": "Male"},
    {"id": "nupur_en_kids", "label": "Nupur (English Kids)", "lang": "en-IN", "use_case": "Kids & Stories", "models": ["pro", "flash"], "gender": "Female"},
    # Regional Indic native Pro voices
    {"id": "bimal_bn_suspense", "label": "Bimal (Bengali Suspense)", "lang": "bn-IN", "use_case": "Suspense", "models": ["pro", "flash"], "gender": "Male"},
    {"id": "mrunal_mr_narration", "label": "Mrunal (Marathi Narration)", "lang": "mr-IN", "use_case": "Narration", "models": ["pro", "flash"], "gender": "Female"},
    {"id": "mukul_mr_stories", "label": "Mukul (Marathi Stories)", "lang": "mr-IN", "use_case": "Narration", "models": ["pro", "flash"], "gender": "Male"},
    {"id": "gokul_ta_narration", "label": "Gokul (Tamil Narration)", "lang": "ta-IN", "use_case": "Narration", "models": ["pro", "flash"], "gender": "Male"},
    {"id": "aravind_ta_suspense", "label": "Aravind (Tamil Suspense)", "lang": "ta-IN", "use_case": "Suspense", "models": ["pro", "flash"], "gender": "Male"},
    {"id": "kavitha_te_narration", "label": "Kavitha (Telugu Narration)", "lang": "te-IN", "use_case": "Narration", "models": ["pro", "flash"], "gender": "Female"},
    {"id": "tarun_te_narration", "label": "Tarun (Telugu Narration)", "lang": "te-IN", "use_case": "Narration", "models": ["pro", "flash"], "gender": "Male"},
    {"id": "suchitra_kn_narration", "label": "Suchitra (Kannada Narration)", "lang": "kn-IN", "use_case": "Narration", "models": ["pro", "flash"], "gender": "Female"},
# Gender unverified in Sarvam docs for harpreet_pa_narration — omitted intentionally (never guess)
    {"id": "harpreet_pa_narration", "label": "Harpreet (Punjabi Narration)", "lang": "pa-IN", "use_case": "Narration", "models": ["pro", "flash"]},
    # Dec 23, 2026 bulbul:v4-flash-only regional voices (39 total, verified from docs.sarvam.ai/openapi/apis.json)
    # Odia (od-IN; speaker token is _or_) — 12 voices
    {"id": "ashis_or_customer", "label": "Ashis (Odia Customer)", "lang": "od-IN", "use_case": "Customer", "models": ["flash"]},
    {"id": "barsha_or_stories", "label": "Barsha (Odia Stories)", "lang": "od-IN", "use_case": "Stories", "models": ["flash"]},
    {"id": "debasish_or_narration", "label": "Debasish (Odia Narration)", "lang": "od-IN", "use_case": "Narration", "models": ["flash"]},
    {"id": "ipsita_or_customer", "label": "Ipsita (Odia Customer)", "lang": "od-IN", "use_case": "Customer", "models": ["flash"]},
    {"id": "jyotirmayee_or_edtech", "label": "Jyotirmayee (Odia EdTech)", "lang": "od-IN", "use_case": "EdTech", "models": ["flash"]},
    {"id": "manas_or_customer", "label": "Manas (Odia Customer)", "lang": "od-IN", "use_case": "Customer", "models": ["flash"]},
    {"id": "niranjan_or_companion", "label": "Niranjan (Odia Companion)", "lang": "od-IN", "use_case": "Companion", "models": ["flash"]},
    {"id": "prasanta_or_documentary", "label": "Prasanta (Odia Documentary)", "lang": "od-IN", "use_case": "Documentary", "models": ["flash"]},
    {"id": "rashmita_or_companion", "label": "Rashmita (Odia Companion)", "lang": "od-IN", "use_case": "Companion", "models": ["flash"]},
    {"id": "snigdha_or_customer", "label": "Snigdha (Odia Customer)", "lang": "od-IN", "use_case": "Customer", "models": ["flash"]},
    {"id": "soumya_or_stories", "label": "Soumya (Odia Stories)", "lang": "od-IN", "use_case": "Stories", "models": ["flash"]},
    {"id": "subhashree_or_customer", "label": "Subhashree (Odia Customer)", "lang": "od-IN", "use_case": "Customer", "models": ["flash"]},
    # Malayalam (ml-IN) — 4 voices
    {"id": "anagha_ml_companion", "label": "Anagha (Malayalam Companion)", "lang": "ml-IN", "use_case": "Companion", "models": ["flash"]},
    {"id": "midhun_ml_companion", "label": "Midhun (Malayalam Companion)", "lang": "ml-IN", "use_case": "Companion", "models": ["flash"]},
    {"id": "nimisha_ml_companion", "label": "Nimisha (Malayalam Companion)", "lang": "ml-IN", "use_case": "Companion", "models": ["flash"]},
    {"id": "sreejith_ml_customer", "label": "Sreejith (Malayalam Customer)", "lang": "ml-IN", "use_case": "Customer", "models": ["flash"]},
    # Telugu (te-IN) — 10 voices
    {"id": "bindu_te_customer", "label": "Bindu (Telugu Customer)", "lang": "te-IN", "use_case": "Customer", "models": ["flash"]},
    {"id": "charan_te_companion", "label": "Charan (Telugu Companion)", "lang": "te-IN", "use_case": "Companion", "models": ["flash"]},
    {"id": "chiranjeevi_te_stories", "label": "Chiranjeevi (Telugu Stories)", "lang": "te-IN", "use_case": "Stories", "models": ["flash"]},
    {"id": "harika_te_stories_dramatic", "label": "Harika Dramatic (Telugu Stories)", "lang": "te-IN", "use_case": "Stories", "models": ["flash"]},
    {"id": "lavanya_te_narration", "label": "Lavanya (Telugu Narration)", "lang": "te-IN", "use_case": "Narration", "models": ["flash"]},
    {"id": "mounika_te_narration", "label": "Mounika (Telugu Narration)", "lang": "te-IN", "use_case": "Narration", "models": ["flash"]},
    {"id": "raviteja_te_narration", "label": "Raviteja (Telugu Narration)", "lang": "te-IN", "use_case": "Narration", "models": ["flash"]},
    {"id": "sravani_te_companion", "label": "Sravani (Telugu Companion)", "lang": "te-IN", "use_case": "Companion", "models": ["flash"]},
    {"id": "srinath_te_customer", "label": "Srinath (Telugu Customer)", "lang": "te-IN", "use_case": "Customer", "models": ["flash"]},
    {"id": "venkat_te_narration", "label": "Venkat (Telugu Narration)", "lang": "te-IN", "use_case": "Narration", "models": ["flash"]},
    # Kannada (kn-IN) — 7 voices
    {"id": "darshan_kn_customer", "label": "Darshan (Kannada Customer)", "lang": "kn-IN", "use_case": "Customer", "models": ["flash"]},
    {"id": "hamsa_kn_narration", "label": "Hamsa (Kannada Narration)", "lang": "kn-IN", "use_case": "Narration", "models": ["flash"]},
    {"id": "manjunath_kn_ivr", "label": "Manjunath (Kannada IVR)", "lang": "kn-IN", "use_case": "IVR", "models": ["flash"]},
    {"id": "prajwal_kn_narration", "label": "Prajwal (Kannada Narration)", "lang": "kn-IN", "use_case": "Narration", "models": ["flash"]},
    {"id": "sahana_kn_customer", "label": "Sahana (Kannada Customer)", "lang": "kn-IN", "use_case": "Customer", "models": ["flash"]},
    {"id": "spoorthi_kn_customer", "label": "Spoorthi (Kannada Customer)", "lang": "kn-IN", "use_case": "Customer", "models": ["flash"]},
    {"id": "yashas_kn_sales", "label": "Yashas (Kannada Sales)", "lang": "kn-IN", "use_case": "Sales", "models": ["flash"]},
    # Tamil (ta-IN) — 6 voices
    {"id": "arun_ta_customer", "label": "Arun (Tamil Customer)", "lang": "ta-IN", "use_case": "Customer", "models": ["flash"]},
    {"id": "ilango_ta_customer", "label": "Ilango (Tamil Customer)", "lang": "ta-IN", "use_case": "Customer", "models": ["flash"]},
    {"id": "meenakshi_ta_narration", "label": "Meenakshi (Tamil Narration)", "lang": "ta-IN", "use_case": "Narration", "models": ["flash"]},
    {"id": "nila_ta_customer", "label": "Nila (Tamil Customer)", "lang": "ta-IN", "use_case": "Customer", "models": ["flash"]},
    {"id": "senthil_ta_documentary", "label": "Senthil (Tamil Documentary)", "lang": "ta-IN", "use_case": "Documentary", "models": ["flash"]},
    {"id": "thenmozhi_ta_customer", "label": "Thenmozhi (Tamil Customer)", "lang": "ta-IN", "use_case": "Customer", "models": ["flash"]},
]

# 37 verified classic Bulbul v3 named speakers from docs.sarvam.ai (multilingual across all 11 languages)
V3_SPEAKER_IDS: Tuple[str, ...] = (
    "shubh", "aditya", "ritu", "priya", "neha", "rahul", "pooja", "rohan",
    "simran", "kavya", "amit", "dev", "ishita", "shreya", "ratan", "varun",
    "manan", "sumit", "roopa", "kabir", "aayan", "ashutosh", "advait", "anand",
    "tanya", "tarun", "sunny", "mani", "gokul", "vijay", "shruti", "suhani",
    "mohit", "kavitha", "rehan", "soham", "rupali",
)

V3_SPEAKER_GENDERS: Dict[str, str] = {
    "shubh": "Male", "aditya": "Male", "rahul": "Male", "rohan": "Male",
    "amit": "Male", "dev": "Male", "ratan": "Male", "varun": "Male",
    "manan": "Male", "sumit": "Male", "kabir": "Male", "aayan": "Male",
    "ashutosh": "Male", "advait": "Male", "anand": "Male", "tarun": "Male",
    "sunny": "Male", "mani": "Male", "gokul": "Male", "vijay": "Male",
    "mohit": "Male", "rehan": "Male", "soham": "Male",
    "ritu": "Female", "priya": "Female", "neha": "Female", "pooja": "Female",
    "simran": "Female", "kavya": "Female", "ishita": "Female", "shreya": "Female",
    "roopa": "Female", "tanya": "Female", "shruti": "Female", "suhani": "Female",
    "kavitha": "Female", "rupali": "Female",
}

V3_SPEAKER_CATALOG: List[Dict[str, Any]] = [
    {
        "id": sid,
        "label": f"{sid.capitalize()} (Classic v3{' · Default' if sid == 'shubh' else ''})",
        "lang": "multi",
        "use_case": "Classic v3 Multilingual",
        "models": ["v3"],
        "gender": V3_SPEAKER_GENDERS[sid],
    }
    for sid in V3_SPEAKER_IDS
]

ALL_SPEAKERS: List[Dict[str, Any]] = [*SPEAKER_CATALOG, *V3_SPEAKER_CATALOG]

SPEAKER_BY_ID: Dict[str, Dict[str, Any]] = {s["id"]: s for s in ALL_SPEAKERS}
PRO_SPEAKER_IDS = {s["id"] for s in SPEAKER_CATALOG if "pro" in s.get("models", [])}
FLASH_ONLY_SPEAKER_IDS = {s["id"] for s in ALL_SPEAKERS if s.get("models") == ["flash"]}
V3_ONLY_SPEAKER_IDS = {s["id"] for s in ALL_SPEAKERS if s.get("models") == ["v3"]}

# Extra verified Pro speaker IDs mentioned in docs/bulbul_v4_pro.md
EXTRA_PRO_SPEAKER_IDS = {
    "rustom_en_suspense", "aravind_ta_suspense", "varun_en_suspense",
    "shubh_hi_stories_mixed", "sanchita_hi_romantic", "ishita_enhi_companion",
    "chandrika_en_stories", "ratan_hi_latenight", "neha_en_latenight",
    "roopa_hi_narration", "sanchita_enhi_companion", "chhavi_hi_kids",
    "kunal_hi_kids", "ashok_hi_character", "ritu_hi_kids", "advait_hi_character",
    "nupur_en_kids", "girish_hi_devotional", "nachiket_hi_devotional",
    "ratan_hi_devotional", "mani_hi_devotional", "ishita_hi_devotional",
    "shubh_hi_devotional", "mahesh_hi_documentary", "ratan_hi_documentary",
    "simran_hi_narration", "shubh_en_narration", "ishita_hi_ads_informal",
    "shubh_hi_ads", "sunny_hi_ads", "ritu_hi_ads_informal",
    "sanchita_hi_ads_formal", "mukul_hi_ads", "varun_en_ads", "aryaman_hi_ads",
    "nachiket_en_ads", "ishita_hi_ads", "simran_en_ads", "chirag_hi_social",
    "vipul_hi_social", "suhani_hi_social", "ojas_en_social", "ashok_hi_news",
    "shreya_hi_news", "anand_hi_news", "simran_hi_news", "simran_hi_news_breaking",
    "ritu_hi_conversation", "sarika_hi_conversation", "deven_en_conversation",
    "ashwin_en_sports", "shubh_en_sports", "shruti_hi_edtech", "ritu_hi_edtech",
    "sanchita_hi_edtech", "shabana_en_edtech", "kalpit_en_edtech",
    "ishita_enhi_customer_expressive", "aarti_hi_customer",
    "ratan_hi_customer_expressive", "aparna_hi_customer", "ritu_hi_customer_warm",
    "neha_en_customer", "simran_en_customer", "ishita_en_customer",
    "ishita_hi_banking", "shubh_enhi_banking", "simran_enhi_banking_expressive",
    "ritu_hi_banking", "sanchita_hi_banking", "ritu_hi_insurance",
    "sanchita_en_insurance", "roopa_hi_recovery", "ratan_hi_recovery",
    "simran_hi_recovery", "shubh_en_recovery", "rohan_en_recovery",
    "dev_en_recovery", "simran_en_recovery", "tarun_hi_sales",
    "simran_hi_sales", "ritu_hi_sales", "simran_en_sales",
    "simran_hi_assistant", "sanchita_hi_assistant", "sanchita_hi_interview",
    "sanchita_hi_feedback", "roopa_hi_companion", "suman_hi_companion",
    "shalini_hi_companion", "simran_en_therapist", "shubh_en_narration_gentle",
}
ALL_KNOWN_PRO_SPEAKERS = PRO_SPEAKER_IDS | EXTRA_PRO_SPEAKER_IDS
ALL_KNOWN_SPEAKERS = ALL_KNOWN_PRO_SPEAKERS | FLASH_ONLY_SPEAKER_IDS | set(V3_SPEAKER_IDS)


def parse_enabled_tts_models(raw: str | List[str] | None) -> List[str]:
    """Parse and validate enabled TTS model IDs, keeping canonical order."""
    if isinstance(raw, list):
        items = [str(x).strip() for x in raw if str(x).strip()]
    elif isinstance(raw, str):
        items = [x.strip() for x in raw.split(",") if x.strip()]
    else:
        items = []
    valid = [m for m in ALL_TTS_MODELS if m in items]
    return valid if valid else list(ALL_TTS_MODELS)


def get_speaker_models(speaker_id: str) -> List[str]:
    """Return compatible model keys (['pro', 'flash'], ['flash'], or ['v3']) for a known speaker ID."""
    entry = SPEAKER_BY_ID.get(speaker_id)
    if entry is not None:
        return list(entry.get("models") or [])
    if speaker_id in EXTRA_PRO_SPEAKER_IDS:
        return ["pro", "flash"]
    if speaker_id in V3_ONLY_SPEAKER_IDS:
        return ["v3"]
    return []


def is_flash_only_speaker(speaker_id: str) -> bool:
    """True when a speaker is explicitly marked Flash-only (unsupported on bulbul:v4-pro)."""
    entry = SPEAKER_BY_ID.get(speaker_id)
    if entry is not None:
        models = entry.get("models") or []
        return "pro" not in models and "flash" in models
    return speaker_id in FLASH_ONLY_SPEAKER_IDS


def is_v3_only_speaker(speaker_id: str) -> bool:
    entry = SPEAKER_BY_ID.get(speaker_id)
    if entry is not None:
        return (entry.get("models") or []) == ["v3"]
    return speaker_id in V3_ONLY_SPEAKER_IDS


def validate_speaker_for_model(speaker_id: str, model: str) -> None:
    """Reject known Flash-only or v3-only speaker IDs on bulbul:v4-pro before burning an API call."""
    if not speaker_id:
        raise ValueError("A speaker ID is required for Sarvam TTS.")
    m_low = (model or "").lower()
    if "pro" in m_low and is_flash_only_speaker(speaker_id):
        raise ValueError(
            f"Speaker '{speaker_id}' is Flash-only (bulbul:v4-flash) and returns HTTP 400 on {model}. "
            "Choose a PRO-compatible voice (with the PRO badge) or run A/B Baseline (bulbul:v4-flash)."
        )
    if "v4" in m_low and is_v3_only_speaker(speaker_id):
        raise ValueError(
            f"Speaker '{speaker_id}' is a classic bulbul:v3 voice and cannot be sent to {model}. "
            "Enable bulbul:v3 in Studio Settings or pick a v4 voice."
        )
    if "v3" in m_low and not is_v3_only_speaker(speaker_id) and (
        speaker_id in ALL_KNOWN_PRO_SPEAKERS or speaker_id in FLASH_ONLY_SPEAKER_IDS
    ):
        raise ValueError(
            f"Speaker '{speaker_id}' is a v4 persona and cannot be used with {model}. Pick a Classic v3 voice."
        )


def supports_emotion_tags(model: str) -> bool:
    """Only bulbul:v4-pro supports inline <emotion> and [SOUND] tags."""
    return (model or "").strip().lower() == "bulbul:v4-pro"


def resolve_tts_model_for_speaker(
    speaker_id: str,
    *,
    target: str = "beta",
    model_override: str | None = None,
    beta_model: str = "bulbul:v4-pro",
    baseline_model: str = "bulbul:v4-flash",
    enabled_models: List[str] | None = None,
) -> str:
    """Route a speaker cleanly to its compatible enabled Sarvam TTS model."""
    enabled = parse_enabled_tts_models(enabled_models) if enabled_models is not None else list(ALL_TTS_MODELS)

    if model_override:
        chosen = model_override.strip()
        if chosen not in ALL_TTS_MODELS:
            raise ValueError(f"Unsupported TTS model '{chosen}'. Allowed: {', '.join(ALL_TTS_MODELS)}.")
        if target != "baseline" and chosen not in enabled:
            raise ValueError(
                f"Model '{chosen}' is currently disabled in Studio Settings. Enable it there to use it."
            )
        if chosen == "bulbul:v3" and not is_v3_only_speaker(speaker_id) and (
            speaker_id in SPEAKER_BY_ID or speaker_id in EXTRA_PRO_SPEAKER_IDS
        ):
            raise ValueError(
                f"Speaker '{speaker_id}' is a v4 persona and cannot be used with bulbul:v3. Pick a Classic v3 voice."
            )
        validate_speaker_for_model(speaker_id, chosen)
        return chosen

    if target == "baseline":
        if is_v3_only_speaker(speaker_id):
            return "bulbul:v3"
        return baseline_model

    if is_v3_only_speaker(speaker_id):
        if "bulbul:v3" not in enabled:
            raise ValueError(
                f"Speaker '{speaker_id}' requires bulbul:v3 — enable bulbul:v3 in Studio Settings."
            )
        return "bulbul:v3"

    if is_flash_only_speaker(speaker_id):
        raise ValueError(
            f"Speaker '{speaker_id}' is Flash-only (bulbul:v4-flash) and returns HTTP 400 on {beta_model}. "
            "Choose a PRO-compatible voice (with the PRO badge) or run A/B Baseline (bulbul:v4-flash)."
        )

    if beta_model in enabled:
        return beta_model
    if "bulbul:v4-flash" in enabled:
        return "bulbul:v4-flash"
    raise ValueError(
        f"Speaker '{speaker_id}' needs bulbul:v4-pro or bulbul:v4-flash enabled in Studio Settings."
    )


def partition_speakers_for_language(
    target_language: str,
    *,
    speakers: List[Dict[str, Any]] | None = None,
    model: str = "pro",
) -> Dict[str, List[Dict[str, Any]]]:
    """Split catalog voices into native matches and cross-lingual options for `target_language`."""
    pool = speakers if speakers is not None else SPEAKER_CATALOG
    compatible = [s for s in pool if model in (s.get("models") or ["pro", "flash"])]
    native = [s for s in compatible if s.get("lang") == target_language]
    cross_lingual = [s for s in compatible if s.get("lang") != target_language]
    return {"native": native, "cross_lingual": cross_lingual}

DEFAULT_SPEAKER_BY_LANG: Dict[str, str] = {
    "hi-IN": "rehan_hi_social",
    "en-IN": "aparna_en_companion",
    "bn-IN": "bimal_bn_suspense",
    "mr-IN": "mrunal_mr_narration",
    "ta-IN": "gokul_ta_narration",
    "te-IN": "kavitha_te_narration",
    "kn-IN": "suchitra_kn_narration",
    "pa-IN": "harpreet_pa_narration",
    "gu-IN": "shubh_enhi_companion",
    # Keep Pro-compatible defaults when callers omit speaker_id on bulbul:v4-pro uploads;
    # native Odia/Malayalam Flash-only voices are selected automatically in the UI dropdown.
    "ml-IN": "aparna_en_companion",
    "od-IN": "shubh_enhi_companion",
}

PRO_MAX_CHARS = 500
BASELINE_MAX_CHARS = 2500
SAARAS_REST_MAX_SEC = 28.0  # Safety margin under Sarvam's 30s REST limit
DICT_ID_RE = re.compile(r"^p_[0-9a-f]{8}$")
PRO_STREAM_SAMPLE_RATES = frozenset({8000, 16000, 22050, 24000})
PRO_REST_SAMPLE_RATES = frozenset({8000, 16000, 22050, 24000, 32000, 44100, 48000})

# Verified Sarvam Translate (POST /translate) & Sarvam Prism (POST /v2/systemone) options
ALL_TRANSLATE_MODELS: Tuple[str, ...] = ("mayura:v1", "sarvam-translate:v1", "sarvam-105b")
ALL_EMOTION_ENGINES: Tuple[str, ...] = ("sarvam-prism", "local_dsp", "sarvam-105b")
MAYURA_SUPPORTED_LANGUAGES = frozenset(SUPPORTED_LANGUAGES.keys())  # 11 languages
MAYURA_MAX_CHARS = 1000
SARVAM_TRANSLATE_MAX_CHARS = 2000


def get_speaker_gender(speaker_id: str) -> str | None:
    """Return 'Male' / 'Female' when verified in catalog, else None (never guess)."""
    entry = SPEAKER_BY_ID.get(speaker_id)
    if entry and entry.get("gender") in ("Male", "Female"):
        return str(entry["gender"])
    return None


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=".env",
        env_file_encoding="utf-8",
        extra="ignore",
    )

    dry_run: bool = Field(default=True, alias="DRY_RUN")
    public_demo_mode: bool = Field(default=False, alias="PUBLIC_DEMO_MODE")
    public_demo_shared_key: bool = Field(default=False, alias="PUBLIC_DEMO_SHARED_KEY")
    admin_cap_password: str = Field(default="", alias="ADMIN_CAP_PASSWORD")
    sarvam_api_key: str = Field(default="", alias="SARVAM_API_KEY")
    max_live_api_calls: int = Field(default=25, alias="MAX_LIVE_API_CALLS")
    # Global / per-IP spend caps for PUBLIC_DEMO_SHARED_KEY (hosted key only; BYOK bypasses both)
    ip_hosted_live_cap: int = Field(default=0, alias="IP_HOSTED_LIVE_CAP")
    ip_hosted_window_hours: float = Field(default=10.0, alias="IP_HOSTED_WINDOW_HOURS")
    global_hosted_live_cap: int = Field(default=0, alias="GLOBAL_HOSTED_LIVE_CAP")
    global_hosted_window_hours: float = Field(default=24.0, alias="GLOBAL_HOSTED_WINDOW_HOURS")

    sarvam_base_url: str = Field(default="https://api.sarvam.ai", alias="SARVAM_BASE_URL")
    sarvam_stt_model: str = Field(default="saaras:v4", alias="SARVAM_STT_MODEL")
    sarvam_translate_model: str = Field(default="sarvam-105b", alias="SARVAM_TRANSLATE_MODEL")
    sarvam_emotion_engine: str = Field(default="sarvam-prism", alias="SARVAM_EMOTION_ENGINE")
    sarvam_prism_model: str = Field(default="sarvam-prism", alias="SARVAM_PRISM_MODEL")
    sarvam_llm_model: str = Field(default="sarvam-105b", alias="SARVAM_LLM_MODEL")
    sarvam_tts_beta_model: str = Field(default="bulbul:v4-pro", alias="SARVAM_TTS_BETA_MODEL")
    sarvam_tts_baseline_model: str = Field(default="bulbul:v4-flash", alias="SARVAM_TTS_BASELINE_MODEL")
    enabled_tts_models: str = Field(default=DEFAULT_ENABLED_TTS_MODELS, alias="ENABLED_TTS_MODELS")

    @property
    def enabled_tts_models_list(self) -> List[str]:
        return parse_enabled_tts_models(self.enabled_tts_models)

    sarvam_tts_timeout_sec: float = Field(default=90.0, alias="SARVAM_TTS_TIMEOUT_SEC")
    sarvam_stt_timeout_sec: float = Field(default=60.0, alias="SARVAM_STT_TIMEOUT_SEC")
    sarvam_llm_timeout_sec: float = Field(default=90.0, alias="SARVAM_LLM_TIMEOUT_SEC")
    sarvam_translate_timeout_sec: float = Field(default=30.0, alias="SARVAM_TRANSLATE_TIMEOUT_SEC")
    sarvam_prism_timeout_sec: float = Field(default=30.0, alias="SARVAM_PRISM_TIMEOUT_SEC")
    tts_max_concurrency: int = Field(default=3, alias="TTS_MAX_CONCURRENCY")
    enable_pro_streaming: bool = Field(default=False, alias="ENABLE_PRO_STREAMING")
    # Local AI stem separation compute preference ("gpu" | "cpu"; empty = auto-detect)
    stem_device: str = Field(default="", alias="STEM_DEVICE")
    # Optional custom model weights directory (empty = ~/.cache/dubsync/audio-separator-models)
    stem_model_dir: str = Field(default="", alias="STEM_MODEL_DIR")
    # Optional extra shared-library directory for ROCm / CUDA / GPU runtime libs (e.g. /opt/rocm/lib or C:\path\to\gpu\bin)
    stem_gpu_lib_dir: str = Field(default="", alias="STEM_GPU_LIB_DIR")

    @property
    def effective_stem_device(self) -> str:
        from backend.core.stem_separator import default_stem_device

        raw = (self.stem_device or "").strip().lower()
        if raw in ("gpu", "cpu"):
            return raw
        return default_stem_device()

    @property
    def effective_stem_model_dir(self) -> Path:
        from backend.core.stem_separator import STEM_MODEL_DIR

        raw = (self.stem_model_dir or "").strip()
        return Path(raw).expanduser() if raw else STEM_MODEL_DIR

    # Upload & ephemeral-disk safety caps (Railway PUBLIC_DEMO_MODE only by default; 0 = unlimited locally)
    max_upload_mb: int = Field(default=0, alias="MAX_UPLOAD_MB")
    max_video_duration_sec: int = Field(default=0, alias="MAX_VIDEO_DURATION_SEC")
    session_ttl_hours: int = Field(default=0, alias="SESSION_TTL_HOURS")
    session_end_grace_sec: int = Field(default=30, alias="SESSION_END_GRACE_SEC")

    data_dir: str = Field(default="data", alias="DATA_DIR")

    @property
    def effective_max_upload_mb(self) -> int:
        if self.max_upload_mb > 0:
            return self.max_upload_mb
        return 50 if self.public_demo_mode else 0

    @property
    def effective_max_duration_sec(self) -> int:
        if self.max_video_duration_sec > 0:
            return self.max_video_duration_sec
        return 60 if self.public_demo_mode else 0

    @property
    def has_shared_demo_key(self) -> bool:
        return bool(
            self.public_demo_mode
            and self.public_demo_shared_key
            and self.sarvam_api_key
            and "your_sarvam" not in self.sarvam_api_key
        )

    @property
    def effective_ip_hosted_live_cap(self) -> int:
        if not self.has_shared_demo_key:
            return 0
        if self.ip_hosted_live_cap > 0:
            return self.ip_hosted_live_cap
        return max(0, int(self.max_live_api_calls or 25))

    @property
    def effective_ip_hosted_window_sec(self) -> float:
        hours = self.ip_hosted_window_hours if self.ip_hosted_window_hours > 0 else 10.0
        return float(hours) * 3600.0

    @property
    def effective_global_hosted_live_cap(self) -> int:
        if not self.has_shared_demo_key:
            return 0
        if self.global_hosted_live_cap > 0:
            return self.global_hosted_live_cap
        return max(int(self.max_live_api_calls or 25) * 5, 500)

    @property
    def effective_global_hosted_window_sec(self) -> float:
        hours = self.global_hosted_window_hours if self.global_hosted_window_hours > 0 else 24.0
        return float(hours) * 3600.0

    @property
    def effective_session_ttl_hours(self) -> int:
        if self.session_ttl_hours > 0:
            return self.session_ttl_hours
        return 1 if self.public_demo_mode else 0

    @property
    def project_root(self) -> Path:
        return Path(__file__).resolve().parent.parent

    @property
    def data_path(self) -> Path:
        p = Path(self.data_dir)
        return p if p.is_absolute() else self.project_root / p

    @property
    def db_path(self) -> Path:
        return self.data_path / "dubsync.db"

    @property
    def uploads_dir(self) -> Path:
        return self.data_path / "uploads"

    @property
    def cache_audio_dir(self) -> Path:
        return self.data_path / "cache" / "audio"

    @property
    def exports_dir(self) -> Path:
        return self.data_path / "exports"

    @property
    def feedback_path(self) -> Path:
        return self.project_root / "FEEDBACK.md"

    def ensure_dirs(self) -> None:
        for d in (self.data_path, self.uploads_dir, self.cache_audio_dir, self.exports_dir):
            d.mkdir(parents=True, exist_ok=True)


def check_ffmpeg_binaries() -> Dict[str, str]:
    """Verify ffmpeg and ffprobe are available on PATH."""
    ffmpeg = shutil.which("ffmpeg")
    ffprobe = shutil.which("ffprobe")
    if not ffmpeg or not ffprobe:
        missing = []
        if not ffmpeg:
            missing.append("ffmpeg")
        if not ffprobe:
            missing.append("ffprobe")
        raise RuntimeError(
            f"Missing required system binaries on PATH: {', '.join(missing)}. "
            "Install FFmpeg before running DubSync Studio."
        )
    return {"ffmpeg": ffmpeg, "ffprobe": ffprobe}


def sanitize_secret(text: str, secret: str) -> str:
    """Ensure SARVAM_API_KEY never appears in logs, exports, or cURL repros."""
    if not text:
        return text
    out = text
    if secret and len(secret) > 4:
        out = out.replace(secret, "$SARVAM_API_KEY")
    return out


@lru_cache(maxsize=1)
def get_settings() -> Settings:
    settings = Settings()
    if settings.public_demo_mode and not settings.has_shared_demo_key:
        settings.dry_run = True
    settings.ensure_dirs()
    return settings
