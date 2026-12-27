"""Safe URL video importer powered by yt-dlp with strict SSRF, size, and duration guards."""

from __future__ import annotations

import asyncio
import ipaddress
import logging
import re
import socket
import threading
import time
import urllib.request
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
        if not _approved_unicast(literal_ip):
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
            if not _approved_unicast(resolved_ip):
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
    for top_key in ("url", "manifest_url"):
        direct = info.get(top_key)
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
            for field in ("url", "manifest_url", "fragment_base_url"):
                u = item.get(field)
                if isinstance(u, str) and u.startswith(("http://", "https://")):
                    yield u
            frags = item.get("fragments")
            if isinstance(frags, list):
                for frag in frags:
                    if isinstance(frag, dict):
                        fu = frag.get("url")
                        if isinstance(fu, str) and fu.startswith(("http://", "https://")):
                            yield fu
        if key == "requested_formats" and entries:
            break


def _approved_unicast(ip: Any) -> bool:
    """Additional restrictions on top of _is_public_ip (blocks NAT64, 6to4, Teredo, scoped/mapped)."""
    if (
        not _is_public_ip(ip)
        or not ip.is_global
        or ip.is_multicast
        or ip.is_unspecified
        or ip.is_link_local
        or ip.is_loopback
        or ip.is_reserved
        or ip.is_private
    ):
        return False
    if ip.version == 6:
        if ip.scope_id or ip.ipv4_mapped or ip.is_site_local:
            return False
        if any(
            ip in ipaddress.ip_network(prefix)
            for prefix in ("64:ff9b::/96", "64:ff9b:1::/48", "2002::/16", "2001::/32")
        ):
            return False
    return True


def _direct_metadata_options() -> Dict[str, Any]:
    """Use only with extract_info(..., download=False) on a dedicated instance."""
    return {
        "proxy": "",
        "nocheckcertificate": False,
        "enable_file_urls": False,
        "noplaylist": True,
        "socket_timeout": 10,
        "retries": 1,
        "extractor_retries": 1,
        "skip_download": True,
        "postprocessors": [],
        "fixup": "never",
        "external_downloader": {
            "default": "native",
            "http": "native",
            "dash": "native",
            "m3u8": "native",
        },
        "format": "best[protocol=https][vcodec!=none][acodec!=none]",
    }


def _require_direct_media(info: Dict[str, Any]) -> str:
    """Return one validated direct HTTPS URL only (rejects playlists, manifests, fragments, live/DRM)."""
    if (
        info.get("_type", "video") != "video"
        or info.get("protocol") != "https"
        or info.get("is_live")
        or info.get("has_drm")
        or info.get("acodec") in (None, "none")
        or info.get("vcodec") in (None, "none")
        or any(
            info.get(k)
            for k in ("entries", "manifest_url", "fragments", "fragment_base_url", "requested_formats")
        )
    ):
        raise UrlImportError("Only single, direct HTTPS media is supported.")
    url = info.get("url")
    if not isinstance(url, str) or not url.startswith("https://"):
        raise UrlImportError("Missing direct HTTPS media.")
    validate_public_http_url(url, resolve_dns=True)
    return url


def _install_safe_ydl_handlers(ydl: Any, cancel_event: Optional[threading.Event] = None) -> None:
    """
    Replace yt-dlp's request handlers with DNS-pinned, redirect-validated HTTP(S)
    handlers so DNS rebinding and 3xx redirects to private/loopback/metadata IPs
    are blocked at connect time (and drop Websockets/FTP/File/SOCKS bypasses).
    """
    import http.client as _http_client
    from yt_dlp.networking._urllib import (  # type: ignore[import-untyped]
        HTTPDefaultErrorHandler,
        HTTPErrorProcessor,
        HTTPHandler as _YdlHTTPHandler,
        HTTPCookieProcessor,
        ProxyHandler,
        RedirectHandler as _YdlRedirectHandler,
        UnknownHandler,
        UrllibRH,
    )

    def _safe_create_connection(
        address: tuple[str, int],
        timeout: Any = socket._GLOBAL_DEFAULT_TIMEOUT,
        source_address: Any = None,
    ) -> socket.socket:
        if cancel_event is not None and cancel_event.is_set():
            raise UrlImportError("URL video import cancelled.", status_code=499)
        host, port = address
        if not isinstance(host, str) or host != host.strip() or "%" in host or host.endswith(".."):
            raise UrlImportError("Invalid or scoped hostname.")
        clean_host = host.lower().removesuffix(".")
        try:
            clean_host = clean_host.encode("idna").decode("ascii").lower()
        except UnicodeError as exc:
            raise UrlImportError("Invalid hostname.") from exc
        if (
            not clean_host
            or clean_host.endswith(".")
            or int(port) not in (80, 443)
            or (":" not in clean_host and "." not in clean_host)
        ):
            raise UrlImportError("Unsupported hostname or port.")
        if (
            clean_host in _BLOCKED_HOSTNAMES
            or clean_host.endswith(".localhost")
            or clean_host.endswith(".local")
            or clean_host.endswith(".internal")
        ):
            raise UrlImportError("Local or internal URLs are blocked for security.")
        ip_addrs = socket.getaddrinfo(clean_host, port, 0, socket.SOCK_STREAM)
        if not ip_addrs:
            raise OSError("getaddrinfo returns an empty list")
        # Validate EVERY resolved address BEFORE attempting any TCP connect (zero TOCTOU)
        for info in ip_addrs:
            sockaddr = info[4]
            if not sockaddr or "%" in sockaddr[0] or (len(sockaddr) > 3 and sockaddr[3]):
                raise UrlImportError("Invalid or scoped address.")
            resolved_ip = ipaddress.ip_address(sockaddr[0])
            if not _approved_unicast(resolved_ip):
                raise UrlImportError(
                    "URL resolves to a private, loopback, or reserved IP address and was blocked."
                )
        if source_address is not None:
            af = socket.AF_INET if ":" not in source_address[0] else socket.AF_INET6
            ip_addrs = [addr for addr in ip_addrs if addr[0] == af]
            if not ip_addrs:
                raise OSError("No matching address family for source_address")
        err: Optional[OSError] = None
        for af, socktype, proto, _, sa in ip_addrs:
            if cancel_event is not None and cancel_event.is_set():
                raise UrlImportError("URL video import cancelled.", status_code=499)
            sock: Optional[socket.socket] = None
            try:
                sock = socket.socket(af, socktype, proto)
                if timeout is not socket._GLOBAL_DEFAULT_TIMEOUT:
                    sock.settimeout(timeout)
                if source_address:
                    sock.bind(source_address)
                sock.connect(sa)
                if cancel_event is not None and cancel_event.is_set():
                    sock.close()
                    raise UrlImportError("URL video import cancelled.", status_code=499)
                return sock
            except OSError as exc:
                err = exc
                if sock is not None:
                    sock.close()
        if err is not None:
            raise err
        raise OSError("Failed to connect to resolved public address")

    class _SafeHTTPHandler(_YdlHTTPHandler):
        def _create_conn(self, http_class: Any, *args: Any, **kwargs: Any) -> Any:
            hc = http_class(*args, **kwargs)
            hc._create_connection = _safe_create_connection
            if self._source_address is not None:
                hc.source_address = (self._source_address, 0)
            return hc

        def http_open(self, req: Any) -> Any:
            req.headers.pop("Ytdl-socks-proxy", None)
            return self.do_open(
                lambda *a, **kw: self._create_conn(_http_client.HTTPConnection, *a, **kw),
                req,
            )

        def https_open(self, req: Any) -> Any:
            req.headers.pop("Ytdl-socks-proxy", None)
            return self.do_open(
                lambda *a, **kw: self._create_conn(_http_client.HTTPSConnection, *a, **kw),
                req,
                context=self._context,
            )

    class _SafeRedirectHandler(_YdlRedirectHandler):
        def redirect_request(self, req: Any, fp: Any, code: int, msg: str, headers: Any, newurl: str) -> Any:
            if cancel_event is not None and cancel_event.is_set():
                raise UrlImportError("URL video import cancelled.", status_code=499)
            validate_public_http_url(newurl, resolve_dns=True)
            return super().redirect_request(req, fp, code, msg, headers, newurl)

    class _SafeUrllibRH(UrllibRH):
        def _create_instance(self, proxies: Any, cookiejar: Any, legacy_ssl_support: Any = None) -> Any:
            opener = urllib.request.OpenerDirector()
            handlers = [
                ProxyHandler({}),
                _SafeHTTPHandler(
                    debuglevel=int(bool(self.verbose)),
                    context=self._make_sslcontext(legacy_ssl_support=legacy_ssl_support),
                    source_address=self.source_address,
                ),
                HTTPCookieProcessor(cookiejar),
                UnknownHandler(),
                HTTPDefaultErrorHandler(),
                HTTPErrorProcessor(),
                _SafeRedirectHandler(),
            ]
            for handler in handlers:
                opener.add_handler(handler)
            opener.addheaders = []
            return opener

    director = getattr(ydl, "_request_director", None)
    if director is None or not isinstance(getattr(director, "handlers", None), dict):
        raise UrlImportError("Could not install SSRF protections on yt-dlp request director.", status_code=500)
    orig = director.handlers.get("Urllib")
    if orig is None:
        raise UrlImportError("yt-dlp Urllib handler unavailable for SSRF pinning.", status_code=500)
    if not orig.verify:
        raise UrlImportError("TLS verification required.", status_code=500)
    safe_rh = _SafeUrllibRH(
        logger=orig._logger,
        headers=orig.headers,
        cookiejar=orig.cookiejar,
        proxies={},
        timeout=orig.timeout,
        source_address=orig.source_address,
        verbose=orig.verbose,
        prefer_system_certs=orig.prefer_system_certs,
        client_cert=orig._client_cert,
        verify=orig.verify,
        legacy_ssl_support=orig.legacy_ssl_support,
        enable_file_urls=False,
    )
    # Fail closed if this dedicated instance contains any other transport (Requests, Websockets, etc.)
    old_handlers = tuple(director.handlers.values())
    director.handlers.clear()
    director.handlers["Urllib"] = safe_rh
    if tuple(director.handlers) != ("Urllib",) or director.handlers["Urllib"] is not safe_rh:
        raise UrlImportError("Unexpected URL transport.", status_code=500)
    for handler in old_handlers:
        try:
            handler.close()
        except Exception:
            pass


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
    cancel_event: Optional[threading.Event] = None,
    restrict_ffmpeg_protocols: Optional[bool] = None,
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
        if cancel_event is not None and cancel_event.is_set():
            raise UrlImportError("URL video import cancelled.", status_code=499)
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
        if cancel_event is not None and cancel_event.is_set():
            raise UrlImportError("URL video import cancelled.", status_code=499)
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

    if restrict_ffmpeg_protocols is None:
        from backend.config import get_settings

        restrict_ffmpeg_protocols = bool(get_settings().public_demo_mode)

    if restrict_ffmpeg_protocols:
        # Keep HLS inside yt-dlp's SSRF-pinned Python handler and forbid FFmpeg from opening
        # outbound network sockets (prevents nested m3u8/mpd sub-playlist SSRF bypass).
        safe_ff_args = ["-protocol_whitelist", "file,pipe,crypto"]
        ydl_opts["hls_prefer_native"] = True
        ydl_opts["external_downloader_args"] = {"ffmpeg": safe_ff_args}
        ydl_opts["postprocessor_args"] = {"ffmpeg": safe_ff_args}

    try:
        _emit({"phase": "metadata", "label": "Fetching video metadata...", "pct": 8})
        with yt_dlp.YoutubeDL(ydl_opts) as ydl:
            _install_safe_ydl_handlers(ydl, cancel_event=cancel_event)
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
    cancel_event: Optional[threading.Event] = None,
    restrict_ffmpeg_protocols: Optional[bool] = None,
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
                cancel_event=cancel_event,
                restrict_ffmpeg_protocols=restrict_ffmpeg_protocols,
            ),
            timeout=timeout_sec,
        )
    except asyncio.CancelledError:
        if cancel_event is not None:
            cancel_event.set()
        _cleanup_stem_files(output_dir, file_stem)
        raise
    except asyncio.TimeoutError as exc:
        if cancel_event is not None:
            cancel_event.set()
        _cleanup_stem_files(output_dir, file_stem)
        raise UrlImportError(
            f"URL video download timed out after {int(timeout_sec)}s.",
            status_code=504,
        ) from exc
