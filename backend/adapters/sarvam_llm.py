"""Sarvam-105B batched duration-aware cultural localizer & bulbul:v4-pro emotion director."""

from __future__ import annotations

import json
import logging
import re
from typing import Any, Dict, List, Optional

from backend.adapters.base import post_json_raw
from backend.adapters.mock_provider import mock_localize_segments
from backend.adapters.sarvam_tts import strip_pro_tags
from backend.config import (
    ALL_INDIC_LANGUAGES,
    ALL_KNOWN_SPEAKERS,
    LOCALIZATION_STYLES,
    PRO_EMOTION_TAGS,
    PRO_SOUND_TAGS,
    Settings,
    get_settings,
    sanitize_secret,
    supports_emotion_tags,
)
from backend.core.cache import RequestCache, compute_cache_key

logger = logging.getLogger("dubsync.llm")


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


_NEXT_KEY_RE = re.compile(r'\s*"[A-Za-z_][A-Za-z0-9_]*"\s*:')


def _repair_llm_json(text: str) -> str:
    """
    Repair common single-line / Indic LLM JSON glitches without external deps:
    - Unescaped straight double quotes inside string values (`"वह बोला "अरे" चलो"`)
    - Literal unescaped newlines/tabs/carriage returns inside string literals
    - Missing commas between object properties (`"a": "x" "b": "y"`) or objects (`}{`)
    - Trailing commas before `}` or `]`
    """
    out: List[str] = []
    n = len(text)
    i = 0
    in_string = False
    is_key = False
    escaped = False
    # Track enclosing container ('{' or '[') and last structural token
    containers: List[str] = []
    last_tok = ""

    while i < n:
        ch = text[i]
        if in_string:
            if escaped:
                out.append(ch)
                escaped = False
            elif ch == "\\":
                out.append(ch)
                escaped = True
            elif ch == "\n":
                out.append("\\n")
            elif ch == "\r":
                out.append("\\r")
            elif ch == "\t":
                out.append("\\t")
            elif ch == '"':
                j = i + 1
                while j < n and text[j] in " \t\r\n":
                    j += 1
                nxt = text[j] if j < n else ""
                if is_key:
                    if nxt == ":":
                        in_string = False
                        out.append('"')
                        last_tok = "STR"
                    else:
                        out.append('\\"')
                else:
                    if nxt in (",", "}", "]", ""):
                        in_string = False
                        out.append('"')
                        last_tok = "STR"
                    elif (
                        nxt == '"'
                        and containers
                        and containers[-1] == "{"
                        and _NEXT_KEY_RE.match(text[i + 1 : min(n, i + 80)])
                    ):
                        # Closing quote of a value where the LLM forgot the comma before the next key
                        in_string = False
                        out.append('",')
                        last_tok = ","
                    else:
                        # Unescaped quote inside text content
                        out.append('\\"')
            else:
                out.append(ch)
        else:
            if ch == '"':
                in_string = True
                is_key = bool(containers and containers[-1] == "{" and last_tok in ("{", ","))
                if last_tok in ("}", "]", "STR") and containers:
                    out.append(",")
                out.append('"')
            elif ch == "{":
                if last_tok in ("}", "]", "STR") and containers and containers[-1] == "[":
                    out.append(",")
                containers.append("{")
                out.append("{")
                last_tok = "{"
            elif ch == "[":
                if last_tok in ("}", "]", "STR") and containers and containers[-1] == "[":
                    out.append(",")
                containers.append("[")
                out.append("[")
                last_tok = "["
            elif ch == "}":
                if containers and containers[-1] == "{":
                    containers.pop()
                out.append("}")
                last_tok = "}"
            elif ch == "]":
                if containers and containers[-1] == "[":
                    containers.pop()
                out.append("]")
                last_tok = "]"
            elif ch in (",", ":"):
                out.append(ch)
                last_tok = ch
            else:
                out.append(ch)
                if ch not in " \t\r\n":
                    last_tok = "LIT"
        i += 1

    repaired = "".join(out)
    # Remove trailing commas before closing brackets/braces
    repaired = re.sub(r",\s*([}\]])", r"\1", repaired)
    return repaired


def _salvage_segment_objects(text: str) -> List[Dict[str, Any]]:
    """Last-resort recovery for truncated LLM JSON: pull complete segment objects."""
    decoder = json.JSONDecoder(strict=False)
    salvaged: List[Dict[str, Any]] = []
    pos = 0
    while True:
        idx = text.find("{", pos)
        if idx == -1:
            break
        try:
            obj, end_idx = decoder.raw_decode(text, idx)
        except json.JSONDecodeError:
            pos = idx + 1
            continue
        if isinstance(obj, dict) and "dub_text" in obj and "id" in obj:
            salvaged.append(obj)
            pos = end_idx
        else:
            pos = idx + 1
    return salvaged


def _extract_json_object(raw_text: Optional[str]) -> Dict[str, Any]:
    """Robustly parse JSON from LLM content (fences, unescaped quotes, missing commas, truncation)."""
    if not raw_text or not isinstance(raw_text, str) or not raw_text.strip():
        raise ValueError("Sarvam LLM returned empty content; cannot parse localization JSON.")
    cleaned = raw_text.strip()
    fence = re.search(r"```(?:json)?\s*([\s\S]*?)```", cleaned)
    if fence:
        cleaned = fence.group(1).strip()

    # 1. Happy path: strict JSON
    try:
        parsed = json.loads(cleaned)
        return parsed if isinstance(parsed, dict) else {"segments": parsed}
    except json.JSONDecodeError as orig_err:
        # 2. Slice outermost {...}
        start = cleaned.find("{")
        end = cleaned.rfind("}")
        candidate = cleaned[start : end + 1] if (start != -1 and end != -1 and end > start) else cleaned

        for attempt_text in (candidate, _repair_llm_json(candidate)):
            try:
                parsed = json.loads(attempt_text, strict=False)
                if attempt_text is not candidate:
                    logger.warning("Repaired malformed LLM JSON (%s).", orig_err)
                return parsed if isinstance(parsed, dict) else {"segments": parsed}
            except json.JSONDecodeError:
                continue

        # 3. Last-resort salvage of complete segment dicts from truncated/broken output
        repaired_text = _repair_llm_json(candidate)
        salvaged = _salvage_segment_objects(candidate) or _salvage_segment_objects(repaired_text)
        if salvaged:
            logger.warning(
                "Salvaged %d complete segment objects from broken LLM JSON (%s).",
                len(salvaged),
                orig_err,
            )
            return {"segments": salvaged}

        # Include a concise sanitized snippet around the failure position for debugging
        pos = getattr(orig_err, "pos", 0) or 0
        lo = max(0, pos - 60)
        hi = min(len(candidate), pos + 60)
        snippet = candidate[lo:hi].replace("\n", "\\n")
        logger.error("Unrecoverable LLM JSON (%s) around char %d: ...%s...", orig_err, pos, snippet)
        raise orig_err


def _safe_float(val: Any, default: float) -> float:
    if val is None or val == "":
        return default
    try:
        return float(val)
    except (TypeError, ValueError):
        return default


def _sanitize_pro_params(raw: Dict[str, Any]) -> Dict[str, Any]:
    if not isinstance(raw, dict):
        raw = {}
    emotion = raw.get("emotion_tag")
    if emotion not in PRO_EMOTION_TAGS:
        emotion = None
    raw_sounds = raw.get("sound_tags")
    if isinstance(raw_sounds, str):
        raw_sounds = [raw_sounds]
    elif not isinstance(raw_sounds, list):
        raw_sounds = []
    sounds = [s for s in raw_sounds if isinstance(s, str) and s in PRO_SOUND_TAGS][:2]
    pace = _safe_float(raw.get("pace"), 1.0)
    pitch = _safe_float(raw.get("pitch"), 0.0)
    loudness = _safe_float(raw.get("loudness"), 1.0)
    sr_raw = raw.get("speech_sample_rate")
    try:
        sr = int(sr_raw) if sr_raw else 22050
    except (TypeError, ValueError):
        sr = 22050
    return {
        "emotion_tag": emotion,
        "sound_tags": sounds,
        "pace": round(max(0.5, min(2.0, pace)), 2),
        "pitch": round(max(-0.5, min(0.5, pitch)), 2),
        "loudness": round(max(0.1, min(2.5, loudness)), 2),
        "speech_sample_rate": sr,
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
        lang_name = ALL_INDIC_LANGUAGES.get(target_language, target_language)
        src_name = (
            ALL_INDIC_LANGUAGES.get(source_language, source_language)
            if source_language and source_language != "unknown"
            else "the detected source language"
        )
        is_english_target = target_language == "en-IN"
        if localization_style == "hinglish_creator":
            if is_english_target:
                style_desc = "Natural, punchy spoken Indian-English creator vibe (100% English words in Latin script)"
            elif target_language == "hi-IN":
                style_desc = LOCALIZATION_STYLES["hinglish_creator"]
            else:
                style_desc = (
                    f"Natural {lang_name} + English code-mixed creator vibe "
                    f"(keep English tech/brand words, {lang_name} script for {lang_name} words — do not mix in Hindi)"
                )
        else:
            style_desc = LOCALIZATION_STYLES.get(localization_style, localization_style)

        payload_segs = []
        for idx, s in enumerate(segments):
            dur_ms = max(400, int(s["end_ms"]) - int(s["start_ms"]))
            dur_sec = dur_ms / 1000.0
            max_words = max(2, int(round(dur_sec * (2.1 if is_english_target else 1.85))))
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
            "0. FULL-SCRIPT MEANING CHECK: Read `full_source_script` first so you understand the entire video's flow and idioms. "
            "Treat each segment's `translated_draft` (from Mayura / Sarvam Translate) ONLY as a starting reference — "
            "if it is literal, awkward, mis-translated (e.g. an idiom, number increment, or slang word translated literally), "
            f"or breaks grammar across sentences, FIX it accurately into natural spoken {lang_name} that flows smoothly into the next line.\n"
            if translated_drafts
            else f"0. FULL-SCRIPT FLOW: Read `full_source_script` first so every segment reads accurately and flows naturally into the next line in spoken {lang_name}.\n"
        )
        full_source_script = " ".join(str(s.get("source_text") or "").strip() for s in segments).strip()
        system_prompt = (
            f"You are DubSync Studio's translation, localization, and voice-direction engine for Sarvam {tts_model} TTS.\n"
            f"Source language: {src_name}.\n"
            f"Target language: {lang_name} ({target_language}).\n"
            f"Localization style: {style_desc}.\n"
            "STRICT RULES:\n"
            f"{draft_rule}"
            f"{script_rules}"
            "3. TIMING BUDGET: Aim to fit each segment naturally inside `duration_ms` (around `max_words` words, and ALWAYS < 450 characters). "
            "Prefer tight, punchy spoken phrasing over literal word-for-word translation — but NEVER break meaning, idioms, or grammar just to hit `max_words`.\n"
            f"{tag_rules}"
            "8. Allowed numeric ranges in `pro_params`: `pace` [0.5, 2.0], `pitch` [-0.5, 0.5], `loudness` [0.1, 2.5].\n"
            "9. Never invent other tags (no SSML, no [YAWN], no (whispering)).\n"
            f"10. Use speaker_id `{default_speaker_id}`.\n"
            "Return STRICT VALID RFC 8259 JSON ONLY (escape any double quote inside strings as \\\", never omit commas between fields/objects) with schema:\n"
            '{"segments": [{"id": "seg_000", "dub_text": "...", "emotion_label": "...", '
            f'"speaker_id": "{default_speaker_id}", '
            '"pro_params": {"emotion_tag": null, "sound_tags": [], "pace": 1.0, "pitch": 0.0, "loudness": 1.0}}]}'
        )

        return [
            {"role": "system", "content": system_prompt},
            {
                "role": "user",
                "content": json.dumps(
                    {"full_source_script": full_source_script, "segments": payload_segs},
                    ensure_ascii=False,
                ),
            },
        ]

    @staticmethod
    def _remap_to_caller_ids(
        body: Dict[str, Any], segments: List[Dict[str, Any]]
    ) -> Dict[str, Any]:
        ord_to_id = {f"seg_{idx:03d}": str(s["id"]) for idx, s in enumerate(segments)}
        remapped = []
        raw_items = body.get("segments")
        if not isinstance(raw_items, list):
            raw_items = []
        for idx, item in enumerate(raw_items):
            if not isinstance(item, dict):
                continue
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

        try:
            raw, parsed = await self._call_llm_json(endpoint, req_payload, model)
        except (json.JSONDecodeError, ValueError) as parse_exc:
            if translated_drafts:
                logger.warning(
                    "Sarvam LLM JSON failed (%s); falling back cleanly to already-paid translated drafts.",
                    parse_exc,
                )
                return self._fallback_from_drafts(
                    segments=segments,
                    ordinal_segs=ordinal_segs,
                    translated_drafts=translated_drafts,
                    default_speaker_id=default_speaker_id,
                    model=model,
                    reason=str(parse_exc),
                )
            raise

        # Sanity guard: if LLM echoed source script / untranslated text, retry once strictly.
        src_by_ord = {f"seg_{idx:03d}": str(s.get("source_text") or "") for idx, s in enumerate(ordinal_segs)}
        parsed_segs = [x for x in (parsed.get("segments") or []) if isinstance(x, dict)]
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
            lang_name = ALL_INDIC_LANGUAGES.get(target_language, target_language)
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
            logger.warning("LLM echoed %d/%d untranslated lines for %s; retrying once.", bad_count, len(parsed_segs), target_language)
            raw, parsed = await self._call_llm_json(endpoint, retry_payload, model)

        body = raw.json()
        use_tags = supports_emotion_tags(tts_model)
        normalized_segs = []
        for idx, item in enumerate(parsed.get("segments") or []):
            if not isinstance(item, dict):
                continue
            spk = item.get("speaker_id") or default_speaker_id
            if spk not in ALL_KNOWN_SPEAKERS:
                spk = default_speaker_id
            pro_p = _sanitize_pro_params(item.get("pro_params") or {})
            if not use_tags:
                pro_p["emotion_tag"] = None
                pro_p["sound_tags"] = []
            normalized_segs.append(
                {
                    "id": item.get("id") or f"seg_{idx:03d}",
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

    def _fallback_from_drafts(
        self,
        *,
        segments: List[Dict[str, Any]],
        ordinal_segs: List[Dict[str, Any]],
        translated_drafts: Dict[str, str],
        default_speaker_id: str,
        model: str,
        reason: str,
    ) -> Dict[str, Any]:
        """Keep a paid dub run alive using verified Mayura / Sarvam Translate drafts."""
        fallback_segs = []
        for idx, s in enumerate(ordinal_segs):
            orig_id = str(s.get("_orig_id") or "")
            draft = translated_drafts.get(orig_id) or translated_drafts.get(f"seg_{idx:03d}") or s.get("source_text") or ""
            fallback_segs.append(
                {
                    "id": f"seg_{idx:03d}",
                    "dub_text": strip_pro_tags(str(draft)),
                    "emotion_label": "neutral",
                    "speaker_id": default_speaker_id,
                    "pro_params": _sanitize_pro_params({}),
                }
            )
        stored = {
            "request_id": None,
            "model": model,
            "segments": fallback_segs,
            "llm_fallback_used": True,
            "llm_fallback_reason": reason,
        }
        return {
            **self._remap_to_caller_ids(stored, segments),
            "cache_hit": False,
            "is_mock": False,
        }

    async def _call_llm_json(
        self, endpoint: str, req_payload: Dict[str, Any], model: str
    ) -> tuple[Any, Dict[str, Any]]:
        last_err: Optional[Exception] = None
        payload = req_payload
        for attempt in range(2):
            slot_id = await self.cache.reserve_live_slot(product="llm", model=model)
            try:
                raw = await post_json_raw(
                    endpoint,
                    payload,
                    api_key=self.settings.sarvam_api_key,
                    timeout_sec=self.settings.sarvam_llm_timeout_sec,
                )
            except Exception as exc:
                await self.cache.finalize_live_slot(slot_id, status="failed")
                raise RuntimeError(sanitize_secret(str(exc), self.settings.sarvam_api_key)) from exc
            try:
                body = raw.json()
            except Exception as exc:
                await self.cache.finalize_live_slot(slot_id, status="failed")
                raise RuntimeError(
                    f"Sarvam LLM ({model}) returned non-JSON HTTP {raw.status_code} response."
                ) from exc
            if raw.status_code >= 400:
                await self.cache.finalize_live_slot(slot_id, status="failed")
                raise RuntimeError(
                    f"Sarvam-105B localization failed (HTTP {raw.status_code}): {sanitize_secret(str(body), self.settings.sarvam_api_key)}"
                )
            await self.cache.finalize_live_slot(slot_id, status="ok")
            choice = (body.get("choices") or [{}])[0] or {}
            message = choice.get("message") or {}
            content = message.get("content")
            if not content or not isinstance(content, str) or not content.strip():
                finish_reason = choice.get("finish_reason")
                has_reasoning = bool(message.get("reasoning_content"))
                usage = body.get("usage")
                last_err = ValueError(
                    f"Sarvam LLM ({model}) returned empty message.content "
                    f"(finish_reason={finish_reason}, has_reasoning_content={has_reasoning}, usage={usage})."
                )
            else:
                try:
                    return raw, _extract_json_object(content)
                except (json.JSONDecodeError, ValueError) as exc:
                    last_err = exc
            if attempt == 0:
                logger.warning("LLM JSON parse failed on attempt 1 (%s); retrying once with strict JSON reminder.", last_err)
                payload = {
                    **req_payload,
                    "temperature": 0.1,
                    "messages": [
                        *req_payload["messages"],
                        {
                            "role": "user",
                            "content": (
                                "CRITICAL: Your previous reply was invalid JSON "
                                f"({last_err}). Re-send the exact JSON object as strictly valid RFC 8259 JSON ONLY. "
                                'Escape every inner quote as \\" (or use single quotes), put a comma between every field and object, '
                                "and output zero markdown or extra commentary."
                            ),
                        },
                    ],
                }
        assert last_err is not None
        raise last_err
