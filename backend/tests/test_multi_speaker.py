"""Unit and E2E tests for 1-4 speaker diarization, preview clips, and voice assignment."""

from __future__ import annotations

import subprocess
from pathlib import Path
from typing import Any, Dict, List

import pytest
from httpx import ASGITransport, AsyncClient

from backend.adapters.sarvam_stt import (
    assign_speaker_to_words,
    group_diarized_words_by_entry,
    group_words_into_segments,
    normalize_diarized_entries,
    split_diarized_entries_into_segments,
)
from backend.adapters.sarvam_translate import SarvamTranslateAdapter
from backend.config import Settings, get_settings
from backend.core.cache import RequestCache
from backend.db.database import init_db
from backend.main import app


def _make_sample_mp4(path: Path, duration_sec: int = 8) -> Path:
    cmd = [
        "ffmpeg", "-y",
        "-f", "lavfi", "-i", f"testsrc=duration={duration_sec}:size=320x240:rate=24",
        "-f", "lavfi", "-i", f"sine=frequency=240:duration={duration_sec}",
        "-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "aac", "-shortest",
        str(path),
    ]
    subprocess.run(cmd, check=True, stdout=subprocess.PIPE, stderr=subprocess.PIPE)
    return path


def test_normalize_diarized_entries_orders_by_first_appearance() -> None:
    raw = [
        {"speaker_id": "SPEAKER_B", "start_time_seconds": 0.0, "end_time_seconds": 1.5, "transcript": "Hi"},
        {"speaker_id": "SPEAKER_A", "start_time_seconds": 1.6, "end_time_seconds": 3.0, "transcript": "Hello"},
        {"speaker_id": "SPEAKER_C", "start_time_seconds": 3.1, "end_time_seconds": 4.2, "transcript": "Hey"},
        {"speaker_id": "SPEAKER_B", "start_time_seconds": 4.3, "end_time_seconds": 5.5, "transcript": "Again"},
        {"speaker_id": "SPEAKER_D", "start_time_seconds": 5.6, "end_time_seconds": 6.5, "transcript": "Fourth"},
    ]
    norm = normalize_diarized_entries(raw)
    assert [e["speaker_id"] for e in norm] == [
        "speaker_0",
        "speaker_1",
        "speaker_2",
        "speaker_0",
        "speaker_3",
    ]


def test_assign_speaker_to_words_overlap_and_midpoint_fallback() -> None:
    entries = [
        {"speaker_id": "speaker_0", "start_time_seconds": 0.0, "end_time_seconds": 2.0, "transcript": "a"},
        {"speaker_id": "speaker_1", "start_time_seconds": 2.2, "end_time_seconds": 4.0, "transcript": "b"},
    ]
    words = [
        {"text": "first", "start": 0.2, "end": 0.8},
        {"text": "straddle", "start": 1.9, "end": 2.6},  # overlaps speaker_0 by 0.1s, speaker_1 by 0.4s
        {"text": "gap", "start": 2.02, "end": 2.06},  # no overlap -> nearest midpoint is speaker_0
    ]
    assigned = assign_speaker_to_words(words, entries)
    assert [w["source_speaker_label"] for w in assigned] == ["speaker_0", "speaker_1", "speaker_0"]


def test_group_words_forces_boundary_on_speaker_change() -> None:
    words = [
        {"text": "Wait", "start": 0.0, "end": 0.4, "source_speaker_label": "speaker_0"},
        {"text": "3.", "start": 0.45, "end": 0.7, "source_speaker_label": "speaker_0"},
        {"text": "5", "start": 0.72, "end": 1.0, "source_speaker_label": "speaker_1"},
        {"text": "seconds", "start": 1.05, "end": 1.4, "source_speaker_label": "speaker_1"},
        {"text": "please.", "start": 1.42, "end": 1.9, "source_speaker_label": "speaker_1"},
    ]
    segs = group_words_into_segments(words, pause_split_ms=5000)
    assert len(segs) == 2
    assert segs[0]["source_speaker_label"] == "speaker_0"
    assert segs[0]["source_text"] == "Wait 3."
    assert segs[1]["source_speaker_label"] == "speaker_1"
    assert segs[1]["source_text"] == "5 seconds please."


def test_split_diarized_entries_fallback_preserves_speaker_label() -> None:
    entries = [
        {
            "speaker_id": "speaker_1",
            "start_time_seconds": 0.0,
            "end_time_seconds": 18.0,
            "transcript": (
                "First sentence is quite long so we can test sentence chunking properly. "
                "Second sentence continues talking about creator dubbing pipelines and voices! "
                "Third sentence wraps up the thought cleanly?"
            ),
        }
    ]
    segs = split_diarized_entries_into_segments(entries, max_chars=90, target_max_ms=10000)
    assert len(segs) >= 2
    assert all(s["source_speaker_label"] == "speaker_1" for s in segs)
    assert segs[0]["start_ms"] == 0
    assert segs[-1]["end_ms"] == 18000
    assert all(segs[i]["end_ms"] <= segs[i + 1]["start_ms"] for i in range(len(segs) - 1))


def test_group_diarized_words_handles_real_overlapping_saaras_output() -> None:
    # Mirrors real Saaras v4 Batch diarization output where words are emitted in turn order,
    # causing global `start` timestamps to jump backward on overlapping turns.
    entries = [
        {"speaker_id": "speaker_1", "start_time_seconds": 10.33, "end_time_seconds": 11.95, "transcript": "Oh my God. Hello."},
        {"speaker_id": "speaker_0", "start_time_seconds": 11.13, "end_time_seconds": 11.51, "transcript": "Hello."},
        {"speaker_id": "speaker_0", "start_time_seconds": 31.69, "end_time_seconds": 33.17, "transcript": "That's fine, I hope that's okay."},
        {"speaker_id": "speaker_1", "start_time_seconds": 31.71, "end_time_seconds": 35.19, "transcript": "Oh, sorry, Dad. I hope that's okay. That's so cool."},
        {"speaker_id": "speaker_1", "start_time_seconds": 41.25, "end_time_seconds": 45.67, "transcript": "Wow, thanks so much."},
        {"speaker_id": "speaker_0", "start_time_seconds": 43.53, "end_time_seconds": 44.87, "transcript": "Great. Have fun."},
    ]
    words = [
        {"text": "Oh", "start": 10.368, "end": 10.477},
        {"text": "my", "start": 10.478, "end": 10.645},
        {"text": "God.", "start": 10.645, "end": 10.879},
        {"text": "Hello.", "start": 11.202, "end": 11.818},
        {"text": "Hello.", "start": 11.14, "end": 11.505},
        {"text": "That's", "start": 31.74, "end": 31.908},
        {"text": "fine,", "start": 31.908, "end": 32.244},
        {"text": "I", "start": 32.344, "end": 32.349},
        {"text": "hope", "start": 32.349, "end": 32.498},
        {"text": "that's", "start": 32.515, "end": 32.717},
        {"text": "okay.", "start": 32.717, "end": 32.957},
        {"text": "Oh,", "start": 31.742, "end": 31.923},
        {"text": "sorry,", "start": 31.923, "end": 32.081},
        {"text": "Dad.", "start": 32.082, "end": 32.322},
        {"text": "I", "start": 32.343, "end": 32.348},
        {"text": "hope", "start": 32.348, "end": 32.485},
        {"text": "that's", "start": 32.497, "end": 32.717},
        {"text": "okay.", "start": 32.717, "end": 32.957},
        {"text": "That's", "start": 33.1, "end": 33.4},
        {"text": "so", "start": 33.42, "end": 33.6},
        {"text": "cool.", "start": 33.62, "end": 34.0},
        {"text": "Wow,", "start": 43.55, "end": 43.921},
        {"text": "thanks", "start": 44.246, "end": 44.692},
        {"text": "so", "start": 44.692, "end": 45.067},
        {"text": "much.", "start": 45.067, "end": 45.581},
        {"text": "Great.", "start": 43.56, "end": 43.68},
        {"text": "Have", "start": 44.248, "end": 44.422},
        {"text": "fun.", "start": 44.422, "end": 44.784},
    ]
    segs = group_diarized_words_by_entry(words, entries)
    assert segs is not None
    assert len(segs) >= 6
    assert [s["order_index"] for s in segs] == list(range(len(segs)))
    assert all(segs[i]["start_ms"] <= segs[i + 1]["start_ms"] for i in range(len(segs) - 1))
    assert any(s["source_speaker_label"] == "speaker_0" and "Great." in s["source_text"] for s in segs)
    assert any(s["source_speaker_label"] == "speaker_1" and "Wow, thanks so much." in s["source_text"] for s in segs)
    assert any(s["source_speaker_label"] == "speaker_0" and "That's fine" in s["source_text"] for s in segs)
    assert any(s["source_speaker_label"] == "speaker_1" and "Oh, sorry, Dad." in s["source_text"] for s in segs)

    # Non-1:1 mismatch returns None cleanly so caller falls back safely
    assert group_diarized_words_by_entry(words[:-1], entries) is None


@pytest.mark.asyncio
async def test_transcribe_file_diarized_overlapping_words_no_crash(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    from backend.adapters.sarvam_stt import SarvamSTTAdapter

    settings = Settings(DATA_DIR=str(tmp_path / "data"), DRY_RUN=False, SARVAM_API_KEY="sk-test", MAX_LIVE_API_CALLS=0)
    settings.ensure_dirs()
    await init_db(settings.db_path)
    cache = RequestCache(settings.db_path, settings.cache_audio_dir, max_live_calls=0)
    stt = SarvamSTTAdapter(cache, settings)

    wav = tmp_path / "clip.wav"
    subprocess.run(
        ["ffmpeg", "-y", "-f", "lavfi", "-i", "sine=frequency=220:duration=2", "-ac", "1", "-ar", "16000", str(wav)],
        check=True,
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
    )

    async def fake_batch(*args: Any, **kwargs: Any) -> Dict[str, Any]:
        return {
            "language_code": "en-IN",
            "transcript": "Hello. Hello.",
            "words": [
                {"text": "Hello.", "start": 1.2, "end": 1.6},
                {"text": "Hello.", "start": 1.0, "end": 1.4},
            ],
            "diarized_transcript": {
                "entries": [
                    {"speaker_id": "speaker_0", "start_time_seconds": 1.2, "end_time_seconds": 1.6, "transcript": "Hello."},
                    {"speaker_id": "speaker_1", "start_time_seconds": 1.0, "end_time_seconds": 1.4, "transcript": "Hello."},
                ]
            },
            "cache_hit": True,
        }

    monkeypatch.setattr(stt, "transcribe_file_batch", fake_batch)
    res = await stt.transcribe_file(wav, with_diarization=True, num_speakers=2)
    assert len(res["segments"]) == 2
    assert {s["source_speaker_label"] for s in res["segments"]} == {"speaker_0", "speaker_1"}
    assert res["segments"][0]["start_ms"] == 1000
    assert res["segments"][1]["start_ms"] == 1200


@pytest.mark.asyncio
async def test_translate_segments_groups_by_gender_and_preserves_order(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    settings = Settings(DATA_DIR=str(tmp_path / "data"), DRY_RUN=True, SARVAM_TRANSLATE_MODEL="mayura:v1")
    settings.ensure_dirs()
    await init_db(settings.db_path)
    cache = RequestCache(settings.db_path, settings.cache_audio_dir, max_live_calls=0)
    adapter = SarvamTranslateAdapter(cache, settings)

    calls: List[Dict[str, Any]] = []

    async def fake_translate_one(**kwargs: Any) -> Dict[str, Any]:
        calls.append(kwargs)
        lines = kwargs.get("ordinal_texts") or kwargs["text"].split("\n")
        return {
            "translated_text": "\n".join(f"[{kwargs['speaker_id']}] {line}" for line in lines),
            "source_language_code": "en-IN",
            "cache_hit": False,
            "is_mock": True,
        }

    monkeypatch.setattr(adapter, "_translate_one_text", fake_translate_one)

    segs = [
        {"id": "s0", "source_text": "Hey bro", "speaker_id": "rehan_hi_social"},       # Male
        {"id": "s1", "source_text": "I am ready", "speaker_id": "aparna_en_companion"}, # Female
        {"id": "s2", "source_text": "Let's go", "speaker_id": "rehan_hi_social"},       # Male
        {"id": "s3", "source_text": "Me too", "speaker_id": "aparna_en_companion"},     # Female
    ]
    res = await adapter.translate_segments(
        segs,
        source_language="en-IN",
        target_language="hi-IN",
        localization_style="hinglish_creator",
        speaker_id="rehan_hi_social",
    )
    assert len(calls) == 2
    assert set(res["translations"].keys()) == {"s0", "s1", "s2", "s3"}
    assert res["translations"]["s0"] == "[rehan_hi_social] Hey bro"
    assert res["translations"]["s1"] == "[aparna_en_companion] I am ready"
    assert res["translations"]["s2"] == "[rehan_hi_social] Let's go"
    assert res["translations"]["s3"] == "[aparna_en_companion] Me too"

    # Solo / same-gender stays a single API call
    calls.clear()
    solo_segs = [
        {"id": "a0", "source_text": "One", "speaker_id": "rehan_hi_social"},
        {"id": "a1", "source_text": "Two", "speaker_id": "rehan_hi_social"},
    ]
    await adapter.translate_segments(
        solo_segs,
        source_language="en-IN",
        target_language="hi-IN",
        localization_style="hinglish_creator",
        speaker_id="rehan_hi_social",
    )
    assert len(calls) == 1


@pytest.mark.asyncio
async def test_multi_speaker_e2e_dry_run_flow(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setenv("DRY_RUN", "true")
    monkeypatch.setenv("SARVAM_EMOTION_ENGINE", "local_dsp")
    monkeypatch.setenv("DATA_DIR", str(tmp_path / "data"))
    monkeypatch.setenv("MAX_LIVE_API_CALLS", "0")
    get_settings.cache_clear()
    settings = get_settings()
    settings.ensure_dirs()
    await init_db(settings.db_path)

    video = _make_sample_mp4(tmp_path / "multi.mp4", duration_sec=8)
    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://testserver") as client:
        # 1) num_speakers=1 runs straight through to completed without pausing
        with open(video, "rb") as f:
            r_up1 = await client.post(
                "/api/projects/upload",
                files={"file": ("solo.mp4", f, "video/mp4")},
                data={"target_language": "hi-IN", "localization_style": "hinglish_creator"},
            )
        assert r_up1.status_code == 200
        pid1 = r_up1.json()["id"]
        r_dub1 = await client.post(f"/api/projects/{pid1}/dub-sync", json={"num_speakers": 1})
        assert r_dub1.status_code == 200
        p1 = r_dub1.json()
        assert p1["status"] == "completed"
        assert p1["num_speakers"] == 1
        assert p1["detected_speakers"] == []

        # 2) num_speakers=3 pauses at awaiting_voices with 3 detected speakers & preview WAVs
        with open(video, "rb") as f:
            r_up3 = await client.post(
                "/api/projects/upload",
                files={"file": ("panel.mp4", f, "video/mp4")},
                data={"target_language": "hi-IN", "localization_style": "hinglish_creator"},
            )
        assert r_up3.status_code == 200
        pid3 = r_up3.json()["id"]

        r_phase_a = await client.post(f"/api/projects/{pid3}/dub-sync", json={"num_speakers": 3})
        assert r_phase_a.status_code == 200
        p3 = r_phase_a.json()
        assert p3["status"] == "awaiting_voices"
        assert p3["num_speakers"] == 3
        detected = p3["detected_speakers"]
        assert len(detected) == 3
        assert [d["label"] for d in detected] == ["speaker_0", "speaker_1", "speaker_2"]

        # Invalid preview label rejected
        r_bad_lbl = await client.get(f"/api/projects/{pid3}/speakers/speaker_9/preview")
        assert r_bad_lbl.status_code == 400

        # Valid preview WAV serves 200 and 206 Range
        r_wav = await client.get(f"/api/projects/{pid3}/speakers/speaker_0/preview")
        assert r_wav.status_code == 200
        assert r_wav.content[:4] == b"RIFF"
        r_range = await client.get(
            f"/api/projects/{pid3}/speakers/speaker_0/preview",
            headers={"Range": "bytes=0-127"},
        )
        assert r_range.status_code == 206

        # Missing speaker rejected with 400
        r_missing = await client.post(
            f"/api/projects/{pid3}/dub/assign-speakers",
            json={
                "speaker_map": {
                    "speaker_0": {"speaker_id": "rehan_hi_social", "tts_model": "bulbul:v4-pro"},
                }
            },
        )
        assert r_missing.status_code == 400

        # Assign 3 distinct voices (mix Male Pro, Female Pro, Male Flash)
        speaker_map = {
            "speaker_0": {"speaker_id": "rehan_hi_social", "tts_model": "bulbul:v4-pro"},
            "speaker_1": {"speaker_id": "aparna_en_companion", "tts_model": "bulbul:v4-pro"},
            "speaker_2": {"speaker_id": "sunny_hi_reels", "tts_model": "bulbul:v4-flash"},
        }
        r_assign = await client.post(
            f"/api/projects/{pid3}/dub/assign-speakers",
            json={"speaker_map": speaker_map},
        )
        assert r_assign.status_code == 200
        assert r_assign.json()["status"] == "processing"

        # httpx ASGITransport runs FastAPI BackgroundTasks before returning response
        p3_done = (await client.get(f"/api/projects/{pid3}")).json()
        assert p3_done["status"] == "completed"
        assert p3_done["exported_mp4_url"] is not None
        assert p3_done["exported_srt_url"] is not None
        assert p3_done["speaker_map"] == speaker_map
        for seg in p3_done["segments"]:
            lbl = seg["source_speaker_label"]
            assert lbl in speaker_map
            assert seg["speaker_id"] == speaker_map[lbl]["speaker_id"]
            assert seg["tts_model"] == speaker_map[lbl]["tts_model"]
            if seg["tts_model"] == "bulbul:v4-flash":
                assert not seg["pro_params"].get("emotion_tag")
                assert not seg["pro_params"].get("sound_tags")

        # Export WAV / MP4 / SRT work
        assert (await client.get(f"/api/projects/{pid3}/export/wav")).status_code == 200
        assert (await client.get(f"/api/projects/{pid3}/export/mp4")).status_code == 200
        assert "-->" in (await client.get(f"/api/projects/{pid3}/export/srt")).text

        # 3) Reassign voices from completed state without re-running STT
        ledger_before = (await client.get("/api/telemetry")).json()["ledger"]
        stt_before = sum(
            b["mock_calls"] + b["cache_hits"]
            for b in ledger_before["breakdown"]
            if b["product"] == "stt"
        )
        new_map = {
            "speaker_0": {"speaker_id": "aparna_en_companion", "tts_model": "bulbul:v4-pro"},
            "speaker_1": {"speaker_id": "rehan_hi_social", "tts_model": "bulbul:v4-pro"},
            "speaker_2": {"speaker_id": "rehan_hi_social", "tts_model": "bulbul:v4-flash"},
        }
        r_reassign = await client.post(
            f"/api/projects/{pid3}/dub/assign-speakers",
            json={"speaker_map": new_map},
        )
        assert r_reassign.status_code == 200
        p3_re = (await client.get(f"/api/projects/{pid3}")).json()
        assert p3_re["status"] == "completed"
        assert p3_re["speaker_map"] == new_map
        for seg in p3_re["segments"]:
            assert seg["speaker_id"] == new_map[seg["source_speaker_label"]]["speaker_id"]
            assert seg["tts_model"] == new_map[seg["source_speaker_label"]]["tts_model"]

        ledger_after = (await client.get("/api/telemetry")).json()["ledger"]
        stt_after = sum(
            b["mock_calls"] + b["cache_hits"]
            for b in ledger_after["breakdown"]
            if b["product"] == "stt"
        )
        assert stt_after == stt_before
        assert ledger_after["live_calls"] == 0

    get_settings.cache_clear()


@pytest.mark.asyncio
async def test_speaker_aware_slots_email_norm_and_additive_overlap_mix(tmp_path: Path) -> None:
    import wave
    import numpy as np
    from backend.adapters.sarvam_llm import SarvamLLMAdapter
    from backend.adapters.sarvam_tts import normalize_spoken_tokens_for_tts
    from backend.core.job_runner import JobRunner, _compute_slot_ms
    from backend.core.media_engine import build_master_dubbed_wav

    # 1. Email normalization keeps en-IN untouched and expands Hindi emails
    assert normalize_spoken_tokens_for_tts("My email is gayben@valsoft.com.", "en-IN") == "My email is gayben@valsoft.com."
    hi_email = normalize_spoken_tokens_for_tts("मेरा ईमेल gayben@valsoft.com है।", "hi-IN")
    assert "@" not in hi_email and "ऐट" in hi_email and "डॉट" in hi_email

    # 2. _compute_slot_ms ignores overlapping opposite-speaker turn
    segs_ov = [
        {"id": "s14", "start_ms": 31741, "end_ms": 32957, "source_speaker_label": "speaker_0"},
        {"id": "s15", "start_ms": 31742, "end_ms": 32942, "source_speaker_label": "speaker_1"},
        {"id": "s16", "start_ms": 33503, "end_ms": 35037, "source_speaker_label": "speaker_1"},
        {"id": "s17", "start_ms": 36084, "end_ms": 38710, "source_speaker_label": "speaker_0"},
    ]
    slot_14 = _compute_slot_ms(segs_ov, 0, 48994)
    assert slot_14 >= 1800  # previously crushed to 400ms by overlapping #15!
    # Solo mode keeps exact sequential slot behavior
    solo = [
        {"id": "a", "start_ms": 0, "end_ms": 1500},
        {"id": "b", "start_ms": 2000, "end_ms": 3500},
    ]
    assert _compute_slot_ms(solo, 0, 4000) == 1950

    # 3. Per-speaker additive overlap mixing preserves both speakers without cascade chop
    def _tone_wav(path: Path, dur_ms: int, freq: float) -> Path:
        sr = 24000
        t = np.arange(int(sr * dur_ms / 1000.0), dtype=np.float32) / sr
        pcm = (np.sin(2.0 * np.pi * freq * t) * 0.4 * 32767.0).astype(np.int16)
        with wave.open(str(path), "wb") as wf:
            wf.setnchannels(1)
            wf.setsampwidth(2)
            wf.setframerate(sr)
            wf.writeframes(pcm.tobytes())
        return path

    w0 = _tone_wav(tmp_path / "spk0.wav", 1500, 300.0)
    w1 = _tone_wav(tmp_path / "spk1.wav", 1500, 500.0)
    _, _, mix_qa = await build_master_dubbed_wav(
        segments=[
            {"id": "a", "order_index": 0, "start_ms": 1000, "end_ms": 2200, "source_speaker_label": "speaker_0", "audio_path": str(w0)},
            {"id": "b", "order_index": 1, "start_ms": 1010, "end_ms": 2300, "source_speaker_label": "speaker_1", "audio_path": str(w1)},
        ],
        video_duration_ms=3000,
        out_wav_path=tmp_path / "ov_master.wav",
        advanced_filters=False,
    )
    assert mix_qa["overflow_segments"] == 0
    assert mix_qa["total_hard_faded_ms"] == 0
    assert mix_qa["max_shift_ms"] <= 20

    # 4. LLM build_messages injects explicit speaker_gender
    settings = Settings(DATA_DIR=str(tmp_path / "data"), DRY_RUN=True)
    settings.ensure_dirs()
    await init_db(settings.db_path)
    cache = RequestCache(settings.db_path, settings.cache_audio_dir, max_live_calls=0)
    llm = SarvamLLMAdapter(cache, settings)
    msgs = llm.build_messages(
        [
            {"id": "0", "start_ms": 0, "end_ms": 1500, "source_text": "Hi", "source_speaker_label": "speaker_0", "speaker_id": "sunny_hi_reels"},
            {"id": "1", "start_ms": 1600, "end_ms": 3000, "source_text": "I'll let you know.", "source_speaker_label": "speaker_1", "speaker_id": "ratan_hi_social"},
        ],
        "hi-IN",
        "hinglish_creator",
        "sunny_hi_reels",
        source_language="en-IN",
    )
    assert '"speaker_gender": "Male"' in msgs[1]["content"]
    assert "बताऊँगा" in msgs[0]["content"]

    # 5. Severe >2.2x outlier (#17 email spike) enters overflow_items instead of being skipped
    runner = JobRunner(cache, settings)
    captured: List[Dict[str, Any]] = []

    async def fake_tighten(items: List[Dict[str, Any]], **kwargs: Any) -> Dict[str, str]:
        captured.extend(items)
        return {}

    runner.pipeline.tighten_overflow_segments = fake_tighten  # type: ignore[method-assign]
    prepared = [
        {"id": "s17", "order_index": 0, "start_ms": 36084, "end_ms": 38710, "source_text": "My email is gayben at valsoft.com.", "dub_text": "मेरा ईमेल gayben@valsoft.com है।", "speaker_id": "sunny_hi_reels", "tts_model": "bulbul:v4-pro", "pro_params": {"pace": 1.0}},
        {"id": "s18", "order_index": 1, "start_ms": 38710, "end_ms": 41182, "source_text": "Let me know.", "dub_text": "बताना कैसा लगा।", "speaker_id": "sunny_hi_reels", "tts_model": "bulbul:v4-pro", "pro_params": {"pace": 1.0}},
    ]
    w17 = _tone_wav(tmp_path / "spk17.wav", 5573, 330.0)
    await runner._autofit_overflow_segments(
        project_id="p_test",
        prepared=prepared,
        synth_by_id={
            "s17": ("ck17", w17, {"duration_ms": 5573}),
            "s18": ("ck18", w1, {"duration_ms": 1500}),
        },
        video_duration_ms=42000,
        target_language="hi-IN",
        localization_style="hinglish_creator",
        tts_model="bulbul:v4-pro",
        set_step=lambda *_args, **_kw: _noop(),
    )
    assert any(it["id"] == "s17" for it in captured)


async def _noop() -> None:
    return None
