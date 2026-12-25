"""1-click FEEDBACK.md generator for the Sarvam bulbul:v4-pro Beta Testers track."""

from __future__ import annotations

import json
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Dict, List, Optional

import aiosqlite
import numpy as np

from backend.config import Settings, get_settings, sanitize_secret
from backend.core.cache import RequestCache
from backend.db.database import open_db


async def compute_beta_telemetry(
    settings: Optional[Settings] = None,
    owner_id: str = "legacy",
) -> Dict[str, Any]:
    """Aggregate bulbul:v4-pro TTFA, latency, RTF, DSP flags, and timing fit metrics."""
    cfg = settings or get_settings()
    async with open_db(cfg.db_path) as db:
        db.row_factory = aiosqlite.Row
        cur = await db.execute(
            """
            SELECT s.* FROM segments s
            JOIN projects p ON p.id = s.project_id
            WHERE p.owner_id = ? AND s.qa_metrics_json != '{}'
            ORDER BY s.id ASC
            """,
            (owner_id,),
        )
        seg_rows = [dict(r) for r in await cur.fetchall()]
        cur_bugs = await db.execute(
            "SELECT * FROM bug_tickets WHERE owner_id = ? ORDER BY created_at DESC",
            (owner_id,),
        )
        bugs = [dict(r) for r in await cur_bugs.fetchall()]

    ttfas: List[float] = []
    latencies: List[float] = []
    rtfs: List[float] = []
    clipping_alerts = 0
    cutoff_alerts = 0
    dead_air_alerts = 0
    overflow_count = 0
    warnings_count = 0

    for row in seg_rows:
        qa = json.loads(row.get("qa_metrics_json") or "{}")
        if qa.get("ttfa_ms") is not None:
            ttfas.append(float(qa["ttfa_ms"]))
        if qa.get("total_latency_ms") is not None:
            latencies.append(float(qa["total_latency_ms"]))
        if qa.get("rtf") is not None:
            rtfs.append(float(qa["rtf"]))
        if qa.get("clipping_flag"):
            clipping_alerts += 1
        if qa.get("abrupt_cutoff_flag"):
            cutoff_alerts += 1
        if qa.get("dead_air_flag"):
            dead_air_alerts += 1
        if row.get("timing_overflow_warning"):
            overflow_count += 1
        warnings_count += len(qa.get("warnings") or [])

    total = len(seg_rows)
    timing_fit_rate = round(((total - overflow_count) / total) * 100.0, 1) if total > 0 else 100.0

    cache = RequestCache(
        cfg.db_path, cfg.cache_audio_dir, cfg.max_live_api_calls, owner_id=owner_id
    )
    ledger = await cache.ledger_summary()

    return {
        "total_segments_synthesized": total,
        "mean_ttfa_ms": round(float(np.mean(ttfas)), 1) if ttfas else None,
        "mean_latency_ms": round(float(np.mean(latencies)), 1) if latencies else None,
        "p95_latency_ms": round(float(np.percentile(latencies, 95)), 1) if latencies else None,
        "mean_rtf": round(float(np.mean(rtfs)), 3) if rtfs else None,
        "clipping_alerts": clipping_alerts,
        "abrupt_cutoff_alerts": cutoff_alerts,
        "dead_air_alerts": dead_air_alerts,
        "timing_overflow_count": overflow_count,
        "timing_fit_rate_pct": timing_fit_rate,
        "api_warnings_count": warnings_count,
        "bug_count": len(bugs),
        "ledger": ledger,
    }


async def render_feedback_markdown(
    settings: Optional[Settings] = None,
    owner_id: str = "legacy",
) -> str:
    """Build sanitized FEEDBACK.md report content scoped to `owner_id`."""
    cfg = settings or get_settings()
    telemetry = await compute_beta_telemetry(cfg, owner_id=owner_id)

    async with open_db(cfg.db_path) as db:
        db.row_factory = aiosqlite.Row
        cur = await db.execute(
            "SELECT * FROM bug_tickets WHERE owner_id = ? ORDER BY severity ASC, created_at DESC",
            (owner_id,),
        )
        bugs = [dict(r) for r in await cur.fetchall()]
        cur_p = await db.execute(
            "SELECT id, title, target_language, localization_style, duration_ms "
            "FROM projects WHERE owner_id = ? ORDER BY created_at DESC",
            (owner_id,),
        )
        projects = [dict(r) for r in await cur_p.fetchall()]

    now = datetime.now(timezone.utc).strftime("%Y-%m-%d %H:%M UTC")
    ledger = telemetry["ledger"]

    lines: List[str] = [
        "# DubSync Studio — Sarvam `bulbul:v4-pro` Beta Engineering Report",
        "",
        f"> Generated automatically on **{now}**  ",
        f"> Mode: `DRY_RUN={'true' if cfg.dry_run else 'false'}` | Models: `{cfg.sarvam_stt_model}` · `{cfg.sarvam_llm_model}` · `{cfg.sarvam_tts_beta_model}` vs `{cfg.sarvam_tts_baseline_model}`",
        "",
        "## 1. Aggregate Telemetry & DSP QA Summary",
        "",
        "| Metric | Value |",
        "| --- | --- |",
        f"| Synthesized segments | {telemetry['total_segments_synthesized']} |",
        f"| Mean TTFA (ms) | {telemetry['mean_ttfa_ms'] if telemetry['mean_ttfa_ms'] is not None else 'N/A'} |",
        f"| Mean Latency (ms) | {telemetry['mean_latency_ms'] if telemetry['mean_latency_ms'] is not None else 'N/A'} |",
        f"| p95 Latency (ms) | {telemetry['p95_latency_ms'] if telemetry['p95_latency_ms'] is not None else 'N/A'} |",
        f"| Mean Real-Time Factor (RTF) | {telemetry['mean_rtf'] if telemetry['mean_rtf'] is not None else 'N/A'} |",
        f"| Timing Fit Rate (≤1.25x atempo) | {telemetry['timing_fit_rate_pct']}% |",
        f"| Clipping Flags (≥3 samples ≥0.999) | {telemetry['clipping_alerts']} |",
        f"| Abrupt Cutoff Flags | {telemetry['abrupt_cutoff_alerts']} |",
        f"| Dead Air Flags | {telemetry['dead_air_alerts']} |",
        f"| API `warnings` Returned | {telemetry['api_warnings_count']} |",
        f"| Credit Ledger (Live / Cache / Mock) | {ledger['live_calls']} / {ledger['cache_hits']} / {ledger['mock_calls']} (Cap: {ledger['max_live_calls']}) |",
        "",
        "## 2. Tested Projects",
        "",
    ]

    if projects:
        lines.append("| Project | Target Lang | Style | Duration (s) |")
        lines.append("| --- | --- | --- | --- |")
        for p in projects:
            lines.append(
                f"| {p['title']} (`{p['id']}`) | `{p['target_language']}` | `{p['localization_style']}` | {p['duration_ms'] / 1000.0:.1f} |"
            )
    else:
        lines.append("_No projects recorded yet._")

    lines.extend(["", "## 3. Logged `bulbul:v4-pro` Quirks & Bug Tickets", ""])
    if not bugs:
        lines.append("_No bug tickets logged yet._")
    else:
        for b in bugs:
            qa = json.loads(b.get("qa_snapshot_json") or "{}")
            curl_safe = sanitize_secret(b.get("repro_curl") or "", cfg.sarvam_api_key)
            notes_safe = sanitize_secret(b.get("notes") or "", cfg.sarvam_api_key)
            lines.extend(
                [
                    f"### [{b['severity']}] {b['title']} (`{b['category']}`)",
                    f"- **Ticket ID:** `{b['id']}` | **Segment:** `{b.get('segment_id') or 'N/A'}` | **Logged:** {b['created_at']}",
                    f"- **Notes:** {notes_safe or '_None_'}",
                ]
            )
            if qa:
                lines.append(
                    f"- **QA Snapshot:** duration=`{qa.get('duration_ms')}ms`, peak=`{qa.get('peak_dbfs')}dBFS`, "
                    f"clipping=`{qa.get('clipping_count')}`, cutoff=`{qa.get('abrupt_cutoff_flag')}`, "
                    f"warnings=`{qa.get('warnings')}`"
                )
            if curl_safe:
                safe_block = curl_safe.replace("```", "``\u200b`")
                lines.extend(["- **Sanitized Repro cURL:**", "```bash", safe_block, "```"])
            lines.append("")

    return sanitize_secret("\n".join(lines).strip() + "\n", cfg.sarvam_api_key)


async def generate_feedback_markdown(
    settings: Optional[Settings] = None,
    owner_id: str = "legacy",
) -> Path:
    """Write sanitized FEEDBACK.md report to disk (local single-user mode)."""
    cfg = settings or get_settings()
    content = await render_feedback_markdown(cfg, owner_id=owner_id)
    cfg.feedback_path.write_text(content, encoding="utf-8")
    return cfg.feedback_path
