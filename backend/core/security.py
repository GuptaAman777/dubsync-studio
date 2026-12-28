"""Encrypted per-user session isolation and Fernet BYOK key vault."""

from __future__ import annotations

import base64
import hashlib
import hmac
import ipaddress
import os
import secrets
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Dict, Optional

import aiosqlite
from cryptography.fernet import Fernet, InvalidToken
from fastapi import Request, Response

from backend.config import Settings
from backend.db.database import open_db

SESSION_COOKIE_NAME = "dubsync_sid"
SESSION_MAX_AGE_SEC = 60 * 60 * 24 * 30  # 30 days


def _load_or_create_secret(settings: Settings) -> str:
    env_secret = os.environ.get("SESSION_SECRET", "").strip()
    if env_secret:
        return env_secret
    secret_file = settings.data_path / ".session_secret"
    secret_file.parent.mkdir(parents=True, exist_ok=True)
    if secret_file.exists():
        val = secret_file.read_text(encoding="utf-8").strip()
        if len(val) >= 32:
            return val
    generated = secrets.token_urlsafe(48)
    secret_file.write_text(generated, encoding="utf-8")
    try:
        os.chmod(secret_file, 0o600)
    except OSError:
        pass
    return generated


def _fernet(settings: Settings) -> Fernet:
    raw_secret = _load_or_create_secret(settings).encode("utf-8")
    digest = hashlib.sha256(raw_secret).digest()
    return Fernet(base64.urlsafe_b64encode(digest))


def encrypt_secret(plaintext: str, settings: Settings) -> str:
    if not plaintext:
        return ""
    return _fernet(settings).encrypt(plaintext.encode("utf-8")).decode("utf-8")


def decrypt_secret(ciphertext: str, settings: Settings) -> str:
    if not ciphertext:
        return ""
    try:
        return _fernet(settings).decrypt(ciphertext.encode("utf-8")).decode("utf-8")
    except (InvalidToken, ValueError):
        return ""


def mask_api_key(key: str) -> str:
    if not key or "your_sarvam" in key:
        return ""
    if len(key) <= 6:
        return "••••••"
    return f"••••••{key[-4:]}"


def _sign_owner_id(owner_id: str, settings: Settings) -> str:
    secret = _load_or_create_secret(settings).encode("utf-8")
    sig = hmac.new(secret, owner_id.encode("utf-8"), hashlib.sha256).hexdigest()
    return f"{owner_id}.{sig}"


def verify_session_token(token: Optional[str], settings: Settings) -> Optional[str]:
    if not token or "." not in token:
        return None
    owner_id, sig = token.rsplit(".", 1)
    if not owner_id or len(owner_id) < 8 or not sig:
        return None
    expected = _sign_owner_id(owner_id, settings).rsplit(".", 1)[1]
    if hmac.compare_digest(sig, expected):
        return owner_id
    return None


def _is_secure_request(request: Request) -> bool:
    proto = request.headers.get("x-forwarded-proto", "").lower()
    return request.url.scheme == "https" or proto == "https"


def attach_session_cookie(response: Response, owner_id: str, request: Request, settings: Settings) -> None:
    response.set_cookie(
        key=SESSION_COOKIE_NAME,
        value=_sign_owner_id(owner_id, settings),
        httponly=True,
        samesite="lax",
        secure=_is_secure_request(request),
        max_age=None if settings.public_demo_mode else SESSION_MAX_AGE_SEC,
        path="/",
    )


def get_or_create_owner_id(request: Request, settings: Settings) -> tuple[str, bool]:
    """Return (owner_id, is_new). Local single-user mode reuses 'default' if no cookie is sent yet."""
    token = request.cookies.get(SESSION_COOKIE_NAME)
    verified = verify_session_token(token, settings)
    if verified:
        return verified, False
    # Generate a fresh random per-browser owner ID
    return f"u_{secrets.token_hex(12)}", True


async def get_user_session_row(db_path: Path, owner_id: str) -> Optional[Dict[str, Any]]:
    async with open_db(db_path) as db:
        db.row_factory = aiosqlite.Row
        cur = await db.execute("SELECT * FROM user_sessions WHERE owner_id = ?", (owner_id,))
        row = await cur.fetchone()
    return dict(row) if row else None


async def touch_user_session(db_path: Path, owner_id: str) -> None:
    """Clear any pending end-of-session wipe and bump last_seen_at for an existing session row."""
    now = datetime.now(timezone.utc).isoformat()
    async with open_db(db_path) as db:
        await db.execute(
            "UPDATE user_sessions SET ended_at = NULL, last_seen_at = ? WHERE owner_id = ?",
            (now, owner_id),
        )
        await db.commit()


async def mark_session_ended(db_path: Path, settings: Settings, owner_id: str) -> bool:
    """Mark a session as closed so cleanup wipes it after session_end_grace_sec unless it reloads."""
    now = datetime.now(timezone.utc).isoformat()
    async with open_db(db_path) as db:
        has_data = False
        for table in ("user_sessions", "projects", "api_cache", "credit_ledger", "bug_tickets"):
            cur = await db.execute(f"SELECT 1 FROM {table} WHERE owner_id = ? LIMIT 1", (owner_id,))
            if await cur.fetchone():
                has_data = True
                break
        if not has_data:
            return False
        default_dry = 1 if (not settings.has_shared_demo_key or settings.dry_run) else 0
        default_cap = int(settings.max_live_api_calls or 25)
        await db.execute(
            """
            INSERT INTO user_sessions (
                owner_id, dry_run, max_live_api_calls, last_seen_at, ended_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?)
            ON CONFLICT(owner_id) DO UPDATE SET
                ended_at=excluded.ended_at,
                last_seen_at=excluded.last_seen_at
            """,
            (owner_id, default_dry, default_cap, now, now, now),
        )
        await db.commit()
    return True


def extract_client_ip(request: Request) -> str:
    """
    Extract client IP from X-Forwarded-For:
    - On Railway (RAILWAY_ENVIRONMENT / RAILWAY_PROJECT_ID set, or TRUST_LEFTMOST_XFF=true),
      the edge overwrites client-supplied headers and puts the originating client IP leftmost.
    - Elsewhere, keep the rightmost proxy-appended hop to avoid trusting spoofed leftmost hops.
    """
    fwd_parts = [p.strip() for p in (request.headers.get("x-forwarded-for") or "").split(",") if p.strip()]
    if fwd_parts:
        use_leftmost = bool(
            os.environ.get("RAILWAY_ENVIRONMENT")
            or os.environ.get("RAILWAY_PROJECT_ID")
            or os.environ.get("TRUST_LEFTMOST_XFF", "").strip().lower() in ("1", "true", "yes")
        )
        return fwd_parts[0] if use_leftmost else fwd_parts[-1]
    return request.client.host if request.client else "unknown"


def _normalize_ip_for_bucket(client_ip: str) -> str:
    raw = (client_ip or "unknown").strip().lower()
    if "%" in raw:
        raw = raw.split("%", 1)[0]
    try:
        addr = ipaddress.ip_address(raw)
    except ValueError:
        return raw
    if isinstance(addr, ipaddress.IPv6Address):
        if addr.ipv4_mapped is not None:
            return str(addr.ipv4_mapped)
        # Group IPv6 /128 addresses (e.g. mobile hotspot & privacy rotations) by /64 prefix
        return str(ipaddress.IPv6Network(f"{addr}/64", strict=False))
    return str(addr)


def hash_client_ip(client_ip: str, settings: Settings) -> str:
    """Privacy-preserving keyed HMAC-SHA256 digest of normalized client IP (/64 for IPv6)."""
    secret = _load_or_create_secret(settings).encode("utf-8")
    normalized = _normalize_ip_for_bucket(client_ip)
    return hmac.new(secret, f"ip:{normalized}".encode("utf-8"), hashlib.sha256).hexdigest()[:32]


def verify_admin_cap_password(candidate: str, configured: str) -> bool:
    """Constant-time password check using SHA-256 digests (avoids length/timing leaks)."""
    if not configured or not candidate:
        return False
    cand_digest = hashlib.sha256(candidate.encode("utf-8")).digest()
    conf_digest = hashlib.sha256(configured.encode("utf-8")).digest()
    return hmac.compare_digest(cand_digest, conf_digest)


async def upsert_user_session(
    db_path: Path,
    settings: Settings,
    owner_id: str,
    *,
    api_key_update: Optional[str] = None,
    clear_api_key: bool = False,
    dry_run: Optional[bool] = None,
    max_live_api_calls: Optional[int] = None,
    sarvam_stt_model: Optional[str] = None,
    sarvam_translate_model: Optional[str] = None,
    sarvam_emotion_engine: Optional[str] = None,
    sarvam_llm_model: Optional[str] = None,
    sarvam_tts_baseline_model: Optional[str] = None,
    enabled_tts_models: Optional[str] = None,
    sarvam_tts_timeout_sec: Optional[float] = None,
    sarvam_stt_timeout_sec: Optional[float] = None,
    sarvam_llm_timeout_sec: Optional[float] = None,
    tts_max_concurrency: Optional[int] = None,
    enable_pro_streaming: Optional[bool] = None,
    stem_device: Optional[str] = None,
    cap_unlocked: Optional[bool] = None,
) -> Dict[str, Any]:
    existing = await get_user_session_row(db_path, owner_id) or {}
    enc_key = existing.get("encrypted_api_key") or ""
    hint = existing.get("api_key_hint") or ""

    if clear_api_key:
        enc_key = ""
        hint = ""
    elif api_key_update is not None and api_key_update.strip():
        clean = api_key_update.strip()
        enc_key = encrypt_secret(clean, settings)
        hint = mask_api_key(clean)

    # Safety: in public mode, allow live mode only with a personal BYOK key OR explicit shared server key.
    has_shared_key = settings.has_shared_demo_key
    default_dry = 1 if (not has_shared_key or settings.dry_run) else 0
    next_dry = bool(existing.get("dry_run", default_dry)) if dry_run is None else bool(dry_run)
    if (clear_api_key or not enc_key) and not has_shared_key:
        next_dry = True

    base_cap = int(settings.max_live_api_calls or 25)
    existing_cap = existing.get("max_live_api_calls")
    next_cap_unlocked = bool(existing.get("cap_unlocked", 0)) if cap_unlocked is None else bool(cap_unlocked)
    next_cap = int(base_cap if existing_cap is None else existing_cap) if max_live_api_calls is None else int(max_live_api_calls)
    if settings.public_demo_mode and not enc_key and has_shared_key and not next_cap_unlocked:
        next_cap = min(next_cap, base_cap)
    next_stt = sarvam_stt_model or existing.get("sarvam_stt_model") or settings.sarvam_stt_model
    next_trans = sarvam_translate_model or existing.get("sarvam_translate_model") or settings.sarvam_translate_model
    next_emo = sarvam_emotion_engine or existing.get("sarvam_emotion_engine") or settings.sarvam_emotion_engine
    next_llm = sarvam_llm_model or existing.get("sarvam_llm_model") or settings.sarvam_llm_model
    next_base = sarvam_tts_baseline_model or existing.get("sarvam_tts_baseline_model") or settings.sarvam_tts_baseline_model
    next_enabled = enabled_tts_models or existing.get("enabled_tts_models") or settings.enabled_tts_models
    next_tts_to = float(existing.get("sarvam_tts_timeout_sec") or settings.sarvam_tts_timeout_sec) if sarvam_tts_timeout_sec is None else float(sarvam_tts_timeout_sec)
    next_stt_to = float(existing.get("sarvam_stt_timeout_sec") or settings.sarvam_stt_timeout_sec) if sarvam_stt_timeout_sec is None else float(sarvam_stt_timeout_sec)
    next_llm_to = float(existing.get("sarvam_llm_timeout_sec") or settings.sarvam_llm_timeout_sec) if sarvam_llm_timeout_sec is None else float(sarvam_llm_timeout_sec)
    next_conc = int(existing.get("tts_max_concurrency") or settings.tts_max_concurrency) if tts_max_concurrency is None else int(tts_max_concurrency)
    next_stream = bool(existing.get("enable_pro_streaming", 0)) if enable_pro_streaming is None else bool(enable_pro_streaming)
    next_stem_dev = stem_device if stem_device in ("gpu", "cpu") else (existing.get("stem_device") or settings.stem_device or "")
    now = datetime.now(timezone.utc).isoformat()

    async with open_db(db_path) as db:
        await db.execute(
            """
            INSERT INTO user_sessions (
                owner_id, encrypted_api_key, api_key_hint, dry_run, max_live_api_calls,
                sarvam_stt_model, sarvam_translate_model, sarvam_emotion_engine,
                sarvam_llm_model, sarvam_tts_baseline_model, enabled_tts_models,
                sarvam_tts_timeout_sec, sarvam_stt_timeout_sec, sarvam_llm_timeout_sec,
                tts_max_concurrency, enable_pro_streaming, stem_device, cap_unlocked, last_seen_at, ended_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?)
            ON CONFLICT(owner_id) DO UPDATE SET
                encrypted_api_key=excluded.encrypted_api_key,
                api_key_hint=excluded.api_key_hint,
                dry_run=excluded.dry_run,
                max_live_api_calls=excluded.max_live_api_calls,
                sarvam_stt_model=excluded.sarvam_stt_model,
                sarvam_translate_model=excluded.sarvam_translate_model,
                sarvam_emotion_engine=excluded.sarvam_emotion_engine,
                sarvam_llm_model=excluded.sarvam_llm_model,
                sarvam_tts_baseline_model=excluded.sarvam_tts_baseline_model,
                enabled_tts_models=excluded.enabled_tts_models,
                sarvam_tts_timeout_sec=excluded.sarvam_tts_timeout_sec,
                sarvam_stt_timeout_sec=excluded.sarvam_stt_timeout_sec,
                sarvam_llm_timeout_sec=excluded.sarvam_llm_timeout_sec,
                tts_max_concurrency=excluded.tts_max_concurrency,
                enable_pro_streaming=excluded.enable_pro_streaming,
                stem_device=excluded.stem_device,
                cap_unlocked=excluded.cap_unlocked,
                last_seen_at=excluded.last_seen_at,
                ended_at=NULL,
                updated_at=excluded.updated_at
            """,
            (
                owner_id,
                enc_key,
                hint,
                1 if next_dry else 0,
                next_cap,
                next_stt,
                next_trans,
                next_emo,
                next_llm,
                next_base,
                next_enabled,
                next_tts_to,
                next_stt_to,
                next_llm_to,
                next_conc,
                1 if next_stream else 0,
                next_stem_dev,
                1 if next_cap_unlocked else 0,
                now,
                now,
            ),
        )
        await db.commit()

    return await get_user_session_row(db_path, owner_id) or {}


async def resolve_effective_settings(base: Settings, owner_id: str) -> Settings:
    """
    Build an isolated per-request Settings object for `owner_id`.
    - In PUBLIC_DEMO_MODE=true (hosted Railway): NEVER falls back to server .env API key!
      Each user gets DRY_RUN=true unless THEY saved their own Fernet-encrypted key.
    - In local mode (PUBLIC_DEMO_MODE=false): uses session overrides if present, else local .env.
    """
    row = await get_user_session_row(base.db_path, owner_id)
    if base.public_demo_mode:
        decrypted_key = decrypt_secret(row.get("encrypted_api_key") or "", base) if row else ""
        has_user_key = bool(decrypted_key)
        shared_key = base.sarvam_api_key if base.has_shared_demo_key else ""
        effective_key = decrypted_key or shared_key
        has_effective_key = bool(effective_key)
        if row is not None and (has_user_key or not shared_key):
            want_dry = bool(row.get("dry_run", 1))
        elif row is not None:
            want_dry = bool(row.get("dry_run", 1 if base.dry_run else 0))
        else:
            want_dry = True if not shared_key else bool(base.dry_run)
        effective_dry = True if not has_effective_key else want_dry
        base_cap = int(base.max_live_api_calls or 25)
        is_cap_unlocked = bool((row or {}).get("cap_unlocked", 0))
        row_cap = int(row["max_live_api_calls"]) if row and row.get("max_live_api_calls") is not None else base_cap
        effective_cap = row_cap if (has_user_key or is_cap_unlocked) else min(row_cap, base_cap)
        return base.model_copy(
            update={
                "sarvam_api_key": effective_key,
                "dry_run": effective_dry,
                "max_live_api_calls": effective_cap,
                "sarvam_stt_model": (row or {}).get("sarvam_stt_model") or base.sarvam_stt_model,
                "sarvam_translate_model": (row or {}).get("sarvam_translate_model") or base.sarvam_translate_model,
                "sarvam_emotion_engine": (row or {}).get("sarvam_emotion_engine") or base.sarvam_emotion_engine,
                "sarvam_llm_model": (row or {}).get("sarvam_llm_model") or base.sarvam_llm_model,
                "sarvam_tts_baseline_model": (row or {}).get("sarvam_tts_baseline_model") or base.sarvam_tts_baseline_model,
                "enabled_tts_models": (row or {}).get("enabled_tts_models") or base.enabled_tts_models,
                "sarvam_tts_timeout_sec": float((row or {}).get("sarvam_tts_timeout_sec") or base.sarvam_tts_timeout_sec),
                "sarvam_stt_timeout_sec": float((row or {}).get("sarvam_stt_timeout_sec") or base.sarvam_stt_timeout_sec),
                "sarvam_llm_timeout_sec": float((row or {}).get("sarvam_llm_timeout_sec") or base.sarvam_llm_timeout_sec),
                "tts_max_concurrency": int((row or {}).get("tts_max_concurrency") or base.tts_max_concurrency),
                "enable_pro_streaming": bool((row or {}).get("enable_pro_streaming", 0)),
                "stem_device": (row or {}).get("stem_device") or base.stem_device,
            }
        )

    # Local single-user mode: .env works directly as before
    return base
