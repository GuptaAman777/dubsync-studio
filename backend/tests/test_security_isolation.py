"""Security tests: Fernet-encrypted BYOK keys & strict per-user session isolation."""

from __future__ import annotations

import subprocess
from pathlib import Path

import aiosqlite
import pytest
from httpx import ASGITransport, AsyncClient

from backend.config import get_settings
from backend.db.database import init_db
from backend.main import app


def _make_tiny_mp4(path: Path) -> Path:
    cmd = [
        "ffmpeg", "-y",
        "-f", "lavfi", "-i", "testsrc=duration=4:size=320x240:rate=24",
        "-f", "lavfi", "-i", "sine=frequency=330:duration=4",
        "-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "aac", "-shortest",
        str(path),
    ]
    subprocess.run(cmd, check=True, stdout=subprocess.PIPE, stderr=subprocess.PIPE)
    return path


@pytest.mark.asyncio
async def test_multiuser_isolation_and_encrypted_byok(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setenv("PUBLIC_DEMO_MODE", "true")
    monkeypatch.setenv("DRY_RUN", "true")
    monkeypatch.setenv("SESSION_SECRET", "unit-test-super-strong-session-secret-0123456789abcdef")
    monkeypatch.setenv("DATA_DIR", str(tmp_path / "data"))
    monkeypatch.setenv("SARVAM_API_KEY", "sk_server_env_MUST_NOT_BE_SHARED_7777")
    get_settings.cache_clear()
    settings = get_settings()
    settings.ensure_dirs()
    await init_db(settings.db_path)

    video = _make_tiny_mp4(tmp_path / "clip.mp4")
    transport = ASGITransport(app=app)

    async with AsyncClient(transport=transport, base_url="https://testserver") as client_a, \
               AsyncClient(transport=transport, base_url="https://testserver") as client_b, \
               AsyncClient(transport=transport, base_url="https://testserver") as client_evil:

        # 1. Each browser gets its own distinct HttpOnly signed cookie
        ra = await client_a.get("/api/health")
        rb = await client_b.get("/api/health")
        assert ra.status_code == 200 and rb.status_code == 200
        assert ra.json()["public_demo_mode"] is True
        assert ra.json()["has_api_key"] is False  # Never leaks server .env key
        assert rb.json()["has_api_key"] is False
        assert "httponly" in ra.headers.get("set-cookie", "").lower()
        assert client_a.cookies["dubsync_sid"] != client_b.cookies["dubsync_sid"]

        # 2. User A stores their own API key -> encrypted in SQLite via Fernet
        user_a_secret = "sk_userA_PRIVATE_KEY_9999"
        r_save = await client_a.put(
            "/api/settings",
            json={"sarvam_api_key": user_a_secret, "dry_run": True},
        )
        assert r_save.status_code == 200
        assert r_save.json()["has_api_key"] is True
        assert r_save.json()["api_key_hint"] == "••••••9999"
        assert user_a_secret not in r_save.text

        async with aiosqlite.connect(str(settings.db_path)) as db:
            cur = await db.execute("SELECT encrypted_api_key FROM user_sessions")
            rows = await cur.fetchall()
        assert len(rows) == 1
        assert rows[0][0].startswith("gAAAAA")  # Real Fernet ciphertext
        assert user_a_secret not in rows[0][0]

        # User B does NOT see User A's key
        rb_set = await client_b.get("/api/settings")
        assert rb_set.json()["has_api_key"] is False
        assert rb_set.json()["api_key_hint"] == ""

        # 3. User A uploads & dubs a video -> User B cannot see or access any of it
        with open(video, "rb") as f:
            r_up = await client_a.post(
                "/api/projects/upload",
                files={"file": ("clip.mp4", f, "video/mp4")},
                data={"target_language": "hi-IN"},
            )
        assert r_up.status_code == 200
        proj_a = r_up.json()
        pid = proj_a["id"]

        r_dub_blocked = await client_a.post(f"/api/projects/{pid}/dub-sync", json={})
        assert r_dub_blocked.status_code == 403
        r_dub = await client_a.post(f"/api/projects/{pid}/dub", json={})
        assert r_dub.status_code == 200
        import asyncio
        proj_a = None
        for _ in range(40):
            proj_a = (await client_a.get(f"/api/projects/{pid}")).json()
            if proj_a["status"] in ("completed", "error"):
                break
            await asyncio.sleep(0.1)
        assert proj_a is not None and proj_a["status"] == "completed"
        seg0 = proj_a["segments"][0]
        audio_ck = seg0["beta_cache_key"]

        # User A sees own project & can stream REAL (non-silent) segment + master audio
        assert len((await client_a.get("/api/projects")).json()) == 1
        r_seg_audio = await client_a.get(f"/api/audio/{audio_ck}")
        assert r_seg_audio.status_code == 200
        assert len(r_seg_audio.content) > 1000
        import io, wave
        import numpy as np
        for media_kind in ("dub_only_audio", "dubbed_audio"):
            r_stem = await client_a.get(f"/api/projects/{pid}/media/{media_kind}")
            assert r_stem.status_code == 200
            with wave.open(io.BytesIO(r_stem.content), "rb") as wf:
                frames = wf.readframes(wf.getnframes())
            pcm = np.frombuffer(frames, dtype=np.int16).astype(np.float32)
            assert pcm.size > 0
            rms = float(np.sqrt(np.mean(np.square(pcm))))
            assert rms > 100.0, f"{media_kind} was unexpectedly silent (rms={rms})"
        # Ledger counts reflect User A's dub run (not stuck at 0)
        hl_a = (await client_a.get("/api/health")).json()["ledger"]
        assert hl_a["mock_calls"] >= 3
        assert hl_a["total_events"] >= 3
        hl_b = (await client_b.get("/api/health")).json()["ledger"]
        assert hl_b["total_events"] == 0

        # User B sees empty list and 404 everywhere
        assert (await client_b.get("/api/projects")).json() == []
        assert (await client_b.get(f"/api/projects/{pid}")).status_code == 404
        assert (await client_b.get(f"/api/projects/{pid}/media/video")).status_code == 404
        assert (await client_b.get(f"/api/projects/{pid}/export/mp4")).status_code == 404
        assert (await client_b.get(f"/api/audio/{audio_ck}")).status_code == 404
        assert (await client_b.post(f"/api/segments/{seg0['id']}/redub", json={"target": "baseline"})).status_code == 404

        # Telemetry & bug tickets are also strictly isolated
        await client_a.post(
            "/api/bugs",
            json={"project_id": pid, "segment_id": seg0["id"], "severity": "P2", "category": "prosody", "title": "Private quirk", "notes": user_a_secret},
        )
        assert len((await client_a.get("/api/bugs")).json()) == 1
        assert (await client_b.get("/api/bugs")).json() == []
        assert (await client_b.get("/api/telemetry")).json()["total_segments_synthesized"] == 0
        fb_b = (await client_b.get("/api/feedback/download")).text
        assert "Private quirk" not in fb_b
        assert user_a_secret not in fb_b
        fb_a = (await client_a.get("/api/feedback/download")).text
        assert "Private quirk" in fb_a
        assert user_a_secret not in fb_a

        # 4. Tampered cookie cannot impersonate User A
        owner_a = client_a.cookies["dubsync_sid"].rsplit(".", 1)[0]
        client_evil.cookies.set("dubsync_sid", f"{owner_a}.deadbeefinvalid")
        assert (await client_evil.get("/api/projects")).json() == []
        assert (await client_evil.get(f"/api/projects/{pid}")).status_code == 404

        # 5. Clearing User A's key wipes ciphertext and forces DRY_RUN=true
        r_clear = await client_a.put("/api/settings", json={"clear_api_key": True, "dry_run": False})
        assert r_clear.status_code == 200
        assert r_clear.json()["has_api_key"] is False
        assert r_clear.json()["dry_run"] is True

    get_settings.cache_clear()


@pytest.mark.asyncio
async def test_upload_caps_delete_and_ttl_cleanup(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    from datetime import datetime, timedelta, timezone
    from backend.core.cleanup import cleanup_expired_data

    monkeypatch.setenv("PUBLIC_DEMO_MODE", "true")
    monkeypatch.setenv("DRY_RUN", "true")
    monkeypatch.setenv("SESSION_SECRET", "cap-test-session-secret-0123456789abcdef01234567")
    monkeypatch.setenv("DATA_DIR", str(tmp_path / "data"))
    monkeypatch.setenv("MAX_UPLOAD_MB", "1")
    monkeypatch.setenv("MAX_VIDEO_DURATION_SEC", "2")
    monkeypatch.setenv("SESSION_TTL_HOURS", "1")
    get_settings.cache_clear()
    settings = get_settings()
    settings.ensure_dirs()
    await init_db(settings.db_path)

    long_video = _make_tiny_mp4(tmp_path / "too_long.mp4")  # 4s > 2s cap
    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="https://testserver") as a, \
               AsyncClient(transport=transport, base_url="https://testserver") as b:
        # Health reports active limits
        hl = (await a.get("/api/health")).json()["limits"]
        assert hl == {"max_upload_mb": 1, "max_video_duration_sec": 2, "session_ttl_hours": 1}

        # Size cap (>1 MB) rejected with 413 and no leftover file
        big_bytes = b"\x00" * (1024 * 1024 + 1024)
        r_big = await a.post(
            "/api/projects/upload",
            files={"file": ("huge.mp4", big_bytes, "video/mp4")},
        )
        assert r_big.status_code == 413
        assert list(settings.uploads_dir.iterdir()) == []

        # Duration cap (4s > 2s) rejected with 400 and file deleted
        with open(long_video, "rb") as f:
            r_long = await a.post(
                "/api/projects/upload",
                files={"file": ("too_long.mp4", f, "video/mp4")},
            )
        assert r_long.status_code == 400
        assert "2s" in r_long.json()["detail"]
        assert list(settings.uploads_dir.iterdir()) == []

        # Allow 5s clip and test DELETE ownership + TTL auto-cleanup
        monkeypatch.setenv("MAX_VIDEO_DURATION_SEC", "10")
        get_settings.cache_clear()
        with open(long_video, "rb") as f:
            pid = (await a.post("/api/projects/upload", files={"file": ("ok.mp4", f, "video/mp4")})).json()["id"]
        assert (await b.delete(f"/api/projects/{pid}")).status_code == 404
        assert (await a.delete(f"/api/projects/{pid}")).status_code == 200
        assert (await a.get(f"/api/projects/{pid}")).status_code == 404

        # Upload another clip, backdate it 3 hours, verify cleanup removes it
        with open(long_video, "rb") as f:
            old_pid = (await a.post("/api/projects/upload", files={"file": ("old.mp4", f, "video/mp4")})).json()["id"]
        old_ts = (datetime.now(timezone.utc) - timedelta(hours=3)).isoformat()
        async with aiosqlite.connect(str(settings.db_path)) as db:
            await db.execute("UPDATE projects SET created_at = ? WHERE id = ?", (old_ts, old_pid))
            await db.commit()
        stats = await cleanup_expired_data(get_settings())
        assert stats["deleted_projects"] == 1
        assert (await a.get(f"/api/projects/{old_pid}")).status_code == 404

    get_settings.cache_clear()


@pytest.mark.asyncio
async def test_p0_security_fk_cascade_and_redirect_guards(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    import httpx
    from fastapi import HTTPException

    from backend.adapters.sarvam_content_studio import (
        _is_same_origin,
        _safe_stream_download,
        _validate_https_url,
    )
    from backend.db.database import open_db
    from backend.main import _write_env_updates

    # 1. Exact origin checks & HTTPS guard
    assert _is_same_origin("https://api.sarvam.ai/dubbing/1", "https://api.sarvam.ai") is True
    assert _is_same_origin("https://api.sarvam.ai.evil.com/x", "https://api.sarvam.ai") is False
    assert _is_same_origin("http://api.sarvam.ai/x", "https://api.sarvam.ai") is False
    with pytest.raises(RuntimeError, match="HTTPS required"):
        _validate_https_url("http://169.254.169.254/latest/meta-data", label="download")

    # 2. Cross-origin redirect MUST strip api-subscription-key
    seen_headers: list[tuple[str, str | None]] = []

    def _mock_handler(request: httpx.Request) -> httpx.Response:
        seen_headers.append((str(request.url), request.headers.get("api-subscription-key")))
        if request.url.host == "api.sarvam.ai":
            return httpx.Response(
                302, headers={"Location": "https://cdn.example.com/signed.wav"}
            )
        return httpx.Response(200, content=b"OK")

    dl_dest = tmp_path / "signed.wav"
    async with httpx.AsyncClient(transport=httpx.MockTransport(_mock_handler)) as client:
        written = await _safe_stream_download(
            client,
            "https://api.sarvam.ai/dubbing/export",
            dl_dest,
            base_url="https://api.sarvam.ai",
            api_key="sk_secret_test_key",
        )
        assert written == 2 and dl_dest.read_bytes() == b"OK"
    assert seen_headers == [
        ("https://api.sarvam.ai/dubbing/export", "sk_secret_test_key"),
        ("https://cdn.example.com/signed.wav", None),
    ]

    # 3. .env newline/NUL injection rejected and mode 0600 enforced
    env_file = tmp_path / ".env"
    with pytest.raises(HTTPException) as exc_info:
        _write_env_updates(env_file, {"SARVAM_API_KEY": "abc\nSARVAM_BASE_URL=https://evil.test"})
    assert exc_info.value.status_code == 400
    assert not env_file.exists()

    _write_env_updates(env_file, {"SARVAM_API_KEY": "sk_clean_123"})
    assert (env_file.stat().st_mode & 0o777) == 0o600

    # 4. FK cascade deletes segments + api_cache + wavs; CORS blocks evil Origin; /api/bugs validates ownership
    monkeypatch.setenv("PUBLIC_DEMO_MODE", "true")
    monkeypatch.setenv("DRY_RUN", "true")
    monkeypatch.setenv("DATA_DIR", str(tmp_path / "data"))
    monkeypatch.setenv("SESSION_SECRET", "p0-test-session-secret-0123456789abcdef")
    get_settings.cache_clear()
    settings = get_settings()
    settings.ensure_dirs()
    await init_db(settings.db_path)

    video = _make_tiny_mp4(tmp_path / "fk_clip.mp4")
    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="https://testserver") as owner, \
               AsyncClient(transport=transport, base_url="https://testserver") as intruder:
        # Cross-origin mutating request rejected with 403
        r_cors = await owner.post(
            "/api/session/wipe",
            headers={"Origin": "https://evil.attacker.example"},
        )
        assert r_cors.status_code == 403

        # Upload & Auto-Dub owner clip (populates segments + api_cache + wav)
        with open(video, "rb") as f:
            pid = (
                await owner.post("/api/projects/upload", files={"file": ("fk.mp4", f, "video/mp4")})
            ).json()["id"]
        import asyncio
        assert (await owner.post(f"/api/projects/{pid}/dub-sync", json={})).status_code == 403
        assert (await owner.post(f"/api/projects/{pid}/dub", json={})).status_code == 200
        dub = {}
        for _ in range(40):
            dub = (await owner.get(f"/api/projects/{pid}")).json()
            if dub.get("status") in ("completed", "error"):
                break
            await asyncio.sleep(0.1)
        assert dub["status"] == "completed"
        seg_id = dub["segments"][0]["id"]
        cache_key = dub["segments"][0]["beta_cache_key"]
        assert cache_key

        # Intruder cannot attach bug ticket to owner's project or segment
        r_bad_proj = await intruder.post(
            "/api/bugs",
            json={"project_id": pid, "severity": "P1", "category": "other", "title": "x"},
        )
        assert r_bad_proj.status_code == 404
        r_bad_seg = await intruder.post(
            "/api/bugs",
            json={"segment_id": seg_id, "severity": "P1", "category": "other", "title": "x"},
        )
        assert r_bad_seg.status_code == 404

        # Deleting project cascades segments AND removes orphaned api_cache rows + wav files
        r_del = await owner.delete(f"/api/projects/{pid}")
        assert r_del.status_code == 200
        async with open_db(settings.db_path) as db:
            seg_count = (await (await db.execute("SELECT COUNT(*) FROM segments")).fetchone())[0]
            cache_row = await (
                await db.execute("SELECT audio_path FROM api_cache WHERE cache_key = ?", (cache_key,))
            ).fetchone()
        assert seg_count == 0
        assert cache_row is None
        assert not (settings.cache_audio_dir / f"{cache_key}.wav").exists()

    get_settings.cache_clear()


@pytest.mark.asyncio
async def test_shared_key_demo_mode_and_session_end_wipe(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    import asyncio
    from backend.core.cleanup import cleanup_ended_sessions
    from backend.db.database import open_db

    host_secret = "sk_host_secret_value_XYZ9"
    monkeypatch.setenv("PUBLIC_DEMO_MODE", "true")
    monkeypatch.setenv("PUBLIC_DEMO_SHARED_KEY", "true")
    monkeypatch.setenv("DRY_RUN", "false")
    monkeypatch.setenv("SARVAM_API_KEY", host_secret)
    monkeypatch.setenv("MAX_LIVE_API_CALLS", "80")
    monkeypatch.setenv("MAX_VIDEO_DURATION_SEC", "120")
    monkeypatch.setenv("SESSION_END_GRACE_SEC", "1")
    monkeypatch.setenv("SESSION_SECRET", "shared-key-test-secret-0123456789abcdef012345")
    monkeypatch.setenv("DATA_DIR", str(tmp_path / "data"))
    get_settings.cache_clear()
    settings = get_settings()
    settings.ensure_dirs()
    await init_db(settings.db_path)

    clip = _make_tiny_mp4(tmp_path / "clip.mp4")
    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="https://testserver") as a, \
               AsyncClient(transport=transport, base_url="https://testserver") as b:
        ra = await a.get("/api/health")
        assert ra.status_code == 200
        body = ra.json()
        assert body["dry_run"] is False
        assert body["has_api_key"] is True
        assert body["session_wipe_on_close"] is True
        assert body["limits"]["max_video_duration_sec"] == 120
        assert body["ledger"]["max_live_calls"] == 80
        set_cookie = ra.headers.get("set-cookie", "").lower()
        assert "httponly" in set_cookie
        assert "max-age=" not in set_cookie
        assert "expires=" not in set_cookie

        rs = await a.get("/api/settings")
        assert rs.status_code == 200
        assert rs.json()["using_shared_key"] is True
        assert rs.json()["api_key_hint"] == "HOSTED"
        assert host_secret not in rs.text
        assert "XYZ9" not in rs.text

        r_upd = await a.put(
            "/api/settings",
            json={"tts_max_concurrency": 5, "max_live_api_calls": 200},
        )
        assert r_upd.status_code == 200
        assert r_upd.json()["dry_run"] is False
        assert r_upd.json()["max_live_api_calls"] == 80
        assert r_upd.json()["tts_max_concurrency"] == 5

        r_clear = await a.put("/api/settings", json={"clear_api_key": True})
        assert r_clear.status_code == 200
        assert r_clear.json()["using_shared_key"] is True
        assert r_clear.json()["has_api_key"] is True

        with open(clip, "rb") as f:
            pid_b = (
                await b.post("/api/projects/upload", files={"file": ("b.mp4", f, "video/mp4")})
            ).json()["id"]
        with open(clip, "rb") as f:
            pid_a = (
                await a.post("/api/projects/upload", files={"file": ("a.mp4", f, "video/mp4")})
            ).json()["id"]

        r_end_b = await b.post("/api/session/end")
        assert r_end_b.status_code == 200 and r_end_b.json()["ending"] is True
        rb_reload = await b.get("/api/health")
        assert rb_reload.json()["dry_run"] is False
        assert rb_reload.json()["has_api_key"] is True
        await asyncio.sleep(1.1)
        stats_none = await cleanup_ended_sessions(get_settings())
        assert stats_none["deleted_sessions"] == 0
        assert (await b.get(f"/api/projects/{pid_b}")).status_code == 200

        assert (await b.post("/api/session/end")).json()["ending"] is True
        await asyncio.sleep(1.1)
        stats_wiped = await cleanup_ended_sessions(get_settings())
        assert stats_wiped["deleted_sessions"] == 1
        assert stats_wiped["deleted_projects"] == 1
        assert (await b.get(f"/api/projects/{pid_b}")).status_code == 404
        assert (await a.get(f"/api/projects/{pid_a}")).status_code == 200
        assert get_settings().sarvam_api_key == host_secret
        async with open_db(settings.db_path) as db:
            rem_b = await (
                await db.execute("SELECT COUNT(*) FROM projects WHERE id = ?", (pid_b,))
            ).fetchone()
        assert rem_b[0] == 0

    get_settings.cache_clear()


@pytest.mark.asyncio
async def test_sample_video_isolated_per_session(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    from backend.main import SAMPLE_VIDEO_PATH

    if not SAMPLE_VIDEO_PATH.is_file():
        pytest.skip("Sample test video not bundled")

    monkeypatch.setenv("PUBLIC_DEMO_MODE", "true")
    monkeypatch.setenv("DRY_RUN", "true")
    monkeypatch.setenv("SESSION_SECRET", "sample-test-secret-0123456789abcdef0123456789")
    monkeypatch.setenv("DATA_DIR", str(tmp_path / "data"))
    get_settings.cache_clear()
    settings = get_settings()
    settings.ensure_dirs()
    await init_db(settings.db_path)

    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="https://testserver") as a, \
               AsyncClient(transport=transport, base_url="https://testserver") as b:
        info = await a.get("/api/sample-video")
        assert info.status_code == 200
        assert info.json()["available"] is True
        assert info.json()["duration_sec"] > 60

        r_use = await a.post(
            "/api/projects/use-sample",
            json={"target_language": "hi-IN", "localization_style": "hinglish_creator"},
        )
        assert r_use.status_code == 200
        pid = r_use.json()["id"]
        assert (await a.get(f"/api/projects/{pid}")).status_code == 200
        assert (await b.get(f"/api/projects/{pid}")).status_code == 404

        assert (await a.post("/api/session/wipe")).status_code == 200
        assert (await a.get(f"/api/projects/{pid}")).status_code == 404
        assert SAMPLE_VIDEO_PATH.is_file()

    get_settings.cache_clear()


@pytest.mark.asyncio
async def test_admin_cap_password_unlock_isolation_and_rate_limit(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    from backend.main import _unlock_failures

    _unlock_failures.clear()
    admin_pw = "super_strong_test_admin_pw_0123456789"
    monkeypatch.setenv("PUBLIC_DEMO_MODE", "true")
    monkeypatch.setenv("PUBLIC_DEMO_SHARED_KEY", "true")
    monkeypatch.setenv("DRY_RUN", "false")
    monkeypatch.setenv("SARVAM_API_KEY", "sk_host_live_test_key_5555")
    monkeypatch.setenv("MAX_LIVE_API_CALLS", "100")
    monkeypatch.setenv("ADMIN_CAP_PASSWORD", admin_pw)
    monkeypatch.setenv("SESSION_SECRET", "admin-cap-test-secret-0123456789abcdef012345")
    monkeypatch.setenv("DATA_DIR", str(tmp_path / "data"))
    get_settings.cache_clear()
    settings = get_settings()
    settings.ensure_dirs()
    await init_db(settings.db_path)

    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="https://testserver") as admin, \
               AsyncClient(transport=transport, base_url="https://testserver") as guest:
        sa = (await admin.get("/api/settings")).json()
        assert sa["cap_unlocked"] is False
        assert sa["has_admin_cap_password"] is True
        assert admin_pw not in str(sa)

        # Guest cannot raise cap without password
        assert (await guest.put("/api/settings", json={"max_live_api_calls": 5000})).json()["max_live_api_calls"] == 100

        # Admin unlocks with valid password -> can raise cap arbitrarily (even 10000 or set 0)
        ru = await admin.post("/api/settings/unlock-cap", json={"password": admin_pw})
        assert ru.status_code == 200 and ru.json()["cap_unlocked"] is True
        assert admin_pw not in ru.text
        r_high = await admin.put("/api/settings", json={"max_live_api_calls": 25000})
        assert r_high.status_code == 200 and r_high.json()["max_live_api_calls"] == 25000
        assert (await admin.get("/api/health")).json()["ledger"]["max_live_calls"] == 25000

        # Zero hard-lock also persists properly when unlocked
        r_zero = await admin.put("/api/settings", json={"max_live_api_calls": 0})
        assert r_zero.status_code == 200 and r_zero.json()["max_live_api_calls"] == 0
        assert (await admin.get("/api/health")).json()["ledger"]["max_live_calls"] == 0

        # Admin raises to 5000 then clicks Lock -> re-locked and clamped back to 100
        assert (await admin.put("/api/settings", json={"max_live_api_calls": 5000})).json()["max_live_api_calls"] == 5000
        r_lock = await admin.post("/api/settings/lock-cap")
        assert r_lock.status_code == 200
        assert r_lock.json()["cap_unlocked"] is False
        assert r_lock.json()["max_live_api_calls"] == 100
        assert (await admin.put("/api/settings", json={"max_live_api_calls": 5000})).json()["max_live_api_calls"] == 100

        # Guest stays strictly locked & capped at 100
        sg = (await guest.get("/api/settings")).json()
        assert sg["cap_unlocked"] is False and sg["max_live_api_calls"] == 100

        # 5 wrong attempts trigger 429 rate limit
        for _ in range(5):
            r_bad = await guest.post("/api/settings/unlock-cap", json={"password": "wrong"})
            assert r_bad.status_code == 403
        r_rl = await guest.post("/api/settings/unlock-cap", json={"password": admin_pw})
        assert r_rl.status_code == 429

    _unlock_failures.clear()
    get_settings.cache_clear()
