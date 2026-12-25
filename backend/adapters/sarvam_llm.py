"""Sarvam-105B batched duration-aware cultural localizer & bulbul:v4-pro emotion director."""

from __future__ import annotations

import json
import re
from typing import Any, Dict, List, Optional

from backend.adapters.base import post_json_raw
from backend.adapters.mock_provider import mock_localize_segments
from backend.adapters.sarvam_tts import strip_pro_tags
from backend.config import (
    ALL_KNOWN_SPEAKERS,
    LOCALIZATION_STYLES,
    PRO_EMOTION_TAGS,
    PRO_SOUND_TAGS,
    SUPPORTED_LANGUAGES,
    Settings,
    get_settings,
    supports_emotion_tags,
)
from backend.core.cache import RequestCache, compute_cache_key


_INDIC_SCRIPT_RE = re.compile(r"[\u0900-\u0D7F]")


def _looks_untranslated(source_text: str, dub_text: str, source_language: str, target_language: str) -> bool:
    """Detect when the LLM echoed the source language instead of translating into target_language."""
    src = (source_text or "").strip()
    dub = (dub_text or "").strip()
    if not src or not dub:
        return False
    if target_language == "en-IN":
        if _INDIC_SCRIPT_RE.search(dub):
            return True
    if source_language and source_language != "unknown" and source_language != target_language:
        # Ignore tiny numeric/brand-only lines
        if len(src) >= 6 and src.lower() == dub.lower():
            return True
    return False


def _extract_json_object(raw_text: Optional[str]) -> Dict[str, Any]:
    """Robustly parse JSON from LLM content (handles optional markdown code fences)."""
    if not raw_text or not isinstance(raw_text, str) or not raw_text.strip():
        raise ValueError("Sarvam LLM returned empty content; cannot parse localization JSON.")
    cleaned = raw_text.strip()
    fence = re.search(r"```(?:json)?\s*([\s\S]*?)```", cleaned)
    if fence:
        cleaned = fence.group(1).strip()
    try:
        parsed = json.loads(cleaned)
        return parsed if isinstance(parsed, dict) else {"segments": parsed}
    except json.JSONDecodeError:
        start = cleaned.find("{")
        end = cleaned.rfind("}")
        if start != -1 and end != -1 and end > start:
            return json.loads(cleaned[start : end + 1])
        raise


def _sanitize_pro_params(raw: Dict[str, Any]) -> Dict[str, Any]:
    emotion = raw.get("emotion_tag")
    if emotion not in PRO_EMOTION_TAGS:
        emotion = None
    sounds = [s for s in (raw.get("sound_tags") or []) if s in PRO_SOUND_TAGS][:2]
    pace = float(raw.get("pace", 1.0) or 1.0)
    pitch = float(raw.get("pitch", 0.0) or 0.0)
    loudness = float(raw.get("loudness", 1.0) or 1.0)
    return {
        "emotion_tag": emotion,
        "sound_tags": sounds,
        "pace": round(max(0.5, min(2.0, pace)), 2),
        "pitch": round(max(-0.5, min(0.5, pitch)), 2),
        "loudness": round(max(0.1, min(2.5, loudness)), 2),
        "speech_sample_rate": int(raw.get("speech_sample_rate") or 22050),
        "output_audio_codec": "wav",
        "dict_id": raw.get("dict_id") or None,
    }


class SarvamLLMAdapter:
    def __init__(self, cache: RequestCache, settings: Optional[Settings] = None) -> None:
        self.cache = cache
        self.settings = settings or get_settings()

    def build_messages(
        self,
        segments: List[Dict[str, Any]],
        target_language: str,
        localization_style: str,
        default_speaker_id: str,
        source_language: str = "unknown",
        tts_model: str = "bulbul:v4-pro",
        translated_drafts: Optional[Dict[str, str]] = None,
        skip_emotion_selection: bool = False,
    ) -> List[Dict[str, str]]:
        lang_name = SUPPORTED_LANGUAGES.get(target_language, target_language)
        src_name = (
            SUPPORTED_LANGUAGES.get(source_language, source_language)
            if source_language and source_language != "unknown"
            else "the detected source language"
        )
        is_english_target = target_language == "en-IN"
        if is_english_target and localization_style == "hinglish_creator":
            style_desc = "Natural, punchy spoken Indian-English creator vibe (100% English words in Latin script)"
        else:
            style_desc = LOCALIZATION_STYLES.get(localization_style, localization_style)

        payload_segs = []
        for idx, s in enumerate(segments):
            dur_ms = max(400, int(s["end_ms"]) - int(s["start_ms"]))
            dur_sec = dur_ms / 1000.0
            max_words = max(2, int(round(dur_sec * (2.4 if is_english_target else 2.2))))
            row_obj: Dict[str, Any] = {
                "id": f"seg_{idx:03d}",
                "duration_ms": dur_ms,
                "max_words": max_words,
                "source_text": s["source_text"],
                "prosody_hint": s.get("prosody") or {},
            }
            orig_id = str(s.get("_orig_id") or s.get("id") or "")
            draft = (translated_drafts or {}).get(orig_id) or (translated_drafts or {}).get(f"seg_{idx:03d}")
            if draft:
                row_obj["translated_draft"] = draft
            payload_segs.append(row_obj)

        if is_english_target:
            script_rules = (
                "1. MANDATORY TRANSLATION: TRANSLATE every segment's `source_text` into natural spoken English (India). "
                "NEVER copy Hindi/Tamil/Telugu/Bengali/etc. words verbatim into `dub_text`.\n"
                "2. SCRIPT RULE (STRICT): Write 100% in LATIN (A-Z) script ONLY. Transliterate Indian names, states, and places "
                "into standard English spelling (e.g., छत्तीसगढ़ -> Chhattisgarh, यूपी -> UP, महाराष्ट्र -> Maharashtra). "
                "Output ZERO Devanagari or other Indic script characters.\n"
            )
        else:
            script_rules = (
                f"1. MANDATORY TRANSLATION: TRANSLATE every segment's `source_text` into natural spoken {lang_name} ({target_language}). "
                "NEVER leave full source sentences untranslated.\n"
                f"2. SCRIPT RULE: Write {lang_name} words in {lang_name}'s NATIVE script (do NOT romanize {lang_name} words). "
                "Keep only short tech/brand acronyms or numbers (e.g., RTX 5090, GPU, CPU, RAM) natural for spoken delivery.\n"
            )

        use_tags = supports_emotion_tags(tts_model)
        if skip_emotion_selection:
            tag_rules = (
                "4. EMOTION NOTE: A separate calibrated classifier (Sarvam Prism) selects `emotion_tag` and `sound_tags`. "
                "Focus strictly on concise, natural phrasing that matches `duration_ms` and `max_words`. "
                "Set `emotion_tag` to null and `sound_tags` to [] (leave `pace`/`pitch`/`loudness` neutral).\n"
                "5. NEVER embed any `<happy>`, `<angry>`, `[LAUGH]`, `[SIGH]`, or stage directions inside `dub_text`.\n"
            )
        elif use_tags:
            tag_rules = (
                "4. EMOTION & DELIVERY: Use `prosody_hint` (energy/pace/pitch) plus sentence meaning & punctuation to pick fitting "
                "`emotion_label`, `emotion_tag`, `sound_tags`, `pace`, and `pitch`. Avoid leaving an obviously expressive, urgent, "
                "angry, sad, funny, or excited line as plain neutral/null.\n"
                "5. Do NOT embed tags directly inside `dub_text`. Instead output `emotion_tag` and `sound_tags` in `pro_params`.\n"
                f"6. Allowed `emotion_tag` values (or null): {list(PRO_EMOTION_TAGS)}.\n"
                f"7. Allowed `sound_tags` values (0 to 2 items): {list(PRO_SOUND_TAGS)}.\n"
            )
        else:
            tag_rules = (
                f"4. DELIVERY ({tts_model} does NOT support emotion/sound tags): Set `emotion_tag` to null and `sound_tags` to []. "
                "Use `prosody_hint` only to pick `emotion_label`, `pace`, `pitch`, and `loudness`.\n"
                "5. NEVER embed any `<happy>`, `<angry>`, `[LAUGH]`, `[SIGH]`, or stage directions inside `dub_text`.\n"
            )

        draft_rule = (
            "0. GROUNDED DRAFT: Each segment may include `translated_draft` from Sarvam Translate / Mayura. "
            "Keep its meaning and accurate gendered grammar, polishing ONLY for natural spoken creator style and `max_words` timing fit.\n"
            if translated_drafts
            else ""
        )
        system_prompt = (
            f"You are DubSync Studio's translation, localization, and voice-direction engine for Sarvam {tts_model} TTS.\n"
            f"Source language: {src_name}.\n"
            f"Target language: {lang_name} ({target_language}).\n"
            f"Localization style: {style_desc}.\n"
            "STRICT RULES:\n"
            f"{draft_rule}"
            f"{script_rules}"
            "3. TIMING BUDGET: Fit each segment inside `duration_ms` and stay at or under `max_words` words (and ALWAYS < 450 characters). "
            "Prefer tight, punchy spoken phrasing over literal word-for-word translation.\n"
            f"{tag_rules}"
            "8. Allowed numeric ranges in `pro_params`: `pace` [0.5, 2.0], `pitch` [-0.5, 0.5], `loudness` [0.1, 2.5].\n"
            "9. Never invent other tags (no SSML, no [YAWN], no (whispering)).\n"
            f"10. Use speaker_id `{default_speaker_id}`.\n"
            "Return STRICT JSON ONLY with schema:\n"
            '{"segments": [{"id": "seg_000", "dub_text": "...", "emotion_label": "...", '
            f'"speaker_id": "{default_speaker_id}", '
            '"pro_params": {"emotion_tag": null, "sound_tags": [], "pace": 1.0, "pitch": 0.0, "loudness": 1.0}}]}'
        )

        return [
            {"role": "system", "content": system_prompt},
            {"role": "user", "content": json.dumps({"segments": payload_segs}, ensure_ascii=False)},
        ]

    @staticmethod
    def _remap_to_caller_ids(
        body: Dict[str, Any], segments: List[Dict[str, Any]]
    ) -> Dict[str, Any]:
        ord_to_id = {f"seg_{idx:03d}": str(s["id"]) for idx, s in enumerate(segments)}
        remapped = []
        for idx, item in enumerate(body.get("segments") or []):
            raw_id = str(item.get("id") or f"seg_{idx:03d}")
            caller_id = ord_to_id.get(raw_id)
            if caller_id is None and idx < len(segments):
                caller_id = str(segments[idx]["id"])
            remapped.append({**item, "id": caller_id or raw_id})
        return {**body, "segments": remapped}

    async def localize_batch(
        self,
        segments: List[Dict[str, Any]],
        target_language: str,
        localization_style: str,
        default_speaker_id: str,
        source_language: str = "unknown",
        tts_model: str = "bulbul:v4-pro",
        translated_drafts: Optional[Dict[str, str]] = None,
        skip_emotion_selection: bool = False,
    ) -> Dict[str, Any]:
        """Single batched call to Sarvam-105B (/v2/chat/completions) for all video segments."""
        if not segments:
            return {"segments": [], "cache_hit": True, "is_mock": self.settings.dry_run}

        endpoint = f"{self.settings.sarvam_base_url.rstrip('/')}/v2/chat/completions"
        model = self.settings.sarvam_llm_model
        ordinal_segs = [
            {**s, "_orig_id": str(s["id"]), "id": f"seg_{idx:03d}"} for idx, s in enumerate(segments)
        ]
        messages = self.build_messages(
            ordinal_segs,
            target_language,
            localization_style,
            default_speaker_id,
            source_language=source_language,
            tts_model=tts_model,
            translated_drafts=translated_drafts,
            skip_emotion_selection=skip_emotion_selection,
        )
        req_payload: Dict[str, Any] = {
            "model": model,
            "messages": messages,
            "temperature": 0.3,
            "max_tokens": 8192,
        }
        # Per docs.sarvam.ai: sarvam-105b defaults to reasoning_effort="medium", which can
        # exhaust max_tokens inside reasoning_content and leave message.content=null.
        if model == "sarvam-105b":
            req_payload["reasoning_effort"] = "none"
        cache_key = compute_cache_key("llm", model, endpoint, req_payload)

        cached = await self.cache.get(cache_key)
        if cached and (self.settings.dry_run or not cached.is_mock):
            await self.cache.record_ledger(
                product="llm", model=model, cache_hit=True, is_mock=cached.is_mock
            )
            return {
                **self._remap_to_caller_ids(cached.response_body, segments),
                "cache_hit": True,
                "is_mock": cached.is_mock,
            }

        if self.settings.dry_run:
            mock_body = mock_localize_segments(
                ordinal_segs, target_language, localization_style, default_speaker_id
            )
            await self.cache.put(
                cache_key=cache_key,
                product="llm",
                model=model,
                endpoint=endpoint,
                request_json=req_payload,
                response_status=200,
                response_headers={"x-mock": "true"},
                response_body=mock_body,
                ttfa_ms=120.0,
                total_latency_ms=120.0,
                repro_curl=f"# DRY_RUN mock for {endpoint}",
                request_id=mock_body.get("request_id"),
                is_mock=True,
            )
            await self.cache.record_ledger(product="llm", model=model, cache_hit=False, is_mock=True)
            return {
                **self._remap_to_caller_ids(mock_body, segments),
                "cache_hit": False,
                "is_mock": True,
            }

        await self.cache.enforce_live_budget()
        raw, parsed = await self._call_llm_json(endpoint, req_payload, model)

        # Sanity guard: if LLM echoed source script / untranslated text, retry once strictly.
        src_by_ord = {f"seg_{idx:03d}": str(s.get("source_text") or "") for idx, s in enumerate(ordinal_segs)}
        parsed_segs = parsed.get("segments") or []
        bad_count = sum(
            1
            for idx, item in enumerate(parsed_segs)
            if _looks_untranslated(
                src_by_ord.get(str(item.get("id") or f"seg_{idx:03d}"), ""),
                str(item.get("dub_text") or ""),
                source_language,
                target_language,
            )
        )
        if parsed_segs and bad_count > 0 and bad_count >= max(1, len(parsed_segs) // 2):
            lang_name = SUPPORTED_LANGUAGES.get(target_language, target_language)
            retry_note = (
                f"CRITICAL CORRECTION: Your previous output left {bad_count}/{len(parsed_segs)} segments untranslated "
                f"in the source script. Translate EVERY `dub_text` completely into {lang_name} ({target_language})."
            )
            if target_language == "en-IN":
                retry_note += " Use 100% English (Latin A-Z script ONLY). Zero Devanagari/Indic characters."
            retry_payload = {
                **req_payload,
                "messages": [*messages, {"role": "user", "content": retry_note}],
            }
            await self.cache.enforce_live_budget()
            raw, parsed = await self._call_llm_json(endpoint, retry_payload, model)

        body = raw.json()
        use_tags = supports_emotion_tags(tts_model)
        normalized_segs = []
        for item in parsed.get("segments") or []:
            spk = item.get("speaker_id") or default_speaker_id
            if spk not in ALL_KNOWN_SPEAKERS:
                spk = default_speaker_id
            pro_p = _sanitize_pro_params(item.get("pro_params") or {})
            if not use_tags:
                pro_p["emotion_tag"] = None
                pro_p["sound_tags"] = []
            normalized_segs.append(
                {
                    "id": item.get("id"),
                    "dub_text": strip_pro_tags(str(item.get("dub_text") or "")),
                    "emotion_label": str(item.get("emotion_label") or "neutral"),
                    "speaker_id": spk,
                    "pro_params": pro_p,
                }
            )

        stored = {
            "request_id": body.get("id"),
            "model": model,
            "segments": normalized_segs,
            "extra_keys": [k for k in body.keys() if k not in ("id", "object", "created", "model", "choices", "usage")],
        }
        await self.cache.put(
            cache_key=cache_key,
            product="llm",
            model=model,
            endpoint=endpoint,
            request_json=req_payload,
            response_status=raw.status_code,
            response_headers=raw.headers,
            response_body=stored,
            ttfa_ms=raw.ttfa_ms,
            total_latency_ms=raw.total_latency_ms,
            repro_curl=raw.repro_curl,
            request_id=body.get("id"),
            is_mock=False,
        )
        return {
            **self._remap_to_caller_ids(stored, segments),
            "cache_hit": False,
            "is_mock": False,
        }

    async def _call_llm_json(
        self, endpoint: str, req_payload: Dict[str, Any], model: str
    ) -> tuple[Any, Dict[str, Any]]:
        raw = await post_json_raw(
            endpoint,
            req_payload,
            api_key=self.settings.sarvam_api_key,
            timeout_sec=self.settings.sarvam_llm_timeout_sec,
        )
        body = raw.json()
        await self.cache.record_ledger(product="llm", model=model, cache_hit=False, is_mock=False)
        if raw.status_code >= 400:
            raise RuntimeError(
                f"Sarvam-105B localization failed (HTTP {raw.status_code}): {body}"
            )
        choice = (body.get("choices") or [{}])[0] or {}
        message = choice.get("message") or {}
        content = message.get("content")
        if not content or not isinstance(content, str) or not content.strip():
            finish_reason = choice.get("finish_reason")
            has_reasoning = bool(message.get("reasoning_content"))
            usage = body.get("usage")
            raise RuntimeError(
                f"Sarvam LLM ({model}) returned empty message.content "
                f"(finish_reason={finish_reason}, has_reasoning_content={has_reasoning}, usage={usage})."
            )
        return raw, _extract_json_object(content)
