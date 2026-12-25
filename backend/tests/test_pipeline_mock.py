"""Gate 2 E2E test suite in DRY_RUN=true mode + 100% cache hit & security verification."""

from __future__ import annotations

import subprocess
from pathlib import Path

import pytest
from httpx import ASGITransport, AsyncClient

from backend.adapters.sarvam_tts import format_tagged_text, strip_pro_tags
from backend.config import Settings, get_settings
from backend.core.cache import LiveBudgetExceededError, RequestCache
from backend.core.segment_pipeline import SegmentPipeline
from backend.db.database import init_db
from backend.main import app


def _make_sample_mp4(path: Path, duration_sec: int = 6) -> Path:
    cmd = [
        "ffmpeg", "-y",
        "-f", "lavfi", "-i", f"testsrc=duration={duration_sec}:size=320x240:rate=24",
        "-f", "lavfi", "-i", f"sine=frequency=220:duration={duration_sec}",
        "-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "aac", "-shortest",
        str(path),
    ]
    subprocess.run(cmd, check=True, stdout=subprocess.PIPE, stderr=subprocess.PIPE)
    return path


def test_tag_formatting_and_baseline_stripping() -> None:
    tagged = format_tagged_text(
        "<sad>Old tag [LAUGH] नमस्ते दोस्तों!",
        {"emotion_tag": "happy", "sound_tags": ["LAUGH", "SIGH", "INVALID_TAG"]},
    )
    assert tagged.startswith("<happy>")
    assert "<sad>" not in tagged
    assert "[LAUGH]" in tagged
    assert "[SIGH]" in tagged
    assert "INVALID_TAG" not in tagged

    stripped = strip_pro_tags(tagged)
    assert "<happy>" not in stripped
    assert "[LAUGH]" not in stripped
    assert "नमस्ते दोस्तों!" in stripped


def test_extract_json_object_guards_empty_or_none() -> None:
    from backend.adapters.sarvam_llm import _extract_json_object

    with pytest.raises(ValueError, match="empty content"):
        _extract_json_object(None)
    with pytest.raises(ValueError, match="empty content"):
        _extract_json_object("   ")
    assert _extract_json_object('```json\n{"segments": []}\n```') == {"segments": []}


@pytest.mark.asyncio
async def test_e2e_dry_run_cache_and_feedback(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    # Isolate DB & storage per test and plant a fake secret to verify masking
    fake_secret = "sk_sarvam_SUPER_SECRET_TEST_12345"
    monkeypatch.setenv("DRY_RUN", "true")
    monkeypatch.setenv("DATA_DIR", str(tmp_path / "data"))
    monkeypatch.setenv("SARVAM_API_KEY", fake_secret)
    monkeypatch.setenv("MAX_LIVE_API_CALLS", "5")
    get_settings.cache_clear()
    settings = get_settings()
    settings.ensure_dirs()
    await init_db(settings.db_path)

    video_path = _make_sample_mp4(tmp_path / "demo.mp4", duration_sec=6)

    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://test") as client:
        # Health & catalog
        r_health = await client.get("/api/health")
        assert r_health.status_code == 200
        assert r_health.json()["dry_run"] is True
        assert r_health.json()["models"]["tts_beta"] == "bulbul:v4-pro"
        assert r_health.json()["models"]["stt"] == "saaras:v4"
        assert r_health.json()["models"]["llm"] == "sarvam-105b"

        # Upload project 1
        with open(video_path, "rb") as f:
            r_up = await client.post(
                "/api/projects/upload",
                files={"file": ("demo.mp4", f, "video/mp4")},
                data={"target_language": "hi-IN", "localization_style": "hinglish_creator"},
            )
        assert r_up.status_code == 200
        proj_id = r_up.json()["id"]

        # Auto-dub synchronously in DRY_RUN
        r_dub = await client.post(f"/api/projects/{proj_id}/dub-sync", json={})
        assert r_dub.status_code == 200
        proj = r_dub.json()
        assert proj["status"] == "completed"
        assert len(proj["segments"]) >= 2
        assert proj["exported_mp4_url"] is not None
        assert proj["exported_srt_url"] is not None
        assert fake_secret not in str(proj)

        # Verify Range streaming returns 206 Partial Content
        r_range = await client.get(
            f"/api/projects/{proj_id}/media/video",
            headers={"Range": "bytes=0-1023"},
        )
        assert r_range.status_code == 206
        assert "bytes 0-1023/" in r_range.headers.get("content-range", "")

        # Re-dub only segment 0 with edited text & <shout>
        seg0 = proj["segments"][0]
        seg1 = proj["segments"][1]
        r_redub = await client.post(
            f"/api/segments/{seg0['id']}/redub",
            json={
                "target": "beta",
                "dub_text": "वाह दोस्तों, ये तो बिल्कुल कमाल हो गया!",
                "pro_params": {"emotion_tag": "shout", "sound_tags": ["LAUGH"], "pace": 1.12},
            },
        )
        assert r_redub.status_code == 200
        updated_proj = r_redub.json()["project"]
        assert updated_proj["segments"][0]["beta_cache_key"] != seg0["beta_cache_key"]
        assert updated_proj["segments"][1]["beta_cache_key"] == seg1["beta_cache_key"]

        # On-demand baseline A/B compare on segment 0 (bulbul:v4-flash)
        r_base = await client.post(
            f"/api/segments/{seg0['id']}/redub",
            json={"target": "baseline"},
        )
        assert r_base.status_code == 200
        assert r_base.json()["redub"]["qa_metrics"]["model"] == "bulbul:v4-flash"
        assert "<shout>" not in r_base.json()["redub"]["qa_metrics"]["raw_request"]["text"]

        # Rebuild & export with custom ducking + bilingual SRT (0 extra API calls)
        ledger_before_export = (await client.get("/api/telemetry")).json()["ledger"]
        r_exp = await client.post(
            f"/api/projects/{proj_id}/export",
            json={"original_duck_volume": 0.15, "srt_mode": "bilingual"},
        )
        assert r_exp.status_code == 200
        ledger_after_export = (await client.get("/api/telemetry")).json()["ledger"]
        assert ledger_after_export["mock_calls"] == ledger_before_export["mock_calls"]
        assert ledger_after_export["live_calls"] == 0

        r_mp4 = await client.get(f"/api/projects/{proj_id}/export/mp4")
        assert r_mp4.status_code == 200 and len(r_mp4.content) > 1000
        r_wav = await client.get(f"/api/projects/{proj_id}/export/wav")
        assert r_wav.status_code == 200 and len(r_wav.content) > 1000
        r_srt = await client.get(f"/api/projects/{proj_id}/export/srt")
        assert r_srt.status_code == 200 and "-->" in r_srt.text

        # Log bug ticket & export FEEDBACK.md (verify secret never leaks)
        r_bug = await client.post(
            "/api/bugs",
            json={
                "project_id": proj_id,
                "segment_id": seg0["id"],
                "severity": "P1",
                "category": "prosody",
                "title": "Shout tag volume spike",
                "notes": f"Repro using key {fake_secret}",
            },
        )
        assert r_bug.status_code == 200
        assert fake_secret not in r_bug.json()["notes"]
        assert "$SARVAM_API_KEY" in r_bug.json()["repro_curl"]

        r_fb = await client.post("/api/feedback/export")
        assert r_fb.status_code == 200
        fb_md = r_fb.json()["markdown"]
        assert "bulbul:v4-pro" in fb_md
        assert "Shout tag volume spike" in fb_md
        assert fake_secret not in fb_md

        # Upload identical video as project 2 and run Auto-Dub -> verify 100% cache hit!
        ledger_before_p2 = (await client.get("/api/telemetry")).json()["ledger"]
        with open(video_path, "rb") as f:
            r_up2 = await client.post(
                "/api/projects/upload",
                files={"file": ("demo.mp4", f, "video/mp4")},
                data={"target_language": "hi-IN", "localization_style": "hinglish_creator"},
            )
        p2_id = r_up2.json()["id"]
        r_dub2 = await client.post(f"/api/projects/{p2_id}/dub-sync", json={})
        assert r_dub2.status_code == 200
        ledger_after_p2 = (await client.get("/api/telemetry")).json()["ledger"]
        assert ledger_after_p2["mock_calls"] == ledger_before_p2["mock_calls"]
        assert ledger_after_p2["cache_hits"] > ledger_before_p2["cache_hits"]
        assert ledger_after_p2["live_calls"] == 0

    # Also test stateless SegmentPipeline directly (future YouTube live-stream interface)
    cache = RequestCache(settings.db_path, settings.cache_audio_dir, max_live_calls=0)
    pipeline = SegmentPipeline(cache, settings)
    stt_wav = settings.uploads_dir / f"{proj_id}_stt_16k.wav"
    live_results = await pipeline.process_audio_chunk(
        chunk_wav_path=stt_wav, target_language="hi-IN"
    )
    assert len(live_results) >= 2
    assert live_results[0].audio_path.exists()

    # Verify live-call hard cap raises LiveBudgetExceededError when budget = 0
    with pytest.raises(LiveBudgetExceededError):
        await cache.enforce_live_budget()

    get_settings.cache_clear()
