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
    get_speaker_gender,
    sanitize_secret,
    supports_emotion_tags,
)
from backend.core.cache import LiveBudgetExceededError, RequestCache, compute_cache_key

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
        full_source_script_override: Optional[str] = None,
        previous_context: Optional[List[str]] = None,
        next_context: Optional[List[str]] = None,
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
            src_words = len(str(s.get("source_text") or "").split())
            src_wps = src_words / max(0.3, dur_sec)
            # Calibrated to real Bulbul speaking rates (~2.85 w/s Indic, ~3.1 w/s English)
            # so budgets are physically achievable instead of forcing the LLM to ignore them.
            max_words = max(2, int(round(dur_sec * (3.1 if is_english_target else 2.85))))
            max_chars = max(12, int(round(dur_sec * (18.0 if is_english_target else 14.5))))
            row_obj: Dict[str, Any] = {
                "id": f"seg_{idx:03d}",
                "duration_ms": dur_ms,
                "max_words": max_words,
                "max_chars": max_chars,
                "source_text": s["source_text"],
                "prosody_hint": s.get("prosody") or {},
            }
            if s.get("source_speaker_label"):
                row_obj["source_speaker_label"] = str(s["source_speaker_label"])
            if s.get("speaker_id"):
                row_obj["speaker_id"] = str(s["speaker_id"])
            sp_gender = get_speaker_gender(str(s.get("speaker_id") or default_speaker_id))
            if sp_gender:
                row_obj["speaker_gender"] = sp_gender
            if src_wps >= 3.2:
                row_obj["fast_narrator"] = True
            # Prevent over-shortening long, continuously spoken lines into 2–3s of dead trailing air.
            if dur_sec >= 2.5 and src_words >= max(3, int(round(max_words * 0.85))):
                row_obj["min_words"] = max(2, int(round(max_words * 0.85)))
                row_obj["min_chars"] = max(12, int(round(max_chars * 0.88)))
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
                "Keep only short tech/brand acronyms or numbers (e.g., RTX 5090, GPU, CPU, RAM) natural for spoken delivery. "
                "Write emails/URLs in spoken form (e.g., `at` / `dot` or native equivalents) instead of raw `user@domain.com`, so TTS never spells them letter-by-letter.\n"
            )

        use_tags = supports_emotion_tags(tts_model)
        if skip_emotion_selection:
            tag_rules = (
                "4. EMOTION NOTE: A separate calibrated classifier (Sarvam Prism) selects TTS `emotion_tag` and `sound_tags`. "
                "Set `emotion_tag` to null and `sound_tags` to [] (leave `pace`/`pitch`/`loudness` neutral) — "
                "but STILL preserve the source line's full emotion, urgency, humor, attitude, and conversational punch inside `dub_text` itself.\n"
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

        has_boundary_ctx = bool(previous_context or next_context)
        boundary_note = (
            " Use read-only `previous_context` and `next_context` lines (when present) to keep pronouns, tone, and sentence flow seamless across chunk boundaries — NEVER output or merge them into `segments`."
            if has_boundary_ctx
            else ""
        )
        draft_ref_line = (
            f"Treat each segment's `translated_draft` (from Mayura / Sarvam Translate) ONLY as a rough starting reference — if it is literal, awkward, mis-translated, or breaks cross-line grammar, rewrite it naturally in spoken {lang_name}. "
            if translated_drafts
            else ""
        )
        draft_rule = (
            "0. FULL-SCRIPT MEANING CHECK & CONTEXT-AWARE TRANSCREATION: Read `full_source_script` first to understand the entire video's meaning, intent, tone arc, callbacks, and idioms."
            f"{boundary_note} "
            f"{draft_ref_line}"
            f"Speak the way a native {lang_name} creator actually talks aloud to an audience — adapt idioms, humor, sarcasm, hooks, and rhetorical questions by INTENDED MEANING, never word-for-word. "
            "Preserve emotional intensity and attitude (excited, skeptical, deadpan, empathetic, frustrated, playful, urgent) signaled by `prosody_hint` and punctuation (`!`, `?`, `...`); when condensing for `max_chars`, trim filler words first and NEVER flatten the hook, punchline, or emotional beat. "
            "Keep conversational connectors, contractions, honorifics/pronoun register (e.g., Hindi `आप`/`तुम`/`तू`), and recurring terms/names consistent across lines instead of stiff textbook phrasing.\n"
        )
        full_source_script = (
            full_source_script_override.strip()
            if full_source_script_override and full_source_script_override.strip()
            else " ".join(str(s.get("source_text") or "").strip() for s in segments).strip()
        )
        user_payload: Dict[str, Any] = {
            "full_source_script": full_source_script,
            "segments": payload_segs,
        }
        if previous_context:
            user_payload["previous_context"] = [c for c in previous_context if c]
        if next_context:
            user_payload["next_context"] = [c for c in next_context if c]
        has_multi_speakers = len({str(s.get("source_speaker_label") or "") for s in segments if s.get("source_speaker_label")}) > 1
        speaker_rule = (
            "10. MULTI-SPEAKER DIALOGUE & GENDER: Each segment includes `source_speaker_label`, its assigned `speaker_id`, "
            "and (when known) `speaker_gender` (`Male` / `Female`). ALWAYS match first-person Indic verb/adjective gender "
            "(e.g., Hindi `बताऊँगा` for Male vs `बताऊँगी` for Female) to that segment's `speaker_gender`, even if `translated_draft` disagrees, "
            "and echo back that segment's exact assigned `speaker_id`.\n"
            if has_multi_speakers
            else (
                "10. Use speaker_id `{}` and match first-person Indic verb/adjective gender to `speaker_gender` "
                "(when provided in the segment JSON, even if `translated_draft` disagrees).\n"
            ).format(default_speaker_id)
        )
        system_prompt = (
            f"You are DubSync Studio's translation, localization, and voice-direction engine for Sarvam {tts_model} TTS.\n"
            f"Source language: {src_name}.\n"
            f"Target language: {lang_name} ({target_language}).\n"
            f"Localization style: {style_desc}.\n"
            "STRICT RULES:\n"
            f"{draft_rule}"
            f"{script_rules}"
            "3. STRICT TIMING BUDGET (CRITICAL): Every `dub_text` MUST fit inside `duration_ms` — stay at or BELOW `max_words` words AND `max_chars` characters (and ALWAYS < 450 characters). "
            "Do NOT copy a verbose `translated_draft` word-for-word when it exceeds `max_chars`; condense filler phrases and wordy grammar while preserving the exact core facts, names, and numbers in natural spoken dubbing. "
            "When `min_words` / `min_chars` are provided, stay AT OR ABOVE them too (aim near 90–100% of `max_chars`) — never over-shorten a line or drop clauses so badly that 2–3 seconds of dead silence are left at the end. "
            "When `fast_narrator` is true, tighten ONLY enough to stay under `max_words`/`max_chars` without gutting natural spoken phrasing from `translated_draft`.\n"
            f"3b. STRICT 1:1 SEGMENT ALIGNMENT (CRITICAL): You are given EXACTLY {len(payload_segs)} input segments (`seg_000` .. `seg_{len(payload_segs) - 1:03d}`). "
            f"Return EXACTLY {len(payload_segs)} output objects with those EXACT IDs in order, with ZERO duplicate, missing, or extra IDs. "
            "Multi-sentence input segments MUST stay combined inside their single output segment ID — NEVER split one segment into two, NEVER merge two segments into one, and NEVER move clauses across segment boundaries.\n"
            f"{tag_rules}"
            "8. Allowed numeric ranges in `pro_params`: `pace` [0.5, 2.0], `pitch` [-0.5, 0.5], `loudness` [0.1, 2.5].\n"
            "9. Never invent other tags (no SSML, no [YAWN], no (whispering)).\n"
            f"{speaker_rule}"
            "Return STRICT VALID RFC 8259 JSON ONLY (escape any double quote inside strings as \\\", never omit commas between fields/objects) with schema:\n"
            '{"segments": [{"id": "seg_000", "dub_text": "...", "emotion_label": "...", '
            f'"speaker_id": "{default_speaker_id}", '
            '"pro_params": {"emotion_tag": null, "sound_tags": [], "pace": 1.0, "pitch": 0.0, "loudness": 1.0}}]}'
        )

        return [
            {"role": "system", "content": system_prompt},
            {
                "role": "user",
                "content": json.dumps(user_payload, ensure_ascii=False),
            },
        ]

    @staticmethod
    def _validate_exact_bijection(
        raw_items: Any, expected_count: int
    ) -> Optional[List[Dict[str, Any]]]:
        """Return items ordered seg_000..seg_{N-1} iff raw_items is an exact 1:1 ID bijection."""
        if not isinstance(raw_items, list) or len(raw_items) != expected_count:
            return None
        expected_ids = [f"seg_{idx:03d}" for idx in range(expected_count)]
        expected_set = set(expected_ids)
        by_id: Dict[str, Dict[str, Any]] = {}
        for item in raw_items:
            if not isinstance(item, dict):
                return None
            sid = str(item.get("id") or "")
            if sid not in expected_set or sid in by_id:
                return None
            by_id[sid] = item
        if len(by_id) != expected_count:
            return None
        return [by_id[sid] for sid in expected_ids]

    @staticmethod
    def _merge_single_segment_items(raw_items: Any) -> Optional[Dict[str, Any]]:
        """When a 1-segment call splits into multiple items, join dub_text cleanly into seg_000."""
        if not isinstance(raw_items, list):
            return None
        dict_items = [x for x in raw_items if isinstance(x, dict)]
        if not dict_items:
            return None
        parts = [strip_pro_tags(str(x.get("dub_text") or "")).strip() for x in dict_items]
        parts = [p for p in parts if p]
        if not parts:
            return None
        first = dict_items[0]
        return {
            **first,
            "id": "seg_000",
            "dub_text": " ".join(parts),
        }

    @staticmethod
    def _remap_to_caller_ids(
        body: Dict[str, Any], segments: List[Dict[str, Any]]
    ) -> Dict[str, Any]:
        ord_to_id = {f"seg_{idx:03d}": str(s["id"]) for idx, s in enumerate(segments)}
        remapped = []
        raw_items = body.get("segments")
        if not isinstance(raw_items, list):
            raw_items = []
        for item in raw_items:
            if not isinstance(item, dict):
                continue
            raw_id = str(item.get("id") or "")
            caller_id = ord_to_id.get(raw_id)
            if caller_id is None:
                continue
            remapped.append({**item, "id": caller_id})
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
        """Chunked call to Sarvam-105B (/v2/chat/completions) for video segments (12 lines/chunk)."""
        if not segments:
            return {"segments": [], "cache_hit": True, "is_mock": self.settings.dry_run}

        chunk_size = 12
        if len(segments) > chunk_size:
            full_script = " ".join(
                str(s.get("source_text") or "").strip() for s in segments
            ).strip()
            if len(full_script) > 6000:
                full_script = full_script[:6000].rsplit(" ", 1)[0]
            merged_segs: List[Dict[str, Any]] = []
            all_cache_hit = True
            any_mock = False
            last_meta: Dict[str, Any] = {}
            for start in range(0, len(segments), chunk_size):
                sub = segments[start : start + chunk_size]
                prev_ctx = [
                    str(s.get("source_text") or "").strip()
                    for s in segments[max(0, start - 2) : start]
                    if str(s.get("source_text") or "").strip()
                ]
                next_ctx = [
                    str(s.get("source_text") or "").strip()
                    for s in segments[start + chunk_size : start + chunk_size + 2]
                    if str(s.get("source_text") or "").strip()
                ]
                sub_ids = {str(s["id"]) for s in sub}
                sub_drafts = (
                    {k: v for k, v in translated_drafts.items() if k in sub_ids}
                    if translated_drafts
                    else None
                )
                part = await self._localize_single_batch(
                    sub,
                    target_language=target_language,
                    localization_style=localization_style,
                    default_speaker_id=default_speaker_id,
                    source_language=source_language,
                    tts_model=tts_model,
                    translated_drafts=sub_drafts,
                    skip_emotion_selection=skip_emotion_selection,
                    full_source_script_override=full_script,
                    previous_context=prev_ctx or None,
                    next_context=next_ctx or None,
                )
                merged_segs.extend(part.get("segments") or [])
                all_cache_hit = all_cache_hit and bool(part.get("cache_hit"))
                any_mock = any_mock or bool(part.get("is_mock"))
                last_meta = {k: v for k, v in part.items() if k not in ("segments", "cache_hit", "is_mock")}
            return {
                **last_meta,
                "segments": merged_segs,
                "cache_hit": all_cache_hit,
                "is_mock": any_mock,
            }

        return await self._localize_single_batch(
            segments,
            target_language=target_language,
            localization_style=localization_style,
            default_speaker_id=default_speaker_id,
            source_language=source_language,
            tts_model=tts_model,
            translated_drafts=translated_drafts,
            skip_emotion_selection=skip_emotion_selection,
        )

    async def _localize_single_batch(
        self,
        segments: List[Dict[str, Any]],
        target_language: str,
        localization_style: str,
        default_speaker_id: str,
        source_language: str = "unknown",
        tts_model: str = "bulbul:v4-pro",
        translated_drafts: Optional[Dict[str, str]] = None,
        skip_emotion_selection: bool = False,
        full_source_script_override: Optional[str] = None,
        previous_context: Optional[List[str]] = None,
        next_context: Optional[List[str]] = None,
    ) -> Dict[str, Any]:
        """Single batched call to Sarvam-105B (/v2/chat/completions) with strict 1:1 ID bijection."""

        endpoint = f"{self.settings.sarvam_base_url.rstrip('/')}/v2/chat/completions"
        model = self.settings.sarvam_llm_model
        expected_count = len(segments)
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
            full_source_script_override=full_source_script_override,
            previous_context=previous_context,
            next_context=next_context,
        )
        req_payload: Dict[str, Any] = {
            "model": model,
            "messages": messages,
            "temperature": 0.45,
            "max_tokens": 8192,
        }
        # Per docs.sarvam.ai: sarvam-105b defaults to reasoning_effort="medium", which can
        # exhaust max_tokens inside reasoning_content and leave message.content=null.
        if model == "sarvam-105b":
            req_payload["reasoning_effort"] = "none"
        cache_key = compute_cache_key("llm", model, endpoint, req_payload)

        cached = await self.cache.get(cache_key)
        if cached and (self.settings.dry_run or not cached.is_mock):
            cached_raw = (cached.response_body or {}).get("segments")
            valid_cached = self._validate_exact_bijection(cached_raw, expected_count)
            if valid_cached is not None:
                await self.cache.record_ledger(
                    product="llm", model=model, cache_hit=True, is_mock=cached.is_mock
                )
                return {
                    **self._remap_to_caller_ids({**cached.response_body, "segments": valid_cached}, segments),
                    "cache_hit": True,
                    "is_mock": cached.is_mock,
                }
            logger.warning(
                "Rejecting cached LLM entry %s with broken segment bijection (got %s, expected %d); re-fetching.",
                cache_key[:12],
                len(cached_raw) if isinstance(cached_raw, list) else type(cached_raw).__name__,
                expected_count,
            )

        if self.settings.dry_run:
            mock_body = mock_localize_segments(
                ordinal_segs, target_language, localization_style, default_speaker_id
            )
            valid_mock = self._validate_exact_bijection(mock_body.get("segments"), expected_count)
            if valid_mock is not None:
                mock_body = {**mock_body, "segments": valid_mock}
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

        def _extract_aligned(parsed_obj: Dict[str, Any]) -> Optional[List[Dict[str, Any]]]:
            raw_list = parsed_obj.get("segments")
            aligned = self._validate_exact_bijection(raw_list, expected_count)
            if aligned is not None:
                return aligned
            if expected_count == 1:
                merged = self._merge_single_segment_items(raw_list)
                if merged is not None:
                    got_n = len(raw_list) if isinstance(raw_list, list) else 0
                    logger.warning(
                        "1-segment LLM call returned %d items; merged dub_text cleanly into seg_000.",
                        got_n,
                    )
                    return [merged]
            return None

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

        aligned_segs = _extract_aligned(parsed)

        # Guard 1: If LLM broke 1:1 bijection (split/merged/duplicate/missing IDs), retry ONCE strictly.
        if aligned_segs is None:
            raw_list = parsed.get("segments") if isinstance(parsed.get("segments"), list) else []
            got_ids = [str(x.get("id") or "") for x in raw_list if isinstance(x, dict)]
            expected_id_set = {f"seg_{i:03d}" for i in range(expected_count)}
            missing = sorted(expected_id_set - set(got_ids))
            extra = sorted(set(got_ids) - expected_id_set)
            corr_note = (
                f"CRITICAL ALIGNMENT ERROR: You were given EXACTLY {expected_count} segments "
                f"(seg_000 .. seg_{expected_count - 1:03d}), but returned {len(raw_list)} items "
                f"(missing={missing[:8]}, extra={extra[:8]}). "
                f"Return EXACTLY {expected_count} objects with those exact IDs, ZERO duplicates, "
                "keeping multi-sentence inputs combined inside their single segment ID. NEVER split or merge."
            )
            logger.warning(
                "LLM segment bijection mismatch (%d got vs %d expected; missing=%s extra=%s); retrying once.",
                len(raw_list),
                expected_count,
                missing[:6],
                extra[:6],
            )
            retry_payload = {
                **req_payload,
                "messages": [*messages, {"role": "user", "content": corr_note}],
            }
            try:
                raw, parsed = await self._call_llm_json(endpoint, retry_payload, model)
                aligned_segs = _extract_aligned(parsed)
            except LiveBudgetExceededError:
                if translated_drafts:
                    return self._fallback_from_drafts(
                        segments=segments,
                        ordinal_segs=ordinal_segs,
                        translated_drafts=translated_drafts,
                        default_speaker_id=default_speaker_id,
                        model=model,
                        reason="Live budget exhausted during alignment retry",
                    )
                raise
            except (json.JSONDecodeError, ValueError) as exc:
                logger.warning("LLM alignment retry returned invalid JSON (%s).", exc)
                aligned_segs = None

        # Guard 2: If STILL mismatched, recursively halve down to 1 segment (respecting MAX_LIVE_API_CALLS).
        if aligned_segs is None:
            if expected_count > 1:
                mid = expected_count // 2
                logger.warning(
                    "LLM bijection still mismatched on %d segments after retry; halving into %d + %d.",
                    expected_count,
                    mid,
                    expected_count - mid,
                )
                left_ids = {str(s["id"]) for s in segments[:mid]}
                right_ids = {str(s["id"]) for s in segments[mid:]}
                left_drafts = {k: v for k, v in translated_drafts.items() if k in left_ids} if translated_drafts else None
                right_drafts = {k: v for k, v in translated_drafts.items() if k in right_ids} if translated_drafts else None
                left_next_ctx = [
                    str(s.get("source_text") or "").strip()
                    for s in segments[mid : mid + 2]
                    if str(s.get("source_text") or "").strip()
                ] or next_context
                right_prev_ctx = [
                    str(s.get("source_text") or "").strip()
                    for s in segments[max(0, mid - 2) : mid]
                    if str(s.get("source_text") or "").strip()
                ] or previous_context
                left_res = await self._localize_single_batch(
                    segments[:mid],
                    target_language=target_language,
                    localization_style=localization_style,
                    default_speaker_id=default_speaker_id,
                    source_language=source_language,
                    tts_model=tts_model,
                    translated_drafts=left_drafts,
                    skip_emotion_selection=skip_emotion_selection,
                    full_source_script_override=full_source_script_override,
                    previous_context=previous_context,
                    next_context=left_next_ctx or None,
                )
                right_res = await self._localize_single_batch(
                    segments[mid:],
                    target_language=target_language,
                    localization_style=localization_style,
                    default_speaker_id=default_speaker_id,
                    source_language=source_language,
                    tts_model=tts_model,
                    translated_drafts=right_drafts,
                    skip_emotion_selection=skip_emotion_selection,
                    full_source_script_override=full_source_script_override,
                    previous_context=right_prev_ctx or None,
                    next_context=next_context,
                )
                return {
                    **{k: v for k, v in right_res.items() if k not in ("segments", "cache_hit", "is_mock")},
                    "segments": [*(left_res.get("segments") or []), *(right_res.get("segments") or [])],
                    "cache_hit": bool(left_res.get("cache_hit")) and bool(right_res.get("cache_hit")),
                    "is_mock": bool(left_res.get("is_mock")) or bool(right_res.get("is_mock")),
                }
            if translated_drafts:
                return self._fallback_from_drafts(
                    segments=segments,
                    ordinal_segs=ordinal_segs,
                    translated_drafts=translated_drafts,
                    default_speaker_id=default_speaker_id,
                    model=model,
                    reason="1-segment LLM output contained no valid dub_text",
                )
            raise ValueError("LLM failed to return a valid 1:1 response for single segment.")

        # Sanity guard: if LLM echoed source script / untranslated text, retry once strictly.
        src_by_ord = {f"seg_{idx:03d}": str(s.get("source_text") or "") for idx, s in enumerate(ordinal_segs)}
        bad_count = sum(
            1
            for item in aligned_segs
            if _looks_untranslated(
                src_by_ord.get(str(item.get("id") or ""), ""),
                str(item.get("dub_text") or ""),
                source_language,
                target_language,
            )
        )
        if aligned_segs and bad_count > 0 and bad_count >= max(1, len(aligned_segs) // 2):
            lang_name = ALL_INDIC_LANGUAGES.get(target_language, target_language)
            retry_note = (
                f"CRITICAL CORRECTION: Your previous output left {bad_count}/{len(aligned_segs)} segments untranslated "
                f"in the source script. Translate EVERY `dub_text` completely into {lang_name} ({target_language}). "
                f"Preserve EXACTLY {expected_count} segments (`seg_000` .. `seg_{expected_count - 1:03d}`)."
            )
            if target_language == "en-IN":
                retry_note += " Use 100% English (Latin A-Z script ONLY). Zero Devanagari/Indic characters."
            retry_payload = {
                **req_payload,
                "messages": [*messages, {"role": "user", "content": retry_note}],
            }
            logger.warning("LLM echoed %d/%d untranslated lines for %s; retrying once.", bad_count, len(aligned_segs), target_language)
            try:
                retry_raw, retry_parsed = await self._call_llm_json(endpoint, retry_payload, model)
                retry_aligned = _extract_aligned(retry_parsed)
                if retry_aligned is not None:
                    raw, aligned_segs = retry_raw, retry_aligned
                else:
                    logger.warning("Untranslated retry broke segment bijection; keeping prior aligned output.")
            except (LiveBudgetExceededError, json.JSONDecodeError, ValueError, RuntimeError) as exc:
                logger.warning("Untranslated retry failed (%s); keeping prior aligned output.", exc)

        body = raw.json()
        use_tags = supports_emotion_tags(tts_model)
        normalized_segs = []
        for idx, item in enumerate(aligned_segs):
            spk = item.get("speaker_id") or default_speaker_id
            if spk not in ALL_KNOWN_SPEAKERS:
                spk = default_speaker_id
            pro_p = _sanitize_pro_params(item.get("pro_params") or {})
            if not use_tags:
                pro_p["emotion_tag"] = None
                pro_p["sound_tags"] = []
            normalized_segs.append(
                {
                    "id": f"seg_{idx:03d}",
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
        # Only cache responses that satisfy exact 1:1 bijection
        if self._validate_exact_bijection(normalized_segs, expected_count) is not None:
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
                    "speaker_id": str(s.get("speaker_id") or default_speaker_id),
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

    async def tighten_overflow_batch(
        self,
        items: List[Dict[str, Any]],
        *,
        target_language: str,
        source_language: str = "unknown",
        localization_style: str = "natural_hindi",
        tts_model: str = "bulbul:v4-pro",
    ) -> Dict[str, Any]:
        """Single batched Sarvam-105B rewrite pass to shorten lines measured too long by Bulbul TTS."""
        if not items:
            return {"tightened_by_id": {}, "cache_hit": True, "is_mock": self.settings.dry_run}

        lang_name = ALL_INDIC_LANGUAGES.get(target_language, target_language)
        is_english_target = target_language == "en-IN"
        model = self.settings.sarvam_llm_model
        endpoint = f"{self.settings.sarvam_base_url.rstrip('/')}/v2/chat/completions"

        ord_items = []
        for idx, it in enumerate(items):
            oid = f"seg_{idx:03d}"
            cur_text = str(it["dub_text"] or "").strip()
            ord_items.append(
                {
                    "id": oid,
                    "measured_ms": int(it["actual_ms"]),
                    "target_slot_ms": int(it["slot_ms"]),
                    "overflow_ratio": round(float(it["actual_ms"]) / max(1.0, float(it["slot_ms"])), 2),
                    "current_words": int(it["current_words"]),
                    "current_chars": int(it["current_chars"]),
                    "target_max_words": int(it["target_max_words"]),
                    "target_max_chars": int(it["target_max_chars"]),
                    "source_text": str(it.get("source_text") or ""),
                    "current_dub_text": cur_text,
                }
            )

        style_desc = LOCALIZATION_STYLES.get(localization_style, localization_style)
        script_rule = (
            "Write 100% in natural spoken English (Latin A-Z script ONLY, zero Indic characters)."
            if is_english_target
            else f"Write natural spoken {lang_name} ({target_language}) in {lang_name}'s NATIVE script (keep only short acronyms/numbers if helpful)."
        )
        system_prompt = (
            f"You are DubSync Studio's dubbing-length editor for {lang_name} ({tts_model}).\n"
            f"Localization style: {style_desc}.\n"
            "Every line below was ALREADY voiced by TTS and ran TOO LONG for its video slot (`measured_ms` > `target_slot_ms`).\n"
            "STRICT RULES:\n"
            f"1. {script_rule}\n"
            "2. Rewrite each `current_dub_text` STRICTLY SHORTER so it fits inside `target_slot_ms` — stay at or BELOW `target_max_chars` characters and `target_max_words` words.\n"
            "3. Cut filler words, wordy clauses, and redundant pronouns, but KEEP the core fact, names, numbers, emotional punch, and natural conversational flow.\n"
            "4. NEVER embed emotion tags (<happy>, <sad>, [LAUGH], etc.) or explanations.\n"
            "5. Keep the exact same `id` for every item.\n"
            'Return STRICT VALID RFC 8259 JSON ONLY: {"segments": [{"id": "seg_000", "dub_text": "..."}]}'
        )
        req_payload: Dict[str, Any] = {
            "model": model,
            "temperature": 0.25,
            "max_tokens": 8192,
            "messages": [
                {"role": "system", "content": system_prompt},
                {"role": "user", "content": json.dumps({"segments": ord_items}, ensure_ascii=False)},
            ],
        }
        if model == "sarvam-105b":
            req_payload["reasoning_effort"] = "none"
        cache_key = compute_cache_key("llm_tighten", model, endpoint, req_payload)

        import re
        import unicodedata
        from collections import Counter

        ord_to_meta = {f"seg_{i:03d}": item for i, item in enumerate(items)}
        if len({str(it["id"]) for it in items}) != len(items):
            raise ValueError("duplicate source ids")

        def anchors(text: str) -> tuple[Counter[str], Counter[str]]:
            norm = unicodedata.normalize("NFC", text).casefold()
            nums = Counter(re.findall(r"\d+(?:[.,:/-]\d+)*%?", norm))
            negs = Counter(
                w.strip(".,?!।॥")
                for w in norm.split()
                if w.strip(".,?!।॥") in {"no", "not", "never", "नहीं", "मत", "नही", "ना"}
            )
            return nums, negs

        def _extract_tightened(parsed_body: Dict[str, Any]) -> Dict[str, str]:
            rows = parsed_body.get("segments") if isinstance(parsed_body, dict) else None
            if not isinstance(rows, list):
                return {}
            valid_rows = [r for r in rows if isinstance(r, dict) and isinstance(r.get("id"), str)]
            counts = Counter(r["id"] for r in valid_rows)
            accepted: Dict[str, str] = {}
            for row in valid_rows:
                oid, raw = row["id"], row.get("dub_text")
                if counts[oid] != 1 or oid not in ord_to_meta or not isinstance(raw, str):
                    continue
                meta = ord_to_meta[oid]
                old = str(meta["dub_text"] or "").strip()
                src = str(meta.get("source_text") or "")
                cand = unicodedata.normalize("NFC", raw.strip())
                if (
                    strip_pro_tags(cand).strip() != cand
                    or re.search(r"[<>\[\]\r\n]", cand)
                    or not any(ch.isalpha() for ch in cand)
                    or not max(2, int(0.25 * len(old))) <= len(cand) < len(old)
                    or len(cand) > int(meta["target_max_chars"])
                    or len(cand.split()) > int(meta["target_max_words"])
                    or anchors(old) != anchors(cand)
                    or _looks_untranslated(src, cand, source_language, target_language)
                ):
                    continue
                protected = meta.get("protected_terms") or ()
                if not all(str(term).casefold() in cand.casefold() for term in protected):
                    continue
                accepted[str(meta["id"])] = cand
            return accepted

        cached = await self.cache.get(cache_key)
        if cached is not None and (self.settings.dry_run or not cached.is_mock):
            await self.cache.record_ledger(
                product="llm", model=model, cache_hit=True, is_mock=cached.is_mock
            )
            return {
                "tightened_by_id": _extract_tightened(cached.response_body),
                "cache_hit": True,
                "is_mock": cached.is_mock,
            }

        if self.settings.dry_run:
            mock_segs = []
            for row in ord_items:
                words = row["current_dub_text"].split()
                keep_n = max(1, min(len(words) - 1 if len(words) > 1 else 1, row["target_max_words"]))
                shortened = " ".join(words[:keep_n]).strip()
                if len(shortened) > row["target_max_chars"] and row["target_max_chars"] >= 4:
                    shortened = shortened[: row["target_max_chars"]].rsplit(" ", 1)[0].strip() or shortened[: row["target_max_chars"]].strip()
                mock_segs.append({"id": row["id"], "dub_text": shortened or row["current_dub_text"]})
            mock_body = {"segments": mock_segs}
            await self.cache.put(
                cache_key=cache_key,
                product="llm_tighten",
                model=model,
                endpoint=endpoint,
                request_json=req_payload,
                response_status=200,
                response_headers={"x-mock": "true"},
                response_body=mock_body,
                ttfa_ms=80.0,
                total_latency_ms=80.0,
                repro_curl=f"# DRY_RUN mock tighten for {endpoint}",
                request_id="mock_tighten",
                is_mock=True,
            )
            await self.cache.record_ledger(product="llm", model=model, cache_hit=False, is_mock=True)
            return {
                "tightened_by_id": _extract_tightened(mock_body),
                "cache_hit": False,
                "is_mock": True,
            }

        try:
            raw, parsed = await self._call_llm_json(endpoint, req_payload, model)
        except LiveBudgetExceededError:
            raise
        except (json.JSONDecodeError, ValueError, RuntimeError) as exc:
            logger.warning("AI overflow tighten pass failed cleanly (%s); keeping original text.", exc)
            return {"tightened_by_id": {}, "cache_hit": False, "is_mock": False}

        body = raw.json()
        stored = {"segments": (parsed.get("segments") or []) if isinstance(parsed, dict) else []}
        req_id = (raw.headers or {}).get("x-request-id") or body.get("id")
        await self.cache.put(
            cache_key=cache_key,
            product="llm_tighten",
            model=model,
            endpoint=endpoint,
            request_json=req_payload,
            response_status=raw.status_code,
            response_headers=dict(raw.headers or {}),
            response_body=stored,
            ttfa_ms=raw.ttfa_ms,
            total_latency_ms=raw.total_latency_ms,
            repro_curl=raw.repro_curl,
            request_id=req_id,
            is_mock=False,
        )
        return {
            "tightened_by_id": _extract_tightened(stored),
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
