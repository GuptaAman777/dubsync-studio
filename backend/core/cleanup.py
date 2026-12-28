"""Ephemeral-disk cleanup helpers for old projects, orphaned audio, and stale sessions."""

from __future__ import annotations

import asyncio
import shutil
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Iterable, Optional

import aiosqlite

from backend.config import Settings
from backend.db.database import open_db


def _unlink_many(paths: Iterable[Optional[str]]) -> int:
    removed = 0
    for p in paths:
        if not p:
            continue
        try:
            fp = Path(p)
            if fp.is_file():
                fp.unlink()
                removed += 1
        except OSError:
            pass
    return removed


async def delete_project_and_files(db_path: Path, project_id: str, owner_id: str) -> bool:
    """Delete one project (strictly matching owner_id) plus its upload/export files."""
    async with open_db(db_path) as db:
        db.row_factory = aiosqlite.Row
        cur = await db.execute(
            "SELECT * FROM projects WHERE id = ? AND owner_id = ?",
            (project_id, owner_id),
        )
        row = await cur.fetchone()
        if not row:
            return False
        proj = dict(row)

        # Also clean audio_cache rows belonging ONLY to this project's segments
        cur_keys = await db.execute(
            "SELECT beta_cache_key, baseline_cache_key FROM segments WHERE project_id = ?",
            (project_id,),
        )
        keys = set()
        for r in await cur_keys.fetchall():
            if r[0]:
                keys.add(r[0])
            if r[1]:
                keys.add(r[1])

        await db.execute("DELETE FROM projects WHERE id = ? AND owner_id = ?", (project_id, owner_id))
        await db.commit()

    extra_export_files: list[str] = []
    exports_dirs = set()
    for col in ("dubbed_wav_path", "exported_mp4_path", "exported_srt_path", "cs_video_path", "cs_audio_path"):
        val = proj.get(col)
        if val:
            exports_dirs.add(Path(val).parent)
    exports_dirs.add(db_path.parent / "exports")
    for exp_dir in exports_dirs:
        if not exp_dir.is_dir():
            continue
        dub_only = exp_dir / f"{project_id}_dub_only.wav"
        if dub_only.is_file():
            extra_export_files.append(str(dub_only))
        for m4a in exp_dir.glob(f"{project_id}_*_cs_input.m4a"):
            extra_export_files.append(str(m4a))
        legacy_m4a = exp_dir / f"{project_id}_cs_input.m4a"
        if legacy_m4a.is_file():
            extra_export_files.append(str(legacy_m4a))

    _unlink_many(
        [
            proj.get("original_video_path"),
            proj.get("stt_wav_path"),
            proj.get("original_wav_path"),
            proj.get("dubbed_wav_path"),
            proj.get("exported_mp4_path"),
            proj.get("exported_srt_path"),
            proj.get("cs_video_path"),
            proj.get("cs_audio_path"),
            proj.get("cs_srt_path"),
            *extra_export_files,
        ]
    )
    # Remove cached AI stem directory if present
    orig_ref = proj.get("original_wav_path") or proj.get("original_video_path")
    if orig_ref:
        ref_parent = Path(orig_ref).parent
        stems_dir = ref_parent / f"{project_id}_stems"
        if stems_dir.is_dir():
            shutil.rmtree(stems_dir, ignore_errors=True)
        for spk_wav in ref_parent.glob(f"{project_id}_spk_*.wav"):
            _unlink_many([str(spk_wav)])

    # Remove segment cache WAVs only if no remaining segment references them
    if keys:
        async with open_db(db_path) as db:
            for k in keys:
                cur_ref = await db.execute(
                    "SELECT 1 FROM segments WHERE beta_cache_key = ? OR baseline_cache_key = ? LIMIT 1",
                    (k, k),
                )
                if await cur_ref.fetchone():
                    continue
                cur_c = await db.execute(
                    "SELECT audio_path FROM api_cache WHERE cache_key = ? AND owner_id = ?",
                    (k, owner_id),
                )
                cr = await cur_c.fetchone()
                if cr and cr[0]:
                    _unlink_many([cr[0]])
                await db.execute(
                    "DELETE FROM api_cache WHERE cache_key = ? AND owner_id = ?",
                    (k, owner_id),
                )
            await db.commit()
    return True


async def cleanup_ended_sessions(settings: Settings) -> dict[str, int]:
    """Wipe all user data for sessions that closed and passed `session_end_grace_sec`."""
    grace = max(0, int(settings.session_end_grace_sec))
    cutoff = (datetime.now(timezone.utc) - timedelta(seconds=grace)).isoformat()
    async with open_db(settings.db_path) as db:
        cur = await db.execute(
            "SELECT owner_id FROM user_sessions WHERE ended_at IS NOT NULL AND ended_at <= ?",
            (cutoff,),
        )
        ended_owners = [r[0] for r in await cur.fetchall()]

    deleted_projects = 0
    deleted_cache_files = 0
    for owner_id in ended_owners:
        stats = await wipe_owner_session(settings.db_path, owner_id)
        deleted_projects += stats["deleted_projects"]
        deleted_cache_files += stats["deleted_cache_files"]
    return {
        "deleted_sessions": len(ended_owners),
        "deleted_projects": deleted_projects,
        "deleted_cache_files": deleted_cache_files,
    }


async def cleanup_expired_data(settings: Settings) -> dict[str, int]:
    """Purge ended sessions immediately, plus stale orphaned data older than `effective_session_ttl_hours`."""
    ended = await cleanup_ended_sessions(settings)
    ttl = int(settings.effective_session_ttl_hours)
    if ttl <= 0:
        return ended
    cutoff = (datetime.now(timezone.utc) - timedelta(hours=ttl)).isoformat()
    deleted_projects = ended["deleted_projects"]
    deleted_sessions = ended["deleted_sessions"]
    deleted_cache_files = ended["deleted_cache_files"]

    async with open_db(settings.db_path) as db:
        db.row_factory = aiosqlite.Row
        cur = await db.execute(
            "SELECT id, owner_id FROM projects WHERE created_at < ?",
            (cutoff,),
        )
        old_projects = [(r["id"], r["owner_id"]) for r in await cur.fetchall()]

    for pid, oid in old_projects:
        if await delete_project_and_files(settings.db_path, pid, oid):
            deleted_projects += 1

    async with open_db(settings.db_path) as db:
        cur_c = await db.execute(
            """
            SELECT cache_key, audio_path FROM api_cache
            WHERE created_at < ?
              AND NOT EXISTS (
                  SELECT 1 FROM segments s
                  WHERE s.beta_cache_key = api_cache.cache_key
                     OR s.baseline_cache_key = api_cache.cache_key
              )
            """,
            (cutoff,),
        )
        old_cache = await cur_c.fetchall()
        deleted_cache_files += _unlink_many([r[1] for r in old_cache])
        for row_c in old_cache:
            await db.execute("DELETE FROM api_cache WHERE cache_key = ?", (row_c[0],))

        cur_s = await db.execute(
            "DELETE FROM user_sessions WHERE COALESCE(last_seen_at, updated_at) < ?",
            (cutoff,),
        )
        deleted_sessions += cur_s.rowcount or 0
        await db.execute("DELETE FROM credit_ledger WHERE created_at < ?", (cutoff,))
        await db.execute("DELETE FROM bug_tickets WHERE created_at < ?", (cutoff,))
        # Keep hosted IP/global spend rows until their full refresh windows expire (default 10h / 24h)
        max_window_sec = max(
            settings.effective_ip_hosted_window_sec,
            settings.effective_global_hosted_window_sec,
        )
        await db.execute(
            "DELETE FROM hosted_spend_ledger WHERE created_epoch < ?",
            (datetime.now(timezone.utc).timestamp() - max_window_sec,),
        )
        await db.commit()

    return {
        "deleted_projects": deleted_projects,
        "deleted_cache_files": deleted_cache_files,
        "deleted_sessions": deleted_sessions,
    }


async def periodic_cleanup_loop(
    settings: Settings,
    interval_sec: int = 15,
    ttl_every_ticks: int = 40,
) -> None:
    """Background loop wiping closed sessions quickly and expired orphan data periodically."""
    tick = 0
    while True:
        try:
            if tick % max(1, ttl_every_ticks) == 0:
                await cleanup_expired_data(settings)
            else:
                await cleanup_ended_sessions(settings)
        except Exception:
            pass
        tick += 1
        await asyncio.sleep(interval_sec)


async def wipe_owner_session(db_path: Path, owner_id: str) -> dict[str, int]:
    """Immediately delete ALL projects, files, cache, bugs, ledger, and encrypted key for ONE owner."""
    async with open_db(db_path) as db:
        cur = await db.execute("SELECT id FROM projects WHERE owner_id = ?", (owner_id,))
        pids = [r[0] for r in await cur.fetchall()]

    deleted_projects = 0
    for pid in pids:
        if await delete_project_and_files(db_path, pid, owner_id):
            deleted_projects += 1

    async with open_db(db_path) as db:
        cur_c = await db.execute(
            "SELECT audio_path FROM api_cache WHERE owner_id = ?", (owner_id,)
        )
        deleted_cache_files = _unlink_many([r[0] for r in await cur_c.fetchall()])
        await db.execute("DELETE FROM api_cache WHERE owner_id = ?", (owner_id,))
        await db.execute("DELETE FROM credit_ledger WHERE owner_id = ?", (owner_id,))
        await db.execute("DELETE FROM bug_tickets WHERE owner_id = ?", (owner_id,))
        await db.execute("DELETE FROM user_sessions WHERE owner_id = ?", (owner_id,))
        await db.commit()

    return {
        "deleted_projects": deleted_projects,
        "deleted_cache_files": deleted_cache_files,
    }
