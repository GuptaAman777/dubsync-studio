"""
Stateless, async segment processing engine decoupled from file uploads.

Design goal: a future YouTube Live Translation browser extension / WebSocket stream
can invoke `SegmentPipeline.process_audio_chunk()` directly with zero refactoring.
"""

from __future__ import annotations

import asyncio
from dataclasses import dataclass
from pathlib import Path
from typing import Any, Awaitable, Callable, Dict, List, Literal, Optional, Tuple

from backend.adapters.sarvam_llm import SarvamLLMAdapter
from backend.adapters.sarvam_prism import SarvamPrismAdapter
from backend.adapters.sarvam_stt import SarvamSTTAdapter
from backend.adapters.sarvam_translate import SarvamTranslateAdapter
from backend.adapters.sarvam_tts import SarvamTTSAdapter
from backend.analysis.prosody import classify_emotions_local_dsp, extract_prosody_for_segments
from backend.config import Settings, get_settings
from backend.core.cache import RequestCache


@dataclass
class LiveSegmentResult:
    source_text: str
    dub_text: str
    emotion_label: str
    speaker_id: str
    pro_params: Dict[str, Any]
    prosody: Dict[str, Any]
    cache_key: str
    audio_path: Path
    qa_metrics: Dict[str, Any]


class SegmentPipeline:
    """Reusable async engine: audio_segment -> STT -> prosody -> localize -> TTS."""

    def __init__(self, cache: RequestCache, settings: Optional[Settings] = None) -> None:
        self.settings = settings or get_settings()
        self.cache = cache
        self.stt = SarvamSTTAdapter(cache, self.settings)
        self.translator = SarvamTranslateAdapter(cache, self.settings)
        self.prism = SarvamPrismAdapter(cache, self.settings)
        self.llm = SarvamLLMAdapter(cache, self.settings)
        self.tts = SarvamTTSAdapter(cache, self.settings)

    async def transcribe_and_analyze(
        self,
        stt_wav_path: Path,
        source_language: str = "unknown",
        on_progress: Optional[Callable[[int, int], Awaitable[None]]] = None,
        *,
        with_diarization: bool = False,
        num_speakers: Optional[int] = None,
    ) -> Tuple[str, List[Dict[str, Any]]]:
        """Step 2 + Step 3: Saaras STT + zero-credit local DSP prosody extraction."""
        stt_res = await self.stt.transcribe_file(
            stt_wav_path,
            language_code=source_language,
            on_progress=on_progress,
            with_diarization=with_diarization,
            num_speakers=num_speakers,
        )
        raw_segments = stt_res.get("segments") or []
        if not raw_segments:
            return stt_res.get("language_code") or source_language, []

        prosody_list = extract_prosody_for_segments(stt_wav_path, raw_segments)
        enriched: List[Dict[str, Any]] = []
        for seg, pros in zip(raw_segments, prosody_list):
            enriched.append({**seg, "prosody": pros})
        return stt_res.get("language_code") or source_language, enriched

    async def translate_segments(
        self,
        segments: List[Dict[str, Any]],
        *,
        source_language: str,
        target_language: str,
        localization_style: str,
        speaker_id: str,
    ) -> Dict[str, Any]:
        """Dedicated translation pass via Mayura (mayura:v1) or Sarvam Translate."""
        return await self.translator.translate_segments(
            segments,
            source_language=source_language,
            target_language=target_language,
            localization_style=localization_style,
            speaker_id=speaker_id,
        )

    async def classify_emotions(
        self,
        segments: List[Dict[str, Any]],
        *,
        translated_by_id: Optional[Dict[str, str]] = None,
        on_progress: Optional[Callable[[int, int], Awaitable[None]]] = None,
    ) -> Dict[str, Any]:
        """Calibrated emotion & sound-cue classification via Sarvam Prism or zero-credit Local DSP."""
        if self.settings.sarvam_emotion_engine == "local_dsp":
            if on_progress:
                await on_progress(1, 1)
            return classify_emotions_local_dsp(segments)
        return await self.prism.classify_segments(
            segments, translated_by_id=translated_by_id, on_progress=on_progress
        )

    async def localize_segments(
        self,
        segments: List[Dict[str, Any]],
        target_language: str,
        localization_style: str,
        default_speaker_id: str,
        source_language: str = "unknown",
        tts_model: str = "bulbul:v4-pro",
        translated_drafts: Optional[Dict[str, str]] = None,
        skip_emotion_selection: bool = False,
    ) -> Dict[str, Dict[str, Any]]:
        """Step 4: Single batched call to Sarvam-105B returning duration-aware localization."""
        res = await self.llm.localize_batch(
            segments,
            target_language=target_language,
            localization_style=localization_style,
            default_speaker_id=default_speaker_id,
            source_language=source_language,
            tts_model=tts_model,
            translated_drafts=translated_drafts,
            skip_emotion_selection=skip_emotion_selection,
        )
        by_id: Dict[str, Dict[str, Any]] = {}
        for item in res.get("segments") or []:
            if item.get("id"):
                by_id[str(item["id"])] = item
        return by_id

    async def tighten_overflow_segments(
        self,
        items: List[Dict[str, Any]],
        *,
        target_language: str,
        source_language: str = "unknown",
        localization_style: str = "natural_hindi",
        tts_model: str = "bulbul:v4-pro",
    ) -> Dict[str, str]:
        """Single batched LLM pass to condense lines whose measured TTS WAV ran past their slot."""
        res = await self.llm.tighten_overflow_batch(
            items,
            target_language=target_language,
            source_language=source_language,
            localization_style=localization_style,
            tts_model=tts_model,
        )
        return dict(res.get("tightened_by_id") or {})

    async def synthesize_one(
        self,
        *,
        dub_text: str,
        target_language: str,
        speaker_id: str,
        pro_params: Dict[str, Any],
        target: Literal["beta", "baseline"] = "beta",
        model_override: Optional[str] = None,
        target_duration_ms: Optional[int] = None,
        force_refresh: bool = False,
    ) -> Tuple[str, Path, Dict[str, Any]]:
        """Step 5 (single segment): cached TTS synthesis + local QA."""
        return await self.tts.synthesize_segment(
            dub_text=dub_text,
            language_code=target_language,
            speaker_id=speaker_id,
            pro_params=pro_params,
            target=target,
            model_override=model_override,
            target_duration_ms=target_duration_ms,
            force_refresh=force_refresh,
        )

    async def synthesize_batch(
        self,
        segments: List[Dict[str, Any]],
        target_language: str,
        max_concurrency: Optional[int] = None,
        on_progress: Optional[Callable[[int, int], Awaitable[None]]] = None,
    ) -> List[Tuple[str, str, Path, Dict[str, Any]]]:
        """Step 5 (batch): concurrency-capped synthesis across all video segments."""
        limit = max(1, max_concurrency or self.settings.tts_max_concurrency)
        sem = asyncio.Semaphore(limit)
        total = len(segments)
        completed = 0
        progress_lock = asyncio.Lock()

        if on_progress and total > 0:
            await on_progress(0, total)

        async def _worker(seg: Dict[str, Any]) -> Tuple[str, str, Path, Dict[str, Any]]:
            nonlocal completed
            async with sem:
                dur = max(400, int(seg["end_ms"]) - int(seg["start_ms"]))
                cache_key, wav_path, qa = await self.synthesize_one(
                    dub_text=seg["dub_text"],
                    target_language=target_language,
                    speaker_id=seg["speaker_id"],
                    pro_params=seg.get("pro_params") or {},
                    target="beta",
                    model_override=seg.get("tts_model") or None,
                    target_duration_ms=dur,
                )
                if on_progress:
                    async with progress_lock:
                        completed += 1
                        cur_done = completed
                    await on_progress(cur_done, total)
                return str(seg["id"]), cache_key, wav_path, qa

        return await asyncio.gather(*[_worker(s) for s in segments])

    async def process_audio_chunk(
        self,
        *,
        chunk_wav_path: Path,
        source_language: str = "unknown",
        target_language: str = "hi-IN",
        localization_style: str = "hinglish_creator",
        default_speaker_id: str = "rehan_hi_social",
    ) -> List[LiveSegmentResult]:
        """
        End-to-end stateless chunk interface for future live streaming / WebSocket clients.
        Accepts a short WAV audio chunk and returns synthesized dubbed segments.
        """
        detected_lang, enriched = await self.transcribe_and_analyze(
            chunk_wav_path, source_language=source_language
        )
        if not enriched:
            return []

        for idx, s in enumerate(enriched):
            s.setdefault("id", f"live_{idx}")

        localized_map = await self.localize_segments(
            enriched,
            target_language=target_language,
            localization_style=localization_style,
            default_speaker_id=default_speaker_id,
            source_language=detected_lang,
        )

        prepared: List[Dict[str, Any]] = []
        for s in enriched:
            loc = localized_map.get(s["id"], {})
            prepared.append(
                {
                    **s,
                    "dub_text": loc.get("dub_text") or s["source_text"],
                    "emotion_label": loc.get("emotion_label") or "neutral",
                    "speaker_id": loc.get("speaker_id") or default_speaker_id,
                    "pro_params": loc.get("pro_params") or {},
                }
            )

        synth_results = await self.synthesize_batch(prepared, target_language=target_language)
        by_id = {sid: (ck, wp, qa) for sid, ck, wp, qa in synth_results}

        results: List[LiveSegmentResult] = []
        for s in prepared:
            ck, wp, qa = by_id[s["id"]]
            results.append(
                LiveSegmentResult(
                    source_text=s["source_text"],
                    dub_text=s["dub_text"],
                    emotion_label=s["emotion_label"],
                    speaker_id=s["speaker_id"],
                    pro_params=s["pro_params"],
                    prosody=s.get("prosody") or {},
                    cache_key=ck,
                    audio_path=wp,
                    qa_metrics=qa,
                )
            )
        return results
