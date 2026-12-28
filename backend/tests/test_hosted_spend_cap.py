"""Unit tests for hosted per-IP (10h refresh) and global spend caps with BYOK bypass."""

from __future__ import annotations

import time

import pytest
import pytest_asyncio

from backend.config import get_settings
from backend.core.cache import LiveBudgetExceededError, RequestCache
from backend.core.cleanup import wipe_owner_session
from backend.core.security import hash_client_ip, upsert_user_session
from backend.db.database import init_db, open_db
from backend.main import _build_request_cache
from backend.core.security import resolve_effective_settings


@pytest_asyncio.fixture
async def hosted_env(tmp_path, monkeypatch):
    monkeypatch.setenv("DATA_DIR", str(tmp_path / "data"))
    monkeypatch.setenv("SESSION_SECRET", "test-secret-hosted-cap-32-bytes-minimum")
    monkeypatch.setenv("PUBLIC_DEMO_MODE", "true")
    monkeypatch.setenv("PUBLIC_DEMO_SHARED_KEY", "true")
    monkeypatch.setenv("SARVAM_API_KEY", "sk_hosted_server_key_xyz")
    monkeypatch.setenv("DRY_RUN", "false")
    monkeypatch.setenv("MAX_LIVE_API_CALLS", "50")
    monkeypatch.setenv("IP_HOSTED_LIVE_CAP", "3")
    monkeypatch.setenv("IP_HOSTED_WINDOW_HOURS", "10")
    monkeypatch.setenv("GLOBAL_HOSTED_LIVE_CAP", "5")
    monkeypatch.setenv("GLOBAL_HOSTED_WINDOW_HOURS", "24")
    get_settings.cache_clear()
    settings = get_settings()
    settings.ensure_dirs()
    await init_db(settings.db_path)
    yield settings
    get_settings.cache_clear()


@pytest.mark.asyncio
async def test_per_ip_cap_blocks_and_survives_session_wipe(hosted_env):
    base = hosted_env
    eff1 = await resolve_effective_settings(base, "u_session_1")
    cache1 = await _build_request_cache(base, eff1, "u_session_1", "203.0.113.10")
    assert cache1.enforce_hosted_caps is True

    # Spend all 3 allowed calls for IP 203.0.113.10
    for _ in range(3):
        slot = await cache1.reserve_live_slot(product="tts", model="bulbul:v4-pro")
        await cache1.finalize_live_slot(slot, status="ok")

    # Even wiping the user's session & switching to a fresh incognito owner_id cannot bypass IP cap
    await wipe_owner_session(base.db_path, "u_session_1")
    eff2 = await resolve_effective_settings(base, "u_incognito_2")
    cache2 = await _build_request_cache(base, eff2, "u_incognito_2", "203.0.113.10")
    with pytest.raises(LiveBudgetExceededError, match="for your IP"):
        await cache2.reserve_live_slot(product="tts", model="bulbul:v4-pro")

    # Privacy: raw IP must NEVER be stored in hosted_spend_ledger
    async with open_db(base.db_path) as db:
        cur = await db.execute("SELECT ip_hash FROM hosted_spend_ledger")
        rows = await cur.fetchall()
    assert len(rows) == 3
    for (stored_hash,) in rows:
        assert "203.0.113.10" not in stored_hash
        assert stored_hash == hash_client_ip("203.0.113.10", base)

    # A different IP still has its own fresh quota
    eff3 = await resolve_effective_settings(base, "u_other_ip")
    cache3 = await _build_request_cache(base, eff3, "u_other_ip", "198.51.100.77")
    slot = await cache3.reserve_live_slot(product="tts", model="bulbul:v4-pro")
    assert slot > 0


@pytest.mark.asyncio
async def test_ip_window_refreshes_after_10_hours(hosted_env):
    base = hosted_env
    eff = await resolve_effective_settings(base, "u_refresh")
    cache = await _build_request_cache(base, eff, "u_refresh", "203.0.113.20")

    for _ in range(3):
        await cache.reserve_live_slot(product="tts", model="bulbul:v4-pro")
    with pytest.raises(LiveBudgetExceededError, match="10h"):
        await cache.enforce_live_budget()

    # Backdate hosted rows by 10 hours + 1 minute -> quota refreshes automatically
    old_epoch = time.time() - (10 * 3600 + 60)
    async with open_db(base.db_path) as db:
        await db.execute("UPDATE hosted_spend_ledger SET created_epoch = ?", (old_epoch,))
        await db.commit()

    quota = await cache.get_hosted_quota_status()
    assert quota["ip_used"] == 0
    assert quota["ip_reset_in_sec"] == 0
    slot = await cache.reserve_live_slot(product="tts", model="bulbul:v4-pro")
    assert slot > 0


@pytest.mark.asyncio
async def test_global_hosted_cap_blocks_across_ips(hosted_env):
    base = hosted_env
    ips = ["192.0.2.1", "192.0.2.1", "192.0.2.1", "192.0.2.2", "192.0.2.2"]
    for idx, ip in enumerate(ips):
        oid = f"u_g_{idx}"
        eff = await resolve_effective_settings(base, oid)
        c = await _build_request_cache(base, eff, oid, ip)
        await c.reserve_live_slot(product="tts", model="bulbul:v4-pro")

    # 6th call from a brand-new IP must be blocked by the global cap (5)
    eff_new = await resolve_effective_settings(base, "u_g_new")
    c_new = await _build_request_cache(base, eff_new, "u_g_new", "192.0.2.99")
    with pytest.raises(LiveBudgetExceededError, match="Global hosted"):
        await c_new.reserve_live_slot(product="tts", model="bulbul:v4-pro")


@pytest.mark.asyncio
async def test_byok_user_key_bypasses_ip_and_global_caps(hosted_env):
    base = hosted_env
    # Exhaust global cap on hosted shared key first
    for idx, ip in enumerate(["192.0.2.1", "192.0.2.1", "192.0.2.1", "192.0.2.2", "192.0.2.2"]):
        oid = f"u_host_{idx}"
        eff = await resolve_effective_settings(base, oid)
        c = await _build_request_cache(base, eff, oid, ip)
        await c.reserve_live_slot(product="tts", model="bulbul:v4-pro")

    # User brings their own Sarvam API key on the SAME exhausted IP
    await upsert_user_session(
        base.db_path,
        base,
        "u_byok",
        api_key_update="sk_user_own_personal_key",
        dry_run=False,
        max_live_api_calls=100,
    )
    eff_byok = await resolve_effective_settings(base, "u_byok")
    c_byok = await _build_request_cache(base, eff_byok, "u_byok", "192.0.2.1")
    assert c_byok.enforce_hosted_caps is False
    slot = await c_byok.reserve_live_slot(product="tts", model="bulbul:v4-pro")
    assert slot > 0

    # Must NOT add BYOK call to hosted_spend_ledger
    async with open_db(base.db_path) as db:
        cur = await db.execute("SELECT COUNT(*) FROM hosted_spend_ledger WHERE owner_id = 'u_byok'")
        assert (await cur.fetchone())[0] == 0


@pytest.mark.asyncio
async def test_admin_unlocked_session_bypasses_hosted_caps(hosted_env):
    base = hosted_env
    await upsert_user_session(base.db_path, base, "u_admin", cap_unlocked=True, max_live_api_calls=500)
    eff = await resolve_effective_settings(base, "u_admin")
    c = await _build_request_cache(base, eff, "u_admin", "203.0.113.5")
    assert c.enforce_hosted_caps is False


@pytest.mark.asyncio
async def test_cancelled_slot_refunds_hosted_quota(hosted_env):
    base = hosted_env
    eff = await resolve_effective_settings(base, "u_cancel")
    c = await _build_request_cache(base, eff, "u_cancel", "203.0.113.33")
    slot = await c.reserve_live_slot(product="tts", model="bulbul:v4-pro")
    assert (await c.get_hosted_quota_status())["ip_used"] == 1
    await c.finalize_live_slot(slot, status="cancelled")
    assert (await c.get_hosted_quota_status())["ip_used"] == 0


def test_extract_client_ip_railway_vs_generic(monkeypatch):
    from starlette.requests import Request
    from backend.core.security import extract_client_ip

    def make_req(xff: str) -> Request:
        return Request(
            {
                "type": "http",
                "method": "GET",
                "path": "/api/settings",
                "headers": [(b"x-forwarded-for", xff.encode("latin-1"))],
                "client": ("10.0.0.1", 12345),
            }
        )

    monkeypatch.delenv("RAILWAY_ENVIRONMENT", raising=False)
    monkeypatch.delenv("RAILWAY_PROJECT_ID", raising=False)
    monkeypatch.delenv("TRUST_LEFTMOST_XFF", raising=False)
    assert extract_client_ip(make_req("1.1.1.1, 203.0.113.50")) == "203.0.113.50"

    monkeypatch.setenv("RAILWAY_ENVIRONMENT", "production")
    assert extract_client_ip(make_req("203.0.113.50, 100.64.0.1")) == "203.0.113.50"


def test_hash_client_ip_groups_ipv6_64_and_unwraps_v4_mapped(hosted_env):
    h1 = hash_client_ip("2409:40d0:1012:abcd:1111:2222:3333:4444", hosted_env)
    h2 = hash_client_ip("2409:40d0:1012:abcd:9999:8888:7777:6666", hosted_env)
    h_diff = hash_client_ip("2409:40d0:1012:abce:1111:2222:3333:4444", hosted_env)
    assert h1 == h2
    assert h1 != h_diff
    assert hash_client_ip("::ffff:203.0.113.7", hosted_env) == hash_client_ip("203.0.113.7", hosted_env)
