"""Unit tests for the zero-credit POST /api/settings/verify-key endpoint."""

from __future__ import annotations

from unittest.mock import AsyncMock, patch

import httpx
import pytest
import pytest_asyncio
from httpx import ASGITransport, AsyncClient

from backend.config import get_settings
from backend.db.database import init_db
from backend.main import app


def _make_response(status_code: int, text: str) -> httpx.Response:
    return httpx.Response(
        status_code=status_code,
        text=text,
        request=httpx.Request("GET", "https://api.sarvam.ai/speech-to-text/job/v1/00000000-0000-0000-0000-000000000000/status"),
    )


@pytest_asyncio.fixture
async def clean_env(tmp_path, monkeypatch):
    monkeypatch.setenv("DATA_DIR", str(tmp_path / "data"))
    monkeypatch.setenv("PUBLIC_DEMO_MODE", "false")
    monkeypatch.setenv("SARVAM_API_KEY", "")
    monkeypatch.setenv("DRY_RUN", "true")
    get_settings.cache_clear()
    await init_db(get_settings().db_path)
    yield
    get_settings.cache_clear()


@pytest.mark.asyncio
async def test_verify_key_missing_returns_400(clean_env):
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://testserver") as client:
        r = await client.post("/api/settings/verify-key", json={})
    assert r.status_code == 400
    assert "No Sarvam API key" in r.json()["detail"]


@pytest.mark.asyncio
async def test_verify_key_valid_400_schema_response(clean_env):
    mock_get = AsyncMock(
        return_value=_make_response(
            400,
            '{"error":{"message":"job_id must match format","code":"invalid_request_error"}}',
        )
    )
    with patch("backend.main.httpx.AsyncClient.get", mock_get):
        async with AsyncClient(transport=ASGITransport(app=app), base_url="http://testserver") as client:
            r = await client.post("/api/settings/verify-key", json={"sarvam_api_key": "sk_test_good_12345"})
    assert r.status_code == 200
    body = r.json()
    assert body["valid"] is True
    assert body["status"] == "valid"
    assert body["source"] == "input"
    assert "sk_test_good_12345" not in r.text
    assert mock_get.await_args.kwargs["headers"]["api-subscription-key"] == "sk_test_good_12345"


@pytest.mark.asyncio
async def test_verify_key_invalid_403_and_401(clean_env):
    for code in (401, 403):
        mock_get = AsyncMock(return_value=_make_response(code, '{"error":{"code":"invalid_api_key_error"}}'))
        with patch("backend.main.httpx.AsyncClient.get", mock_get):
            async with AsyncClient(transport=ASGITransport(app=app), base_url="http://testserver") as client:
                r = await client.post("/api/settings/verify-key", json={"sarvam_api_key": "sk_bad_secret_999"})
        assert r.status_code == 200
        body = r.json()
        assert body["valid"] is False
        assert body["status"] == "invalid"
        assert body["http_status"] == code
        assert "sk_bad_secret_999" not in r.text


@pytest.mark.asyncio
async def test_verify_key_uses_saved_key_when_body_empty(tmp_path, monkeypatch):
    monkeypatch.setenv("DATA_DIR", str(tmp_path / "data"))
    monkeypatch.setenv("PUBLIC_DEMO_MODE", "false")
    monkeypatch.setenv("SARVAM_API_KEY", "sk_saved_env_secret")
    get_settings.cache_clear()
    await init_db(get_settings().db_path)

    mock_get = AsyncMock(
        return_value=_make_response(400, '{"error":{"code":"invalid_request_error"}}')
    )
    try:
        with patch("backend.main.httpx.AsyncClient.get", mock_get):
            async with AsyncClient(transport=ASGITransport(app=app), base_url="http://testserver") as client:
                r = await client.post("/api/settings/verify-key", json={})
        assert r.status_code == 200
        body = r.json()
        assert body["valid"] is True
        assert body["source"] == "saved"
        assert "sk_saved_env_secret" not in r.text
        assert mock_get.await_args.kwargs["headers"]["api-subscription-key"] == "sk_saved_env_secret"
    finally:
        get_settings.cache_clear()


@pytest.mark.asyncio
async def test_verify_key_rate_limited_and_timeout(clean_env):
    mock_429 = AsyncMock(return_value=_make_response(429, "rate limited"))
    with patch("backend.main.httpx.AsyncClient.get", mock_429):
        async with AsyncClient(transport=ASGITransport(app=app), base_url="http://testserver") as client:
            r = await client.post("/api/settings/verify-key", json={"sarvam_api_key": "sk_valid_rate"})
    assert r.status_code == 200
    assert r.json()["valid"] is True
    assert r.json()["status"] == "rate_limited"

    mock_timeout = AsyncMock(side_effect=httpx.TimeoutException("timed out"))
    with patch("backend.main.httpx.AsyncClient.get", mock_timeout):
        async with AsyncClient(transport=ASGITransport(app=app), base_url="http://testserver") as client:
            r = await client.post("/api/settings/verify-key", json={"sarvam_api_key": "sk_valid_slow"})
    assert r.status_code == 200
    assert r.json()["valid"] is None
    assert r.json()["status"] == "unreachable"


@pytest.mark.asyncio
async def test_verify_key_rejects_control_chars(clean_env):
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://testserver") as client:
        r = await client.post("/api/settings/verify-key", json={"sarvam_api_key": "sk_bad\r\nX-Evil: 1"})
    assert r.status_code == 400
