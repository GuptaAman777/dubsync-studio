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

    # Unescaped double quotes inside Indic string values (classic Expecting ',' delimiter)
    quoted = '{"segments": [{"id": "seg_000", "dub_text": "वह बोला "अरे भाई ये GPU ले लो" और हंसा", "emotion_label": "happy"}]}'
    parsed_q = _extract_json_object(quoted)
    assert len(parsed_q["segments"]) == 1
    assert "अरे भाई" in parsed_q["segments"][0]["dub_text"]
    assert parsed_q["segments"][0]["emotion_label"] == "happy"

    # Missing comma between properties and objects + trailing comma + literal newline
    missing_comma = (
        '{"segments": ['
        '{"id": "seg_000", "dub_text": "लाइन एक\nदो" "emotion_label": "calm",}'
        '{"id": "seg_001", "dub_text": "दूसरी लाइन", "emotion_label": "happy",}'
        ',]}'
    )
    parsed_mc = _extract_json_object(missing_comma)
    assert len(parsed_mc["segments"]) == 2
    assert parsed_mc["segments"][1]["id"] == "seg_001"

    # Truncated JSON tail: salvage complete segment objects instead of losing the whole run
    truncated = (
        '{"segments": ['
        '{"id": "seg_000", "dub_text": "पहली लाइन", "emotion_label": "happy"}, '
        '{"id": "seg_001", "dub_text": "दूसरी लाइन", "emotion_label": "calm"}, '
        '{"id": "seg_002", "dub_text": "अधूरी लाइ'
    )
    parsed_tr = _extract_json_object(truncated)
    assert [s["id"] for s in parsed_tr["segments"]] == ["seg_000", "seg_001"]


@pytest.mark.asyncio
async def test_llm_malformed_json_falls_back_to_translated_drafts(tmp_path: Path, monkeypatch) -> None:
    import json
    from backend.adapters.sarvam_llm import SarvamLLMAdapter
    from backend.db.database import init_db

    settings = Settings(DATA_DIR=str(tmp_path / "data"), DRY_RUN=False, SARVAM_API_KEY="sk-test-fake", MAX_LIVE_API_CALLS=5)
    await init_db(settings.db_path)
    cache = RequestCache(settings.db_path, settings.cache_audio_dir, max_live_calls=5)
    llm = SarvamLLMAdapter(cache, settings)

    async def _always_bad_json(endpoint, payload, model):
        raise json.JSONDecodeError("Expecting ',' delimiter", "{bad", 2)

    monkeypatch.setattr(llm, "_call_llm_json", _always_bad_json)
    segs = [
        {"id": "p_seg_000", "start_ms": 0, "end_ms": 2000, "source_text": "Hello friends"},
        {"id": "p_seg_001", "start_ms": 2000, "end_ms": 4000, "source_text": "Watch this GPU"},
    ]
    res = await llm.localize_batch(
        segs,
        target_language="hi-IN",
        localization_style="hinglish_creator",
        default_speaker_id="rehan_hi_social",
        source_language="en-IN",
        translated_drafts={"p_seg_000": "नमस्ते दोस्तों", "p_seg_001": "ये GPU देखो"},
    )
    assert res.get("llm_fallback_used") is True
    assert [s["dub_text"] for s in res["segments"]] == ["नमस्ते दोस्तों", "ये GPU देखो"]
    assert [s["id"] for s in res["segments"]] == ["p_seg_000", "p_seg_001"]


def test_translation_prompts_and_untranslated_guard(tmp_path: Path) -> None:
    from backend.adapters.sarvam_llm import SarvamLLMAdapter, _looks_untranslated

    settings = Settings(DATA_DIR=str(tmp_path / "data"), DRY_RUN=True)
    cache = RequestCache(settings.db_path, settings.cache_audio_dir, max_live_calls=0)
    llm = SarvamLLMAdapter(cache, settings)
    segs = [{"start_ms": 0, "end_ms": 4000, "source_text": "2014 का इलेक्शन, छत्तीसगढ़, यूपी"}]

    # Hindi -> English MUST mandate Latin script only and NOT tell LLM to keep Indic script
    en_msgs = llm.build_messages(segs, "en-IN", "hinglish_creator", "aparna_en_companion", source_language="hi-IN")
    en_sys = en_msgs[0]["content"]
    assert "MANDATORY TRANSLATION" in en_sys
    assert "LATIN" in en_sys
    assert "ZERO Devanagari" in en_sys
    assert "Indic script for Indic words" not in en_sys
    assert "max_words" in en_msgs[1]["content"]

    # English -> Hindi MUST mandate Hindi native script + explicit translation + word budget
    hi_msgs = llm.build_messages(
        [{"start_ms": 0, "end_ms": 5000, "source_text": "Sell my RTX 5090 for a 5080."}],
        "hi-IN",
        "hinglish_creator",
        "rehan_hi_social",
        source_language="en-IN",
    )
    hi_sys = hi_msgs[0]["content"]
    assert "English (India)" in hi_sys
    assert "Hindi (hi-IN)" in hi_sys
    assert "NATIVE script" in hi_sys

    # Guard detects Devanagari echoed into English target & identical copy across languages
    assert _looks_untranslated("2014 का इलेक्शन,", "2014 का इलेक्शन,", "hi-IN", "en-IN") is True
    assert _looks_untranslated("2014 का इलेक्शन,", "The 2014 election,", "hi-IN", "en-IN") is False
    assert _looks_untranslated("Buy low and sell high.", "Buy low and sell high.", "en-IN", "hi-IN") is True
    assert _looks_untranslated("Buy low and sell high.", "सस्ते में खरीदो और महँगे में बेचो।", "en-IN", "hi-IN") is False
    assert _looks_untranslated("RTX 5090", "RTX 5090", "en-IN", "en-IN") is False


@pytest.mark.asyncio
async def test_speaker_catalog_models_partition_and_flash_only_guard(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    import backend.config as cfg
    from backend.adapters.sarvam_tts import SarvamTTSAdapter

    # 1. Every catalog speaker has explicit models metadata & Tamil includes Suspense
    assert all("models" in sp and len(sp["models"]) > 0 for sp in cfg.SPEAKER_CATALOG)
    assert cfg.SPEAKER_BY_ID["aravind_ta_suspense"]["lang"] == "ta-IN"
    assert cfg.SPEAKER_BY_ID["aravind_ta_suspense"]["use_case"] == "Suspense"

    # 1b. All 39 Dec 23, 2026 bulbul:v4-flash-only voices are registered with exact counts & no guessed genders
    assert len(cfg.FLASH_ONLY_SPEAKER_IDS) == 39
    flash_only_entries = [sp for sp in cfg.SPEAKER_CATALOG if sp.get("models") == ["flash"]]
    assert len(flash_only_entries) == 39
    assert all("gender" not in sp for sp in flash_only_entries)
    by_lang: dict[str, int] = {}
    for sp in flash_only_entries:
        by_lang[sp["lang"]] = by_lang.get(sp["lang"], 0) + 1
    assert by_lang == {"od-IN": 12, "te-IN": 10, "kn-IN": 7, "ta-IN": 6, "ml-IN": 4}
    assert cfg.is_flash_only_speaker("ipsita_or_customer") is True
    assert cfg.is_flash_only_speaker("sreejith_ml_customer") is True

    # 2. Native vs cross-lingual partition checks (Pro vs Flash)
    hi_part = cfg.partition_speakers_for_language("hi-IN")
    assert len(hi_part["native"]) >= 15
    assert all(s["lang"] == "hi-IN" for s in hi_part["native"])
    assert all(s["lang"] != "hi-IN" for s in hi_part["cross_lingual"])

    ta_part = cfg.partition_speakers_for_language("ta-IN")
    ta_ids = {s["id"] for s in ta_part["native"]}
    assert {"gokul_ta_narration", "aravind_ta_suspense"} <= ta_ids
    assert len(ta_part["cross_lingual"]) == len(cfg.PRO_SPEAKER_IDS) - len(ta_part["native"])

    od_pro = cfg.partition_speakers_for_language("od-IN", model="pro")
    assert od_pro["native"] == []
    assert len(od_pro["cross_lingual"]) == len(cfg.PRO_SPEAKER_IDS)
    od_flash = cfg.partition_speakers_for_language("od-IN", model="flash")
    assert len(od_flash["native"]) == 12
    ml_flash = cfg.partition_speakers_for_language("ml-IN", model="flash")
    assert len(ml_flash["native"]) == 4

    # 3. Verify real Flash-only speakers are rejected on Pro and accepted on Flash
    settings = Settings(DATA_DIR=str(tmp_path / "data"), DRY_RUN=True)
    settings.ensure_dirs()
    await init_db(settings.db_path)
    cache = RequestCache(settings.db_path, settings.cache_audio_dir, max_live_calls=0)
    tts = SarvamTTSAdapter(cache, settings)

    with pytest.raises(ValueError, match="Flash-only"):
        await tts.synthesize_segment(
            dub_text="ନମସ୍କାର",
            language_code="od-IN",
            speaker_id="ipsita_or_customer",
            target="beta",
        )
    ck_or, wav_or, qa_or = await tts.synthesize_segment(
        dub_text="ନମସ୍କାର",
        language_code="od-IN",
        speaker_id="ipsita_or_customer",
        target="beta",
        model_override="bulbul:v4-flash",
    )
    assert ck_or and wav_or.exists() and qa_or["model"] == "bulbul:v4-flash"

    fake_flash_id = "test_flash_only_voice"
    monkeypatch.setitem(
        cfg.SPEAKER_BY_ID,
        fake_flash_id,
        {
            "id": fake_flash_id,
            "label": "Test Flash Only",
            "lang": "od-IN",
            "use_case": "Baseline",
            "models": ["flash"],
        },
    )
    assert cfg.is_flash_only_speaker(fake_flash_id) is True
    assert cfg.is_flash_only_speaker("rehan_hi_social") is False

    with pytest.raises(ValueError, match="Flash-only"):
        await tts.synthesize_segment(
            dub_text="Hello world",
            language_code="od-IN",
            speaker_id=fake_flash_id,
            target="beta",
        )

    # Same Flash-only speaker works cleanly on baseline (bulbul:v4-flash)
    ck, wav_path, qa = await tts.synthesize_segment(
        dub_text="Hello world",
        language_code="od-IN",
        speaker_id=fake_flash_id,
        target="baseline",
    )
    assert ck and wav_path.exists()
    assert qa["model"] == "bulbul:v4-flash"

    # Cross-lingual Pro voice works with od-IN language_code
    ck2, wav_path2, qa2 = await tts.synthesize_segment(
        dub_text="ନମସ୍କାର",
        language_code="od-IN",
        speaker_id="rehan_hi_social",
        target="beta",
    )
    assert ck2 and wav_path2.exists()
    assert qa2["model"] == "bulbul:v4-pro"

    # 4. Classic bulbul:v3 speaker routes to bulbul:v3 & strips Pro tags
    assert len(cfg.V3_SPEAKER_IDS) == 37
    assert cfg.SPEAKER_BY_ID["priya"]["models"] == ["v3"]
    assert cfg.SPEAKER_BY_ID["priya"]["lang"] == "multi"
    ck3, wav_path3, qa3 = await tts.synthesize_segment(
        dub_text="नमस्ते दोस्तों!",
        language_code="hi-IN",
        speaker_id="priya",
        pro_params={"emotion_tag": "happy", "sound_tags": ["LAUGH"]},
        target="beta",
    )
    assert ck3 and wav_path3.exists()
    assert qa3["model"] == "bulbul:v3"
    assert "<happy>" not in qa3["raw_request"]["text"]
    assert "[LAUGH]" not in qa3["raw_request"]["text"]

    # 5. If bulbul:v4-pro is unchecked (only bulbul:v4-flash enabled), v4 personas route to Flash
    flash_only_settings = settings.model_copy(update={"enabled_tts_models": "bulbul:v4-flash"})
    tts_flash = SarvamTTSAdapter(cache, flash_only_settings)
    ck4, wav_path4, qa4 = await tts_flash.synthesize_segment(
        dub_text="Hello friends",
        language_code="ta-IN",
        speaker_id="rehan_hi_social",
        pro_params={"emotion_tag": "happy"},
        target="beta",
    )
    assert ck4 and wav_path4.exists()
    assert qa4["model"] == "bulbul:v4-flash"
    assert "<happy>" not in qa4["raw_request"]["text"]

    # 6. If bulbul:v3 is unchecked, selecting a v3 speaker fails cleanly
    with pytest.raises(ValueError, match="enable bulbul:v3"):
        await tts_flash.synthesize_segment(
            dub_text="Hello friends",
            language_code="hi-IN",
            speaker_id="priya",
            target="beta",
        )

    # 7. Explicit PRO vs FLASH choice on the SAME v4 voice while ALL 3 models are enabled
    ck_pro, _, qa_pro = await tts.synthesize_segment(
        dub_text="<ANGRY>Stop right there! [YAWN] (whispering)",
        language_code="hi-IN",
        speaker_id="rehan_hi_social",
        pro_params={"emotion_tag": "angry", "sound_tags": ["LAUGH"], "dict_id": "p_12345678"},
        target="beta",
        model_override="bulbul:v4-pro",
    )
    ck_fl, _, qa_fl = await tts.synthesize_segment(
        dub_text="<ANGRY>Stop right there! [/LAUGH] [YAWN] (whispering)",
        language_code="hi-IN",
        speaker_id="rehan_hi_social",
        pro_params={"emotion_tag": "angry", "sound_tags": ["LAUGH"], "dict_id": "p_12345678"},
        target="beta",
        model_override="bulbul:v4-flash",
    )
    assert ck_pro != ck_fl
    assert qa_pro["model"] == "bulbul:v4-pro"
    assert qa_pro["raw_request"]["text"].startswith("<angry>")
    assert "[LAUGH]" in qa_pro["raw_request"]["text"]
    assert "[YAWN]" not in qa_pro["raw_request"]["text"]
    assert qa_pro["raw_request"].get("dict_id") == "p_12345678"

    assert qa_fl["model"] == "bulbul:v4-flash"
    for forbidden in ("<angry>", "<ANGRY>", "[LAUGH]", "[/LAUGH]", "[YAWN]", "(whispering)"):
        assert forbidden not in qa_fl["raw_request"]["text"]

    # 8. dict_id omitted on bulbul:v3, and v4 persona rejected on explicit bulbul:v3
    _, _, qa_v3 = await tts.synthesize_segment(
        dub_text="<happy>नमस्ते दोस्तों! [laugh]",
        language_code="hi-IN",
        speaker_id="priya",
        pro_params={"emotion_tag": "happy", "sound_tags": ["LAUGH"], "dict_id": "p_12345678"},
        target="beta",
        model_override="bulbul:v3",
    )
    assert qa_v3["model"] == "bulbul:v3"
    assert "dict_id" not in qa_v3["raw_request"]
    assert "<happy>" not in qa_v3["raw_request"]["text"]
    assert "[laugh]" not in qa_v3["raw_request"]["text"]

    with pytest.raises(ValueError, match="v4 persona"):
        await tts.synthesize_segment(
            dub_text="Hello",
            language_code="hi-IN",
            speaker_id="rehan_hi_social",
            target="beta",
            model_override="bulbul:v3",
        )

    # 9. LLM system prompt omits tag instructions when targeting Flash / v3
    from backend.adapters.sarvam_llm import SarvamLLMAdapter
    llm = SarvamLLMAdapter(cache, settings)
    fl_prompt = llm.build_messages(
        [{"start_ms": 0, "end_ms": 3000, "source_text": "Hello world"}],
        "hi-IN", "hinglish_creator", "rehan_hi_social",
        source_language="en-IN", tts_model="bulbul:v4-flash",
    )[0]["content"]
    assert "does NOT support emotion/sound tags" in fl_prompt

    # 10. Case-insensitive tag stripping helper
    assert strip_pro_tags("<ANGRY>Hey </sad> [laugh] [/CRY] [YAWN] (whispering) bro!") == "Hey bro!"


@pytest.mark.asyncio
async def test_e2e_dry_run_cache_and_feedback(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    # Isolate DB & storage per test and plant a fake secret to verify masking
    fake_secret = "sk_sarvam_SUPER_SECRET_TEST_12345"
    monkeypatch.setenv("DRY_RUN", "true")
    monkeypatch.setenv("SARVAM_TRANSLATE_MODEL", "mayura:v1")
    monkeypatch.setenv("SARVAM_EMOTION_ENGINE", "sarvam-prism")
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

        r_cat = await client.get("/api/config/catalog")
        assert r_cat.status_code == 200
        cat = r_cat.json()
        speakers = cat["speakers"]
        assert len(speakers) >= 78
        assert set(cat["enabled_tts_models"]) == {"bulbul:v4-pro", "bulbul:v4-flash", "bulbul:v3"}
        assert all("models" in sp and len(sp["models"]) > 0 for sp in speakers)
        assert any(sp["id"] == "priya" and sp["models"] == ["v3"] for sp in speakers)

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

        # Verify all 5 Sarvam products ran and recorded telemetry in DRY_RUN
        products_used = {b["product"] for b in ledger_after_p2["breakdown"]}
        assert {"stt", "translate", "prism", "llm", "tts"}.issubset(products_used)
        assert seg0["translate_model"] == "mayura:v1"
        assert seg0["prism_scores"]["model"] == "sarvam-prism"
        assert seg0["emotion_confidence"] is not None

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


@pytest.mark.asyncio
async def test_mayura_translate_and_sarvam_prism_schemas_and_caching(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    from backend.adapters.sarvam_prism import SarvamPrismAdapter, intensity_to_pace_loudness
    from backend.adapters.sarvam_translate import SarvamTranslateAdapter

    monkeypatch.setenv("DRY_RUN", "true")
    monkeypatch.setenv("SARVAM_TRANSLATE_MODEL", "mayura:v1")
    monkeypatch.setenv("SARVAM_EMOTION_ENGINE", "sarvam-prism")
    monkeypatch.setenv("DATA_DIR", str(tmp_path / "data"))
    monkeypatch.setenv("MAX_LIVE_API_CALLS", "0")
    get_settings.cache_clear()
    settings = get_settings()
    settings.ensure_dirs()
    await init_db(settings.db_path)

    cache = RequestCache(settings.db_path, settings.cache_audio_dir, max_live_calls=0)
    tr = SarvamTranslateAdapter(cache, settings)
    pr = SarvamPrismAdapter(cache, settings)

    # Mayura payload: native script + code-mixed + verified speaker_gender
    hi_payload = tr._build_payload(
        text="Hello friends",
        model="mayura:v1",
        source_language="en-IN",
        target_language="hi-IN",
        localization_style="hinglish_creator",
        speaker_id="rehan_hi_social",
    )
    assert hi_payload["mode"] == "code-mixed"
    assert hi_payload["output_script"] == "fully-native"
    assert hi_payload["numerals_format"] == "international"
    assert hi_payload["speaker_gender"] == "Male"

    # Mayura en-IN target: modern-colloquial, no output_script forcing Indic
    en_payload = tr._build_payload(
        text="नमस्ते",
        model="mayura:v1",
        source_language="hi-IN",
        target_language="en-IN",
        localization_style="hinglish_creator",
        speaker_id="aparna_en_companion",
    )
    assert en_payload["mode"] == "modern-colloquial"
    assert "output_script" not in en_payload
    assert en_payload["speaker_gender"] == "Female"

    # sarvam-translate:v1: strictly omits unsupported fields
    st_payload = tr._build_payload(
        text="Hello friends",
        model="sarvam-translate:v1",
        source_language="en-IN",
        target_language="hi-IN",
        localization_style="hinglish_creator",
        speaker_id="rehan_hi_social",
    )
    assert st_payload["mode"] == "formal"
    assert "output_script" not in st_payload
    assert "numerals_format" not in st_payload
    assert "speaker_gender" not in st_payload

    # Same-language skips translation without wasting a call
    segs = [
        {"id": "s0", "start_ms": 0, "end_ms": 2000, "source_text": "Hey everyone!", "prosody": {"energy_level": "energetic_loud"}},
        {"id": "s1", "start_ms": 2100, "end_ms": 4000, "source_text": "Wait, really?", "prosody": {}},
    ]
    same = await tr.translate_segments(
        segs,
        source_language="hi-IN",
        target_language="hi-IN",
        localization_style="hinglish_creator",
        speaker_id="rehan_hi_social",
    )
    assert same["skipped"] is True

    # Batched DRY_RUN translation + repeat cache hit
    t_res1 = await tr.translate_segments(
        segs,
        source_language="en-IN",
        target_language="hi-IN",
        localization_style="hinglish_creator",
        speaker_id="rehan_hi_social",
    )
    assert not t_res1["fallback"]
    assert set(t_res1["translations"].keys()) == {"s0", "s1"}

    # Prism schema: choice & score questions, calibrated thresholds & intensity scaling
    qs = pr._build_questions(segs)
    assert "seg_000_emotion" in qs and qs["seg_000_emotion"]["type"] == "choice"
    assert "seg_000_sound" in qs and qs["seg_000_sound"]["type"] == "choice"
    assert "seg_000_intensity" in qs and qs["seg_000_intensity"]["type"] == "score"

    p_res = await pr.classify_segments(segs, translated_by_id=t_res1["translations"])
    assert not p_res["fallback"]
    assert p_res["scores_by_id"]["s0"]["emotion_tag"] == "happy"
    assert p_res["scores_by_id"]["s0"]["sound_tags"] == ["LAUGH"]
    assert p_res["scores_by_id"]["s1"]["emotion_tag"] == "confused"
    assert p_res["scores_by_id"]["s1"]["sound_tags"] == []

    # Repeat Prism call hits cache
    p_res2 = await pr.classify_segments(segs, translated_by_id=t_res1["translations"])
    assert p_res2["cache_hit"] is True

    # Threshold suppresses low-confidence noisy tags
    parsed_low = pr._parse_answers(
        {
            "seg_000_emotion": {"choice": "fear", "confidence": 0.2, "probabilities": {"fear": 0.2, "none": 0.8}},
            "seg_000_sound": {"choice": "COUGH", "confidence": 0.3, "probabilities": {"COUGH": 0.3, "none": 0.7}},
            "seg_000_intensity": {"score": 4.0, "confidence": 0.9},
        },
        [segs[0]],
        "sarvam-prism",
    )
    assert parsed_low["s0"]["emotion_tag"] is None
    assert parsed_low["s0"]["sound_tags"] == []
    pace_hi, loud_hi = intensity_to_pace_loudness(4.0)
    assert pace_hi > 1.1 and loud_hi > 1.1

    get_settings.cache_clear()


@pytest.mark.asyncio
async def test_gender_metadata_and_baseline_model_override(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    from backend.config import ALL_SPEAKERS, V3_SPEAKER_CATALOG

    # Every classic v3 speaker carries Male/Female gender metadata
    assert len(V3_SPEAKER_CATALOG) == 37
    assert all(sp.get("gender") in ("Male", "Female") for sp in V3_SPEAKER_CATALOG)
    male_count = sum(1 for sp in ALL_SPEAKERS if sp.get("gender") == "Male")
    female_count = sum(1 for sp in ALL_SPEAKERS if sp.get("gender") == "Female")
    assert male_count > 20 and female_count > 15

    # Baseline compare on a classic v3 segment MUST honor bulbul:v4-flash instead of forcing v3
    monkeypatch.setenv("DRY_RUN", "true")
    monkeypatch.setenv("SARVAM_TRANSLATE_MODEL", "mayura:v1")
    monkeypatch.setenv("SARVAM_EMOTION_ENGINE", "sarvam-prism")
    monkeypatch.setenv("DATA_DIR", str(tmp_path / "data"))
    monkeypatch.setenv("MAX_LIVE_API_CALLS", "0")
    monkeypatch.setenv("SARVAM_TTS_BASELINE_MODEL", "bulbul:v4-flash")
    get_settings.cache_clear()
    settings = get_settings()
    settings.ensure_dirs()
    await init_db(settings.db_path)

    video = _make_sample_mp4(tmp_path / "v3_clip.mp4")
    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://testserver") as client:
        with open(video, "rb") as f:
            r_up = await client.post(
                "/api/projects/upload",
                files={"file": ("v3_clip.mp4", f, "video/mp4")},
                data={
                    "target_language": "hi-IN",
                    "default_speaker_id": "aditya",
                    "default_tts_model": "bulbul:v3",
                },
            )
        assert r_up.status_code == 200
        pid = r_up.json()["id"]
        r_dub = await client.post(f"/api/projects/{pid}/dub-sync", json={})
        assert r_dub.status_code == 200
        seg0 = r_dub.json()["segments"][0]
        assert seg0["tts_model"] == "bulbul:v3"
        assert seg0["speaker_id"] == "aditya"

        # 1) Default baseline without speaker_id -> uses bulbul:v4-flash (NOT forced back to v3!)
        r_cmp1 = await client.post(
            f"/api/segments/{seg0['id']}/redub",
            json={"target": "baseline"},
        )
        assert r_cmp1.status_code == 200
        qa1 = r_cmp1.json()["redub"]["qa_metrics"]
        assert qa1["model"] == "bulbul:v4-flash"
        assert qa1["language_code"] == "hi-IN"
        assert qa1["speaker_id"] != "aditya"  # auto-mapped to a v4-compatible voice

        # 2) Explicit Model -> Language -> Voice override leaves main beta segment untouched
        r_cmp2 = await client.post(
            f"/api/segments/{seg0['id']}/redub",
            json={
                "target": "baseline",
                "tts_model": "bulbul:v4-pro",
                "language_code": "en-IN",
                "speaker_id": "aparna_en_companion",
            },
        )
        assert r_cmp2.status_code == 200
        updated_seg = r_cmp2.json()["project"]["segments"][0]
        assert updated_seg["tts_model"] == "bulbul:v3"
        assert updated_seg["speaker_id"] == "aditya"
        assert updated_seg["baseline_qa_metrics"]["model"] == "bulbul:v4-pro"
        assert updated_seg["baseline_qa_metrics"]["language_code"] == "en-IN"
        assert updated_seg["baseline_qa_metrics"]["speaker_id"] == "aparna_en_companion"

    get_settings.cache_clear()


@pytest.mark.asyncio
async def test_content_studio_dry_run_and_lang_mapping(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    import asyncio
    from backend.adapters.sarvam_content_studio import (
        estimate_dubbing_costs,
        map_lang_for_content_studio,
    )

    # BCP-47 mapping edge cases verified against docs.sarvam.ai
    assert map_lang_for_content_studio("od-IN") == "or-IN"
    assert map_lang_for_content_studio("hi-IN") == "hi-IN"
    assert map_lang_for_content_studio("unknown", is_source=True) == "auto"
    assert map_lang_for_content_studio(None, is_source=True) == "auto"
    assert map_lang_for_content_studio("", is_source=False) == "hi-IN"

    # Whole-second credit cost calculator math (50% off -> Rs 40/min until 31 Dec 2026, Rs 80/min later)
    from datetime import date

    est_1m = estimate_dubbing_costs(
        {"duration_ms": 59_100, "source_language": "en-IN", "target_language": "hi-IN"},
        [{"source_text": "a" * 850, "dub_text": "b" * 850}],
        today=date(2026, 12, 25),
    )
    assert est_1m["billed_seconds"] == 60
    assert est_1m["content_studio_credits"] == 80.0
    assert est_1m["content_studio_promo_credits"] == 40.0
    assert est_1m["content_studio_effective_credits"] == 40.0
    assert est_1m["promo_active"] is True
    assert est_1m["content_studio_editor_credits"] == 160.0
    assert est_1m["multiplier"] >= 8.0
    assert est_1m["multiplier_regular"] >= 16.0
    assert est_1m["same_language_skip_translate"] is False

    est_post_promo = estimate_dubbing_costs(
        {"duration_ms": 60_000, "source_language": "en-IN", "target_language": "hi-IN"},
        [{"source_text": "a" * 850, "dub_text": "b" * 850}],
        today=date(2027, 1, 1),
    )
    assert est_post_promo["promo_active"] is False
    assert est_post_promo["content_studio_effective_credits"] == 80.0
    assert est_post_promo["multiplier"] == est_post_promo["multiplier_regular"]

    est_same = estimate_dubbing_costs(
        {"duration_ms": 20_000, "source_language": "hi-IN", "target_language": "hi-IN"},
        [{"source_text": "a" * 250, "dub_text": "b" * 250}],
    )
    assert est_same["same_language_skip_translate"] is True
    assert est_same["breakdown"]["translate"] == 0.0

    monkeypatch.setenv("DRY_RUN", "true")
    monkeypatch.setenv("SARVAM_TRANSLATE_MODEL", "mayura:v1")
    monkeypatch.setenv("SARVAM_EMOTION_ENGINE", "sarvam-prism")
    monkeypatch.setenv("DATA_DIR", str(tmp_path / "data"))
    monkeypatch.setenv("MAX_LIVE_API_CALLS", "0")
    monkeypatch.setenv("PUBLIC_DEMO_MODE", "true")
    monkeypatch.setenv("SESSION_SECRET", "test-session-secret-content-studio-0123")
    get_settings.cache_clear()
    settings = get_settings()
    settings.ensure_dirs()
    await init_db(settings.db_path)

    video = _make_sample_mp4(tmp_path / "cs_clip.mp4")
    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://testserver") as owner:
        with open(video, "rb") as f:
            r_up = await owner.post(
                "/api/projects/upload",
                files={"file": ("cs_clip.mp4", f, "video/mp4")},
                data={"target_language": "od-IN", "localization_style": "hinglish_creator"},
            )
        assert r_up.status_code == 200
        pid = r_up.json()["id"]

        r_dub_blocked = await owner.post(f"/api/projects/{pid}/dub-sync", json={})
        assert r_dub_blocked.status_code == 403
        r_dub = await owner.post(f"/api/projects/{pid}/dub", json={})
        assert r_dub.status_code == 200
        dub_proj = None
        for _ in range(40):
            dub_proj = (await owner.get(f"/api/projects/{pid}")).json()
            if dub_proj["status"] in ("completed", "error"):
                break
            await asyncio.sleep(0.1)
        assert dub_proj is not None and dub_proj["status"] == "completed"
        assert dub_proj["cost_estimate"]["content_studio_credits"] > 0
        assert dub_proj["cost_estimate"]["multiplier"] > 1.0

        # 1) Trigger Audio Only mode (faster upload + local FFmpeg remux)
        r_cs_audio = await owner.post(
            f"/api/projects/{pid}/content-studio/dub",
            json={"input_mode": "audio", "voice_cloning": True, "num_speakers": 1},
        )
        assert r_cs_audio.status_code == 200
        assert r_cs_audio.json()["cs_status"] == "processing"
        assert r_cs_audio.json()["cs_mode"] == "audio"

        proj = None
        for _ in range(30):
            r_get = await owner.get(f"/api/projects/{pid}")
            assert r_get.status_code == 200
            proj = r_get.json()
            if proj["cs_status"] in ("completed", "error"):
                break
            await asyncio.sleep(0.1)

        assert proj is not None
        assert proj["cs_status"] == "completed"
        assert proj["cs_mode"] == "audio"
        assert proj["cs_progress_pct"] == 100
        assert proj["cs_video_url"] == f"/api/projects/{pid}/media/cs_video"
        assert proj["cs_mp4_url"] == f"/api/projects/{pid}/export/cs_mp4"
        assert proj["cs_wav_url"] == f"/api/projects/{pid}/export/cs_wav"
        assert proj["cs_srt_url"] == f"/api/projects/{pid}/export/cs_srt"
        assert not (settings.exports_dir / f"{pid}_cs_input.m4a").exists()

        # Verify media streaming + all 3 exports work for owner
        r_vid = await owner.get(proj["cs_video_url"], headers={"Range": "bytes=0-1023"})
        assert r_vid.status_code == 206
        r_mp4 = await owner.get(proj["cs_mp4_url"])
        assert r_mp4.status_code == 200 and len(r_mp4.content) > 1000
        r_wav = await owner.get(proj["cs_wav_url"])
        assert r_wav.status_code == 200 and len(r_wav.content) > 1000
        r_srt = await owner.get(proj["cs_srt_url"])
        assert r_srt.status_code == 200 and "-->" in r_srt.text

        # 2) Trigger Full Video mode with explicit Source/Target/Auto speakers/register/preset voice
        r_cs_vid = await owner.post(
            f"/api/projects/{pid}/content-studio/dub",
            json={
                "input_mode": "video",
                "source_language": "en-IN",
                "target_language": "hi-IN",
                "voice_cloning": False,
                "voice_id": "ishita",
                "num_speakers": -1,
                "translation_style": "modern-colloquial",
            },
        )
        assert r_cs_vid.status_code == 200
        assert r_cs_vid.json()["cs_mode"] == "video"
        proj_vid = (await owner.get(f"/api/projects/{pid}")).json()
        assert proj_vid["cs_status"] == "completed"
        assert proj_vid["cs_mode"] == "video"

        # Verify ledger records both content_studio modes with 0 live calls
        ledger = (await owner.get("/api/telemetry")).json()["ledger"]
        assert ledger["live_calls"] == 0
        cs_models = {
            b["model"] for b in ledger["breakdown"] if b["product"] == "content_studio"
        }
        assert {"dubbing-api-audio", "dubbing-api-video"}.issubset(cs_models)

        # Verify strict owner isolation for another user session
        async with AsyncClient(transport=transport, base_url="http://testserver") as intruder:
            r_int_start = await intruder.post(
                f"/api/projects/{pid}/content-studio/dub",
                json={"input_mode": "audio", "voice_cloning": False, "num_speakers": 1},
            )
            assert r_int_start.status_code == 404
            r_int_vid = await intruder.get(f"/api/projects/{pid}/media/cs_video")
            assert r_int_vid.status_code == 404
            r_int_mp4 = await intruder.get(f"/api/projects/{pid}/export/cs_mp4")
            assert r_int_mp4.status_code == 404
            r_int_wav = await intruder.get(f"/api/projects/{pid}/export/cs_wav")
            assert r_int_wav.status_code == 404

        # Verify deleting the project cleans up cs_* files on disk
        cs_mp4_path = settings.exports_dir / f"{pid}_cs_dubbed.mp4"
        cs_wav_path = settings.exports_dir / f"{pid}_cs_dubbed.wav"
        cs_srt_path = settings.exports_dir / f"{pid}_cs_dubbed.srt"
        assert cs_mp4_path.exists()
        assert cs_wav_path.exists()
        assert cs_srt_path.exists()
        r_del = await owner.delete(f"/api/projects/{pid}")
        assert r_del.status_code == 200
        assert not cs_mp4_path.exists()
        assert not cs_wav_path.exists()
        assert not cs_srt_path.exists()

    get_settings.cache_clear()


def test_complete_sentence_grouping_and_full_script_prompt() -> None:
    import json as _json
    from backend.adapters.sarvam_llm import SarvamLLMAdapter
    from backend.adapters.sarvam_stt import group_words_into_segments

    tokens = [
        ("here's", 0.0, 0.3), ("what's", 0.3, 0.6), ("going", 0.6, 0.9), ("on.", 0.9, 1.3),
        ("But", 1.5, 1.8), ("Hollywood", 1.8, 2.2), ("decided", 2.2, 2.6), ("that", 2.6, 2.9),
        ("24", 2.9, 3.2), ("frames", 3.2, 3.6), ("for.", 3.6, 4.0), ("film.", 4.1, 4.5),
        ("Divide", 4.7, 5.1), ("evenly", 5.1, 5.5), ("by", 5.5, 5.8), ("24.", 5.8, 6.2),
        ("So", 6.4, 6.7), ("that", 6.7, 7.0), ("works", 7.0, 7.4), ("out", 7.4, 7.7), ("nicely.", 7.7, 8.2),
    ]
    words = [{"text": t, "start": s, "end": e} for t, s, e in tokens]
    segs = group_words_into_segments(words)
    assert [s["source_text"] for s in segs] == [
        "here's what's going on.",
        "But Hollywood decided that 24 frames for film.",
        "Divide evenly by 24.",
        "So that works out nicely.",
    ]

    settings = Settings(DRY_RUN=True, DATA_DIR="/tmp/dubsync_fullscript_test")
    llm = SarvamLLMAdapter(RequestCache(settings.db_path, settings.cache_audio_dir, max_live_calls=0), settings)
    msgs = llm.build_messages(segs, "hi-IN", "natural_hindi", "rehan_hi_social", translated_drafts={"0": "draft"})
    user_payload = _json.loads(msgs[1]["content"])
    assert "full_source_script" in user_payload
    assert "going on. But Hollywood decided that 24 frames for film." in user_payload["full_source_script"]
    assert "FULL-SCRIPT MEANING CHECK" in msgs[0]["content"]


@pytest.mark.asyncio
async def test_saaras_batch_stt_lifecycle_and_key_isolation(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    import httpx
    from backend.adapters.sarvam_stt import SarvamSTTAdapter

    wav = tmp_path / "long_clip.wav"
    wav.write_bytes(b"RIFF" + b"\x00" * 100)
    settings = Settings(
        DRY_RUN=False,
        DATA_DIR=str(tmp_path / "data"),
        SARVAM_API_KEY="sk_test_secret_key",
        MAX_LIVE_API_CALLS=2,
    )
    settings.ensure_dirs()
    await init_db(settings.db_path)
    cache = RequestCache(settings.db_path, settings.cache_audio_dir, max_live_calls=2)
    stt = SarvamSTTAdapter(cache, settings)

    seen_calls: list[tuple[str, str, dict]] = []
    status_polls = {"n": 0}

    def handler(request: httpx.Request) -> httpx.Response:
        seen_calls.append((request.method, str(request.url), dict(request.headers)))
        url = str(request.url)
        if request.method == "POST" and url.endswith("/speech-to-text/job/v1"):
            return httpx.Response(200, json={"job_id": "job_123", "storage_container_type": "Azure_V1"})
        if request.method == "POST" and url.endswith("/upload-files"):
            return httpx.Response(
                200,
                json={"upload_urls": {"long_clip.wav": {"file_url": "https://example.blob.core.windows.net/c/long_clip.wav?sas=1"}}},
            )
        if request.method == "PUT" and "blob.core.windows.net" in url:
            assert request.headers.get("x-ms-blob-type") == "BlockBlob"
            assert "api-subscription-key" not in {k.lower() for k in request.headers.keys()}
            return httpx.Response(201)
        if request.method == "POST" and url.endswith("/job_123/start"):
            return httpx.Response(200, json={"job_state": "Running"})
        if request.method == "GET" and url.endswith("/job_123/status"):
            status_polls["n"] += 1
            if status_polls["n"] == 1:
                return httpx.Response(200, json={"job_id": "job_123", "job_state": "Running"})
            return httpx.Response(
                200,
                json={
                    "job_id": "job_123",
                    "job_state": "Completed",
                    "successful_files_count": 1,
                    "job_details": [{"outputs": [{"file_name": "0.json"}]}],
                },
            )
        if request.method == "POST" and url.endswith("/download-files"):
            return httpx.Response(
                200,
                json={"download_urls": {"0.json": {"file_url": "https://example.blob.core.windows.net/c/0.json?sas=2"}}},
            )
        if request.method == "GET" and "0.json" in url:
            assert "api-subscription-key" not in {k.lower() for k in request.headers.keys()}
            return httpx.Response(
                200,
                json={
                    "language_code": "en-IN",
                    "transcript": "Hello world from batch.",
                    "words": [
                        {"text": "Hello", "start": 0.1, "end": 0.4},
                        {"text": "world.", "start": 0.5, "end": 0.9},
                    ],
                },
            )
        return httpx.Response(404)

    real_async_client = httpx.AsyncClient
    monkeypatch.setattr(
        httpx,
        "AsyncClient",
        lambda *a, **kw: real_async_client(*a, transport=httpx.MockTransport(handler), **kw),
    )

    events: list[tuple[int, int]] = []
    async def on_prog(done: int, total: int) -> None:
        events.append((done, total))

    res = await stt.transcribe_file_batch(wav, language_code="en-IN", on_progress=on_prog, poll_interval_sec=0.01)
    assert res["cache_hit"] is False
    assert res["language_code"] == "en-IN"
    assert len(res["words"]) == 2
    assert events == [(0, 4), (1, 4), (2, 4), (3, 4), (4, 4)]

    # Second call MUST hit cache (0 additional HTTP requests)
    before = len(seen_calls)
    res2 = await stt.transcribe_file_batch(wav, language_code="en-IN")
    assert res2["cache_hit"] is True and len(seen_calls) == before


@pytest.mark.asyncio
async def test_url_import_ssrf_guards_and_endpoint(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    import shutil
    import backend.main as main_mod
    from backend.core.url_import import UrlImportError, validate_public_http_url

    for blocked in (
        "file:///etc/passwd",
        "ftp://example.com/video.mp4",
        "javascript:alert(1)",
        "http://localhost/video.mp4",
        "http://127.0.0.1:8000/video.mp4",
        "http://169.254.169.254/latest/meta-data/",
        "http://10.0.0.5/internal.mp4",
        "http://192.168.1.20/clip.mp4",
        "http://[::1]/clip.mp4",
        "http://[::ffff:127.0.0.1]/clip.mp4",
        "https://user:pass@example.com/clip.mp4",
        "http://service.internal/clip.mp4",
    ):
        with pytest.raises(UrlImportError):
            validate_public_http_url(blocked, resolve_dns=False)

    assert validate_public_http_url("https://93.184.216.34/sample.mp4", resolve_dns=False).startswith("https://")

    monkeypatch.setenv("DRY_RUN", "true")
    monkeypatch.setenv("DATA_DIR", str(tmp_path / "data"))
    monkeypatch.setenv("MAX_LIVE_API_CALLS", "0")
    get_settings.cache_clear()
    settings = get_settings()
    settings.ensure_dirs()
    await init_db(settings.db_path)

    sample = _make_sample_mp4(tmp_path / "remote_clip.mp4", duration_sec=4)

    async def _fake_download(raw_url: str, output_dir: Path, file_stem: str, **kwargs):
        validate_public_http_url(raw_url, resolve_dns=False)
        cb = kwargs.get("on_progress")
        if cb:
            cb({"phase": "validating", "label": "Checking URL safety...", "pct": 3})
            cb({"phase": "metadata", "label": "Fetching video metadata...", "pct": 8})
            cb({"phase": "downloading", "label": "Downloading video...", "pct": 55, "downloaded_bytes": 550, "total_bytes": 1000, "speed_bps": 250000.0, "eta_sec": 1})
            cb({"phase": "merging", "label": "Merging video & audio (FFmpeg)...", "pct": 92})
        dest = output_dir / f"{file_stem}.mp4"
        shutil.copy2(sample, dest)
        return {
            "path": dest,
            "title": "Mocked Remote Clip",
            "source_url": raw_url,
            "extractor": "MockGeneric",
            "size_bytes": dest.stat().st_size,
        }

    monkeypatch.setattr(main_mod, "download_video_from_url", _fake_download)

    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://testserver") as client:
        r_bad = await client.post(
            "/api/projects/from-url",
            json={"url": "http://127.0.0.1/secret.mp4", "target_language": "od-IN"},
        )
        assert r_bad.status_code == 400

        r_ok = await client.post(
            "/api/projects/from-url",
            json={
                "url": "https://93.184.216.34/clip.mp4",
                "target_language": "od-IN",
                "default_speaker_id": "ipsita_or_customer",
                "default_tts_model": "bulbul:v4-flash",
            },
        )
        assert r_ok.status_code == 200
        proj = r_ok.json()
        assert proj["title"] == "Mocked Remote Clip"
        assert proj["target_language"] == "od-IN"
        assert proj["default_speaker_id"] == "ipsita_or_customer"
        assert proj["default_tts_model"] == "bulbul:v4-flash"
        assert proj["status"] == "uploaded"

        # SSE progress stream returns ordered events and finishes with the created project
        import json as _json
        r_stream = await client.post(
            "/api/projects/from-url/stream",
            json={
                "url": "https://93.184.216.34/clip.mp4",
                "target_language": "od-IN",
                "default_speaker_id": "ipsita_or_customer",
                "default_tts_model": "bulbul:v4-flash",
            },
        )
        assert r_stream.status_code == 200
        assert "text/event-stream" in r_stream.headers.get("content-type", "")
        events = [
            _json.loads(line[5:].strip())
            for line in r_stream.text.splitlines()
            if line.startswith("data:")
        ]
        phases = [e["phase"] for e in events]
        assert "validating" in phases and "downloading" in phases and "probing" in phases
        assert phases[-1] == "done" and events[-1]["project"]["title"] == "Mocked Remote Clip"

        # SSRF failure over SSE returns an error event cleanly
        r_stream_bad = await client.post(
            "/api/projects/from-url/stream",
            json={"url": "http://127.0.0.1/secret.mp4", "target_language": "od-IN"},
        )
        bad_events = [
            _json.loads(line[5:].strip())
            for line in r_stream_bad.text.splitlines()
            if line.startswith("data:")
        ]
        assert bad_events and bad_events[-1]["phase"] == "error"

        # Mismatched Flash-only voice + bulbul:v4-pro must fail cleanly with 400
        r_mismatch = await client.post(
            "/api/projects/from-url",
            json={
                "url": "https://93.184.216.34/clip.mp4",
                "target_language": "od-IN",
                "default_speaker_id": "ipsita_or_customer",
                "default_tts_model": "bulbul:v4-pro",
            },
        )
        assert r_mismatch.status_code == 400

    get_settings.cache_clear()


@pytest.mark.asyncio
async def test_ai_self_trim_and_native_pace_autofit(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    import json as _json
    import wave as _wave
    import numpy as _np
    from backend.adapters.sarvam_llm import SarvamLLMAdapter
    from backend.core.job_runner import JobRunner
    from backend.core.media_engine import build_master_dubbed_wav

    settings = Settings(DATA_DIR=str(tmp_path / "data"), DRY_RUN=True, MAX_LIVE_API_CALLS=10)
    settings.ensure_dirs()
    await init_db(settings.db_path)
    cache = RequestCache(settings.db_path, settings.cache_audio_dir, max_live_calls=10)

    # 1. build_messages computes realistic budgets + fast_narrator flag
    llm = SarvamLLMAdapter(cache, settings)
    msgs = llm.build_messages(
        [{"id": "s0", "start_ms": 0, "end_ms": 3000, "source_text": "One two three four five six seven eight nine ten eleven twelve"}],
        target_language="hi-IN",
        localization_style="natural_hindi",
        default_speaker_id="rehan_hi_social",
        source_language="en-IN",
    )
    seg_payload = _json.loads(msgs[1]["content"])["segments"][0]
    assert seg_payload["max_words"] == 9  # 3.0s * 2.85 ≈ 9 (was 6 before!)
    assert seg_payload["max_chars"] == 44  # 3.0s * 14.5 ≈ 44
    assert seg_payload["fast_narrator"] is True
    assert "STRICT TIMING BUDGET" in msgs[0]["content"]

    # 2. tighten_overflow_batch returns shorter text only and hits cache on repeat
    items = [
        {
            "id": "s0",
            "dub_text": "पॉपुलेशन के हिसाब से इंडिया और चाइना अर्थ के दो सबसे बड़े देश हैं।",
            "source_text": "India and China are the two biggest countries on Earth by population.",
            "actual_ms": 4897,
            "slot_ms": 2956,
            "current_words": 14,
            "current_chars": 65,
            "target_max_words": 9,
            "target_max_chars": 42,
        }
    ]
    res1 = await llm.tighten_overflow_batch(items, target_language="hi-IN")
    assert "s0" in res1["tightened_by_id"]
    assert len(res1["tightened_by_id"]["s0"]) < len(items[0]["dub_text"])
    res2 = await llm.tighten_overflow_batch(items, target_language="hi-IN")
    assert res2["cache_hit"] is True

    # 2b. Live-mode tighten_overflow_batch uses RawHTTPResult (ttfa_ms / total_latency_ms / repro_curl)
    from backend.adapters.base import RawHTTPResult
    live_settings = Settings(DATA_DIR=str(tmp_path / "live_data"), DRY_RUN=False, SARVAM_API_KEY="sk_fake", MAX_LIVE_API_CALLS=5)
    live_settings.ensure_dirs()
    await init_db(live_settings.db_path)
    live_cache = RequestCache(live_settings.db_path, live_settings.cache_audio_dir, max_live_calls=5)
    live_llm = SarvamLLMAdapter(live_cache, live_settings)

    async def _fake_raw_call(endpoint, payload, model):
        parsed_obj = {"segments": [{"id": "seg_000", "dub_text": "आबादी में भारत और चीन सबसे बड़े हैं।"}]}
        raw_res = RawHTTPResult(
            status_code=200,
            headers={"x-request-id": "req_tighten_1"},
            body_bytes=_json.dumps({"id": "chat_1", "choices": [{"message": {"content": _json.dumps(parsed_obj)}}]}).encode("utf-8"),
            ttfa_ms=210.0,
            total_latency_ms=420.0,
            repro_curl="curl -X POST https://api.sarvam.ai/v2/chat/completions",
        )
        return raw_res, parsed_obj

    monkeypatch.setattr(live_llm, "_call_llm_json", _fake_raw_call)
    res_live = await live_llm.tighten_overflow_batch(items, target_language="hi-IN")
    assert res_live["tightened_by_id"]["s0"] == "आबादी में भारत और चीन सबसे बड़े हैं।"

    # 3. Closed-loop _autofit_overflow_segments shortens dub_text & bumps native Bulbul pace (0 FFmpeg filters)
    def _write_tone(path: Path, dur_ms: int, sr: int = 24000) -> Path:
        n = int(round(dur_ms * sr / 1000.0))
        pcm = (0.2 * 32767.0 * _np.sin(2.0 * _np.pi * 440.0 * _np.arange(n) / sr)).astype(_np.int16)
        with _wave.open(str(path), "wb") as wf:
            wf.setnchannels(1)
            wf.setsampwidth(2)
            wf.setframerate(sr)
            wf.writeframes(pcm.tobytes())
        return path

    long_wav = _write_tone(tmp_path / "long.wav", 4800)
    fit_wav = _write_tone(tmp_path / "fit.wav", 2400)
    runner = JobRunner(cache, settings)
    synth_calls: list[tuple[str, float]] = []

    async def _fake_tighten(in_items, **kw):
        return {"s0": "आबादी में भारत और चीन सबसे बड़े देश हैं।"}

    async def _fake_synth_batch(segs, target_language, on_progress=None):
        out = []
        for s in segs:
            pace = float((s.get("pro_params") or {}).get("pace") or 1.0)
            synth_calls.append((s["dub_text"], pace))
            out.append((s["id"], "ck_fit", fit_wav, {"duration_ms": 2400}))
        return out

    monkeypatch.setattr(runner.pipeline, "tighten_overflow_segments", _fake_tighten)
    monkeypatch.setattr(runner.pipeline, "synthesize_batch", _fake_synth_batch)

    prepared = [
        {
            "id": "s0",
            "start_ms": 0,
            "end_ms": 2500,
            "source_text": "India and China are the two biggest countries on Earth by population.",
            "dub_text": "पॉपुलेशन के हिसाब से इंडिया और चाइना अर्थ के दो सबसे बड़े देश हैं।",
            "pro_params": {"pace": 1.03},
        }
    ]
    synth_by_id = {"s0": ("ck_long", long_wav, {"duration_ms": 4800})}
    steps_seen: list[str] = []

    async def _set_step(label: str, pct: int) -> None:
        steps_seen.append(label)

    await runner._autofit_overflow_segments(
        project_id="proj_fit",
        prepared=prepared,
        synth_by_id=synth_by_id,
        video_duration_ms=2600,
        target_language="hi-IN",
        localization_style="natural_hindi",
        tts_model="bulbul:v4-pro",
        set_step=_set_step,
    )
    assert prepared[0]["dub_text"] == "आबादी में भारत और चीन सबसे बड़े देश हैं।"
    assert prepared[0]["pro_params"]["pace"] > 1.03
    assert synth_by_id["s0"][0] == "ck_fit"
    assert any("Tightening 1 long lines" in st for st in steps_seen)
    assert all(st.startswith("Dubbing — ") for st in steps_seen)
    assert len(synth_calls) == 1

    # 4. Clean passthrough reports exact max_shift_ms & shifted_segments in mix_qa
    w1 = _write_tone(tmp_path / "w1.wav", 3000)
    w2 = _write_tone(tmp_path / "w2.wav", 1500)
    _, _, qa = await build_master_dubbed_wav(
        segments=[
            {"id": "a", "start_ms": 0, "end_ms": 2000, "audio_path": str(w1)},
            {"id": "b", "start_ms": 2000, "end_ms": 3500, "audio_path": str(w2)},
        ],
        video_duration_ms=5000,
        out_wav_path=tmp_path / "master.wav",
        advanced_filters=False,
    )
    assert qa["max_shift_ms"] >= 990
    assert qa["shifted_segments"] == 1


@pytest.mark.asyncio
async def test_audit_fixes_regression(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    import json as _json
    import wave as _wave
    import numpy as _np
    import yt_dlp
    from backend.adapters.base import RawHTTPResult
    from backend.adapters.sarvam_llm import SarvamLLMAdapter
    from backend.adapters.sarvam_stt import SarvamSTTAdapter, group_words_into_segments
    from backend.core.cleanup import delete_project_and_files
    from backend.core.job_runner import JobRunner
    from backend.core.media_engine import build_master_dubbed_wav
    from backend.core.url_import import UrlImportError, _install_safe_ydl_handlers
    import backend.main as main_mod

    # 1. Safe yt-dlp handlers actually install, drop Websockets, and block loopback redirects
    with yt_dlp.YoutubeDL({"quiet": True}) as ydl:
        _install_safe_ydl_handlers(ydl)
        assert "Websockets" not in ydl._request_director.handlers
        rh = ydl._request_director.handlers["Urllib"]
        op = rh._create_instance({}, None)
        names = [type(h).__name__ for h in op.handlers]
        assert "FTPHandler" not in names and "DataHandler" not in names
        red = [h for h in op.handlers if "Redirect" in type(h).__name__][0]
        with pytest.raises(UrlImportError):
            red.redirect_request(None, None, 302, "Found", {}, "http://127.0.0.1/secret")

    # 2. tighten_overflow_batch never leaks DRY_RUN mock cache into live mode & rejects bad rewrites
    data_dir = tmp_path / "data"
    dry_settings = Settings(DATA_DIR=str(data_dir), DRY_RUN=True, MAX_LIVE_API_CALLS=10)
    dry_settings.ensure_dirs()
    await init_db(dry_settings.db_path)
    dry_cache = RequestCache(dry_settings.db_path, dry_settings.cache_audio_dir, max_live_calls=10)
    dry_llm = SarvamLLMAdapter(dry_cache, dry_settings)
    items = [
        {
            "id": "s0",
            "dub_text": "This is a much longer English dubbing line that overflows the slot badly.",
            "source_text": "This is a much longer English dubbing line that overflows the slot badly.",
            "actual_ms": 5000,
            "slot_ms": 2500,
            "current_words": 13,
            "current_chars": 72,
            "target_max_words": 7,
            "target_max_chars": 40,
        }
    ]
    r_mock = await dry_llm.tighten_overflow_batch(items, target_language="en-IN", localization_style="natural_hindi")
    assert r_mock["is_mock"] is True

    live_settings = Settings(DATA_DIR=str(data_dir), DRY_RUN=False, SARVAM_API_KEY="sk_test", MAX_LIVE_API_CALLS=10)
    live_cache = RequestCache(live_settings.db_path, live_settings.cache_audio_dir, max_live_calls=10)
    live_llm = SarvamLLMAdapter(live_cache, live_settings)
    live_called = False

    async def _fake_live(endpoint, payload, model):
        nonlocal live_called
        live_called = True
        parsed = {"segments": [{"id": "seg_000", "dub_text": "This shorter line fits the slot."}]}
        return (
            RawHTTPResult(
                status_code=200,
                headers={"x-request-id": "r1"},
                body_bytes=_json.dumps({"id": "c1", "choices": [{"message": {"content": _json.dumps(parsed)}}]}).encode(),
                ttfa_ms=100.0,
                total_latency_ms=200.0,
                repro_curl="curl -X POST https://api.sarvam.ai/v2/chat/completions",
            ),
            parsed,
        )

    monkeypatch.setattr(live_llm, "_call_llm_json", _fake_live)
    r_live = await live_llm.tighten_overflow_batch(items, target_language="en-IN", localization_style="natural_hindi")
    assert live_called is True
    assert r_live["is_mock"] is False and r_live["cache_hit"] is False
    assert r_live["tightened_by_id"]["s0"] == "This shorter line fits the slot."

    # Reject untranslated Indic echo & degenerate stub
    async def _fake_bad_live(endpoint, payload, model):
        parsed = {"segments": [{"id": "seg_000", "dub_text": "यह हिंदी टेक्स्ट है"}, {"id": "seg_001", "dub_text": "..."}]}
        return (
            RawHTTPResult(
                status_code=200,
                headers={},
                body_bytes=_json.dumps({"id": "c2", "choices": [{"message": {"content": _json.dumps(parsed)}}]}).encode(),
                ttfa_ms=50.0,
                total_latency_ms=100.0,
                repro_curl="",
            ),
            parsed,
        )

    monkeypatch.setattr(live_llm, "_call_llm_json", _fake_bad_live)
    bad_items = [
        *items,
        {**items[0], "id": "s1", "dub_text": "Another long line that should not become punctuation only."},
    ]
    r_bad = await live_llm.tighten_overflow_batch(bad_items, target_language="en-IN", localization_style="formal_explainer")
    assert r_bad["tightened_by_id"] == {}

    # 3. _autofit_overflow_segments does NOT mutate prepared when Pass 2 fails
    def _write_tone(path: Path, dur_ms: int, sr: int = 24000) -> Path:
        n = int(round(dur_ms * sr / 1000.0))
        pcm = (0.2 * 32767.0 * _np.sin(2.0 * _np.pi * 440.0 * _np.arange(n) / sr)).astype(_np.int16)
        with _wave.open(str(path), "wb") as wf:
            wf.setnchannels(1)
            wf.setsampwidth(2)
            wf.setframerate(sr)
            wf.writeframes(pcm.tobytes())
        return path

    long_wav = _write_tone(tmp_path / "l2.wav", 4800)
    runner = JobRunner(dry_cache, dry_settings)
    orig_text = "Original long text that must stay intact if synthesis fails."
    prepared = [
        {
            "id": "s0",
            "start_ms": 0,
            "end_ms": 2000,
            "source_text": orig_text,
            "dub_text": orig_text,
            "pro_params": {"pace": 1.0},
        }
    ]
    synth_by_id = {"s0": ("ck_orig", long_wav, {"duration_ms": 4800})}

    async def _tighten_ok(in_items, **kw):
        return {"s0": "Shortened line."}

    async def _synth_boom(segs, target_language, on_progress=None):
        raise RuntimeError("transient TTS failure")

    monkeypatch.setattr(runner.pipeline, "tighten_overflow_segments", _tighten_ok)
    monkeypatch.setattr(runner.pipeline, "synthesize_batch", _synth_boom)

    async def _noop_step(label: str, pct: int) -> None:
        pass

    await runner._autofit_overflow_segments(
        project_id="p_err",
        prepared=prepared,
        synth_by_id=synth_by_id,
        video_duration_ms=2100,
        target_language="en-IN",
        localization_style="natural_hindi",
        tts_model="bulbul:v4-pro",
        set_step=_noop_step,
    )
    assert prepared[0]["dub_text"] == orig_text
    assert prepared[0]["pro_params"]["pace"] == 1.0
    assert synth_by_id["s0"][0] == "ck_orig"

    # 4. Dropped tail segment (clip_len == 0) is counted in overflow_segments & total_hard_faded_ms
    w_long = _write_tone(tmp_path / "w_long.wav", 3000)
    w_drop = _write_tone(tmp_path / "w_drop.wav", 2000)
    _, _, mix_qa = await build_master_dubbed_wav(
        segments=[
            {"id": "a", "start_ms": 0, "end_ms": 1500, "audio_path": str(w_long)},
            {"id": "b", "start_ms": 1500, "end_ms": 2000, "audio_path": str(w_drop)},
        ],
        video_duration_ms=2000,
        out_wav_path=tmp_path / "drop_master.wav",
        advanced_filters=False,
    )
    assert mix_qa["overflow_segments"] == 2
    assert mix_qa["total_hard_faded_ms"] >= 2950

    # 5. STT null timestamp guard & unbounded-segment cap
    off = SarvamSTTAdapter._offset_response({"words": [{"text": "hi", "start": None, "end": 0.4}]}, 1000, cache_hit=False, is_mock=True)
    assert off["words"][0]["start"] == 1.0 and off["words"][0]["end"] == 1.4
    dangling_words = [{"text": "and", "start": i * 0.2, "end": (i + 1) * 0.2} for i in range(80)]
    segs_capped = group_words_into_segments(dangling_words, max_chars=80, target_max_ms=3000)
    assert len(segs_capped) > 1
    assert all(len(s["source_text"]) <= 85 for s in segs_capped)

    # 6. _serialize_project preserves 0.0 duck volume, claim_dub_slot blocks double-click,
    #    and delete_project_and_files cleans dub_only & random-uuid cs_input.m4a
    monkeypatch.setenv("DATA_DIR", str(data_dir))
    monkeypatch.setenv("DRY_RUN", "true")
    get_settings.cache_clear()
    exp_dir = data_dir / "exports"
    exp_dir.mkdir(parents=True, exist_ok=True)
    dub_only_f = exp_dir / "p_zero_dub_only.wav"
    cs_m4a_f = exp_dir / "p_zero_deadbeef_cs_input.m4a"
    dub_only_f.write_bytes(b"RIFF")
    cs_m4a_f.write_bytes(b"M4A")
    from backend.db.database import open_db
    async with open_db(dry_settings.db_path) as db:
        await db.execute(
            """
            INSERT INTO projects (
                id, owner_id, title, original_video_path, duration_ms, original_duck_volume,
                status, progress_step, progress_pct, created_at
            ) VALUES ('p_zero', 'legacy', 'Zero Duck', '/tmp/none.mp4', 2000, 0.0, 'completed', 'Ready', 100, '2026-12-26T00:00:00Z')
            """
        )
        await db.commit()
    ser = await main_mod._serialize_project("p_zero", "legacy")
    assert ser["original_duck_volume"] == 0.0
    assert await runner.claim_dub_slot("p_zero") is True
    assert await runner.claim_dub_slot("p_zero") is False
    assert await delete_project_and_files(dry_settings.db_path, "p_zero", "legacy") is True
    assert not dub_only_f.exists() and not cs_m4a_f.exists()
    get_settings.cache_clear()
