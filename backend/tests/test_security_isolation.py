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

        r_dub = await client_a.post(f"/api/projects/{pid}/dub-sync", json={})
        assert r_dub.status_code == 200
        proj_a = r_dub.json()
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
