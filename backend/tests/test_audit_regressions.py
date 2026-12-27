"""Targeted DRY_RUN regression tests covering audit Batch 1 & Batch 2 fixes (0 live API calls)."""

from __future__ import annotations

import asyncio
import base64
import math
import struct
import wave
from pathlib import Path
from unittest.mock import patch

import numpy as np
import pytest
from httpx import ASGITransport, AsyncClient

from backend.adapters import base as adapter_base
from backend.adapters.mock_provider import MOCK_LOCALIZATIONS, mock_synthesize_wav
from backend.adapters.sarvam_llm import SarvamLLMAdapter
from backend.adapters.sarvam_translate import SarvamTranslateAdapter
from backend.adapters.sarvam_tts import SarvamTTSAdapter, repair_wav_header_sizes
from backend.config import Settings
from backend.core.audio_master import DEFAULT_TARGET_PEAK_DB, soft_peak_limit
from backend.core.cache import RequestCache
from backend.core.job_runner import JobRunner, ProjectDeletedError
from backend.core.media_engine import (
    _read_wav_stereo_float32,
    build_master_dubbed_wav,
    export_srt,
)
from backend.core.stem_separator import _resample_stereo, read_wav_float32_any, write_wav_float32
from backend.db.database import init_db, open_db
from backend.main import _ACTIVE_DUB_TASKS, app


def _make_sine_wav(path: Path, *, sr: int = 24000, dur_sec: float = 0.6, amp: float = 0.4, freq: float = 440.0) -> Path:
    t = np.arange(int(sr * dur_sec), dtype=np.float32) / sr
    samples = (amp * np.sin(2.0 * math.pi * freq * t)).astype(np.float32)
    pcm = np.clip(samples * 32767.0, -32768, 32767).astype("<i2")
    with wave.open(str(path), "wb") as wf:
        wf.setnchannels(1)
        wf.setsampwidth(2)
        wf.setframerate(sr)
        wf.writeframes(pcm.tobytes())
    return path


def _make_test_settings(tmp_path: Path, **overrides) -> Settings:
    settings = Settings(
        DATA_DIR=str(tmp_path / "data"),
        DRY_RUN=overrides.pop("dry_run", True),
        MAX_LIVE_API_CALLS=overrides.pop("max_live_api_calls", 50),
        SARVAM_API_KEY=overrides.pop("sarvam_api_key", "sk_test_fake_key_0000"),
        PUBLIC_DEMO_MODE=False,
        **overrides,
    )
    settings.ensure_dirs()
    return settings


def test_bg_gain_explicit_zero_mutes_and_none_defaults(tmp_path: Path) -> None:
    async def _run() -> None:
        dub = _make_sine_wav(tmp_path / "dub.wav", sr=44100, dur_sec=0.5, amp=0.25, freq=440.0)
        bg = tmp_path / "bg.wav"
        t = np.arange(int(44100 * 0.5), dtype=np.float32) / 44100
        bg_stereo = np.stack([0.4 * np.sin(2 * math.pi * 1000 * t)] * 2, axis=1).astype(np.float32)
        write_wav_float32(bg, bg_stereo, 44100)
        segs = [
            {
                "id": "s1",
                "order_index": 0,
                "start_ms": 0,
                "end_ms": 500,
                "dub_text": "hello",
                "audio_path": str(dub),
            }
        ]

        out_mute = tmp_path / "out_mute.wav"
        dub_only_m = tmp_path / "dub_only_m.wav"
        await build_master_dubbed_wav(
            segments=segs,
            video_duration_ms=600,
            out_wav_path=out_mute,
            dub_only_wav_path=dub_only_m,
            original_duck_volume=0.0,
            preserve_background_stems=True,
            background_stem_path=bg,
            advanced_filters=False,
        )
        m_arr, _ = read_wav_float32_any(out_mute)
        d_arr, _ = read_wav_float32_any(dub_only_m)
        assert float(np.max(np.abs(m_arr - d_arr))) < 1e-4

        out_def = tmp_path / "out_def.wav"
        await build_master_dubbed_wav(
            segments=segs,
            video_duration_ms=600,
            out_wav_path=out_def,
            original_duck_volume=None,
            preserve_background_stems=True,
            background_stem_path=bg,
            advanced_filters=False,
        )
        def_arr, _ = read_wav_float32_any(out_def)
        assert float(np.max(np.abs(def_arr - d_arr))) > 0.1

    asyncio.run(_run())


def test_clean_passthrough_limiter_zero_touch_and_overlap_safety(tmp_path: Path) -> None:
    async def _run() -> None:
        ceiling = 10.0 ** (DEFAULT_TARGET_PEAK_DB / 20.0)
        quiet = _make_sine_wav(tmp_path / "quiet.wav", sr=24000, dur_sec=0.5, amp=0.4)
        out_q = tmp_path / "out_q.wav"
        dub_q = tmp_path / "dub_q.wav"
        _, _, qa_q = await build_master_dubbed_wav(
            segments=[{"id": "q1", "order_index": 0, "start_ms": 0, "end_ms": 500, "audio_path": str(quiet)}],
            video_duration_ms=600,
            out_wav_path=out_q,
            dub_only_wav_path=dub_q,
            advanced_filters=False,
        )
        q_in, _ = read_wav_float32_any(quiet)
        q_out, _ = read_wav_float32_any(out_q)
        n = min(len(q_in), len(q_out))
        assert np.allclose(q_in[:n, 0], q_out[:n, 0], atol=1e-4)
        assert qa_q["master_peak_dbfs"] < -1.0

        loud_a = _make_sine_wav(tmp_path / "la.wav", sr=24000, dur_sec=0.6, amp=0.75, freq=300.0)
        loud_b = _make_sine_wav(tmp_path / "lb.wav", sr=24000, dur_sec=0.6, amp=0.75, freq=450.0)
        out_ov = tmp_path / "out_ov.wav"
        _, _, qa_ov = await build_master_dubbed_wav(
            segments=[
                {"id": "a", "order_index": 0, "start_ms": 0, "end_ms": 600, "source_speaker_label": "speaker_0", "audio_path": str(loud_a)},
                {"id": "b", "order_index": 1, "start_ms": 100, "end_ms": 700, "source_speaker_label": "speaker_1", "audio_path": str(loud_b)},
            ],
            video_duration_ms=1000,
            out_wav_path=out_ov,
            advanced_filters=False,
        )
        ov_out, _ = read_wav_float32_any(out_ov)
        assert float(np.max(np.abs(ov_out))) <= ceiling + 1e-3
        assert qa_ov["master_peak_dbfs"] <= -0.95
        x = 0.3 * np.sin(np.linspace(0, 20, 4000, dtype=np.float32))
        assert np.array_equal(soft_peak_limit(x, ceiling_db=DEFAULT_TARGET_PEAK_DB, sr=24000), x)

    asyncio.run(_run())


def test_resample_poly_antialiases_and_uses_reduced_ratio(tmp_path: Path) -> None:
    sr_in, sr_out = 48000, 44100
    assert (sr_out // math.gcd(sr_in, sr_out), sr_in // math.gcd(sr_in, sr_out)) == (147, 160)
    t = np.arange(sr_in, dtype=np.float32) / sr_in
    # 23.8 kHz tone sits well above 44.1 kHz Nyquist (22.05 kHz); compare against linear np.interp
    high = np.sin(2.0 * math.pi * 23800.0 * t).astype(np.float32)
    stereo = np.stack([high, high], axis=1)
    out = _resample_stereo(stereo, sr_in, sr_out)
    assert out.shape[0] == sr_out
    poly_rms = float(np.sqrt(np.mean(np.square(out[1000:-1000]))))
    x_old = np.linspace(0.0, 1.0, sr_in, dtype=np.float64)
    x_new = np.linspace(0.0, 1.0, sr_out, dtype=np.float64)
    lin_rms = float(np.sqrt(np.mean(np.square(np.interp(x_new, x_old, high)[1000:-1000]))))
    assert poly_rms < 0.15
    assert poly_rms < lin_rms * 0.30

    src_wav = tmp_path / "hi.wav"
    write_wav_float32(src_wav, stereo, sr_in)
    loaded = _read_wav_stereo_float32(src_wav, sr_out, sr_out)
    assert float(np.sqrt(np.mean(np.square(loaded[1000:-1000])))) < 0.15

    # Deep stopband check: 16 kHz tone downsampled 48k -> 24k (12 kHz Nyquist) must be crushed
    tone_16k = np.sin(2.0 * math.pi * 16000.0 * t).astype(np.float32)
    out_24k = _resample_stereo(np.stack([tone_16k, tone_16k], axis=1), 48000, 24000)
    assert out_24k.shape[0] == 24000
    assert float(np.sqrt(np.mean(np.square(out_24k[1000:-1000])))) < 0.01


def test_export_srt_uses_scheduled_timestamps_and_slot_overflow_flag(tmp_path: Path) -> None:
    srt_path = tmp_path / "shifted.srt"
    export_srt(
        [
            {
                "id": "s1",
                "order_index": 0,
                "start_ms": 0,
                "end_ms": 1000,
                "scheduled_start_ms": 3100,
                "scheduled_end_ms": 4200,
                "dub_text": "Shifted line",
                "source_text": "Source line",
            }
        ],
        srt_path,
        mode="dub",
    )
    txt = srt_path.read_text(encoding="utf-8")
    assert "00:00:03,100 --> 00:00:04,200" in txt

    async def _run_ov() -> None:
        long_wav = _make_sine_wav(tmp_path / "long.wav", sr=24000, dur_sec=1.5, amp=0.3)
        _, updates, qa = await build_master_dubbed_wav(
            segments=[
                {"id": "A", "order_index": 0, "start_ms": 0, "end_ms": 300, "source_speaker_label": "speaker_0", "audio_path": str(long_wav)},
                {"id": "B", "order_index": 1, "start_ms": 400, "end_ms": 600, "source_speaker_label": "speaker_1", "audio_path": str(long_wav)},
                {"id": "C", "order_index": 2, "start_ms": 700, "end_ms": 900, "source_speaker_label": "speaker_2", "audio_path": str(long_wav)},
            ],
            video_duration_ms=5000,
            out_wav_path=tmp_path / "tri.wav",
            advanced_filters=False,
        )
        by_id = {u["id"]: u for u in updates}
        assert by_id["A"]["timing_overflow_warning"] is True
        assert qa["slot_overflow_segments"] >= 1
        assert by_id["C"]["scheduled_start_ms"] >= by_id["B"]["scheduled_end_ms"] - 260

    asyncio.run(_run_ov())


def test_sarvam_translate_recursive_halving_respects_call_cap(tmp_path: Path) -> None:
    async def _run() -> None:
        # 1) sarvam-translate:v1 still uses recursive halving capped at <= 13 calls
        settings = _make_test_settings(tmp_path, dry_run=False, SARVAM_TRANSLATE_MODEL="sarvam-translate:v1")
        await init_db(settings.db_path)
        cache = RequestCache(settings.db_path, settings.cache_audio_dir, max_live_calls=100, owner_id="t")
        adapter = SarvamTranslateAdapter(cache, settings)
        calls = 0

        async def _fake_one(**kwargs):
            nonlocal calls
            calls += 1
            return {"translated_text": "only one merged line", "cache_hit": False, "is_mock": False}

        adapter._translate_one_text = _fake_one  # type: ignore[method-assign]
        segs = [{"id": f"s{i}", "source_text": f"line {i}", "speaker_id": "rehan_hi_social"} for i in range(40)]
        res = await adapter.translate_segments(
            segs,
            source_language="en-IN",
            target_language="hi-IN",
            localization_style="hinglish_creator",
            speaker_id="rehan_hi_social",
        )
        assert res["fallback"] is False
        assert calls <= 13

        # 2) mayura:v1 NEVER runs doomed newline halving on > 1 line
        settings_m = _make_test_settings(tmp_path / "m", dry_run=False, SARVAM_TRANSLATE_MODEL="mayura:v1")
        await init_db(settings_m.db_path)
        cache_m = RequestCache(settings_m.db_path, settings_m.cache_audio_dir, max_live_calls=100, owner_id="t")
        adapter_m = SarvamTranslateAdapter(cache_m, settings_m)
        m_calls = 0

        async def _fake_mayura(**kwargs):
            nonlocal m_calls
            m_calls += 1
            return {"translated_text": "collapsed single paragraph without newlines", "cache_hit": False, "is_mock": False}

        adapter_m._translate_one_text = _fake_mayura  # type: ignore[method-assign]
        res_m = await adapter_m.translate_segments(
            segs[:10],
            source_language="en-IN",
            target_language="hi-IN",
            localization_style="hinglish_creator",
            speaker_id="rehan_hi_social",
        )
        assert res_m["fallback"] is False
        assert m_calls == 1
        assert res_m["translations"] == {}

    asyncio.run(_run())


def test_localize_batch_chunks_and_fixes_product_tag(tmp_path: Path) -> None:
    async def _run() -> None:
        settings = _make_test_settings(tmp_path, dry_run=True)
        await init_db(settings.db_path)
        cache = RequestCache(settings.db_path, settings.cache_audio_dir, max_live_calls=50, owner_id="t")
        llm = SarvamLLMAdapter(cache, settings)
        segs = [
            {"id": f"seg_{i}", "order_index": i, "start_ms": i * 1000, "end_ms": (i + 1) * 1000, "source_text": f"Hello {i}"}
            for i in range(65)
        ]
        res = await llm.localize_batch(
            segs,
            target_language="hi-IN",
            localization_style="hinglish_creator",
            default_speaker_id="rehan_hi_social",
        )
        assert len(res["segments"]) == 65
        assert [s["id"] for s in res["segments"]] == [f"seg_{i}" for i in range(65)]
        async with open_db(settings.db_path) as db:
            cur = await db.execute("SELECT DISTINCT product FROM api_cache")
            products = {r[0] for r in await cur.fetchall()}
        assert "llm" in products
        assert "llm_tighten" not in products

    asyncio.run(_run())


def test_tts_stream_fallback_preserves_cache_key_and_trailing_chunk_repair(tmp_path: Path) -> None:
    pcm = struct.pack("<hh", 1000, -1000) * 100
    fmt_chunk = b"fmt " + struct.pack("<IHHIIHH", 16, 1, 1, 24000, 48000, 2, 16)
    data_chunk = b"data" + struct.pack("<I", 0) + pcm
    info_payload = b"INFO" + b"ISFT" + struct.pack("<I", 4) + b"test"
    list_chunk = b"LIST" + struct.pack("<I", len(info_payload)) + info_payload
    body = b"WAVE" + fmt_chunk + data_chunk + list_chunk
    raw_wav = b"RIFF" + struct.pack("<I", len(body)) + body
    repaired = repair_wav_header_sizes(raw_wav)
    data_offset = repaired.index(b"data") + 4
    repaired_size = struct.unpack_from("<I", repaired, data_offset)[0]
    assert repaired_size == len(pcm)

    async def _run() -> None:
        settings = _make_test_settings(tmp_path, dry_run=False, ENABLE_PRO_STREAMING=True)
        await init_db(settings.db_path)
        cache = RequestCache(settings.db_path, settings.cache_audio_dir, max_live_calls=10, owner_id="legacy")
        tts = SarvamTTSAdapter(cache, settings)
        good_wav = mock_synthesize_wav(text="नमस्ते", model="bulbul:v4-pro", speaker="rehan_hi_social", sample_rate=24000)
        calls = []

        async def _fake_post(url, payload, **kwargs):
            calls.append(url)
            if url.endswith("/stream"):
                return adapter_base.RawHTTPResult(
                    status_code=500,
                    headers={"content-type": "text/plain"},
                    body_bytes=b"upstream boom",
                    ttfa_ms=10.0,
                    total_latency_ms=10.0,
                    repro_curl="# stream",
                )
            b64 = base64.b64encode(good_wav).decode("ascii")
            return adapter_base.RawHTTPResult(
                status_code=200,
                headers={"content-type": "application/json"},
                body_bytes=f'{{"audios": ["{b64}"], "request_id": "rest-ok"}}'.encode("utf-8"),
                ttfa_ms=20.0,
                total_latency_ms=25.0,
                repro_curl="# rest",
            )

        with patch("backend.adapters.sarvam_tts.post_json_raw", side_effect=_fake_post):
            ck, wav_p, _ = await tts.synthesize_segment(
                dub_text="नमस्ते",
                language_code="hi-IN",
                speaker_id="rehan_hi_social",
                pro_params={"speech_sample_rate": 24000},
                target="beta",
            )
            assert len(calls) == 2
            assert calls[0].endswith("/text-to-speech/stream")
            assert calls[1].endswith("/text-to-speech")
            assert wav_p.is_file()
            entry = await cache.get(ck)
            assert entry is not None
            assert entry.response_body.get("fallback_used") is True
            assert entry.endpoint.endswith("/text-to-speech/stream")
            ck2, _, qa2 = await tts.synthesize_segment(
                dub_text="नमस्ते",
                language_code="hi-IN",
                speaker_id="rehan_hi_social",
                pro_params={"speech_sample_rate": 24000},
                target="beta",
            )
            assert ck2 == ck
            assert qa2["cache_hit"] is True
            assert len(calls) == 2

    asyncio.run(_run())


def test_delete_cancels_active_dub_and_dub_sync_returns_409(tmp_path: Path) -> None:
    async def _seed_and_test() -> None:
        settings = _make_test_settings(tmp_path, dry_run=True)
        await init_db(settings.db_path)
        video = settings.uploads_dir / "v.mp4"
        video.write_bytes(b"\x00" * 64)
        async with open_db(settings.db_path) as db:
            await db.execute(
                """
                INSERT INTO projects (
                    id, owner_id, title, original_video_path, duration_ms, status, created_at
                ) VALUES ('p1', 'legacy', 'Test', ?, 5000, 'processing', '2026-12-27T00:00:00Z')
                """,
                (str(video),),
            )
            await db.commit()

        with patch("backend.main.get_settings", return_value=settings):
            transport = ASGITransport(app=app)
            async with AsyncClient(transport=transport, base_url="http://testserver") as client:
                r = await client.post("/api/projects/p1/dub-sync", json={})
                assert r.status_code == 409

                cancelled = False

                async def _sleeper():
                    nonlocal cancelled
                    try:
                        await asyncio.sleep(30)
                    except asyncio.CancelledError:
                        cancelled = True
                        raise

                task = asyncio.create_task(_sleeper())
                _ACTIVE_DUB_TASKS["p1"] = task
                await asyncio.sleep(0)
                r_del = await client.delete("/api/projects/p1")
                assert r_del.status_code == 200
                assert cancelled is True
                assert "p1" not in _ACTIVE_DUB_TASKS

        cache = RequestCache(settings.db_path, settings.cache_audio_dir, max_live_calls=10, owner_id="legacy")
        runner = JobRunner(cache, settings)
        with pytest.raises(ProjectDeletedError):
            await runner._ensure_project_exists("missing_proj")

    asyncio.run(_seed_and_test())


def test_mock_provider_covers_all_11_target_languages() -> None:
    expected = {"hi-IN", "bn-IN", "ta-IN", "te-IN", "mr-IN", "en-IN", "gu-IN", "kn-IN", "ml-IN", "pa-IN", "od-IN"}
    assert expected.issubset(set(MOCK_LOCALIZATIONS.keys()))
    for lang in expected:
        assert len(MOCK_LOCALIZATIONS[lang]) >= 3


def test_default_translate_model_is_sarvam_105b() -> None:
    assert Settings(_env_file=None).sarvam_translate_model == "sarvam-105b"


def test_llm_36_for_30_split_retries_and_halves_without_caching_bad_row(tmp_path: Path) -> None:
    import json

    async def _run() -> None:
        settings = _make_test_settings(tmp_path, dry_run=False, max_live_api_calls=100)
        await init_db(settings.db_path)
        cache = RequestCache(settings.db_path, settings.cache_audio_dir, max_live_calls=100, owner_id="legacy")
        llm = SarvamLLMAdapter(cache, settings)
        segs = [
            {
                "id": f"orig_{i}",
                "order_index": i,
                "start_ms": i * 2000,
                "end_ms": (i + 1) * 2000,
                "source_text": f"Sentence one {i}. Sentence two {i}.",
            }
            for i in range(30)
        ]

        call_sizes: list[int] = []

        async def _fake_call(endpoint: str, payload: dict, model: str):
            user_data = json.loads(payload["messages"][1]["content"])
            in_segs = user_data["segments"]
            n = len(in_segs)
            call_sizes.append(n)
            # Simulate the 36-for-30 split on any call with >= 10 items (both initial & retry)
            if n >= 10:
                out_n = n + 6 if n == 30 else n + 2
                parsed = {
                    "segments": [
                        {
                            "id": f"seg_{idx:03d}",
                            "dub_text": f"विभाजित पंक्ति {idx}",
                            "emotion_label": "neutral",
                            "speaker_id": "rehan_hi_social",
                            "pro_params": {"pace": 1.0, "pitch": 0.0, "loudness": 1.0},
                        }
                        for idx in range(out_n)
                    ]
                }
            else:
                parsed = {
                    "segments": [
                        {
                            "id": f"seg_{idx:03d}",
                            "dub_text": f"सही हिंदी लाइन {in_segs[idx]['source_text']}",
                            "emotion_label": "neutral",
                            "speaker_id": "rehan_hi_social",
                            "pro_params": {"pace": 1.0, "pitch": 0.0, "loudness": 1.0},
                        }
                        for idx in range(n)
                    ]
                }
            raw = adapter_base.RawHTTPResult(
                status_code=200,
                headers={"content-type": "application/json"},
                body_bytes=json.dumps({"id": f"req-{len(call_sizes)}"}).encode("utf-8"),
                ttfa_ms=10.0,
                total_latency_ms=15.0,
                repro_curl="# mock",
            )
            return raw, parsed

        llm._call_llm_json = _fake_call  # type: ignore[method-assign]

        # 1) Direct _localize_single_batch with 30 items returning 36 -> retries once -> halves cleanly
        res_single = await llm._localize_single_batch(
            segs,
            target_language="hi-IN",
            localization_style="hinglish_creator",
            default_speaker_id="rehan_hi_social",
            source_language="en-IN",
        )
        assert len(res_single["segments"]) == 30
        assert [s["id"] for s in res_single["segments"]] == [f"orig_{i}" for i in range(30)]
        assert 30 in call_sizes and 15 in call_sizes and 7 in call_sizes

        # Verify NO poisoned mismatched row was ever stored in api_cache
        async with open_db(settings.db_path) as db:
            rows = await (await db.execute("SELECT request_json, response_body_json FROM api_cache WHERE product='llm'")).fetchall()
        assert rows
        for req_j, resp_j in rows:
            req_n = len(json.loads(json.loads(req_j)["messages"][1]["content"])["segments"])
            resp_n = len(json.loads(resp_j)["segments"])
            assert req_n == resp_n

        # 2) Public localize_batch chunks into <= 12-line calls
        call_sizes.clear()
        res_chunked = await llm.localize_batch(
            segs,
            target_language="hi-IN",
            localization_style="hinglish_creator",
            default_speaker_id="rehan_hi_social",
            source_language="en-IN",
        )
        assert max(call_sizes) <= 12
        assert len(res_chunked["segments"]) == 30
        assert [s["id"] for s in res_chunked["segments"]] == [f"orig_{i}" for i in range(30)]

    asyncio.run(_run())


def test_llm_single_segment_split_merges_dub_text(tmp_path: Path) -> None:
    import json

    async def _run() -> None:
        settings = _make_test_settings(tmp_path, dry_run=False, max_live_api_calls=10)
        await init_db(settings.db_path)
        cache = RequestCache(settings.db_path, settings.cache_audio_dir, max_live_calls=10, owner_id="legacy")
        llm = SarvamLLMAdapter(cache, settings)

        async def _fake_split_one(endpoint: str, payload: dict, model: str):
            parsed = {
                "segments": [
                    {"id": "seg_000", "dub_text": "पहला वाक्य।", "emotion_label": "neutral", "speaker_id": "rehan_hi_social", "pro_params": {}},
                    {"id": "seg_001", "dub_text": "दूसरा वाक्य।", "emotion_label": "neutral", "speaker_id": "rehan_hi_social", "pro_params": {}},
                    {"id": "seg_002", "dub_text": "तीसरा वाक्य।", "emotion_label": "neutral", "speaker_id": "rehan_hi_social", "pro_params": {}},
                ]
            }
            raw = adapter_base.RawHTTPResult(
                status_code=200,
                headers={"content-type": "application/json"},
                body_bytes=b'{"id": "req-merge"}',
                ttfa_ms=5.0,
                total_latency_ms=8.0,
                repro_curl="# mock",
            )
            return raw, parsed

        llm._call_llm_json = _fake_split_one  # type: ignore[method-assign]
        res = await llm.localize_batch(
            [{"id": "only_one", "order_index": 0, "start_ms": 0, "end_ms": 4000, "source_text": "One. Two. Three."}],
            target_language="hi-IN",
            localization_style="hinglish_creator",
            default_speaker_id="rehan_hi_social",
            source_language="en-IN",
        )
        assert len(res["segments"]) == 1
        assert res["segments"][0]["id"] == "only_one"
        assert res["segments"][0]["dub_text"] == "पहला वाक्य। दूसरा वाक्य। तीसरा वाक्य।"

    asyncio.run(_run())


def test_llm_rejects_poisoned_cache_row_on_read(tmp_path: Path) -> None:
    import json

    from backend.core.cache import compute_cache_key

    async def _run() -> None:
        settings = _make_test_settings(tmp_path, dry_run=False, max_live_api_calls=10)
        await init_db(settings.db_path)
        cache = RequestCache(settings.db_path, settings.cache_audio_dir, max_live_calls=10, owner_id="legacy")
        llm = SarvamLLMAdapter(cache, settings)
        segs = [
            {"id": f"c_{i}", "order_index": i, "start_ms": i * 1000, "end_ms": (i + 1) * 1000, "source_text": f"Hello {i}"}
            for i in range(3)
        ]
        ordinal_segs = [{**s, "_orig_id": str(s["id"]), "id": f"seg_{idx:03d}"} for idx, s in enumerate(segs)]
        endpoint = f"{settings.sarvam_base_url.rstrip('/')}/v2/chat/completions"
        messages = llm.build_messages(
            ordinal_segs, "hi-IN", "hinglish_creator", "rehan_hi_social", source_language="en-IN"
        )
        req_payload = {
            "model": settings.sarvam_llm_model,
            "messages": messages,
            "temperature": 0.3,
            "max_tokens": 8192,
            "reasoning_effort": "none",
        }
        ck = compute_cache_key("llm", settings.sarvam_llm_model, endpoint, req_payload)
        # Plant poisoned 5-for-3 cache row
        await cache.put(
            cache_key=ck,
            product="llm",
            model=settings.sarvam_llm_model,
            endpoint=endpoint,
            request_json=req_payload,
            response_status=200,
            response_headers={},
            response_body={
                "request_id": "poison",
                "model": settings.sarvam_llm_model,
                "segments": [
                    {"id": f"seg_{i:03d}", "dub_text": f"गलत {i}", "emotion_label": "neutral", "speaker_id": "rehan_hi_social", "pro_params": {}}
                    for i in range(5)
                ],
            },
            is_mock=False,
        )

        called = 0

        async def _fake_good(ep: str, payload: dict, model: str):
            nonlocal called
            called += 1
            parsed = {
                "segments": [
                    {"id": f"seg_{i:03d}", "dub_text": f"सही {i}", "emotion_label": "neutral", "speaker_id": "rehan_hi_social", "pro_params": {}}
                    for i in range(3)
                ]
            }
            raw = adapter_base.RawHTTPResult(
                status_code=200,
                headers={"content-type": "application/json"},
                body_bytes=b'{"id": "req-clean"}',
                ttfa_ms=5.0,
                total_latency_ms=8.0,
                repro_curl="# mock",
            )
            return raw, parsed

        llm._call_llm_json = _fake_good  # type: ignore[method-assign]
        res = await llm.localize_batch(
            segs,
            target_language="hi-IN",
            localization_style="hinglish_creator",
            default_speaker_id="rehan_hi_social",
            source_language="en-IN",
        )
        assert called == 1
        assert res["cache_hit"] is False
        assert [s["dub_text"] for s in res["segments"]] == ["सही 0", "सही 1", "सही 2"]

        # Subsequent read hits the freshly replaced valid cache entry with 0 extra calls
        res2 = await llm.localize_batch(
            segs,
            target_language="hi-IN",
            localization_style="hinglish_creator",
            default_speaker_id="rehan_hi_social",
            source_language="en-IN",
        )
        assert called == 1
        assert res2["cache_hit"] is True
        assert [s["dub_text"] for s in res2["segments"]] == ["सही 0", "सही 1", "सही 2"]

    asyncio.run(_run())


def test_advanced_filters_missing_audio_timestamps_and_float32_wav(tmp_path: Path) -> None:
    async def _run() -> None:
        sr = 44100
        t = np.arange(int(sr * 0.5), dtype=np.float32) / sr
        f32_wav = tmp_path / "seg_f32.wav"
        write_wav_float32(f32_wav, (0.3 * np.sin(2 * math.pi * 440.0 * t)).astype(np.float32), sr)

        out_wav = tmp_path / "master_adv.wav"
        _, updates, qa = await build_master_dubbed_wav(
            segments=[
                {"id": "s_missing", "order_index": 0, "start_ms": 0, "end_ms": 1000, "audio_path": None},
                {"id": "s_valid", "order_index": 1, "start_ms": 2500, "end_ms": 3500, "audio_path": str(f32_wav)},
            ],
            video_duration_ms=4000,
            out_wav_path=out_wav,
            master_sample_rate=sr,
            advanced_filters=True,
        )
        by_id = {u["id"]: u for u in updates}
        # Must keep s_missing's own start/end (0..1000), NOT leak s_valid's 2500..3500
        assert by_id["s_missing"]["scheduled_start_ms"] == 0
        assert by_id["s_missing"]["scheduled_end_ms"] == 1000
        assert by_id["s_missing"]["missing_audio"] is True
        assert out_wav.is_file()
        assert qa["missing_audio_ids"] == ["s_missing"]

    asyncio.run(_run())


def test_trim_clears_stale_stems_previews_and_metadata(tmp_path: Path) -> None:
    async def _run() -> None:
        settings = _make_test_settings(tmp_path, dry_run=True)
        await init_db(settings.db_path)
        pid = "trimproj001"
        orig_video = settings.uploads_dir / f"{pid}.mp4"
        orig_video.write_bytes(b"\x00" * 128)
        stems_dir = settings.uploads_dir / f"{pid}_stems"
        stems_dir.mkdir(parents=True, exist_ok=True)
        (stems_dir / "vocals.wav").write_bytes(b"RIFF" + b"\x00" * 60)
        (stems_dir / "background.wav").write_bytes(b"RIFF" + b"\x00" * 60)
        spk_preview = settings.uploads_dir / f"{pid}_spk_speaker_0.wav"
        spk_preview.write_bytes(b"RIFF" + b"\x00" * 60)
        dub_only = settings.exports_dir / f"{pid}_dub_only.wav"
        dub_only.write_bytes(b"RIFF" + b"\x00" * 60)

        async with open_db(settings.db_path) as db:
            await db.execute(
                """
                INSERT INTO projects (
                    id, owner_id, title, original_video_path, duration_ms, status,
                    speaker_map_json, mix_qa_json, cs_job_id, cs_status, created_at
                ) VALUES (?, 'legacy', 'TrimTest', ?, 5000, 'completed',
                    '{"detected":[{"label":"speaker_0"}]}', '{"preserve_background_stems":true}',
                    'cs-old', 'completed', '2026-12-27T00:00:00Z')
                """,
                (pid, str(orig_video)),
            )
            await db.commit()

        async def _fake_trim(src: Path, dst: Path, start_ms: int, end_ms: int) -> Path:
            dst.write_bytes(b"\x00" * 128)
            return dst

        async def _fake_probe(p: Path) -> dict:
            return {"duration_ms": 2000, "width": 640, "height": 360, "fps": 30.0, "audio_sample_rate": 44100}

        with (
            patch("backend.main.get_settings", return_value=settings),
            patch("backend.main.trim_video_lossless", side_effect=_fake_trim),
            patch("backend.main.probe_video", side_effect=_fake_probe),
        ):
            transport = ASGITransport(app=app)
            async with AsyncClient(transport=transport, base_url="http://testserver") as client:
                r = await client.post(f"/api/projects/{pid}/trim", json={"start_ms": 500, "end_ms": 2500})
                assert r.status_code == 200
                data = r.json()
                assert data["has_stems"] is False
                assert data["detected_speakers"] == []
                assert data["mix_qa"] == {}
                assert data["cs_status"] == ""
                assert data["cs_job_id"] is None

        assert not stems_dir.exists()
        assert not spk_preview.exists()
        assert not dub_only.exists()

    asyncio.run(_run())


def test_cleanup_preserves_active_session_and_referenced_cache(tmp_path: Path) -> None:
    from datetime import datetime, timedelta, timezone
    from backend.core.cleanup import cleanup_expired_data

    async def _run() -> None:
        settings = Settings(
            DATA_DIR=str(tmp_path / "data"),
            DRY_RUN=True,
            PUBLIC_DEMO_MODE=True,
            SESSION_TTL_HOURS=1,
            SARVAM_API_KEY="sk_test_fake",
        )
        settings.ensure_dirs()
        await init_db(settings.db_path)

        old_ts = (datetime.now(timezone.utc) - timedelta(hours=3)).isoformat()
        fresh_ts = (datetime.now(timezone.utc) - timedelta(minutes=2)).isoformat()
        ref_wav = settings.cache_audio_dir / "ref_key.wav"
        ref_wav.write_bytes(b"RIFF" + b"\x00" * 64)
        orphan_wav = settings.cache_audio_dir / "orphan_key.wav"
        orphan_wav.write_bytes(b"RIFF" + b"\x00" * 64)

        async with open_db(settings.db_path) as db:
            # Active user: old updated_at, fresh last_seen_at -> MUST survive
            await db.execute(
                "INSERT INTO user_sessions (owner_id, encrypted_api_key, dry_run, max_live_api_calls, last_seen_at, updated_at) "
                "VALUES ('active_u', 'enc_key', 0, 25, ?, ?)",
                (fresh_ts, old_ts),
            )
            # Stale user: old updated_at and old last_seen_at -> MUST be deleted
            await db.execute(
                "INSERT INTO user_sessions (owner_id, encrypted_api_key, dry_run, max_live_api_calls, last_seen_at, updated_at) "
                "VALUES ('stale_u', 'enc_key', 0, 25, ?, ?)",
                (old_ts, old_ts),
            )
            # Fresh project referencing an old api_cache audio row
            await db.execute(
                "INSERT INTO projects (id, owner_id, title, original_video_path, duration_ms, status, created_at) "
                "VALUES ('fresh_p', 'active_u', 'Fresh', '/tmp/x.mp4', 2000, 'completed', ?)",
                (fresh_ts,),
            )
            await db.execute(
                "INSERT INTO segments (id, project_id, order_index, start_ms, end_ms, source_text, beta_cache_key) "
                "VALUES ('seg_1', 'fresh_p', 0, 0, 1000, 'hi', 'ref_key')"
            )
            await db.execute(
                "INSERT INTO api_cache (cache_key, owner_id, product, model, endpoint, request_json, audio_path, created_at) "
                "VALUES ('ref_key', 'active_u', 'tts', 'bulbul:v4-pro', '/tts', '{}', ?, ?)",
                (str(ref_wav), old_ts),
            )
            await db.execute(
                "INSERT INTO api_cache (cache_key, owner_id, product, model, endpoint, request_json, audio_path, created_at) "
                "VALUES ('orphan_key', 'stale_u', 'tts', 'bulbul:v4-pro', '/tts', '{}', ?, ?)",
                (str(orphan_wav), old_ts),
            )
            await db.commit()

        await cleanup_expired_data(settings)

        async with open_db(settings.db_path) as db:
            owners = {r[0] for r in await (await db.execute("SELECT owner_id FROM user_sessions")).fetchall()}
            keys = {r[0] for r in await (await db.execute("SELECT cache_key FROM api_cache")).fetchall()}

        assert "active_u" in owners
        assert "stale_u" not in owners
        assert "ref_key" in keys and ref_wav.is_file()
        assert "orphan_key" not in keys and not orphan_wav.exists()

    asyncio.run(_run())


def test_tts_email_normalization_respects_pro_500_char_limit(tmp_path: Path) -> None:
    from backend.config import PRO_MAX_CHARS

    async def _run() -> None:
        settings = _make_test_settings(tmp_path, dry_run=True)
        await init_db(settings.db_path)
        cache = RequestCache(settings.db_path, settings.cache_audio_dir, max_live_calls=10, owner_id="legacy")
        tts = SarvamTTSAdapter(cache, settings)
        long_prefix = "यह एक बहुत लंबा वाक्य है " * 19
        text_with_email = f"{long_prefix} संपर्क करें support@example.co.in पर।"
        assert len(text_with_email) > 450

        _, _, qa = await tts.synthesize_segment(
            dub_text=text_with_email,
            language_code="hi-IN",
            speaker_id="rehan_hi_social",
            pro_params={"emotion_tag": "happy", "sound_tags": ["LAUGH"]},
            target="beta",
        )
        sent_text = str(qa["raw_request"]["text"])
        assert len(sent_text) <= PRO_MAX_CHARS

    asyncio.run(_run())


def test_validate_speaker_rejects_v4_and_extra_pro_on_v3() -> None:
    from backend.config import resolve_tts_model_for_speaker, validate_speaker_for_model

    with pytest.raises(ValueError, match="v4 persona"):
        validate_speaker_for_model("chirag_hi_social", "bulbul:v3")
    with pytest.raises(ValueError, match="v4 persona"):
        validate_speaker_for_model("ashis_or_customer", "bulbul:v3")
    with pytest.raises(ValueError, match="v4 persona"):
        resolve_tts_model_for_speaker("chirag_hi_social", model_override="bulbul:v3")


def test_patch_segment_validation_export_zero_duck_and_indic_filename(tmp_path: Path) -> None:
    async def _run() -> None:
        settings = _make_test_settings(tmp_path, dry_run=True)
        await init_db(settings.db_path)
        pid = "patchproj01"
        vid = settings.uploads_dir / f"{pid}.mp4"
        vid.write_bytes(b"\x00" * 64)
        exp_mp4 = settings.exports_dir / f"{pid}_dubbed.mp4"
        exp_mp4.write_bytes(b"\x00" * 64)

        async with open_db(settings.db_path) as db:
            await db.execute(
                """
                INSERT INTO projects (
                    id, owner_id, title, original_video_path, exported_mp4_path, duration_ms,
                    original_duck_volume, mix_qa_json, status, created_at
                ) VALUES (?, 'legacy', 'हिंदी वीडियो', ?, ?, 3000, 0.0, '{"preserve_background_stems":true}', 'completed', '2026-12-27T00:00:00Z')
                """,
                (pid, str(vid), str(exp_mp4)),
            )
            await db.execute(
                """
                INSERT INTO segments (
                    id, project_id, order_index, start_ms, end_ms, source_text, dub_text,
                    speaker_id, tts_model, pro_params_json
                ) VALUES ('seg_patch_1', ?, 0, 0, 1500, 'Hello', 'नमस्ते', 'rehan_hi_social', 'bulbul:v4-pro', '{}')
                """,
                (pid,),
            )
            await db.commit()

        captured_duck: list[float] = []

        async def _fake_rebuild(self, project_id: str, **kwargs):
            captured_duck.append(float(kwargs["original_duck_volume"]))
            return {}

        with (
            patch("backend.main.get_settings", return_value=settings),
            patch.object(JobRunner, "rebuild_and_export", _fake_rebuild),
        ):
            transport = ASGITransport(app=app)
            async with AsyncClient(transport=transport, base_url="http://testserver") as client:
                # Invalid pro_params rejected with 400
                r_bad = await client.patch("/api/segments/seg_patch_1", json={"pro_params": {"pace": 9.9}})
                assert r_bad.status_code == 400

                # Switching speaker to v3-only updates tts_model to bulbul:v3
                r_ok = await client.patch("/api/segments/seg_patch_1", json={"speaker_id": "shubh"})
                assert r_ok.status_code == 200
                assert r_ok.json()["segments"][0]["tts_model"] == "bulbul:v3"

                # Omitting original_duck_volume preserves explicit 0.0 even when preserve_background_stems=True
                r_exp = await client.post(f"/api/projects/{pid}/export", json={"srt_mode": "dub"})
                assert r_exp.status_code == 200
                assert captured_duck == [0.0]

                # Indic title with matras keeps combining marks in Content-Disposition filename
                from urllib.parse import unquote

                r_dl = await client.get(f"/api/projects/{pid}/export/mp4")
                assert r_dl.status_code == 200
                cd_decoded = unquote(r_dl.headers.get("content-disposition", ""))
                assert "हिंदी" in cd_decoded
                assert "वीडियो" in cd_decoded

    asyncio.run(_run())


def test_stt_chunked_clamps_boundary_timestamp_inversion(tmp_path: Path) -> None:
    from backend.adapters.sarvam_stt import SarvamSTTAdapter

    async def _run() -> None:
        settings = _make_test_settings(tmp_path, dry_run=True)
        await init_db(settings.db_path)
        cache = RequestCache(settings.db_path, settings.cache_audio_dir, max_live_calls=10, owner_id="legacy")
        stt = SarvamSTTAdapter(cache, settings)
        wav = _make_sine_wav(tmp_path / "long.wav", sr=16000, dur_sec=1.0)

        async def _fake_split(path: Path, out_dir: Path, max_chunk_sec: float = 28.0):
            return [(wav, 0), (wav, 28000)]

        async def _fake_chunk(chunk_path: Path, language_code: str = "unknown", mode: str = "transcribe", offset_ms: int = 0):
            if offset_ms == 0:
                return {
                    "transcript": "First chunk ends late.",
                    "language_code": "en-IN",
                    "words": [
                        {"text": "First", "start": 0.1, "end": 0.5},
                        {"text": "ends", "start": 27.6, "end": 28.05},
                        {"text": "late.", "start": 28.06, "end": 28.20},
                    ],
                    "cache_hit": False,
                }
            return {
                "transcript": "Second chunk starts early.",
                "language_code": "en-IN",
                "words": [
                    {"text": "Second", "start": 28.00, "end": 28.40},
                    {"text": "early.", "start": 28.50, "end": 29.00},
                ],
                "cache_hit": False,
            }

        stt.transcribe_chunk = _fake_chunk  # type: ignore[method-assign]
        with patch("backend.adapters.sarvam_stt.split_audio_on_silence", side_effect=_fake_split):
            res = await stt.transcribe_file(wav, language_code="en-IN")
        assert len(res["segments"]) >= 1
        starts = [w["start"] for w in res["words"]]
        assert starts == sorted(starts)

    asyncio.run(_run())


def test_delete_cancels_active_content_studio_task_and_releases_locks(tmp_path: Path) -> None:
    from backend.adapters.sarvam_content_studio import _CS_SYNC_LOCKS
    from backend.core.job_runner import _REBUILD_LOCKS
    from backend.main import _ACTIVE_CS_TASKS

    async def _run() -> None:
        settings = _make_test_settings(tmp_path, dry_run=True)
        await init_db(settings.db_path)
        vid = settings.uploads_dir / "csdel.mp4"
        vid.write_bytes(b"\x00" * 64)
        async with open_db(settings.db_path) as db:
            await db.execute(
                "INSERT INTO projects (id, owner_id, title, original_video_path, duration_ms, status, cs_status, created_at) "
                "VALUES ('csdel', 'legacy', 'CS Del', ?, 3000, 'completed', 'processing', '2026-12-27T00:00:00Z')",
                (str(vid),),
            )
            await db.commit()

        cs_cancelled = False

        async def _cs_sleeper():
            nonlocal cs_cancelled
            try:
                await asyncio.sleep(30)
            except asyncio.CancelledError:
                cs_cancelled = True
                raise

        _ACTIVE_CS_TASKS["csdel"] = asyncio.create_task(_cs_sleeper())
        _REBUILD_LOCKS["csdel"] = asyncio.Lock()
        _CS_SYNC_LOCKS["csdel"] = asyncio.Lock()
        await asyncio.sleep(0)

        with patch("backend.main.get_settings", return_value=settings):
            transport = ASGITransport(app=app)
            async with AsyncClient(transport=transport, base_url="http://testserver") as client:
                r = await client.delete("/api/projects/csdel")
                assert r.status_code == 200

        assert cs_cancelled is True
        assert "csdel" not in _ACTIVE_CS_TASKS
        assert "csdel" not in _REBUILD_LOCKS
        assert "csdel" not in _CS_SYNC_LOCKS

    asyncio.run(_run())

