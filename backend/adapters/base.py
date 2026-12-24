"""Raw httpx telemetry wrapper for Sarvam API calls (TTFA, headers, sanitized cURL, retries)."""

from __future__ import annotations

import asyncio
import json
import shlex
import time
from dataclasses import dataclass
from typing import Any, Dict, Optional

import httpx

from backend.config import sanitize_secret


@dataclass
class RawHTTPResult:
    status_code: int
    headers: Dict[str, str]
    body_bytes: bytes
    ttfa_ms: float
    total_latency_ms: float
    repro_curl: str

    def json(self) -> Dict[str, Any]:
        try:
            data = json.loads(self.body_bytes.decode("utf-8", errors="replace"))
            return data if isinstance(data, dict) else {"_raw": data}
        except Exception:
            return {"_raw_text": self.body_bytes.decode("utf-8", errors="replace")[:4000]}


def build_sanitized_json_curl(url: str, payload: Dict[str, Any], timeout_sec: float = 90.0) -> str:
    body = json.dumps(payload, ensure_ascii=False, indent=2)
    return (
        f"curl -X POST {shlex.quote(url)} \\\n"
        f"  --max-time {int(timeout_sec)} \\\n"
        f'  -H "api-subscription-key: $SARVAM_API_KEY" \\\n'
        f'  -H "Content-Type: application/json" \\\n'
        f"  -d {shlex.quote(body)}"
    )


def build_sanitized_multipart_curl(url: str, form_fields: Dict[str, str], filename: str) -> str:
    parts = [
        f"curl -X POST {shlex.quote(url)}",
        '  -H "api-subscription-key: $SARVAM_API_KEY"',
        f"  -F {shlex.quote(f'file=@{filename}')}",
    ]
    for k, v in form_fields.items():
        parts.append(f"  -F {shlex.quote(f'{k}={v}')}")
    return " \\\n".join(parts)


async def post_json_raw(
    url: str,
    payload: Dict[str, Any],
    api_key: str,
    timeout_sec: float = 90.0,
    max_retries: int = 2,
    stream_bytes: bool = False,
) -> RawHTTPResult:
    """
    Direct httpx POST preserving all raw headers, warnings, status codes, and TTFA.
    Retries on 429/503/504 honoring Retry-After when present.
    """
    headers = {
        "api-subscription-key": api_key,
        "Content-Type": "application/json",
    }
    repro_curl = build_sanitized_json_curl(url, payload, timeout_sec=timeout_sec)

    last_result: Optional[RawHTTPResult] = None
    for attempt in range(max_retries + 1):
        t0 = time.perf_counter()
        ttfa_ms: Optional[float] = None
        chunks: list[bytes] = []

        async with httpx.AsyncClient(timeout=httpx.Timeout(timeout_sec)) as client:
            if stream_bytes:
                async with client.stream("POST", url, headers=headers, json=payload) as resp:
                    async for chunk in resp.aiter_bytes():
                        if ttfa_ms is None and chunk:
                            ttfa_ms = (time.perf_counter() - t0) * 1000.0
                        chunks.append(chunk)
                    total_ms = (time.perf_counter() - t0) * 1000.0
                    body = b"".join(chunks)
                    raw_headers = {
                        k.lower(): sanitize_secret(v, api_key) for k, v in resp.headers.items()
                    }
                    result = RawHTTPResult(
                        status_code=resp.status_code,
                        headers=raw_headers,
                        body_bytes=body,
                        ttfa_ms=ttfa_ms if ttfa_ms is not None else total_ms,
                        total_latency_ms=total_ms,
                        repro_curl=sanitize_secret(repro_curl, api_key),
                    )
            else:
                resp = await client.post(url, headers=headers, json=payload)
                total_ms = (time.perf_counter() - t0) * 1000.0
                raw_headers = {
                    k.lower(): sanitize_secret(v, api_key) for k, v in resp.headers.items()
                }
                result = RawHTTPResult(
                    status_code=resp.status_code,
                    headers=raw_headers,
                    body_bytes=resp.content,
                    ttfa_ms=total_ms,
                    total_latency_ms=total_ms,
                    repro_curl=sanitize_secret(repro_curl, api_key),
                )

        last_result = result
        if result.status_code in (429, 503, 504) and attempt < max_retries:
            retry_after = result.headers.get("retry-after")
            delay = float(retry_after) if retry_after and retry_after.replace(".", "", 1).isdigit() else (1.5 * (attempt + 1))
            await asyncio.sleep(min(delay, 10.0))
            continue
        return result

    assert last_result is not None
    return last_result


async def post_multipart_raw(
    url: str,
    file_field: tuple[str, bytes, str],
    form_fields: Dict[str, str],
    api_key: str,
    timeout_sec: float = 60.0,
) -> RawHTTPResult:
    """Direct httpx multipart/form-data POST for Saaras STT."""
    headers = {"api-subscription-key": api_key}
    filename, file_bytes, mime = file_field
    repro_curl = build_sanitized_multipart_curl(url, form_fields, filename)

    t0 = time.perf_counter()
    async with httpx.AsyncClient(timeout=httpx.Timeout(timeout_sec)) as client:
        resp = await client.post(
            url,
            headers=headers,
            files={"file": (filename, file_bytes, mime)},
            data=form_fields,
        )
    total_ms = (time.perf_counter() - t0) * 1000.0
    raw_headers = {k.lower(): sanitize_secret(v, api_key) for k, v in resp.headers.items()}
    return RawHTTPResult(
        status_code=resp.status_code,
        headers=raw_headers,
        body_bytes=resp.content,
        ttfa_ms=total_ms,
        total_latency_ms=total_ms,
        repro_curl=sanitize_secret(repro_curl, api_key),
    )
