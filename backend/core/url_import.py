"""Safe URL video importer powered by yt-dlp with strict SSRF, size, and duration guards."""

from __future__ import annotations

import asyncio
import ipaddress
import logging
import re
import socket
import time
from pathlib import Path
from typing import Any, Callable, Dict, Iterable, List, Optional
from urllib.parse import urlsplit

logger = logging.getLogger("dubsync.url_import")

ALLOWED_VIDEO_EXTENSIONS = {".mp4", ".mov", ".mkv", ".webm"}
DEFAULT_URL_TIMEOUT_SEC = 180.0
_BLOCKED_HOSTNAMES = {"localhost", "localhost.localdomain", "ip6-localhost", "ip6-loopback"}


class UrlImportError(RuntimeError):
    """Raised when URL validation or remote video download fails safely."""

    def __init__(self, message: str, *, status_code: int = 400) -> None:
        super().__init__(message)
        self.status_code = status_code


def _is_public_ip(addr: ipaddress.IPv4Address | ipaddress.IPv6Address) -> bool:
    if isinstance(addr, ipaddress.IPv6Address) and addr.ipv4_mapped is not None:
        addr = addr.ipv4_mapped
    if (
        addr.is_private
        or addr.is_loopback
        or addr.is_link_local
        or addr.is_multicast
        or addr.is_reserved
        or addr.is_unspecified
    ):
        return False
    return bool(addr.is_global)


def validate_public_http_url(raw_url: str, *, resolve_dns: bool = True) -> str:
    """Validate that a URL is an http(s) address pointing strictly to public IP space."""
    url = (raw_url or "").strip()
    if not url:
        raise UrlImportError("Please paste a valid video URL.")
    if len(url) > 2048:
        raise UrlImportError("URL is too long (max 2048 characters).")
    if any(ch in url for ch in ("\r", "\n", "\x00")):
        raise UrlImportError("URL contains invalid control characters.")

    parsed = urlsplit(url)
    scheme = (parsed.scheme or "").lower()
    if scheme not in ("http", "https"):
        raise UrlImportError("Only http:// and https:// video URLs are supported.")
    if parsed.username or parsed.password:
        raise UrlImportError("URLs containing embedded credentials are not allowed.")

    hostname = (parsed.hostname or "").strip().lower().rstrip(".")
    if not hostname:
        raise UrlImportError("URL is missing a valid hostname.")
    if (
        hostname in _BLOCKED_HOSTNAMES
        or hostname.endswith(".localhost")
        or hostname.endswith(".local")
        or hostname.endswith(".internal")
    ):
        raise UrlImportError("Local or internal URLs are blocked for security.")

    # Reject direct private/loopback/link-local IP literals immediately
    try:
        literal_ip = ipaddress.ip_address(hostname)
    except ValueError:
        literal_ip = None

    if literal_ip is not None:
        if not _is_public_ip(literal_ip):
            raise UrlImportError("Private, loopback, or reserved IP addresses are blocked.")
        return url

    if resolve_dns:
        port = parsed.port or (443 if scheme == "https" else 80)
        try:
            infos = socket.getaddrinfo(hostname, port, type=socket.SOCK_STREAM)
        except socket.gaierror as exc:
            raise UrlImportError(f"Could not resolve hostname '{hostname}': {exc}") from exc
        if not infos:
            raise UrlImportError(f"Could not resolve hostname '{hostname}'.")
        for info in infos:
            sockaddr = info[4]
            if not sockaddr:
                continue
            ip_str = sockaddr[0].split("%", 1)[0]
            try:
                resolved_ip = ipaddress.ip_address(ip_str)
            except ValueError as exc:
                raise UrlImportError(f"Invalid resolved address for '{hostname}'.") from exc
            if not _is_public_ip(resolved_ip):
                raise UrlImportError(
                    "URL resolves to a private, loopback, or reserved IP address and was blocked."
                )

    return url


def _cleanup_stem_files(output_dir: Path, file_stem: str) -> None:
    try:
        for candidate in output_dir.glob(f"{file_stem}*"):
            if candidate.is_file():
                candidate.unlink(missing_ok=True)
    except OSError:
        pass


def _find_downloaded_file(output_dir: Path, file_stem: str) -> Optional[Path]:
    preferred = output_dir / f"{file_stem}.mp4"
    if preferred.is_file() and preferred.stat().st_size > 0:
        return preferred
    matches: List[Path] = []
    for candidate in output_dir.glob(f"{file_stem}.*"):
        if not candidate.is_file():
            continue
        if candidate.suffix.lower() in ALLOWED_VIDEO_EXTENSIONS and candidate.stat().st_size > 0:
            matches.append(candidate)
    if not matches:
        return None
    matches.sort(key=lambda p: p.stat().st_size, reverse=True)
    return matches[0]


def _extract_stream_urls(info: Dict[str, Any]) -> Iterable[str]:
    direct = info.get("url")
    if isinstance(direct, str) and direct.startswith(("http://", "https://")):
        yield direct
    for key in ("requested_formats", "formats"):
        entries = info.get(key)
        if not isinstance(entries, list):
            continue
        # Only inspect selected requested_formats when present to avoid noise
        if key == "formats" and info.get("requested_formats"):
            continue
        for item in entries:
            if not isinstance(item, dict):
                continue
            u = item.get("url")
            if isinstance(u, str) and u.startswith(("http://", "https://")):
                yield u
        if key == "requested_formats" and entries:
            break


def _clean_title(raw_title: Any, fallback: str = "Imported Video") -> str:
    txt = re.sub(r"\s+", " ", str(raw_title or "")).strip()
    if not txt:
        return fallback
    return txt[:120]


def _download_sync(
    safe_url: str,
    output_dir: Path,
    file_stem: str,
    *,
    max_upload_mb: int = 0,
    max_duration_sec: int = 0,
    on_progress: Optional[Callable[[Dict[str, Any]], None]] = None,
) -> Dict[str, Any]:
    try:
        import yt_dlp  # type: ignore[import-untyped]
        from yt_dlp.utils import DownloadError  # type: ignore[import-untyped]
    except ImportError as exc:
        raise UrlImportError(
            "URL video import requires yt-dlp, which is not installed in this environment.",
            status_code=503,
        ) from exc

    max_bytes = max_upload_mb * 1024 * 1024 if max_upload_mb > 0 else 0
    output_dir.mkdir(parents=True, exist_ok=True)

    def _emit(payload: Dict[str, Any]) -> None:
        if on_progress is None:
            return
        try:
            on_progress(payload)
        except Exception:
            pass

    state: Dict[str, Any] = {
        "stream_idx": 0,
        "stream_total": 1,
        "stream_labels": ["video"],
        "last_emit": 0.0,
        "last_file": None,
        "max_pct": 8,
    }

    def _stream_bounds(idx: int, total: int) -> tuple[float, float]:
        if total <= 1:
            return (10.0, 88.0)
        if idx == 0:
            return (10.0, 72.0)
        return (72.0, 88.0)

    def _size_guard_hook(status: Dict[str, Any]) -> None:
        downloaded = int(status.get("downloaded_bytes") or 0)
        total = int(status.get("total_bytes") or status.get("total_bytes_estimate") or 0)
        if max_bytes > 0 and (downloaded > max_bytes or (total > 0 and total > int(max_bytes * 1.1))):
            raise UrlImportError(
                f"Remote video exceeds the {max_upload_mb} MB size limit.",
                status_code=413,
            )

        st = str(status.get("status") or "")
        fname = status.get("filename")
        if st == "downloading":
            if state["last_file"] is None:
                state["last_file"] = fname
            elif fname and fname != state["last_file"]:
                state["stream_idx"] = min(state["stream_idx"] + 1, max(0, state["stream_total"] - 1))
                state["last_file"] = fname
            now = time.monotonic()
            if now - state["last_emit"] < 0.1 and not (total > 0 and downloaded >= total):
                return
            state["last_emit"] = now
            frac = min(1.0, downloaded / total) if total > 0 else 0.0
            lo, hi = _stream_bounds(state["stream_idx"], state["stream_total"])
            pct = max(state["max_pct"], min(88, int(round(lo + frac * (hi - lo)))))
            state["max_pct"] = pct
            idx = state["stream_idx"]
            s_total = state["stream_total"]
            kind = state["stream_labels"][idx] if idx < len(state["stream_labels"]) else "stream"
            label = (
                f"Downloading {kind} ({idx + 1}/{s_total})..."
                if s_total > 1
                else "Downloading video..."
            )
            speed = status.get("speed")
            eta = status.get("eta")
            _emit(
                {
                    "phase": "downloading",
                    "label": label,
                    "pct": pct,
                    "downloaded_bytes": downloaded,
                    "total_bytes": total,
                    "speed_bps": float(speed) if isinstance(speed, (int, float)) and speed > 0 else 0.0,
                    "eta_sec": float(eta) if isinstance(eta, (int, float)) and eta >= 0 else None,
                }
            )
        elif st == "finished":
            lo, hi = _stream_bounds(state["stream_idx"], state["stream_total"])
            pct = max(state["max_pct"], min(89, int(round(hi))))
            state["max_pct"] = pct
            idx = state["stream_idx"]
            s_total = state["stream_total"]
            kind = state["stream_labels"][idx] if idx < len(state["stream_labels"]) else "stream"
            label = (
                f"Finished {kind} ({idx + 1}/{s_total})..."
                if s_total > 1
                else "Download complete, preparing file..."
            )
            _emit(
                {
                    "phase": "downloading",
                    "label": label,
                    "pct": pct,
                    "downloaded_bytes": downloaded or total,
                    "total_bytes": total or downloaded,
                    "speed_bps": 0.0,
                    "eta_sec": 0.0,
                }
            )

    def _postproc_hook(status: Dict[str, Any]) -> None:
        st = str(status.get("status") or "")
        pp = str(status.get("postprocessor") or "")
        if st == "started":
            state["max_pct"] = max(state["max_pct"], 92)
            label = (
                "Merging video & audio (FFmpeg)..."
                if "Merg" in pp or "FFmpeg" in pp
                else f"Processing file ({pp or 'FFmpeg'})..."
            )
            _emit({"phase": "merging", "label": label, "pct": state["max_pct"]})
        elif st == "finished":
            state["max_pct"] = max(state["max_pct"], 95)
            _emit({"phase": "merging", "label": "Finalizing MP4 container...", "pct": state["max_pct"]})

    ydl_opts: Dict[str, Any] = {
        "noplaylist": True,
        "quiet": True,
        "no_warnings": True,
        "noprogress": True,
        "socket_timeout": 20,
        "retries": 2,
        "fragment_retries": 2,
        "geo_bypass": False,
        "outtmpl": str(output_dir / f"{file_stem}.%(ext)s"),
        "format": (
            "bestvideo[ext=mp4][vcodec^=avc1][height<=1080]+bestaudio[ext=m4a]"
            "/best[ext=mp4][height<=1080]/best[ext=mp4]/best"
        ),
        "merge_output_format": "mp4",
        "progress_hooks": [_size_guard_hook],
        "postprocessor_hooks": [_postproc_hook],
    }
    if max_bytes > 0:
        ydl_opts["max_filesize"] = max_bytes

    try:
        _emit({"phase": "metadata", "label": "Fetching video metadata...", "pct": 8})
        with yt_dlp.YoutubeDL(ydl_opts) as ydl:
            info = ydl.extract_info(safe_url, download=False)
            if not isinstance(info, dict):
                raise UrlImportError("Could not read video metadata from that URL.")
            if info.get("_type") == "playlist" or info.get("entries"):
                raise UrlImportError(
                    "Playlist or channel URLs are not supported. Paste a single video URL."
                )
            if info.get("is_live"):
                raise UrlImportError(
                    "Live streams are not supported. Paste a finished video or clip URL."
                )

            duration = info.get("duration")
            if max_duration_sec > 0 and duration is not None:
                try:
                    dur_f = float(duration)
                except (TypeError, ValueError):
                    dur_f = 0.0
                if dur_f > max_duration_sec:
                    raise UrlImportError(
                        f"Video is {dur_f:.1f}s — max allowed duration is {max_duration_sec}s."
                    )

            est_size = info.get("filesize") or info.get("filesize_approx") or 0
            if max_bytes > 0 and est_size and int(est_size) > int(max_bytes * 1.15):
                raise UrlImportError(
                    f"Video is larger than the {max_upload_mb} MB limit.",
                    status_code=413,
                )

            # Re-validate extracted media URLs before downloading
            for stream_url in _extract_stream_urls(info):
                validate_public_http_url(stream_url, resolve_dns=True)

            req_fmts = info.get("requested_formats")
            if isinstance(req_fmts, list) and len(req_fmts) >= 2:
                state["stream_total"] = len(req_fmts)
                labels: List[str] = []
                for fmt in req_fmts:
                    if not isinstance(fmt, dict):
                        labels.append("stream")
                    elif fmt.get("vcodec") and fmt.get("vcodec") != "none":
                        labels.append("video stream")
                    else:
                        labels.append("audio stream")
                state["stream_labels"] = labels
            else:
                state["stream_total"] = 1
                state["stream_labels"] = ["video"]

            clean_t = _clean_title(info.get("title"))
            state["max_pct"] = 10
            _emit(
                {
                    "phase": "downloading",
                    "label": f"Starting download: {clean_t[:60]}",
                    "pct": 10,
                    "title": clean_t,
                }
            )

            ydl.download([safe_url])
    except UrlImportError:
        _cleanup_stem_files(output_dir, file_stem)
        raise
    except DownloadError as exc:
        _cleanup_stem_files(output_dir, file_stem)
        msg = str(exc).replace("ERROR: ", "").strip()
        raise UrlImportError(f"Could not download video from URL: {msg[:300]}") from exc
    except Exception as exc:
        _cleanup_stem_files(output_dir, file_stem)
        logger.warning("URL import failed for %s: %s", safe_url, exc)
        raise UrlImportError(f"Failed to import video from URL: {str(exc)[:260]}") from exc

    final_path = _find_downloaded_file(output_dir, file_stem)
    if final_path is None:
        _cleanup_stem_files(output_dir, file_stem)
        raise UrlImportError(
            "Download completed but produced no supported video file (MP4, MOV, MKV, WebM)."
        )

    size_bytes = final_path.stat().st_size
    if max_bytes > 0 and size_bytes > max_bytes:
        _cleanup_stem_files(output_dir, file_stem)
        raise UrlImportError(
            f"Downloaded video exceeds the {max_upload_mb} MB limit.",
            status_code=413,
        )

    # Clean up any leftover intermediate artifacts (e.g. unmerged fragments)
    try:
        for extra in output_dir.glob(f"{file_stem}*"):
            if extra.is_file() and extra.resolve() != final_path.resolve():
                extra.unlink(missing_ok=True)
    except OSError:
        pass

    return {
        "path": final_path,
        "title": _clean_title(info.get("title")),
        "source_url": safe_url,
        "extractor": str(info.get("extractor_key") or info.get("extractor") or "yt-dlp"),
        "size_bytes": size_bytes,
    }


async def download_video_from_url(
    raw_url: str,
    output_dir: Path,
    file_stem: str,
    *,
    max_upload_mb: int = 0,
    max_duration_sec: int = 0,
    timeout_sec: float = DEFAULT_URL_TIMEOUT_SEC,
    on_progress: Optional[Callable[[Dict[str, Any]], None]] = None,
) -> Dict[str, Any]:
    """Async wrapper around SSRF-validated yt-dlp download with a hard timeout."""
    if on_progress is not None:
        try:
            on_progress({"phase": "validating", "label": "Checking URL safety...", "pct": 3})
        except Exception:
            pass
    safe_url = await asyncio.to_thread(validate_public_http_url, raw_url, resolve_dns=True)
    try:
        return await asyncio.wait_for(
            asyncio.to_thread(
                _download_sync,
                safe_url,
                output_dir,
                file_stem,
                max_upload_mb=max_upload_mb,
                max_duration_sec=max_duration_sec,
                on_progress=on_progress,
            ),
            timeout=timeout_sec,
        )
    except asyncio.TimeoutError as exc:
        _cleanup_stem_files(output_dir, file_stem)
        raise UrlImportError(
            f"URL video download timed out after {int(timeout_sec)}s.",
            status_code=504,
        ) from exc
