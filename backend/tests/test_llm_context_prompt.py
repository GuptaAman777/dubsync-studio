"""Unit tests for context-aware, emotion- and flow-preserving Sarvam-105B prompt upgrades."""

from __future__ import annotations

import json
from pathlib import Path
from unittest.mock import AsyncMock, patch

import pytest

from backend.adapters.base import RawHTTPResult
from backend.adapters.sarvam_llm import SarvamLLMAdapter
from backend.config import Settings
from backend.core.cache import RequestCache
from backend.db.database import init_db


def _make_settings(tmp_path: Path, dry_run: bool = False) -> Settings:
    return Settings(
        SARVAM_API_KEY="sk_test_dummy",
        DRY_RUN=dry_run,
        DATA_DIR=str(tmp_path / "data"),
        MAX_LIVE_API_CALLS=50,
    )


def test_build_messages_includes_transcreation_emotion_and_boundary_context(tmp_path: Path) -> None:
    settings = _make_settings(tmp_path, dry_run=True)
    cache = RequestCache(settings.db_path, settings.cache_audio_dir, max_live_calls=0)
    llm = SarvamLLMAdapter(cache, settings)
    segs = [
        {"id": "0", "start_ms": 0, "end_ms": 2500, "source_text": "No way they actually pulled that off!"},
    ]
    msgs = llm.build_messages(
        segs,
        target_language="hi-IN",
        localization_style="hinglish_creator",
        default_speaker_id="rehan_hi_social",
        source_language="en-IN",
        tts_model="bulbul:v4-pro",
        translated_drafts={"0": "कोई रास्ता नहीं कि उन्होंने ऐसा किया"},
        skip_emotion_selection=True,
        full_source_script_override="Intro line. No way they actually pulled that off! Outro line.",
        previous_context=["Intro line."],
        next_context=["Outro line."],
    )
    sys_msg = msgs[0]["content"]
    user_obj = json.loads(msgs[1]["content"])

    assert "FULL-SCRIPT MEANING CHECK & CONTEXT-AWARE TRANSCREATION" in sys_msg
    assert "INTENDED MEANING" in sys_msg
    assert "previous_context" in sys_msg and "next_context" in sys_msg
    assert "NEVER output or merge them" in sys_msg
    # Even when Prism picks TTS tags, dub_text must retain emotion & punch
    assert "STILL preserve the source line's full emotion" in sys_msg
    assert user_obj["full_source_script"] == "Intro line. No way they actually pulled that off! Outro line."
    assert user_obj["previous_context"] == ["Intro line."]
    assert user_obj["next_context"] == ["Outro line."]


@pytest.mark.asyncio
async def test_localize_batch_preserves_full_script_and_overlap_across_chunks(tmp_path: Path) -> None:
    settings = _make_settings(tmp_path, dry_run=False)
    settings.ensure_dirs()
    await init_db(settings.db_path)
    cache = RequestCache(settings.db_path, settings.cache_audio_dir, max_live_calls=50)
    llm = SarvamLLMAdapter(cache, settings)

    # 15 segments forces 2 chunks (12 + 3)
    segs = [
        {"id": str(i), "start_ms": i * 2000, "end_ms": (i + 1) * 2000, "source_text": f"Line {i} unique phrase"}
        for i in range(15)
    ]
    captured_payloads = []

    async def fake_post(*args, **kwargs) -> RawHTTPResult:
        payload = kwargs.get("payload") if "payload" in kwargs else args[1]
        captured_payloads.append(payload)
        user_obj = json.loads(payload["messages"][1]["content"])
        n = len(user_obj["segments"])
        body = {
            "id": f"req_{len(captured_payloads)}",
            "choices": [
                {
                    "message": {
                        "content": json.dumps(
                            {
                                "segments": [
                                    {
                                        "id": f"seg_{idx:03d}",
                                        "dub_text": f"अनुवाद {idx}",
                                        "emotion_label": "excited",
                                        "speaker_id": "rehan_hi_social",
                                        "pro_params": {"emotion_tag": None, "sound_tags": [], "pace": 1.0, "pitch": 0.0, "loudness": 1.0},
                                    }
                                    for idx in range(n)
                                ]
                            },
                            ensure_ascii=False,
                        )
                    }
                }
            ],
        }
        return RawHTTPResult(
            status_code=200,
            headers={},
            body_bytes=json.dumps(body, ensure_ascii=False).encode("utf-8"),
            ttfa_ms=50.0,
            total_latency_ms=80.0,
            repro_curl="# mock",
        )

    with patch("backend.adapters.sarvam_llm.post_json_raw", new=AsyncMock(side_effect=fake_post)):
        res = await llm.localize_batch(
            segs,
            target_language="hi-IN",
            localization_style="hinglish_creator",
            default_speaker_id="rehan_hi_social",
            source_language="en-IN",
            tts_model="bulbul:v4-pro",
        )

    assert len(res["segments"]) == 15
    assert len(captured_payloads) == 2

    # Both chunks receive the full 15-line script and bumped temperature
    assert captured_payloads[0]["temperature"] == 0.45
    assert captured_payloads[1]["temperature"] == 0.45
    assert captured_payloads[0]["reasoning_effort"] == "none"

    u0 = json.loads(captured_payloads[0]["messages"][1]["content"])
    u1 = json.loads(captured_payloads[1]["messages"][1]["content"])
    assert "Line 0 unique phrase" in u0["full_source_script"]
    assert "Line 14 unique phrase" in u0["full_source_script"]
    assert "Line 0 unique phrase" in u1["full_source_script"]
    assert "Line 14 unique phrase" in u1["full_source_script"]

    # Chunk 1 sees next 2 lines as read-only lookahead; Chunk 2 sees previous 2 lines
    assert "previous_context" not in u0
    assert u0["next_context"] == ["Line 12 unique phrase", "Line 13 unique phrase"]
    assert u1["previous_context"] == ["Line 10 unique phrase", "Line 11 unique phrase"]
    assert "next_context" not in u1
