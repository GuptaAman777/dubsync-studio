"""Sarvam Prism (POST /v2/systemone) System-1 calibrated emotion & sound-cue classifier."""

from __future__ import annotations

import logging
from typing import Any, Awaitable, Callable, Dict, List, Optional

from backend.adapters.base import build_sanitized_json_curl, post_json_raw
from backend.adapters.mock_provider import mock_prism_decisions
from backend.config import PRO_EMOTION_TAGS, PRO_SOUND_TAGS, Settings, get_settings, sanitize_secret
from backend.core.cache import LiveBudgetExceededError, RequestCache, compute_cache_key

logger = logging.getLogger("dubsync.prism")

PRISM_EMOTION_CRITERIA: Dict[str, str] = {
    "none": "Neutral, matter-of-fact, informative, or plain conversational line with no strong emotion",
    "happy": "Excited, cheerful, enthusiastic, celebratory, warm, or upbeat delivery",
    "sad": "Disappointed, mournful, regretful, downbeat, or somber delivery",
    "angry": "Frustrated, furious, accusatory, confrontational, or outraged delivery",
    "fear": "Anxious, alarmed, panicked, nervous, or warning of danger",
    "confused": "Puzzled, questioning, incredulous, surprised, or uncertain delivery",
    "lust": "Intimate, seductive, deeply romantic, or longing delivery",
    "whisper": "Quiet, secretive, hushed, confidential, or soft late-night delivery",
    "shout": "Urgent, explosive, yelling, hyping a crowd, or very high-volume delivery",
}

PRISM_SOUND_CRITERIA: Dict[str, str] = {
    "none": "Clean speech with no non-verbal sound effect needed",
    "LAUGH": "Genuinely funny joke, chuckle, or playful amused moment",
    "CRY": "Sobbing, weeping, or heartbroken emotional breakdown",
    "SIGH": "Exasperated, tired, relieved, or heavy sigh pause",
    "COUGH": "Explicit throat-clearing or coughing moment",
}

PRISM_INTENSITY_LEVELS: List[str] = ["calm", "mild", "normal", "energetic", "intense"]

# Calibrated probability thresholds to suppress noisy/hallucinated tags
EMOTION_MIN_PROB = 0.35
SOUND_MIN_PROB = 0.55
MAX_SEGMENTS_PER_PRISM_CALL = 12


def _safe_prob(val: Any, default: float = 0.0) -> float:
    if val is None:
        return default
    try:
        return float(val)
    except (TypeError, ValueError):
        return default


def intensity_to_pace_loudness(score: float) -> tuple[float, float]:
    """Map Prism expected intensity level (0.0..4.0) onto safe Sarvam TTS pace/loudness."""
    s = max(0.0, min(4.0, float(score)))
    pace = round(0.92 + (s / 4.0) * 0.24, 2)       # 0.92 .. 1.16
    loudness = round(0.92 + (s / 4.0) * 0.26, 2)   # 0.92 .. 1.18
    return pace, loudness


class SarvamPrismAdapter:
    def __init__(self, cache: RequestCache, settings: Optional[Settings] = None) -> None:
        self.cache = cache
        self.settings = settings or get_settings()

    def _build_questions(self, ordinal_segs: List[Dict[str, Any]]) -> Dict[str, Any]:
        questions: Dict[str, Any] = {}
        for idx, _ in enumerate(ordinal_segs):
            oid = f"seg_{idx:03d}"
            questions[f"{oid}_emotion"] = {
                "type": "choice",
                "instructions": (
                    f"Pick the single best spoken vocal emotion tag for segment `{oid}` "
                    "using both the text meaning/punctuation and its `prosody_hint` (energy/pace/pitch)."
                ),
                "criteria": PRISM_EMOTION_CRITERIA,
            }
            questions[f"{oid}_sound"] = {
                "type": "choice",
                "instructions": (
                    f"Should segment `{oid}` include a non-verbal sound cue? "
                    "Choose `none` unless clearly warranted."
                ),
                "criteria": PRISM_SOUND_CRITERIA,
            }
            questions[f"{oid}_intensity"] = {
                "type": "score",
                "instructions": f"Rate the vocal delivery energy and urgency intensity for segment `{oid}`.",
                "criteria": PRISM_INTENSITY_LEVELS,
            }
        return questions

    def _parse_answers(
        self,
        answers: Dict[str, Any],
        chunk_segs: List[Dict[str, Any]],
        model: str,
    ) -> Dict[str, Dict[str, Any]]:
        out: Dict[str, Dict[str, Any]] = {}
        for idx, seg in enumerate(chunk_segs):
            oid = f"seg_{idx:03d}"
            emo_ans = answers.get(f"{oid}_emotion") or {}
            snd_ans = answers.get(f"{oid}_sound") or {}
            int_ans = answers.get(f"{oid}_intensity") or {}

            emo_probs = emo_ans.get("probabilities") or {}
            emo_choice = str(emo_ans.get("choice") or "none")
            emo_top_prob = _safe_prob(
                emo_probs.get(emo_choice) if isinstance(emo_probs, dict) else None,
                _safe_prob(emo_ans.get("confidence"), 0.0),
            )
            emo_conf = round(max(0.0, min(1.0, emo_top_prob)), 3)
            applied_emotion = (
                emo_choice if emo_choice in PRO_EMOTION_TAGS and emo_top_prob >= EMOTION_MIN_PROB else None
            )

            snd_probs = snd_ans.get("probabilities") or {}
            snd_choice = str(snd_ans.get("choice") or "none")
            snd_top_prob = _safe_prob(
                snd_probs.get(snd_choice) if isinstance(snd_probs, dict) else None,
                _safe_prob(snd_ans.get("confidence"), 0.0),
            )
            applied_sounds = (
                [snd_choice] if snd_choice in PRO_SOUND_TAGS and snd_top_prob >= SOUND_MIN_PROB else []
            )

            intensity_score = round(_safe_prob(int_ans.get("score"), 2.0), 3)
            intensity_conf = round(_safe_prob(int_ans.get("confidence"), 0.0), 3)
            pace, loudness = intensity_to_pace_loudness(intensity_score)

            out[str(seg["id"])] = {
                "model": model,
                "emotion_choice": emo_choice,
                "emotion_tag": applied_emotion,
                "emotion_confidence": emo_conf,
                "emotion_probabilities": {
                    k: round(_safe_prob(v), 3) for k, v in (emo_probs.items() if isinstance(emo_probs, dict) else [])
                },
                "sound_choice": snd_choice,
                "sound_tags": applied_sounds,
                "sound_confidence": round(max(0.0, min(1.0, snd_top_prob)), 3),
                "intensity_score": intensity_score,
                "intensity_confidence": intensity_conf,
                "suggested_pace": pace,
                "suggested_loudness": loudness,
            }
        return out

    async def classify_segments(
        self,
        segments: List[Dict[str, Any]],
        *,
        translated_by_id: Optional[Dict[str, str]] = None,
        on_progress: Optional[Callable[[int, int], Awaitable[None]]] = None,
    ) -> Dict[str, Any]:
        """
        Evaluate emotion tags, sound-cue gating, and delivery intensity for all segments
        using Sarvam Prism (POST /v2/systemone). Batches up to 12 segments per call!
        Strictly omits temperature, max_tokens, and stream (which return HTTP 422 on Prism).
        """
        if not segments or self.settings.sarvam_emotion_engine != "sarvam-prism":
            return {"scores_by_id": {}, "model": "sarvam-105b", "skipped": True, "fallback": False}

        model = self.settings.sarvam_prism_model or "sarvam-prism"
        endpoint = f"{self.settings.sarvam_base_url.rstrip('/')}/v2/systemone"
        scores_by_id: Dict[str, Dict[str, Any]] = {}
        any_cache_hit = False
        total_batches = (len(segments) + MAX_SEGMENTS_PER_PRISM_CALL - 1) // MAX_SEGMENTS_PER_PRISM_CALL
        done_batches = 0

        try:
            if on_progress and total_batches > 0:
                await on_progress(0, total_batches)
            for start in range(0, len(segments), MAX_SEGMENTS_PER_PRISM_CALL):
                chunk = segments[start : start + MAX_SEGMENTS_PER_PRISM_CALL]
                ordinal_state: List[Dict[str, Any]] = []
                for idx, s in enumerate(chunk):
                    sid = str(s["id"])
                    t_txt = (translated_by_id or {}).get(sid, "")
                    ordinal_state.append(
                        {
                            "id": f"seg_{idx:03d}",
                            "source_text": s.get("source_text", ""),
                            "translated_text": t_txt,
                            "duration_ms": max(400, int(s["end_ms"]) - int(s["start_ms"])),
                            "prosody_hint": s.get("prosody") or {},
                        }
                    )

                payload: Dict[str, Any] = {
                    "model": model,
                    "state": ordinal_state,
                    "questions": self._build_questions(ordinal_state),
                }
                cache_key = compute_cache_key("prism", model, endpoint, payload)

                cached = await self.cache.get(cache_key)
                if cached and (self.settings.dry_run or not cached.is_mock):
                    any_cache_hit = True
                    await self.cache.record_ledger(
                        product="prism", model=model, cache_hit=True, is_mock=cached.is_mock
                    )
                    answers = cached.response_body.get("answers") or {}
                    scores_by_id.update(self._parse_answers(answers, chunk, model))
                    done_batches += 1
                    if on_progress:
                        await on_progress(done_batches, total_batches)
                    continue

                if self.settings.dry_run:
                    body = mock_prism_decisions(ordinal_state, model=model)
                    sanitized_curl = build_sanitized_json_curl(
                        endpoint, payload, timeout_sec=self.settings.sarvam_prism_timeout_sec
                    )
                    await self.cache.put(
                        cache_key=cache_key,
                        product="prism",
                        model=model,
                        endpoint=endpoint,
                        request_json=payload,
                        response_status=200,
                        response_headers={"x-mock": "true"},
                        response_body=body,
                        ttfa_ms=44.0,
                        total_latency_ms=44.0,
                        repro_curl=sanitized_curl,
                        request_id=body.get("request_id"),
                        is_mock=True,
                    )
                    await self.cache.record_ledger(
                        product="prism", model=model, cache_hit=False, is_mock=True
                    )
                    scores_by_id.update(self._parse_answers(body.get("answers") or {}, chunk, model))
                    done_batches += 1
                    if on_progress:
                        await on_progress(done_batches, total_batches)
                    continue

                slot_id = await self.cache.reserve_live_slot(product="prism", model=model)
                try:
                    raw = await post_json_raw(
                        endpoint,
                        payload,
                        api_key=self.settings.sarvam_api_key,
                        timeout_sec=self.settings.sarvam_prism_timeout_sec,
                    )
                except Exception as exc:
                    await self.cache.finalize_live_slot(slot_id, status="failed")
                    raise RuntimeError(sanitize_secret(str(exc), self.settings.sarvam_api_key)) from exc
                body = raw.json()
                if raw.status_code >= 400:
                    await self.cache.finalize_live_slot(slot_id, status="failed")
                    raise RuntimeError(
                        f"Sarvam Prism HTTP {raw.status_code}: {sanitize_secret(str(body), self.settings.sarvam_api_key)}"
                    )
                await self.cache.finalize_live_slot(slot_id, status="ok")

                stored = {
                    "request_id": body.get("request_id") or raw.headers.get("x-request-id"),
                    "model": body.get("model") or model,
                    "answers": body.get("answers") or {},
                    "usage": body.get("usage") or {},
                }
                await self.cache.put(
                    cache_key=cache_key,
                    product="prism",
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
                scores_by_id.update(self._parse_answers(stored["answers"], chunk, model))
                done_batches += 1
                if on_progress:
                    await on_progress(done_batches, total_batches)
        except LiveBudgetExceededError:
            raise
        except Exception as exc:
            err = sanitize_secret(str(exc), self.settings.sarvam_api_key)
            logger.warning("Prism fallback triggered: %s", err[:240])
            return {
                "scores_by_id": scores_by_id,
                "model": model,
                "skipped": False,
                "fallback": True,
                "error": err[:300],
            }

        return {
            "scores_by_id": scores_by_id,
            "model": model,
            "skipped": False,
            "fallback": False,
            "cache_hit": any_cache_hit,
        }
