"""SHA-256 SQLite + disk request cache, credit ledger, and hard live-call ceiling."""

from __future__ import annotations

import hashlib
import json
import os
import time
from dataclasses import dataclass
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Dict, Optional

import aiosqlite

from backend.config import get_settings, sanitize_secret
from backend.db.database import open_db


class LiveBudgetExceededError(RuntimeError):
    """Raised when live Sarvam API calls would exceed MAX_LIVE_API_CALLS."""


@dataclass
class CacheEntry:
    cache_key: str
    product: str
    model: str
    endpoint: str
    request_json: Dict[str, Any]
    response_status: Optional[int]
    response_headers: Dict[str, Any]
    response_body: Dict[str, Any]
    audio_path: Optional[str]
    ttfa_ms: Optional[float]
    total_latency_ms: Optional[float]
    repro_curl: Optional[str]
    warnings: list
    request_id: Optional[str]
    is_mock: bool
    created_at: str


def compute_cache_key(product: str, model: str, endpoint: str, payload: Dict[str, Any]) -> str:
    """Deterministic SHA-256 key over canonicalized request parameters."""
    canonical = json.dumps(
        {"product": product, "model": model, "endpoint": endpoint, "payload": payload},
        sort_keys=True,
        ensure_ascii=False,
        separators=(",", ":"),
    )
    return hashlib.sha256(canonical.encode("utf-8")).hexdigest()


def hash_bytes(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def _format_reset_duration(seconds: float) -> str:
    secs = max(0, int(round(seconds)))
    hours, rem = divmod(secs, 3600)
    mins = max(1 if secs > 0 and hours == 0 else 0, rem // 60)
    if hours > 0 and mins > 0:
        return f"{hours}h {mins}m"
    if hours > 0:
        return f"{hours}h"
    return f"{mins}m"


class RequestCache:
    def __init__(
        self,
        db_path: Optional[Path] = None,
        audio_dir: Optional[Path] = None,
        max_live_calls: Optional[int] = None,
        owner_id: str = "legacy",
        secret: Optional[str] = None,
        *,
        enforce_hosted_caps: bool = False,
        client_ip_hash: str = "",
        ip_live_cap: int = 0,
        ip_window_sec: float = 36000.0,
        global_live_cap: int = 0,
        global_window_sec: float = 86400.0,
    ) -> None:
        settings = get_settings()
        self.db_path = db_path or settings.db_path
        self.audio_dir = audio_dir or settings.cache_audio_dir
        self.audio_dir.mkdir(parents=True, exist_ok=True)
        self.max_live_calls = (
            max_live_calls if max_live_calls is not None else settings.max_live_api_calls
        )
        self.owner_id = owner_id or "legacy"
        self._secret = secret if secret is not None else settings.sarvam_api_key
        # Strictly active only for hosted shared demo key sessions (BYOK bypasses both caps)
        self.enforce_hosted_caps = bool(enforce_hosted_caps)
        self.client_ip_hash = client_ip_hash or "unknown"
        self.ip_live_cap = max(0, int(ip_live_cap))
        self.ip_window_sec = max(60.0, float(ip_window_sec))
        self.global_live_cap = max(0, int(global_live_cap))
        self.global_window_sec = max(60.0, float(global_window_sec))

    def _scope_key(self, cache_key: str) -> str:
        if self.owner_id == "legacy":
            return cache_key
        return hashlib.sha256(f"{self.owner_id}:{cache_key}".encode("utf-8")).hexdigest()

    def audio_file_path(self, cache_key: str, ext: str = "wav") -> Path:
        return self.audio_dir / f"{cache_key}.{ext.lstrip('.')}"

    async def get(self, cache_key: str) -> Optional[CacheEntry]:
        scoped = self._scope_key(cache_key)
        async with open_db(self.db_path) as db:
            db.row_factory = aiosqlite.Row
            cur = await db.execute(
                "SELECT * FROM api_cache WHERE cache_key = ? AND owner_id = ?",
                (scoped, self.owner_id),
            )
            row = await cur.fetchone()
        if not row:
            return None
        audio_path = row["audio_path"]
        if audio_path and not Path(audio_path).exists():
            return None
        return CacheEntry(
            cache_key=row["cache_key"],
            product=row["product"],
            model=row["model"],
            endpoint=row["endpoint"],
            request_json=json.loads(row["request_json"] or "{}"),
            response_status=row["response_status"],
            response_headers=json.loads(row["response_headers_json"] or "{}"),
            response_body=json.loads(row["response_body_json"] or "{}"),
            audio_path=audio_path,
            ttfa_ms=row["ttfa_ms"],
            total_latency_ms=row["total_latency_ms"],
            repro_curl=row["repro_curl"],
            warnings=json.loads(row["warnings_json"] or "[]"),
            request_id=row["request_id"],
            is_mock=bool(row["is_mock"]),
            created_at=row["created_at"],
        )

    async def put(
        self,
        *,
        cache_key: str,
        product: str,
        model: str,
        endpoint: str,
        request_json: Dict[str, Any],
        response_status: Optional[int],
        response_headers: Dict[str, Any],
        response_body: Dict[str, Any],
        audio_bytes: Optional[bytes] = None,
        audio_ext: str = "wav",
        ttfa_ms: Optional[float] = None,
        total_latency_ms: Optional[float] = None,
        repro_curl: Optional[str] = None,
        warnings: Optional[list] = None,
        request_id: Optional[str] = None,
        is_mock: bool = False,
    ) -> CacheEntry:
        scoped = self._scope_key(cache_key)
        audio_path_str: Optional[str] = None
        if audio_bytes is not None:
            out_path = self.audio_file_path(scoped, audio_ext)
            tmp_path = out_path.with_suffix(f".{os.getpid()}.{id(audio_bytes)}.tmp")
            tmp_path.write_bytes(audio_bytes)
            os.replace(tmp_path, out_path)
            audio_path_str = str(out_path)

        sanitized_curl = sanitize_secret(repro_curl or "", self._secret)
        sanitized_headers = {
            k: sanitize_secret(str(v), self._secret) for k, v in (response_headers or {}).items()
        }
        now = datetime.now(timezone.utc).isoformat()

        async with open_db(self.db_path) as db:
            await db.execute(
                """
                INSERT OR REPLACE INTO api_cache (
                    cache_key, owner_id, product, model, endpoint, request_json,
                    response_status, response_headers_json, response_body_json,
                    audio_path, ttfa_ms, total_latency_ms, repro_curl,
                    warnings_json, request_id, is_mock, created_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    scoped,
                    self.owner_id,
                    product,
                    model,
                    endpoint,
                    json.dumps(request_json, ensure_ascii=False),
                    response_status,
                    json.dumps(sanitized_headers, ensure_ascii=False),
                    json.dumps(response_body, ensure_ascii=False),
                    audio_path_str,
                    ttfa_ms,
                    total_latency_ms,
                    sanitized_curl,
                    json.dumps(warnings or [], ensure_ascii=False),
                    request_id,
                    1 if is_mock else 0,
                    now,
                ),
            )
            await db.commit()

        return CacheEntry(
            cache_key=scoped,
            product=product,
            model=model,
            endpoint=endpoint,
            request_json=request_json,
            response_status=response_status,
            response_headers=sanitized_headers,
            response_body=response_body,
            audio_path=audio_path_str,
            ttfa_ms=ttfa_ms,
            total_latency_ms=total_latency_ms,
            repro_curl=sanitized_curl,
            warnings=warnings or [],
            request_id=request_id,
            is_mock=is_mock,
            created_at=now,
        )

    async def count_live_calls(self) -> int:
        async with open_db(self.db_path) as db:
            cur = await db.execute(
                "SELECT COUNT(*) FROM credit_ledger "
                "WHERE owner_id = ? AND cache_hit = 0 AND is_mock = 0 AND COALESCE(status, 'ok') != 'cancelled'",
                (self.owner_id,),
            )
            row = await cur.fetchone()
            return int(row[0]) if row else 0

    async def _query_hosted_window(
        self,
        db: aiosqlite.Connection,
        *,
        ip_hash: Optional[str],
        window_sec: float,
        now_epoch: float,
    ) -> tuple[int, int]:
        cutoff = now_epoch - window_sec
        if ip_hash is not None:
            cur = await db.execute(
                "SELECT COUNT(*), MIN(created_epoch) FROM hosted_spend_ledger "
                "WHERE ip_hash = ? AND created_epoch >= ? AND COALESCE(status, 'ok') != 'cancelled'",
                (ip_hash, cutoff),
            )
        else:
            cur = await db.execute(
                "SELECT COUNT(*), MIN(created_epoch) FROM hosted_spend_ledger "
                "WHERE created_epoch >= ? AND COALESCE(status, 'ok') != 'cancelled'",
                (cutoff,),
            )
        row = await cur.fetchone()
        used = int(row[0] or 0) if row else 0
        oldest = float(row[1]) if row and row[1] is not None else None
        reset_in = max(0, int(round(oldest + window_sec - now_epoch))) if oldest is not None else 0
        return used, reset_in

    async def get_hosted_quota_status(self) -> Dict[str, Any]:
        now_epoch = time.time()
        async with open_db(self.db_path) as db:
            ip_used, ip_reset = await self._query_hosted_window(
                db, ip_hash=self.client_ip_hash, window_sec=self.ip_window_sec, now_epoch=now_epoch
            )
            global_used, global_reset = await self._query_hosted_window(
                db, ip_hash=None, window_sec=self.global_window_sec, now_epoch=now_epoch
            )
        return {
            "ip_used": ip_used,
            "ip_limit": self.ip_live_cap,
            "ip_window_hours": round(self.ip_window_sec / 3600.0, 2),
            "ip_reset_in_sec": ip_reset,
            "global_used": global_used,
            "global_limit": self.global_live_cap,
            "global_window_hours": round(self.global_window_sec / 3600.0, 2),
            "global_reset_in_sec": global_reset,
        }

    async def enforce_live_budget(self) -> None:
        used = await self.count_live_calls()
        if used >= self.max_live_calls:
            raise LiveBudgetExceededError(
                f"Live Sarvam API call ceiling reached ({used}/{self.max_live_calls}). "
                "Increase MAX_LIVE_API_CALLS in Settings or switch back to DRY_RUN=true."
            )
        if not self.enforce_hosted_caps:
            return
        now_epoch = time.time()
        async with open_db(self.db_path) as db:
            if self.ip_live_cap > 0:
                ip_used, ip_reset = await self._query_hosted_window(
                    db, ip_hash=self.client_ip_hash, window_sec=self.ip_window_sec, now_epoch=now_epoch
                )
                if ip_used >= self.ip_live_cap:
                    win_h = int(round(self.ip_window_sec / 3600.0))
                    raise LiveBudgetExceededError(
                        f"Hosted live API limit reached for your IP ({ip_used}/{self.ip_live_cap} calls in {win_h}h). "
                        f"Refreshes in {_format_reset_duration(ip_reset)} — or add your own Sarvam API key in Settings (no limit)."
                    )
            if self.global_live_cap > 0:
                global_used, global_reset = await self._query_hosted_window(
                    db, ip_hash=None, window_sec=self.global_window_sec, now_epoch=now_epoch
                )
                if global_used >= self.global_live_cap:
                    win_h = int(round(self.global_window_sec / 3600.0))
                    raise LiveBudgetExceededError(
                        f"Global hosted live API limit reached ({global_used}/{self.global_live_cap} calls in {win_h}h). "
                        f"Refreshes in {_format_reset_duration(global_reset)} — or add your own Sarvam API key in Settings (no limit)."
                    )

    async def reserve_live_slot(self, *, product: str, model: str) -> int:
        """
        Atomically check MAX_LIVE_API_CALLS (and hosted per-IP / global caps when active)
        and insert a 'pending' ledger row inside BEGIN IMMEDIATE (TOCTOU-safe).
        """
        now = datetime.now(timezone.utc).isoformat()
        now_epoch = time.time()
        async with open_db(self.db_path) as db:
            await db.execute("BEGIN IMMEDIATE")
            try:
                cur = await db.execute(
                    "SELECT COUNT(*) FROM credit_ledger "
                    "WHERE owner_id = ? AND cache_hit = 0 AND is_mock = 0 AND COALESCE(status, 'ok') != 'cancelled'",
                    (self.owner_id,),
                )
                row = await cur.fetchone()
                used = int(row[0]) if row else 0
                if used >= self.max_live_calls:
                    await db.execute("ROLLBACK")
                    raise LiveBudgetExceededError(
                        f"Live Sarvam API call ceiling reached ({used}/{self.max_live_calls}). "
                        "Increase MAX_LIVE_API_CALLS in Settings or switch back to DRY_RUN=true."
                    )
                if self.enforce_hosted_caps and self.ip_live_cap > 0:
                    ip_used, ip_reset = await self._query_hosted_window(
                        db, ip_hash=self.client_ip_hash, window_sec=self.ip_window_sec, now_epoch=now_epoch
                    )
                    if ip_used >= self.ip_live_cap:
                        await db.execute("ROLLBACK")
                        win_h = int(round(self.ip_window_sec / 3600.0))
                        raise LiveBudgetExceededError(
                            f"Hosted live API limit reached for your IP ({ip_used}/{self.ip_live_cap} calls in {win_h}h). "
                            f"Refreshes in {_format_reset_duration(ip_reset)} — or add your own Sarvam API key in Settings (no limit)."
                        )
                if self.enforce_hosted_caps and self.global_live_cap > 0:
                    global_used, global_reset = await self._query_hosted_window(
                        db, ip_hash=None, window_sec=self.global_window_sec, now_epoch=now_epoch
                    )
                    if global_used >= self.global_live_cap:
                        await db.execute("ROLLBACK")
                        win_h = int(round(self.global_window_sec / 3600.0))
                        raise LiveBudgetExceededError(
                            f"Global hosted live API limit reached ({global_used}/{self.global_live_cap} calls in {win_h}h). "
                            f"Refreshes in {_format_reset_duration(global_reset)} — or add your own Sarvam API key in Settings (no limit)."
                        )
                ins = await db.execute(
                    "INSERT INTO credit_ledger (owner_id, product, model, cache_hit, is_mock, status, created_at) "
                    "VALUES (?, ?, ?, 0, 0, 'pending', ?)",
                    (self.owner_id, product, model, now),
                )
                slot_id = int(ins.lastrowid or 0)
                if self.enforce_hosted_caps:
                    await db.execute(
                        "INSERT INTO hosted_spend_ledger (ip_hash, owner_id, ledger_id, product, model, status, created_at, created_epoch) "
                        "VALUES (?, ?, ?, ?, ?, 'pending', ?, ?)",
                        (self.client_ip_hash, self.owner_id, slot_id, product, model, now, now_epoch),
                    )
                await db.execute("COMMIT")
                return slot_id
            except Exception:
                try:
                    await db.execute("ROLLBACK")
                except Exception:
                    pass
                raise

    async def finalize_live_slot(self, slot_id: int, *, status: str = "ok") -> None:
        if not slot_id:
            return
        safe_status = status if status in ("ok", "failed", "unknown_timeout", "cancelled") else "failed"
        async with open_db(self.db_path) as db:
            await db.execute(
                "UPDATE credit_ledger SET status = ? WHERE id = ?",
                (safe_status, slot_id),
            )
            await db.execute(
                "UPDATE hosted_spend_ledger SET status = ? WHERE ledger_id = ?",
                (safe_status, slot_id),
            )
            await db.commit()

    async def reconcile_ledger(self) -> int:
        """Mark stranded 'pending' live rows as 'unknown_timeout' (e.g., on server startup)."""
        async with open_db(self.db_path) as db:
            cur = await db.execute(
                "UPDATE credit_ledger SET status = 'unknown_timeout' WHERE status = 'pending'"
            )
            await db.execute(
                "UPDATE hosted_spend_ledger SET status = 'unknown_timeout' WHERE status = 'pending'"
            )
            await db.commit()
            return int(cur.rowcount or 0)

    async def record_ledger(
        self,
        *,
        product: str,
        model: str,
        cache_hit: bool,
        is_mock: bool,
        status: str = "ok",
    ) -> None:
        now = datetime.now(timezone.utc).isoformat()
        async with open_db(self.db_path) as db:
            await db.execute(
                "INSERT INTO credit_ledger (owner_id, product, model, cache_hit, is_mock, status, created_at) "
                "VALUES (?, ?, ?, ?, ?, ?, ?)",
                (self.owner_id, product, model, 1 if cache_hit else 0, 1 if is_mock else 0, status, now),
            )
            await db.commit()

    async def ledger_summary(self) -> Dict[str, Any]:
        async with open_db(self.db_path) as db:
            cur = await db.execute(
                """
                SELECT
                    COUNT(*) AS total_events,
                    SUM(CASE WHEN cache_hit = 1 THEN 1 ELSE 0 END) AS cache_hits,
                    SUM(CASE WHEN cache_hit = 0 AND is_mock = 1 THEN 1 ELSE 0 END) AS mock_calls,
                    SUM(CASE WHEN cache_hit = 0 AND is_mock = 0 AND COALESCE(status, 'ok') != 'cancelled' THEN 1 ELSE 0 END) AS live_calls,
                    SUM(CASE WHEN cache_hit = 0 AND is_mock = 0 AND status = 'failed' THEN 1 ELSE 0 END) AS live_failed
                FROM credit_ledger
                WHERE owner_id = ?
                """,
                (self.owner_id,),
            )
            row = await cur.fetchone()
            cur_by_prod = await db.execute(
                """
                SELECT product, model,
                       SUM(CASE WHEN cache_hit = 1 THEN 1 ELSE 0 END) AS cache_hits,
                       SUM(CASE WHEN cache_hit = 0 AND is_mock = 1 THEN 1 ELSE 0 END) AS mock_calls,
                       SUM(CASE WHEN cache_hit = 0 AND is_mock = 0 AND COALESCE(status, 'ok') != 'cancelled' THEN 1 ELSE 0 END) AS live_calls
                FROM credit_ledger
                WHERE owner_id = ?
                GROUP BY product, model
                ORDER BY product, model
                """,
                (self.owner_id,),
            )
            breakdown = [
                {
                    "product": r[0],
                    "model": r[1],
                    "cache_hits": int(r[2] or 0),
                    "mock_calls": int(r[3] or 0),
                    "live_calls": int(r[4] or 0),
                }
                for r in await cur_by_prod.fetchall()
            ]
        return {
            "total_events": int(row[0] or 0),
            "cache_hits": int(row[1] or 0),
            "mock_calls": int(row[2] or 0),
            "live_calls": int(row[3] or 0),
            "live_failed": int(row[4] or 0),
            "max_live_calls": self.max_live_calls,
            "live_remaining": max(0, self.max_live_calls - int(row[3] or 0)),
            "breakdown": breakdown,
        }
