"""Sarvam-105B batched duration-aware cultural localizer & bulbul:v4-pro emotion director."""

from __future__ import annotations

import json
import re
from typing import Any, Dict, List, Optional

from backend.adapters.base import post_json_raw
from backend.adapters.mock_provider import mock_localize_segments
from backend.config import (
    ALL_KNOWN_PRO_SPEAKERS,
    LOCALIZATION_STYLES,
    PRO_EMOTION_TAGS,
    PRO_SOUND_TAGS,
    SUPPORTED_LANGUAGES,
    Settings,
    get_settings,
)
from backend.core.cache import RequestCache, compute_cache_key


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
    ) -> List[Dict[str, str]]:
        lang_name = SUPPORTED_LANGUAGES.get(target_language, target_language)
        style_desc = LOCALIZATION_STYLES.get(localization_style, localization_style)

        payload_segs = [
            {
                "id": f"seg_{idx:03d}",
                "duration_ms": int(s["end_ms"]) - int(s["start_ms"]),
                "source_text": s["source_text"],
                "prosody_hint": s.get("prosody") or {},
            }
            for idx, s in enumerate(segments)
        ]

        system_prompt = (
            "You are DubSync Studio's localization and voice-direction engine for Sarvam bulbul:v4-pro TTS.\n"
            f"Target language: {lang_name} ({target_language}).\n"
            f"Localization style: {style_desc}.\n"
            "STRICT RULES FROM docs/bulbul_v4_pro.md:\n"
            "1. Write each Indic language in its NATIVE script (do NOT romanize Hindi/Tamil/etc. words). Keep Indian names/places in native script.\n"
            "2. Keep technical terms, numbers, jokes, and punchlines natural for spoken delivery.\n"
            "3. Keep each segment's `dub_text` concise enough to be spoken cleanly inside its `duration_ms` (and ALWAYS < 450 characters).\n"
            "4. Do NOT embed tags directly inside `dub_text`. Instead output `emotion_tag` and `sound_tags` in `pro_params`.\n"
            f"5. Allowed `emotion_tag` values (or null): {list(PRO_EMOTION_TAGS)}.\n"
            f"6. Allowed `sound_tags` values (0 to 2 items): {list(PRO_SOUND_TAGS)}.\n"
            "7. Allowed numeric ranges in `pro_params`: `pace` [0.5, 2.0], `pitch` [-0.5, 0.5], `loudness` [0.1, 2.5].\n"
            "8. Never invent other tags (no SSML, no [YAWN], no (whispering)).\n"
            f"9. Use speaker_id `{default_speaker_id}` unless a segment clearly calls for another voice.\n"
            "Return STRICT JSON ONLY with schema:\n"
            '{"segments": [{"id": "seg_000", "dub_text": "...", "emotion_label": "...", '
            f'"speaker_id": "{default_speaker_id}", '
            '"pro_params": {"emotion_tag": "happy", "sound_tags": [], "pace": 1.0, "pitch": 0.0, "loudness": 1.0}}]}'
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
    ) -> Dict[str, Any]:
        """Single batched call to Sarvam-105B (/v2/chat/completions) for all video segments."""
        if not segments:
            return {"segments": [], "cache_hit": True, "is_mock": self.settings.dry_run}

        endpoint = f"{self.settings.sarvam_base_url.rstrip('/')}/v2/chat/completions"
        model = self.settings.sarvam_llm_model
        ordinal_segs = [
            {**s, "id": f"seg_{idx:03d}"} for idx, s in enumerate(segments)
        ]
        messages = self.build_messages(
            ordinal_segs, target_language, localization_style, default_speaker_id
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
        parsed = _extract_json_object(content)
        normalized_segs = []
        for item in parsed.get("segments") or []:
            spk = item.get("speaker_id") or default_speaker_id
            if spk not in ALL_KNOWN_PRO_SPEAKERS:
                spk = default_speaker_id
            normalized_segs.append(
                {
                    "id": item.get("id"),
                    "dub_text": str(item.get("dub_text") or "").strip(),
                    "emotion_label": str(item.get("emotion_label") or "neutral"),
                    "speaker_id": spk,
                    "pro_params": _sanitize_pro_params(item.get("pro_params") or {}),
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
