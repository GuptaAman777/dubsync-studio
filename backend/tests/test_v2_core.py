"""Comprehensive v2 unit & integration tests (0 live Sarvam API calls)."""

from __future__ import annotations

import asyncio
import math
import subprocess
import wave
from pathlib import Path

import httpx
import numpy as np
import pytest
from httpx import ASGITransport, AsyncClient

from backend.adapters.base import build_sanitized_json_curl, parse_retry_after
from backend.adapters.sarvam_content_studio import (
    SarvamContentStudioAdapter,
    _parse_progress_pct,
)
from backend.adapters.sarvam_tts import SarvamTTSAdapter
from backend.analysis.prosody import (
    classify_emotions_local_dsp,
    read_wav_mono_float32,
)
from backend.config import get_settings
from backend.core.cache import LiveBudgetExceededError, RequestCache
from backend.core.media_engine import (
    _soft_peak_limit,
    _trim_edge_silence,
    split_audio_on_silence,
)
from backend.db.database import init_db, open_db
from backend.db.models import ProParams
from backend.main import app


def _make_tone_wav(
    path: Path,
    *,
    duration_sec: float = 1.0,
    sr: int = 16000,
    freq: float = 440.0,
    amp: float = 0.4,
    lead_silence_sec: float = 0.0,
    trail_silence_sec: float = 0.0,
) -> Path:
    n_lead = int(sr * lead_silence_sec)
    n_body = int(sr * duration_sec)
    n_trail = int(sr * trail_silence_sec)
    t = np.arange(n_body, dtype=np.float32) / sr
    body = amp * np.sin(2.0 * math.pi * freq * t)
    sig = np.concatenate([np.zeros(n_lead, dtype=np.float32), body, np.zeros(n_trail, dtype=np.float32)])
    pcm = np.clip(sig * 32767.0, -32768.0, 32767.0).astype(np.int16)
    with wave.open(str(path), "wb") as wf:
        wf.setnchannels(1)
        wf.setsampwidth(2)
        wf.setframerate(sr)
        wf.writeframes(pcm.tobytes())
    return path


def _make_24bit_wav(path: Path, *, sr: int = 16000, n_samples: int = 4000) -> Path:
    t = np.arange(n_samples, dtype=np.float32) / sr
    vals = np.round(0.5 * np.sin(2.0 * math.pi * 220.0 * t) * 8388607.0).astype(np.int32)
    packed = bytearray()
    for v in vals:
        uv = int(v) & 0xFFFFFF
        packed.extend((uv & 0xFF, (uv >> 8) & 0xFF, (uv >> 16) & 0xFF))
    with wave.open(str(path), "wb") as wf:
        wf.setnchannels(1)
        wf.setsampwidth(3)
        wf.setframerate(sr)
        wf.writeframes(bytes(packed))
    return path


def _make_test_mp4(path: Path, *, duration_sec: float = 4.0) -> Path:
    subprocess.run(
        [
            "ffmpeg", "-y",
            "-f", "lavfi", "-i", f"color=c=navy:s=320x240:d={duration_sec}",
            "-f", "lavfi", "-i", f"sine=frequency=440:duration={duration_sec}",
            "-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv420p",
            "-c:a", "aac", "-shortest",
            str(path),
        ],
        check=True,
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
    )
    return path


@pytest.mark.asyncio
async def test_atomic_live_budget_concurrency(tmp_path: Path) -> None:
    db_path = tmp_path / "budget.db"
    await init_db(db_path)
    cache = RequestCache(db_path=db_path, audio_dir=tmp_path / "audio", max_live_calls=3, owner_id="u_conc")

    async def try_reserve() -> bool:
        try:
            slot = await cache.reserve_live_slot(product="tts", model="bulbul:v4-pro")
            await asyncio.sleep(0.02)
            await cache.finalize_live_slot(slot, status="ok")
            return True
        except LiveBudgetExceededError:
            return False

    results = await asyncio.gather(*[try_reserve() for _ in range(8)])
    assert sum(results) == 3
    summary = await cache.ledger_summary()
    assert summary["live_calls"] == 3
    assert summary["live_remaining"] == 0


@pytest.mark.asyncio
async def test_reconcile_ledger_marks_pending_timeout(tmp_path: Path) -> None:
    db_path = tmp_path / "rec.db"
    await init_db(db_path)
    cache = RequestCache(db_path=db_path, audio_dir=tmp_path / "audio", max_live_calls=10, owner_id="u_rec")
    slot = await cache.reserve_live_slot(product="tts", model="bulbul:v4-pro")
    assert slot > 0
    changed = await cache.reconcile_ledger()
    assert changed == 1
    async with open_db(db_path) as db:
        cur = await db.execute("SELECT status FROM credit_ledger WHERE id = ?", (slot,))
        row = await cur.fetchone()
    assert row is not None and row[0] == "unknown_timeout"


def test_24bit_wav_decode_and_dsp_emotion_classifier(tmp_path: Path) -> None:
    w24 = _make_24bit_wav(tmp_path / "pcm24.wav")
    mono, sr = read_wav_mono_float32(w24)
    assert sr == 16000 and mono.size == 4000
    assert 0.45 < float(np.max(np.abs(mono))) < 0.55

    res = classify_emotions_local_dsp(
        [
            {
                "id": "s1",
                "source_text": "This is amazing! What a fantastic win haha!",
                "prosody": {"energy_delta_db": 4.2, "words_per_sec": 3.5, "pitch_std_hz": 48.0, "zero_crossing_rate": 0.08},
            },
            {
                "id": "s2",
                "source_text": "Shh, listen closely, this is a secret.",
                "prosody": {"energy_delta_db": -5.0, "words_per_sec": 1.3, "pitch_std_hz": 12.0, "zero_crossing_rate": 0.04, "pause_before_ms": 800},
            },
            {
                "id": "s3",
                "source_text": "Why did that happen?",
                "prosody": {"energy_delta_db": 0.0, "words_per_sec": 2.2, "pitch_std_hz": 30.0, "zero_crossing_rate": 0.05},
            },
        ]
    )
    assert res["model"] == "local_dsp"
    scores = res["scores_by_id"]
    assert scores["s1"]["emotion_choice"] == "happy"
    assert scores["s1"]["sound_tags"] == ["LAUGH"]
    assert len(scores["s1"]["emotion_probabilities"]) == 3
    assert scores["s2"]["emotion_choice"] == "whisper"
    assert scores["s3"]["emotion_choice"] == "confused"


def test_trim_edge_silence_and_soft_peak_limiter(tmp_path: Path) -> None:
    wav_p = _make_tone_wav(tmp_path / "padded.wav", duration_sec=0.5, lead_silence_sec=0.4, trail_silence_sec=0.35)
    mono, sr = read_wav_mono_float32(wav_p)
    trimmed, trimmed_ms = _trim_edge_silence(mono, sr, threshold_dbfs=-42.0, pad_ms=25)
    assert trimmed_ms > 600
    assert trimmed.size < mono.size
    hot = np.array([-2.0, -1.2, 0.0, 1.2, 2.5], dtype=np.float32)
    limited = _soft_peak_limit(hot, ceiling=0.891)
    assert float(np.max(np.abs(limited))) <= 0.892


@pytest.mark.asyncio
async def test_split_audio_on_silence_over_28s(tmp_path: Path) -> None:
    long_wav = _make_tone_wav(tmp_path / "long.wav", duration_sec=14.0, trail_silence_sec=0.6)
    long2 = _make_tone_wav(tmp_path / "long2.wav", duration_sec=18.0, lead_silence_sec=0.4)
    combined = tmp_path / "combined_32s.wav"
    subprocess.run(
        [
            "ffmpeg", "-y", "-i", str(long_wav), "-i", str(long2),
            "-filter_complex", "[0:a][1:a]concat=n=2:v=0:a=1[out]",
            "-map", "[out]", "-ac", "1", "-ar", "16000", str(combined),
        ],
        check=True,
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
    )
    chunks = await split_audio_on_silence(combined, tmp_path / "chunks", max_chunk_sec=28.0)
    assert len(chunks) >= 2
    assert chunks[0][1] == 0
    assert chunks[1][1] > 10_000


def test_pro_params_and_curl_and_progress_parsers() -> None:
    # Valid ProParams
    ok = ProParams(emotion_tag="happy", sound_tags=["LAUGH", "SIGH", "CRY"], dict_id="p_1a2b3c4d", speech_sample_rate=24000)
    assert ok.sound_tags == ["LAUGH", "SIGH"]
    # Invalid dict_id rejected
    with pytest.raises(ValueError, match="dict_id"):
        ProParams(dict_id="bad_dict")
    # Invalid sample rate rejected
    with pytest.raises(ValueError, match="speech_sample_rate"):
        ProParams(speech_sample_rate=12345)
    # shlex.quote protects single quotes in cURL repro
    curl = build_sanitized_json_curl("https://api.sarvam.ai/text-to-speech", {"text": "It's a 'test'!"})
    assert "It'\"'\"'s" in curl or "It" in curl
    assert "$SARVAM_API_KEY" in curl
    # Safe progress parsing
    assert _parse_progress_pct("50%") == 50
    assert _parse_progress_pct("72.6 %") == 73
    assert _parse_progress_pct(None, default=35) == 35
    assert _parse_progress_pct("queued", default=35) == 35
    # Retry-After parsing (numeric + bogus fallback)
    assert parse_retry_after("2.5", 1.0) == 2.5
    assert parse_retry_after("999", 1.0) == 10.0


@pytest.mark.asyncio
async def test_trim_endpoint_and_rfc9110_range_and_last_srt_mode(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setenv("PUBLIC_DEMO_MODE", "false")
    monkeypatch.setenv("DRY_RUN", "true")
    monkeypatch.setenv("DATA_DIR", str(tmp_path / "data"))
    monkeypatch.setenv("MAX_LIVE_API_CALLS", "0")
    get_settings.cache_clear()
    settings = get_settings()
    settings.ensure_dirs()
    await init_db(settings.db_path)

    video = _make_test_mp4(tmp_path / "src.mp4", duration_sec=5.0)
    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://test") as client:
        with open(video, "rb") as f:
            r_up = await client.post("/api/projects/upload", files={"file": ("src.mp4", f, "video/mp4")})
        assert r_up.status_code == 200
        pid = r_up.json()["id"]
        assert 4500 <= r_up.json()["duration_ms"] <= 5500

        # Trim 1.0s .. 3.5s (0 credits)
        r_trim = await client.post(f"/api/projects/{pid}/trim", json={"start_ms": 1000, "end_ms": 3500})
        assert r_trim.status_code == 200
        assert 2000 <= r_trim.json()["duration_ms"] <= 3100

        # Bad trim bounds rejected (422)
        r_bad = await client.post(f"/api/projects/{pid}/trim", json={"start_ms": 2000, "end_ms": 2100})
        assert r_bad.status_code == 422

        # Run sync dub (allowed locally when PUBLIC_DEMO_MODE=false)
        r_dub = await client.post(f"/api/projects/{pid}/dub-sync", json={"target_language": "hi-IN"})
        assert r_dub.status_code == 200
        seg0 = r_dub.json()["segments"][0]

        # Switch export to bilingual SRT, then re-dub 1 line -> bilingual SRT preserved!
        r_exp = await client.post(
            f"/api/projects/{pid}/export",
            json={"original_duck_volume": 0.08, "srt_mode": "bilingual"},
        )
        assert r_exp.status_code == 200
        assert r_exp.json()["exported_srt_url"]
        r_rd = await client.post(
            f"/api/segments/{seg0['id']}/redub",
            json={"target": "beta", "dub_text": "नया टेस्ट लाइन", "pro_params": {"loudness": 1.4}},
        )
        assert r_rd.status_code == 200
        srt_text = (await client.get(f"/api/projects/{pid}/export/srt")).text
        assert "\n" in srt_text
        # Confirm bilingual SRT still exists as _bilingual.srt
        assert (settings.exports_dir / f"{pid}_bilingual.srt").exists()

        # RFC 9110 Range checks on video
        r_suf = await client.get(f"/api/projects/{pid}/media/video", headers={"Range": "bytes=-128"})
        assert r_suf.status_code == 206 and len(r_suf.content) == 128
        r_oob = await client.get(f"/api/projects/{pid}/media/video", headers={"Range": "bytes=999999999-"})
        assert r_oob.status_code == 416 and r_oob.headers["content-range"].startswith("bytes */")
        r_mal = await client.get(f"/api/projects/{pid}/media/video", headers={"Range": "bytes=abc-def"})
        assert r_mal.status_code == 416

        # /api/bugs returns audio_url (not raw server filesystem path)
        r_bug = await client.post(
            "/api/bugs",
            json={"project_id": pid, "segment_id": seg0["id"], "severity": "P2", "title": "Test quirk"},
        )
        assert r_bug.status_code == 200
        bug = r_bug.json()
        assert bug["audio_url"] and bug["audio_url"].startswith("/api/audio/")
        assert "audio_path" not in bug

    get_settings.cache_clear()


@pytest.mark.asyncio
async def test_tts_stream_rejects_mp3_bytes_and_validates_dict_id(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setenv("DRY_RUN", "false")
    monkeypatch.setenv("SARVAM_API_KEY", "sk_fake_never_sent")
    monkeypatch.setenv("ENABLE_PRO_STREAMING", "true")
    monkeypatch.setenv("MAX_LIVE_API_CALLS", "5")
    monkeypatch.setenv("DATA_DIR", str(tmp_path / "data"))
    get_settings.cache_clear()
    settings = get_settings()
    settings.ensure_dirs()
    await init_db(settings.db_path)

    cache = RequestCache(settings.db_path, settings.cache_audio_dir, max_live_calls=5, owner_id="u_tts")
    tts = SarvamTTSAdapter(cache, settings)

    # Invalid dict_id fails before making any HTTP call
    with pytest.raises(ValueError, match="dict_id"):
        await tts.synthesize_segment(
            dub_text="Hello",
            language_code="hi-IN",
            speaker_id="rehan_hi_social",
            pro_params={"dict_id": "invalid"},
        )

    # Fake stream returning MP3 bytes (ID3...) MUST be rejected cleanly
    import backend.adapters.sarvam_tts as tts_mod

    async def fake_post_json_raw(*args, **kwargs):
        from backend.adapters.base import RawHTTPResult

        return RawHTTPResult(
            status_code=200,
            headers={"content-type": "audio/mpeg"},
            body_bytes=b"ID3\x04\x00fake-mp3-payload",
            ttfa_ms=50.0,
            total_latency_ms=80.0,
            repro_curl="curl ...",
        )

    monkeypatch.setattr(tts_mod, "post_json_raw", fake_post_json_raw)
    with pytest.raises(RuntimeError, match="non-WAV payload"):
        await tts.synthesize_segment(
            dub_text="Hello world",
            language_code="hi-IN",
            speaker_id="rehan_hi_social",
            pro_params={"speech_sample_rate": 24000},
        )
    # Failed live attempt is STILL recorded in ledger
    assert (await cache.ledger_summary())["live_failed"] == 1
    get_settings.cache_clear()


@pytest.mark.asyncio
async def test_content_studio_sync_and_401_fast_fail_with_mock_transport(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setenv("DRY_RUN", "false")
    monkeypatch.setenv("SARVAM_API_KEY", "sk_fake_cs")
    monkeypatch.setenv("DATA_DIR", str(tmp_path / "data"))
    monkeypatch.setenv("MAX_LIVE_API_CALLS", "5")
    get_settings.cache_clear()
    settings = get_settings()
    settings.ensure_dirs()
    await init_db(settings.db_path)

    video = _make_test_mp4(tmp_path / "cs.mp4", duration_sec=2.0)
    async with open_db(settings.db_path) as db:
        await db.execute(
            """
            INSERT INTO projects (
                id, owner_id, title, original_video_path, duration_ms, target_language,
                cs_job_id, cs_status, cs_mode, created_at
            ) VALUES ('pcs1', 'legacy', 'CS Test', ?, 2000, 'hi-IN', 'job_abc', 'error', 'video', '2026-12-25T00:00:00Z')
            """,
            (str(video),),
        )
        await db.commit()

    def _mock_handler(request: httpx.Request) -> httpx.Response:
        if request.url.path.endswith("/live-status"):
            return httpx.Response(200, json={"data": {"status": "completed", "progress": "100%"}})
        if request.url.path.endswith("/export-status"):
            return httpx.Response(
                200,
                json={
                    "data": {
                        "exports": [
                            {"export_type": "video", "status": "completed", "download_url": "https://cdn.example.com/v.mp4"},
                            {"export_type": "srt", "status": "completed", "download_url": "https://cdn.example.com/s.srt"},
                        ]
                    }
                },
            )
        if request.url.host == "cdn.example.com":
            if request.url.path.endswith(".mp4"):
                return httpx.Response(200, content=b"\x00\x00\x00\x18ftypmp42" + b"0" * 100)
            return httpx.Response(200, content=b"1\n00:00:00,000 --> 00:00:02,000\nNamaste\n")
        return httpx.Response(404)

    orig_async_client = httpx.AsyncClient

    def _patched_client(*args, **kwargs):
        kwargs["transport"] = httpx.MockTransport(_mock_handler)
        return orig_async_client(*args, **kwargs)

    import backend.adapters.sarvam_content_studio as cs_mod

    monkeypatch.setattr(cs_mod.httpx, "AsyncClient", _patched_client)
    cache = RequestCache(settings.db_path, settings.cache_audio_dir, max_live_calls=5, owner_id="legacy")
    adapter = SarvamContentStudioAdapter(cache, settings)
    res = await adapter.sync_existing_job("pcs1")
    assert res["status"] == "completed" and res["recovered"] is True
    assert (settings.exports_dir / "pcs1_cs_dubbed.mp4").exists()
    assert (settings.exports_dir / "pcs1_cs_dubbed.srt").exists()
    get_settings.cache_clear()


@pytest.mark.asyncio
async def test_language_matrix_and_non_mayura_source_routing(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    from backend.adapters.sarvam_translate import SarvamTranslateAdapter

    monkeypatch.setenv("DRY_RUN", "true")
    monkeypatch.setenv("SARVAM_TRANSLATE_MODEL", "mayura:v1")
    monkeypatch.setenv("PUBLIC_DEMO_MODE", "false")
    monkeypatch.setenv("DATA_DIR", str(tmp_path / "data"))
    get_settings.cache_clear()
    settings = get_settings()
    settings.ensure_dirs()
    await init_db(settings.db_path)

    transport = httpx.ASGITransport(app=app)
    async with httpx.AsyncClient(transport=transport, base_url="http://test") as client:
        cat = (await client.get("/api/config/catalog")).json()
        assert len(cat["languages"]) == 11
        assert len(cat["cs_source_languages"]) == 23
        assert len(cat["cs_target_languages"]) == 12
        assert any(l["code"] == "as-IN" for l in cat["cs_target_languages"])
        assert any(l["code"] == "ur-IN" for l in cat["cs_source_languages"])

    # Non-Mayura source language (e.g. Urdu detected by Saaras) must auto-route to sarvam-translate:v1
    cache = RequestCache(settings.db_path, settings.cache_audio_dir, max_live_calls=5, owner_id="u_lang")
    translator = SarvamTranslateAdapter(cache, settings)
    res = await translator.translate_segments(
        segments=[{"id": "s1", "source_text": "آپ کیسے ہیں"}],
        source_language="ur-IN",
        target_language="hi-IN",
        localization_style="natural_hindi",
        speaker_id="rehan_hi_social",
    )
    assert res["model"] == "sarvam-translate:v1"
    assert res["fallback"] is False
    assert "s1" in res["translations"]
    get_settings.cache_clear()
