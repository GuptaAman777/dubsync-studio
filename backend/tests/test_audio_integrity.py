"""Tests for silent-WAV rejection, streaming fallback, and safe HTTP 206 Range caching."""

from __future__ import annotations

import base64
import io
import math
import struct
import wave
from pathlib import Path
from typing import Any, Dict, List

import pytest
from httpx import ASGITransport, AsyncClient

from backend.adapters.base import RawHTTPResult
from backend.adapters.sarvam_tts import (
    SarvamTTSAdapter,
    SilentTTSAudioError,
    validate_wav_payload,
)
from backend.config import Settings, get_settings
from backend.core.cache import RequestCache
from backend.db.database import init_db, open_db
from backend.main import app


def _make_pcm_wav(samples_bytes: bytes, sr: int = 24000) -> bytes:
    buf = io.BytesIO()
    with wave.open(buf, "wb") as wf:
        wf.setnchannels(1)
        wf.setsampwidth(2)
        wf.setframerate(sr)
        wf.writeframes(samples_bytes)
    return buf.getvalue()


def _make_tone_wav(sr: int = 24000, dur_sec: float = 0.5, amp: float = 0.4) -> bytes:
    n = int(sr * dur_sec)
    raw = bytearray()
    for i in range(n):
        val = int(max(-1.0, min(1.0, amp * math.sin(2.0 * math.pi * 440.0 * i / sr))) * 32767.0)
        raw.extend(struct.pack("<h", val))
    return _make_pcm_wav(bytes(raw), sr=sr)


def test_validate_wav_payload_rejects_bad_and_silent_wavs() -> None:
    silent = _make_pcm_wav(b"\x00\x00" * 24000)
    with pytest.raises(SilentTTSAudioError, match="Silent WAV"):
        validate_wav_payload(silent)

    truncated = silent[:120]
    with pytest.raises(SilentTTSAudioError):
        validate_wav_payload(truncated)

    with pytest.raises(SilentTTSAudioError, match="header"):
        validate_wav_payload(b"NOT_A_WAV")

    too_short = _make_tone_wav(dur_sec=0.01)
    with pytest.raises(SilentTTSAudioError, match="too short"):
        validate_wav_payload(too_short)

    good = _make_tone_wav(dur_sec=0.4)
    res = validate_wav_payload(good)
    assert res.sample_rate == 24000
    assert res.channels == 1
    assert res.peak_dbfs > -20.0


@pytest.mark.asyncio
async def test_tts_stream_silent_wav_falls_back_once_without_poisoning_cache(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    settings = Settings(
        DATA_DIR=str(tmp_path / "data"),
        DRY_RUN=False,
        SARVAM_API_KEY="sk-test-fake",
        MAX_LIVE_API_CALLS=5,
        ENABLE_PRO_STREAMING=True,
    )
    settings.ensure_dirs()
    await init_db(settings.db_path)
    cache = RequestCache(settings.db_path, settings.cache_audio_dir, max_live_calls=5)
    tts = SarvamTTSAdapter(cache, settings)

    silent_wav = _make_pcm_wav(b"\x00\x00" * 24000)
    good_wav = _make_tone_wav(dur_sec=0.5)
    calls: List[str] = []

    async def fake_post(endpoint: str, payload: Dict[str, Any], **kwargs: Any) -> RawHTTPResult:
        calls.append(endpoint)
        if kwargs.get("stream_bytes"):
            return RawHTTPResult(
                status_code=200,
                headers={"content-type": "audio/wav", "x-request-id": "req-stream-silent"},
                body_bytes=silent_wav,
                ttfa_ms=50.0,
                total_latency_ms=100.0,
                repro_curl="curl -X POST ...",
            )
        return RawHTTPResult(
            status_code=200,
            headers={"content-type": "application/json", "x-request-id": "req-rest-ok"},
            body_bytes=(
                '{"audios": ["' + base64.b64encode(good_wav).decode("ascii") + '"], "request_id": "req-rest-ok"}'
            ).encode("utf-8"),
            ttfa_ms=120.0,
            total_latency_ms=200.0,
            repro_curl="curl -X POST ...",
        )

    monkeypatch.setattr("backend.adapters.sarvam_tts.post_json_raw", fake_post)
    ck, wav_path, qa = await tts.synthesize_segment(
        dub_text="नमस्ते दोस्तों!",
        language_code="hi-IN",
        speaker_id="rehan_hi_social",
        target="beta",
    )
    assert len(calls) == 2
    assert calls[0].endswith("/text-to-speech/stream")
    assert calls[1].endswith("/text-to-speech")
    assert wav_path.is_file()
    assert qa["peak_dbfs"] > -20.0

    # Verify silent stream payload was NEVER cached and its ledger slot was marked failed
    async with open_db(settings.db_path) as db:
        cached_count = (await (await db.execute("SELECT COUNT(*) FROM api_cache WHERE product='tts'")).fetchone())[0]
        statuses = [r[0] for r in await (await db.execute("SELECT status FROM credit_ledger ORDER BY id")).fetchall()]
    assert cached_count == 1
    assert statuses == ["failed", "ok"]
    assert ck


@pytest.mark.asyncio
async def test_range_stream_cache_headers_and_if_range(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setenv("DRY_RUN", "true")
    monkeypatch.setenv("DATA_DIR", str(tmp_path / "data"))
    monkeypatch.setenv("MAX_LIVE_API_CALLS", "0")
    get_settings.cache_clear()
    settings = get_settings()
    settings.ensure_dirs()
    await init_db(settings.db_path)

    wav_path = settings.exports_dir / "test_master.wav"
    wav_path.write_bytes(_make_tone_wav(dur_sec=0.5))
    async with open_db(settings.db_path) as db:
        await db.execute(
            """
            INSERT INTO projects (
                id, owner_id, title, original_video_path, dubbed_wav_path, duration_ms,
                width, height, fps, audio_sample_rate, source_language, target_language,
                localization_style, default_speaker_id, status, progress_step, progress_pct, created_at
            ) VALUES ('p_hdr', 'legacy', 'Hdr Test', ?, ?, 500, 320, 240, 24, 24000, 'en-IN', 'hi-IN', 'hinglish_creator', 'rehan_hi_social', 'completed', 'Ready', 100, '2026-12-27T00:00:00+00:00')
            """,
            (str(wav_path), str(wav_path)),
        )
        await db.execute(
            """
            INSERT INTO api_cache (
                cache_key, owner_id, product, model, endpoint, request_json,
                response_status, response_headers_json, response_body_json, audio_path,
                ttfa_ms, total_latency_ms, repro_curl, warnings_json, request_id, is_mock, created_at
            ) VALUES ('ck_imm', 'legacy', 'tts', 'bulbul:v4-pro', 'http://x', '{}', 200, '{}', '{}', ?, 1, 1, '', '[]', 'r1', 1, '2026-12-27T00:00:00+00:00')
            """,
            (str(wav_path),),
        )
        await db.commit()

    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://testserver") as client:
        r_mut = await client.get(
            "/api/projects/p_hdr/media/dubbed_audio",
            headers={"Range": "bytes=0-127"},
        )
        assert r_mut.status_code == 206
        assert "no-store" in r_mut.headers.get("cache-control", "")
        assert r_mut.headers.get("etag")

        # Stale If-Range falls back to fresh 200 instead of splicing partial bytes
        r_stale = await client.get(
            "/api/projects/p_hdr/media/dubbed_audio",
            headers={"Range": "bytes=0-127", "If-Range": '"stale-etag"'},
        )
        assert r_stale.status_code == 200
        assert "no-store" in r_stale.headers.get("cache-control", "")

        # Immutable TTS clip stays cacheable
        r_imm = await client.get("/api/audio/ck_imm")
        assert r_imm.status_code == 200
        assert "immutable" in r_imm.headers.get("cache-control", "")

    get_settings.cache_clear()


def test_llm_build_messages_adds_min_floor_for_long_fast_lines(tmp_path: Path) -> None:
    import json
    from backend.adapters.sarvam_llm import SarvamLLMAdapter

    settings = Settings(DATA_DIR=str(tmp_path / "data"), DRY_RUN=True)
    cache = RequestCache(settings.db_path, settings.cache_audio_dir, max_live_calls=0)
    llm = SarvamLLMAdapter(cache, settings)
    segs = [
        {
            "id": "s_long_fast",
            "start_ms": 28705,
            "end_ms": 35180,
            "source_text": (
                "And here's the thing, if the technology were to just stop there, "
                "then the actual movie that you watch on screen could look a little bit choppy."
            ),
        },
        {
            "id": "s_short",
            "start_ms": 6882,
            "end_ms": 8378,
            "source_text": "We're going up by 30.",
        },
        {
            "id": "s_sparse",
            "start_ms": 3300,
            "end_ms": 6566,
            "source_text": "60 hertz, 90 hertz, 120, 144.",
        },
    ]
    msgs = llm.build_messages(
        segs,
        target_language="hi-IN",
        localization_style="hinglish_creator",
        default_speaker_id="sunny_hi_reels",
    )
    sys_prompt = msgs[0]["content"]
    user_payload = json.loads(msgs[1]["content"])
    by_id = {r["id"]: r for r in user_payload["segments"]}

    assert "min_words" in by_id["seg_000"] and "min_chars" in by_id["seg_000"]
    assert by_id["seg_000"]["min_words"] == 15
    assert by_id["seg_000"]["min_chars"] == 83
    assert "min_words" not in by_id["seg_001"]
    assert "min_words" not in by_id["seg_002"]
    assert "dead silence" in sys_prompt


@pytest.mark.asyncio
async def test_autofit_prevents_cursor_cascade_and_guards_underfilled_pace(
    tmp_path: Path,
) -> None:
    from backend.core.job_runner import JobRunner

    def _write_wav(path: Path, dur_ms: int, freq: float = 320.0) -> Path:
        sr = 24000
        n = int(sr * dur_ms / 1000.0)
        buf = bytearray()
        for i in range(n):
            val = int(0.35 * math.sin(2.0 * math.pi * freq * i / sr) * 32767.0)
            buf.extend(struct.pack("<h", val))
        path.write_bytes(_make_pcm_wav(bytes(buf), sr=sr))
        return path

    settings = Settings(DATA_DIR=str(tmp_path / "data"), DRY_RUN=True)
    settings.ensure_dirs()
    await init_db(settings.db_path)
    cache = RequestCache(settings.db_path, settings.cache_audio_dir, max_live_calls=0)
    runner = JobRunner(cache, settings)

    # s1 overflows intrinsically (4500ms in 3000ms slot).
    # s2 is intrinsically under-filled (4500ms in 6000ms slot = 75%, pace=1.03).
    # Under the old cursor bug, s1's Pass-1 overflow shrank s2's slot and bumped s2's pace upward!
    prepared = [
        {"id": "s1", "order_index": 0, "start_ms": 0, "end_ms": 3000, "source_text": "Intro line.", "dub_text": "यह एक बहुत लंबी इंट्रो लाइन है।", "speaker_id": "sunny_hi_reels", "tts_model": "bulbul:v4-pro", "pro_params": {"pace": 1.04}},
        {"id": "s2", "order_index": 1, "start_ms": 3050, "end_ms": 9150, "source_text": "Main line.", "dub_text": "लेकिन कमेंट में यही पूछा गया।", "speaker_id": "sunny_hi_reels", "tts_model": "bulbul:v4-pro", "pro_params": {"pace": 1.03}},
    ]
    w1 = _write_wav(tmp_path / "s1_p1.wav", 4500, 300.0)
    w2 = _write_wav(tmp_path / "s2_p1.wav", 4500, 420.0)
    w1_fix = _write_wav(tmp_path / "s1_p2.wav", 2900, 300.0)
    w2_relax = _write_wav(tmp_path / "s2_p2.wav", 4850, 420.0)

    tightened_ids: List[str] = []
    synth_paces: Dict[str, List[float]] = {"s1": [], "s2": []}

    async def fake_tighten(items: List[Dict[str, Any]], **kwargs: Any) -> Dict[str, str]:
        tightened_ids.extend(str(it["id"]) for it in items)
        return {"s1": "छोटी इंट्रो लाइन।"}

    async def fake_synth(segs: List[Dict[str, Any]], **kwargs: Any) -> List[Any]:
        out = []
        for s in segs:
            sid = str(s["id"])
            synth_paces[sid].append(float(s["pro_params"]["pace"]))
            if sid == "s1":
                out.append((sid, "ck1_p2", w1_fix, {"duration_ms": 2900, "valid": True}))
            else:
                out.append((sid, "ck2_p2", w2_relax, {"duration_ms": 4850, "valid": True}))
        return out

    runner.pipeline.tighten_overflow_segments = fake_tighten  # type: ignore[method-assign]
    runner.pipeline.synthesize_batch = fake_synth  # type: ignore[method-assign]

    await runner._autofit_overflow_segments(
        project_id="p_no_cascade",
        prepared=prepared,
        synth_by_id={
            "s1": ("ck1", w1, {"duration_ms": 4500}),
            "s2": ("ck2", w2, {"duration_ms": 4500}),
        },
        video_duration_ms=10000,
        target_language="hi-IN",
        localization_style="hinglish_creator",
        tts_model="bulbul:v4-pro",
        set_step=lambda *_a, **_kw: _async_noop(),
    )

    assert "s1" in tightened_ids
    assert "s2" not in tightened_ids
    assert all(p <= 1.00 for p in synth_paces["s2"]), f"s2 pace should relax to 0.95-1.00, got {synth_paces['s2']}"
    assert synth_paces["s2"] and 0.95 <= synth_paces["s2"][0] <= 1.00
    assert prepared[1]["pro_params"]["pace"] <= 1.00


@pytest.mark.asyncio
async def test_autofit_pass3_handles_still_colliding_after_pass2(
    tmp_path: Path,
) -> None:
    from backend.core.job_runner import JobRunner

    def _write_wav(path: Path, dur_ms: int, freq: float = 340.0) -> Path:
        sr = 24000
        n = int(sr * dur_ms / 1000.0)
        buf = bytearray()
        for i in range(n):
            val = int(0.35 * math.sin(2.0 * math.pi * freq * i / sr) * 32767.0)
            buf.extend(struct.pack("<h", val))
        path.write_bytes(_make_pcm_wav(bytes(buf), sr=sr))
        return path

    settings = Settings(DATA_DIR=str(tmp_path / "data"), DRY_RUN=True)
    settings.ensure_dirs()
    await init_db(settings.db_path)
    cache = RequestCache(settings.db_path, settings.cache_audio_dir, max_live_calls=0)
    runner = JobRunner(cache, settings)

    # s1 stays overflowing (4200ms in 2500ms slot) even after Pass 2 -> real collision pushes s2!
    # s2 has intrinsic fill 2600/3000 = 0.867 (< 0.90), so Pass 2 holds pace=1.0,
    # then Pass 3 sees post_p2_colliding and bumps s2's pace to resolve the real collision.
    prepared = [
        {"id": "s1", "order_index": 0, "start_ms": 0, "end_ms": 2500, "source_text": "Long one.", "dub_text": "यह लाइन अभी भी लंबी है।", "speaker_id": "sunny_hi_reels", "tts_model": "bulbul:v4-pro", "pro_params": {"pace": 1.0}},
        {"id": "s2", "order_index": 1, "start_ms": 2550, "end_ms": 5550, "source_text": "Next one.", "dub_text": "अगली लाइन थोड़ी छोटी है।", "speaker_id": "sunny_hi_reels", "tts_model": "bulbul:v4-pro", "pro_params": {"pace": 1.0}},
    ]
    w1_p1 = _write_wav(tmp_path / "c1_p1.wav", 4500, 300.0)
    w1_p2 = _write_wav(tmp_path / "c1_p2.wav", 4200, 300.0)
    w2_p1 = _write_wav(tmp_path / "c2_p1.wav", 2600, 420.0)
    w2_p3 = _write_wav(tmp_path / "c2_p3.wav", 2200, 420.0)

    call_idx = 0
    seen_s2_paces: List[float] = []

    async def fake_tighten(items: List[Dict[str, Any]], **kwargs: Any) -> Dict[str, str]:
        return {"s1": "थोड़ी छोटी लाइन।"}

    async def fake_synth(segs: List[Dict[str, Any]], **kwargs: Any) -> List[Any]:
        nonlocal call_idx
        call_idx += 1
        out = []
        for s in segs:
            sid = str(s["id"])
            if sid == "s1":
                out.append((sid, f"c1_{call_idx}", w1_p2, {"duration_ms": 4200, "valid": True}))
            else:
                seen_s2_paces.append(float(s["pro_params"]["pace"]))
                out.append((sid, f"c2_{call_idx}", w2_p3, {"duration_ms": 2200, "valid": True}))
        return out

    runner.pipeline.tighten_overflow_segments = fake_tighten  # type: ignore[method-assign]
    runner.pipeline.synthesize_batch = fake_synth  # type: ignore[method-assign]

    # video_duration_ms=5580 -> s2 own_slot_ms = 5580 - 30 - 2550 = 3000ms (fill = 0.867, between 0.80 and 0.90)
    await runner._autofit_overflow_segments(
        project_id="p_post_p2_collide",
        prepared=prepared,
        synth_by_id={
            "s1": ("ck1", w1_p1, {"duration_ms": 4500}),
            "s2": ("ck2", w2_p1, {"duration_ms": 2600}),
        },
        video_duration_ms=5580,
        target_language="hi-IN",
        localization_style="hinglish_creator",
        tts_model="bulbul:v4-pro",
        set_step=lambda *_a, **_kw: _async_noop(),
    )

    assert seen_s2_paces and seen_s2_paces[0] > 1.0, f"Expected Pass 3 bump on real collision, got {seen_s2_paces}"


@pytest.mark.asyncio
async def test_autofit_relax_accepts_pace_1_0_and_rejects_shorter_take(
    tmp_path: Path,
) -> None:
    from backend.core.job_runner import JobRunner

    def _write_wav(path: Path, dur_ms: int, freq: float = 360.0) -> Path:
        sr = 24000
        n = int(sr * dur_ms / 1000.0)
        buf = bytearray()
        for i in range(n):
            val = int(0.35 * math.sin(2.0 * math.pi * freq * i / sr) * 32767.0)
            buf.extend(struct.pack("<h", val))
        path.write_bytes(_make_pcm_wav(bytes(buf), sr=sr))
        return path

    settings = Settings(DATA_DIR=str(tmp_path / "data"), DRY_RUN=True)
    settings.ensure_dirs()
    await init_db(settings.db_path)
    cache = RequestCache(settings.db_path, settings.cache_audio_dir, max_live_calls=0)
    runner = JobRunner(cache, settings)

    # Under-filled (4400 / 6000 = 73.3%) starting at pace=1.00 enters relax_ids (> 0.95).
    # Fake TTS returns a SHORTER take (4100ms < 4400ms); accept_batch MUST reject it!
    prepared = [
        {"id": "s_rel", "order_index": 0, "start_ms": 0, "end_ms": 6000, "source_text": "Line.", "dub_text": "यह छोटी लाइन है।", "speaker_id": "sunny_hi_reels", "tts_model": "bulbul:v4-pro", "pro_params": {"pace": 1.0}},
    ]
    w_orig = _write_wav(tmp_path / "rel_orig.wav", 4400, 360.0)
    w_short = _write_wav(tmp_path / "rel_short.wav", 4100, 360.0)
    seen_paces: List[float] = []

    async def fake_synth(segs: List[Dict[str, Any]], **kwargs: Any) -> List[Any]:
        seen_paces.extend(float(s["pro_params"]["pace"]) for s in segs)
        return [("s_rel", "ck_short", w_short, {"duration_ms": 4100, "valid": True})]

    runner.pipeline.synthesize_batch = fake_synth  # type: ignore[method-assign]
    synth_by_id = {"s_rel": ("ck_orig", w_orig, {"duration_ms": 4400})}
    state = await runner._autofit_overflow_segments(
        project_id="p_relax_guard",
        prepared=prepared,
        synth_by_id=synth_by_id,
        video_duration_ms=7000,
        target_language="hi-IN",
        localization_style="hinglish_creator",
        tts_model="bulbul:v4-pro",
        set_step=lambda *_a, **_kw: _async_noop(),
    )

    assert seen_paces == [0.95]
    assert state == "no_improvement"
    assert synth_by_id["s_rel"][0] == "ck_orig"
    assert prepared[0]["pro_params"]["pace"] == 1.0


async def _async_noop() -> None:
    return None


