"""Sarvam Mayura (mayura:v1) & Sarvam Translate (sarvam-translate:v1) adapter."""

from __future__ import annotations

import logging
from typing import Any, Dict, List, Optional

from backend.adapters.base import build_sanitized_json_curl, post_json_raw
from backend.adapters.mock_provider import mock_translate_lines
from backend.config import (
    MAYURA_MAX_CHARS,
    MAYURA_SUPPORTED_LANGUAGES,
    SARVAM_TRANSLATE_MAX_CHARS,
    Settings,
    get_settings,
    get_speaker_gender,
    sanitize_secret,
)
from backend.core.cache import LiveBudgetExceededError, RequestCache, compute_cache_key

logger = logging.getLogger("dubsync.translate")


def map_style_to_mayura_mode(localization_style: str, target_language: str) -> str:
    """Map DubSync style onto verified mayura:v1 `mode` enum."""
    if localization_style == "formal_explainer":
        return "formal"
    if localization_style == "hinglish_creator":
        # Keep English targets pure English rather than mixing source Indic words back in
        return "modern-colloquial" if target_language == "en-IN" else "code-mixed"
    return "modern-colloquial"


def _pack_chunks(texts: List[str], max_chars: int) -> List[List[int]]:
    """Group segment indices into newline-delimited batches <= max_chars (saves API credits)."""
    batches: List[List[int]] = []
    cur: List[int] = []
    cur_len = 0
    for idx, t in enumerate(texts):
        line = (t or "").replace("\n", " ").strip()
        add_len = len(line) + (1 if cur else 0)
        if cur and cur_len + add_len > max_chars:
            batches.append(cur)
            cur = [idx]
            cur_len = len(line)
        else:
            cur.append(idx)
            cur_len += add_len
    if cur:
        batches.append(cur)
    return batches


class SarvamTranslateAdapter:
    def __init__(self, cache: RequestCache, settings: Optional[Settings] = None) -> None:
        self.cache = cache
        self.settings = settings or get_settings()

    def _build_payload(
        self,
        *,
        text: str,
        model: str,
        source_language: str,
        target_language: str,
        localization_style: str,
        speaker_id: str,
    ) -> Dict[str, Any]:
        if model == "mayura:v1":
            src = source_language if source_language and source_language != "unknown" else "auto"
            payload: Dict[str, Any] = {
                "input": text,
                "source_language_code": src,
                "target_language_code": target_language,
                "model": "mayura:v1",
                "mode": map_style_to_mayura_mode(localization_style, target_language),
                "numerals_format": "international",
            }
            if target_language != "en-IN":
                payload["output_script"] = "fully-native"
            gender = get_speaker_gender(speaker_id)
            if gender:
                payload["speaker_gender"] = gender
            return payload

        # sarvam-translate:v1 (23 languages, formal style, no output_script/gender/auto)
        return {
            "input": text,
            "source_language_code": source_language,
            "target_language_code": target_language,
            "model": "sarvam-translate:v1",
            "mode": "formal",
        }

    async def _translate_one_text(
        self,
        *,
        text: str,
        model: str,
        source_language: str,
        target_language: str,
        localization_style: str,
        speaker_id: str,
        ordinal_texts: Optional[List[str]] = None,
    ) -> Dict[str, Any]:
        endpoint = f"{self.settings.sarvam_base_url.rstrip('/')}/translate"
        payload = self._build_payload(
            text=text,
            model=model,
            source_language=source_language,
            target_language=target_language,
            localization_style=localization_style,
            speaker_id=speaker_id,
        )
        cache_key = compute_cache_key("translate", model, endpoint, payload)

        cached = await self.cache.get(cache_key)
        if cached and (self.settings.dry_run or not cached.is_mock):
            await self.cache.record_ledger(
                product="translate", model=model, cache_hit=True, is_mock=cached.is_mock
            )
            return {
                "translated_text": cached.response_body.get("translated_text", ""),
                "source_language_code": cached.response_body.get("source_language_code", source_language),
                "request_id": cached.request_id,
                "cache_hit": True,
                "is_mock": cached.is_mock,
            }

        if self.settings.dry_run:
            lines = ordinal_texts if ordinal_texts is not None else text.split("\n")
            mock_lines = mock_translate_lines(lines, target_language, localization_style)
            body = {
                "request_id": f"mock-translate-{cache_key[:8]}",
                "translated_text": "\n".join(mock_lines),
                "source_language_code": payload["source_language_code"],
            }
            sanitized_curl = build_sanitized_json_curl(
                endpoint, payload, timeout_sec=self.settings.sarvam_translate_timeout_sec
            )
            await self.cache.put(
                cache_key=cache_key,
                product="translate",
                model=model,
                endpoint=endpoint,
                request_json=payload,
                response_status=200,
                response_headers={"x-mock": "true"},
                response_body=body,
                ttfa_ms=95.0,
                total_latency_ms=95.0,
                repro_curl=sanitized_curl,
                request_id=body["request_id"],
                is_mock=True,
            )
            await self.cache.record_ledger(
                product="translate", model=model, cache_hit=False, is_mock=True
            )
            return {**body, "cache_hit": False, "is_mock": True}

        slot_id = await self.cache.reserve_live_slot(product="translate", model=model)
        try:
            raw = await post_json_raw(
                endpoint,
                payload,
                api_key=self.settings.sarvam_api_key,
                timeout_sec=self.settings.sarvam_translate_timeout_sec,
            )
        except Exception as exc:
            await self.cache.finalize_live_slot(slot_id, status="failed")
            raise RuntimeError(sanitize_secret(str(exc), self.settings.sarvam_api_key)) from exc
        body = raw.json()
        if raw.status_code >= 400:
            await self.cache.finalize_live_slot(slot_id, status="failed")
            raise RuntimeError(
                f"Sarvam Translate ({model}) HTTP {raw.status_code}: {sanitize_secret(str(body), self.settings.sarvam_api_key)}"
            )
        await self.cache.finalize_live_slot(slot_id, status="ok")

        stored = {
            "request_id": body.get("request_id") or raw.headers.get("x-request-id"),
            "translated_text": str(body.get("translated_text") or ""),
            "source_language_code": str(body.get("source_language_code") or payload["source_language_code"]),
        }
        if stored["translated_text"].strip():
            await self.cache.put(
                cache_key=cache_key,
                product="translate",
                model=model,
                endpoint=endpoint,
                request_json=payload,
                response_status=raw.status_code,
                response_headers=raw.headers,
                response_body=stored,
                ttfa_ms=raw.ttfa_ms,
                total_latency_ms=raw.total_latency_ms,
                repro_curl=raw.repro_curl,
                request_id=stored["request_id"],
                is_mock=False,
            )
        else:
            logger.warning("Translate returned blank text; skipping cache write (request_id=%s).", stored["request_id"])
        return {**stored, "cache_hit": False, "is_mock": False}

    async def translate_segments(
        self,
        segments: List[Dict[str, Any]],
        *,
        source_language: str,
        target_language: str,
        localization_style: str,
        speaker_id: str,
    ) -> Dict[str, Any]:
        """
        Translate all segments via Mayura or Sarvam Translate using newline batching
        so typical short videos consume only 1 API call.
        Falls back cleanly (fallback=True) if disabled, same-language, or API returns 4xx.
        """
        model = (self.settings.sarvam_translate_model or "sarvam-105b").strip()
        if not segments or model == "sarvam-105b":
            return {"translations": {}, "model": "sarvam-105b", "skipped": True, "fallback": False}

        # Skip redundant translation when source and target languages match
        if source_language and source_language != "unknown" and source_language == target_language:
            return {
                "translations": {str(s["id"]): str(s.get("source_text") or "") for s in segments},
                "model": model,
                "skipped": True,
                "fallback": False,
            }

        src_known = bool(source_language and source_language not in ("unknown", "auto"))
        if model == "mayura:v1" and (
            target_language not in MAYURA_SUPPORTED_LANGUAGES
            or (src_known and source_language not in MAYURA_SUPPORTED_LANGUAGES)
        ):
            model = "sarvam-translate:v1"

        if model == "sarvam-translate:v1" and (not source_language or source_language == "unknown"):
            return {
                "translations": {},
                "model": model,
                "skipped": False,
                "fallback": True,
                "error": "sarvam-translate:v1 requires a known source_language_code; falling back to LLM.",
            }

        limit = MAYURA_MAX_CHARS - 150 if model == "mayura:v1" else SARVAM_TRANSLATE_MAX_CHARS - 200
        cleaned_texts = [str(s.get("source_text") or "").replace("\n", " ").strip() for s in segments]
        translations: Dict[str, str] = {}

        # Group by assigned TTS voice gender on mayura:v1 so Indic verb gender agrees per speaker
        # (solo or same-gender videos still collapse to 1 single API batch!).
        gender_groups: Dict[str, List[int]] = {}
        gender_rep_speaker: Dict[str, str] = {}
        for idx, s in enumerate(segments):
            seg_spk = str(s.get("speaker_id") or speaker_id or "")
            g_key = (get_speaker_gender(seg_spk) or "unspecified") if model == "mayura:v1" else "all"
            gender_groups.setdefault(g_key, []).append(idx)
            gender_rep_speaker.setdefault(g_key, seg_spk or speaker_id)

        max_extra_calls = max(4, min(12, len(segments) // 2))
        extra_calls_left = max_extra_calls

        async def _translate_sub_batch(sub_idxs: List[int], rep_spk: str) -> None:
            nonlocal extra_calls_left
            if not sub_idxs:
                return
            batch_lines = [cleaned_texts[i] for i in sub_idxs]
            joined = "\n".join(batch_lines)
            res = await self._translate_one_text(
                text=joined,
                model=model,
                source_language=source_language,
                target_language=target_language,
                localization_style=localization_style,
                speaker_id=rep_spk,
                ordinal_texts=batch_lines,
            )
            out_lines = [ln.strip() for ln in str(res.get("translated_text") or "").splitlines() if ln.strip()]
            if len(out_lines) == len(sub_idxs):
                for i, line_out in zip(sub_idxs, out_lines):
                    translations[str(segments[i]["id"])] = line_out
            elif len(sub_idxs) == 1 and out_lines:
                translations[str(segments[sub_idxs[0]]["id"])] = " ".join(out_lines)
            elif len(sub_idxs) > 1 and model == "mayura:v1":
                # Mayura collapses `\n` on multi-line batches (0/32 preserved live); never waste
                # recursive halving calls — let sarvam-105b translate directly in strict 1:1 chunks.
                logger.warning(
                    "mayura:v1 returned %d lines for %d inputs (newlines collapsed); skipping halving and deferring to sarvam-105b.",
                    len(out_lines),
                    len(sub_idxs),
                )
            elif len(sub_idxs) > 1 and extra_calls_left > 0:
                extra_calls_left -= 1
                mid = len(sub_idxs) // 2
                await _translate_sub_batch(sub_idxs[:mid], rep_spk)
                if extra_calls_left > 0:
                    extra_calls_left -= 1
                    await _translate_sub_batch(sub_idxs[mid:], rep_spk)
                else:
                    logger.warning(
                        "Translate split call budget (%d) exhausted; skipping %d remaining mismatched lines for LLM fallback.",
                        max_extra_calls,
                        len(sub_idxs) - mid,
                    )
            else:
                logger.warning(
                    "Translate line-count mismatch (%d -> %d) and split cap reached; leaving %d lines for LLM.",
                    len(sub_idxs),
                    len(out_lines),
                    len(sub_idxs),
                )

        try:
            for g_key, group_indices in gender_groups.items():
                rep_spk = gender_rep_speaker[g_key]
                group_texts = [cleaned_texts[i] for i in group_indices]
                for sub_batch in _pack_chunks(group_texts, max_chars=limit):
                    idxs = [group_indices[pos] for pos in sub_batch]
                    await _translate_sub_batch(idxs, rep_spk)
        except LiveBudgetExceededError:
            raise
        except Exception as exc:
            err = sanitize_secret(str(exc), self.settings.sarvam_api_key)
            logger.warning("Translate fallback triggered (%s): %s", model, err[:240])
            return {
                "translations": translations,
                "model": model,
                "skipped": False,
                "fallback": True,
                "error": err[:300],
            }

        return {
            "translations": translations,
            "model": model,
            "skipped": False,
            "fallback": False,
        }
