"""Local, 0-credit AI vocal/background stem separation using audio-separator (UVR-MDX-NET-Inst_HQ_3)."""

from __future__ import annotations

import contextlib
import ctypes
import gc
import importlib.util
import inspect
import io
import logging
import math
import os
import shutil
import struct
import tempfile
import threading
import wave
from pathlib import Path
from typing import Any, Dict, List, Literal, Optional, Tuple

import numpy as np

logger = logging.getLogger("dubsync.stems")

STEM_MODEL_FILENAME = "UVR-MDX-NET-Inst_HQ_3.onnx"
STEM_SAMPLE_RATE = 44100
STEM_MODEL_DIR = Path.home() / ".cache" / "dubsync" / "audio-separator-models"

# Ordered preference for GPU ONNX Runtime Execution Providers -> short UI display name.
GPU_PROVIDER_LABELS: Tuple[Tuple[str, str], ...] = (
    ("ROCMExecutionProvider", "ROCm"),
    ("MIGraphXExecutionProvider", "MIGraphX"),
    ("CUDAExecutionProvider", "CUDA"),
    ("DmlExecutionProvider", "DirectML"),
)

_SEPARATOR_LOCK = threading.Lock()
_INFERENCE_LOCK = threading.RLock()
_ACTIVE_SEPARATOR: Any = None
_ACTIVE_PROVIDER: Optional[str] = None
_ACTIVE_ACTUAL_DEVICE: Optional[str] = None
_ROCM_LIB_LOADABLE: Optional[bool] = None
_CUSTOM_MODEL_DIR: Optional[Path] = None
_CUSTOM_GPU_LIB_DIR: Optional[str] = None
_PRELOADED_GPU_LIB_DIRS: set[str] = set()
_WIN_DLL_DIR_HANDLES: List[Any] = []

# Common ROCm/HIP shared library prefixes needed by libonnxruntime_providers_rocm.so (Linux).
_ROCM_PRELOAD_PREFIXES: Tuple[str, ...] = (
    "libamdhip64.so.",
    "libhiprtc.so.",
    "librocblas.so.",
    "libhipblaslt.so.",
    "libhipblas.so.",
    "libhipfft.so.",
    "libMIOpen.so.",
    "librocm_smi64.so.",
    "libroctracer64.so.",
)

# Common Windows ROCm / CUDA / DirectML DLL prefixes.
_WIN_GPU_DLL_PREFIXES: Tuple[str, ...] = (
    "amdhip64",
    "hiprtc",
    "rocblas",
    "hipblas",
    "cudart64",
    "cublas64",
    "cudnn64",
    "directml",
)


def get_stem_model_dir() -> Path:
    """Return active model weights directory (configured override or default cache path)."""
    if _CUSTOM_MODEL_DIR is not None:
        return _CUSTOM_MODEL_DIR
    env_dir = (os.environ.get("STEM_MODEL_DIR") or "").strip()
    if env_dir:
        return Path(env_dir).expanduser()
    return STEM_MODEL_DIR


def set_stem_model_dir(path_str: Optional[str]) -> Path:
    """Update active model weights directory in-memory (empty resets to default)."""
    global _CUSTOM_MODEL_DIR
    raw = (path_str or "").strip()
    _CUSTOM_MODEL_DIR = Path(raw).expanduser() if raw else None
    release_separator()
    return get_stem_model_dir()


def get_stem_model_status(model_dir: Optional[Path] = None) -> Dict[str, Any]:
    """Return existence status for the stem model directory and ONNX weights file."""
    target = model_dir if model_dir is not None else get_stem_model_dir()
    exists = target.is_dir()
    model_path = target / STEM_MODEL_FILENAME
    return {
        "path": str(target),
        "default_path": str(STEM_MODEL_DIR),
        "exists": exists,
        "model_found": model_path.is_file(),
        "model_filename": STEM_MODEL_FILENAME,
    }


def get_gpu_lib_dir() -> str:
    """Return active extra GPU shared-library directory (configured override or env)."""
    if _CUSTOM_GPU_LIB_DIR is not None:
        return _CUSTOM_GPU_LIB_DIR
    return (os.environ.get("STEM_GPU_LIB_DIR") or "").strip()


def _pick_soname_file(lib_dir: Path, prefix: str) -> Optional[Path]:
    """Pick the shortest SONAME symlink (e.g. libhipblas.so.3 over libhipblas.so.3.8)."""
    candidates = [
        p for p in lib_dir.glob(f"{prefix}*")
        if p.is_file() or p.is_symlink()
    ]
    if not candidates:
        return None
    # Prefer exact major version SONAME (fewest dot-separated parts), e.g. .so.3
    candidates.sort(key=lambda p: (len(p.name.split(".")), len(p.name), p.name))
    return candidates[0]


def has_gpu_libs_in_dir(lib_dir_str: Optional[str]) -> bool:
    """True when the given directory exists and contains ROCm/HIP/CUDA/DirectML runtime libs."""
    raw = (lib_dir_str or "").strip()
    if not raw:
        return False
    lib_dir = Path(raw).expanduser()
    if not lib_dir.is_dir():
        return False
    if os.name == "nt":
        try:
            for entry in lib_dir.iterdir():
                name = entry.name.lower()
                if name.endswith(".dll") and any(name.startswith(pfx) for pfx in _WIN_GPU_DLL_PREFIXES):
                    return True
        except OSError:
            return False
        return False
    if any(_pick_soname_file(lib_dir, pfx) is not None for pfx in _ROCM_PRELOAD_PREFIXES):
        return True
    return any(lib_dir.glob("libcudart.so*")) or any(lib_dir.glob("libcublas.so*"))


def get_gpu_lib_placeholder() -> str:
    """Return an OS-appropriate dynamic placeholder example for the GPU runtime lib directory input."""
    if os.name == "nt":
        for var in ("HIP_PATH", "ROCM_PATH", "CUDA_PATH"):
            val = (os.environ.get(var) or "").strip()
            if val:
                candidate = Path(val) / "bin"
                if candidate.is_dir():
                    return f"e.g. {candidate}"
        return r"e.g. C:\path\to\gpu\bin"

    env_subdirs = ("lib", "lib64")
    for var in ("ROCM_PATH", "HIP_PATH", "CUDA_PATH"):
        val = (os.environ.get(var) or "").strip()
        if not val:
            continue
        for sub in env_subdirs:
            candidate = Path(val) / sub
            if candidate.is_dir():
                return f"e.g. {candidate}"

    for std_dir in (Path("/opt/rocm/lib"), Path("/usr/local/cuda/lib64")):
        if std_dir.is_dir():
            return f"e.g. {std_dir}"

    return "e.g. /path/to/gpu/lib"


def get_fs_browse_roots() -> List[Dict[str, str]]:
    """Return quick-jump directory shortcuts appropriate for the host OS (Windows or POSIX)."""
    roots: List[Dict[str, str]] = [{"label": "~", "path": str(Path.home())}]
    seen: set[str] = {str(Path.home())}

    def _add(label: str, path_str: str) -> None:
        if path_str not in seen:
            seen.add(path_str)
            roots.append({"label": label, "path": path_str})

    if os.name == "nt":
        drive_letters: List[str] = []
        try:
            bitmask = ctypes.windll.kernel32.GetLogicalDrives()  # type: ignore[attr-defined]
            for i in range(26):
                if bitmask & (1 << i):
                    drive_letters.append(f"{chr(ord('A') + i)}:\\")
        except Exception:
            for ch in "CDEFGHIJKLMNOPQRSTUVWXYZ":
                drive = f"{ch}:\\"
                if Path(drive).exists():
                    drive_letters.append(drive)
        for drive in drive_letters:
            _add(drive, drive)
        return roots

    _add("/", "/")
    for candidate in ("/mnt", "/media", "/Volumes", "/opt"):
        if Path(candidate).is_dir():
            _add(candidate, candidate)
    return roots


def _preload_gpu_libs(lib_dir_str: Optional[str]) -> bool:
    """Preload GPU shared libraries from lib_dir_str so dynamic linking finds them without restart."""
    raw = (lib_dir_str or "").strip()
    if not raw:
        return False
    lib_dir = Path(raw).expanduser()
    if not lib_dir.is_dir():
        return False
    resolved = str(lib_dir.resolve())
    if resolved in _PRELOADED_GPU_LIB_DIRS:
        return True

    if os.name == "nt":
        added = False
        add_dll_dir = getattr(os, "add_dll_directory", None)
        if callable(add_dll_dir):
            try:
                _WIN_DLL_DIR_HANDLES.append(add_dll_dir(resolved))
                added = True
            except OSError as exc:
                logger.debug("Could not register DLL directory %s: %s", resolved, exc)
        cur_path = os.environ.get("PATH", "")
        parts = [p for p in cur_path.split(os.pathsep) if p] if cur_path else []
        if resolved not in parts:
            os.environ["PATH"] = os.pathsep.join([resolved, *parts])
            added = True
        if added:
            _PRELOADED_GPU_LIB_DIRS.add(resolved)
        return added

    rtld_global = getattr(os, "RTLD_GLOBAL", 256)
    loaded_any = False
    for pfx in _ROCM_PRELOAD_PREFIXES:
        so_path = _pick_soname_file(lib_dir, pfx)
        if so_path is None:
            continue
        try:
            ctypes.CDLL(str(so_path), mode=rtld_global)
            loaded_any = True
        except Exception as exc:
            logger.debug("Could not preload %s: %s", so_path, exc)

    if loaded_any:
        _PRELOADED_GPU_LIB_DIRS.add(resolved)
        cur_ld = os.environ.get("LD_LIBRARY_PATH", "")
        parts = [p for p in cur_ld.split(os.pathsep) if p] if cur_ld else []
        if resolved not in parts:
            os.environ["LD_LIBRARY_PATH"] = os.pathsep.join([resolved, *parts])
    return loaded_any


def reset_rocm_probe_cache() -> None:
    """Force re-probing ROCm provider loadability (e.g. after updating STEM_GPU_LIB_DIR)."""
    global _ROCM_LIB_LOADABLE
    _ROCM_LIB_LOADABLE = None


def set_gpu_lib_dir(path_str: Optional[str]) -> str:
    """Configure optional extra GPU library directory, preload libs, and clear ROCm probe cache."""
    global _CUSTOM_GPU_LIB_DIR
    raw = (path_str or "").strip()
    _CUSTOM_GPU_LIB_DIR = raw
    if raw:
        _preload_gpu_libs(raw)
    reset_rocm_probe_cache()
    release_separator()
    return raw


class _NullIO(io.TextIOBase):
    """Discard stdout/stderr writes (e.g. tqdm bars) so a deleted PTY never raises EIO."""

    def write(self, s: str) -> int:
        return len(s)

    def flush(self) -> None:
        return None

    def isatty(self) -> bool:
        return False


_NULL_IO = _NullIO()


class StemSeparationError(RuntimeError):
    """Raised when stem separation fails unexpectedly."""


class StemSeparationUnavailableError(StemSeparationError):
    """Raised when audio-separator or onnxruntime is not installed."""


def get_available_ort_providers() -> List[str]:
    """Return ONNX Runtime available execution providers, or [] if unavailable."""
    if importlib.util.find_spec("onnxruntime") is None:
        return []
    try:
        import onnxruntime as ort  # type: ignore

        return list(ort.get_available_providers() or [])
    except Exception as exc:
        logger.warning("Could not query onnxruntime providers: %s", exc)
        return []


def _is_rocm_provider_loadable() -> bool:
    """Verify libonnxruntime_providers_rocm.so can actually dlopen (avoids false ROCm detection)."""
    global _ROCM_LIB_LOADABLE
    if _ROCM_LIB_LOADABLE is not None:
        return _ROCM_LIB_LOADABLE
    configured_dir = get_gpu_lib_dir()
    if configured_dir:
        _preload_gpu_libs(configured_dir)
    try:
        import onnxruntime as ort  # type: ignore

        capi_dir = Path(ort.__file__).resolve().parent / "capi"
        so_path = capi_dir / "libonnxruntime_providers_rocm.so"
        if not so_path.is_file():
            _ROCM_LIB_LOADABLE = False
            return False
        ctypes.CDLL(str(so_path), mode=getattr(os, "RTLD_NOW", 2))
        _ROCM_LIB_LOADABLE = True
    except Exception as exc:
        logger.debug("ROCm ONNX provider library not loadable (%s); treating as CPU-only.", exc)
        _ROCM_LIB_LOADABLE = False
    return _ROCM_LIB_LOADABLE


def detect_gpu_execution_provider() -> Optional[str]:
    """Return the preferred usable GPU ONNX Execution Provider string, or None if CPU-only."""
    providers = set(get_available_ort_providers())
    for ep, _ in GPU_PROVIDER_LABELS:
        if ep not in providers:
            continue
        if ep == "ROCMExecutionProvider" and not _is_rocm_provider_loadable():
            continue
        return ep
    return None


def detect_gpu_provider() -> Optional[str]:
    """Return short human-readable GPU provider label ('ROCm', 'CUDA', 'MIGraphX', 'DirectML'), or None."""
    ep = detect_gpu_execution_provider()
    if not ep:
        return None
    return dict(GPU_PROVIDER_LABELS).get(ep)


def is_stem_separator_available() -> bool:
    """True when both audio-separator and onnxruntime can be imported."""
    return (
        importlib.util.find_spec("audio_separator") is not None
        and importlib.util.find_spec("onnxruntime") is not None
    )


def default_stem_device() -> Literal["gpu", "cpu"]:
    """Default to 'gpu' when a GPU ONNX Execution Provider is detected, else 'cpu'."""
    return "gpu" if detect_gpu_execution_provider() is not None else "cpu"


def resolve_active_stem_device(preferred: Optional[str]) -> Literal["gpu", "cpu"]:
    """Resolve effective compute device: 'gpu' only when requested AND a GPU provider exists."""
    want = (preferred or "").strip().lower()
    if want == "cpu":
        return "cpu"
    if want == "gpu":
        return "gpu" if detect_gpu_execution_provider() is not None else "cpu"
    return default_stem_device()


def get_active_stem_device(fallback: str = "cpu") -> str:
    """Return the last verified ORT execution device ('gpu' or 'cpu'), if a model was initialized."""
    return _ACTIVE_ACTUAL_DEVICE or fallback


def release_separator() -> None:
    """Unload any held audio-separator session and reclaim host/runtime references cleanly."""
    global _ACTIVE_SEPARATOR, _ACTIVE_PROVIDER, _ACTIVE_ACTUAL_DEVICE
    with _INFERENCE_LOCK:
        with _SEPARATOR_LOCK:
            sep = _ACTIVE_SEPARATOR
            _ACTIVE_SEPARATOR = None
            _ACTIVE_PROVIDER = None
            _ACTIVE_ACTUAL_DEVICE = None
        if sep is not None:
            try:
                if hasattr(sep, "model_instance"):
                    sep.model_instance = None
            except Exception:
                pass
            del sep
        gc.collect()


def write_wav_float32(path: Path, samples: np.ndarray, sr: int = STEM_SAMPLE_RATE) -> Path:
    """Write a standard IEEE 32-bit float RIFF WAV (mono or stereo) without external deps."""
    arr = np.asarray(samples, dtype=np.float32)
    if arr.ndim == 1:
        arr = arr[:, None]
    if arr.ndim != 2 or arr.shape[1] not in (1, 2):
        raise ValueError(f"Expected (N,), (N, 1), or (N, 2) samples, got shape {arr.shape}")
    arr = np.nan_to_num(arr, nan=0.0, posinf=1.0, neginf=-1.0)
    n_frames, n_ch = arr.shape
    byte_rate = sr * n_ch * 4
    block_align = n_ch * 4
    raw = np.ascontiguousarray(arr, dtype="<f4").tobytes()
    data_size = len(raw)
    # RIFF + WAVE + fmt (18 bytes w/ cbSize=0 for IEEE float) + fact (12 bytes) + data
    riff_size = 4 + (8 + 18) + (8 + 4) + (8 + data_size)
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix(path.suffix + ".tmp")
    with open(tmp, "wb") as f:
        f.write(b"RIFF")
        f.write(struct.pack("<I", riff_size))
        f.write(b"WAVE")
        f.write(b"fmt ")
        f.write(struct.pack("<IHHIIHHH", 18, 3, n_ch, sr, byte_rate, block_align, 32, 0))
        f.write(b"fact")
        f.write(struct.pack("<II", 4, n_frames))
        f.write(b"data")
        f.write(struct.pack("<I", data_size))
        f.write(raw)
    tmp.replace(path)
    return path


def read_wav_float32_any(path: Path) -> Tuple[np.ndarray, int]:
    """Read PCM (8/16/24/32-bit) or IEEE float32 WAV into shape (N, C) float32 + sample rate."""
    data = path.read_bytes()
    if len(data) < 44 or data[:4] != b"RIFF" or data[8:12] != b"WAVE":
        raise ValueError(f"Unsupported or corrupt WAV file: {path}")

    pos = 12
    audio_format = 1
    n_ch = 0
    sr = 0
    bits = 0
    pcm_bytes = b""

    while pos + 8 <= len(data):
        chunk_id = data[pos : pos + 4]
        chunk_size = struct.unpack_from("<I", data, pos + 4)[0]
        payload_start = pos + 8
        payload_end = min(len(data), payload_start + chunk_size)
        if chunk_id == b"fmt " and chunk_size >= 16:
            audio_format, n_ch, sr, _, _, bits = struct.unpack_from("<HHIIHH", data, payload_start)
            if audio_format == 0xFFFE and chunk_size >= 40:
                subformat_tag = struct.unpack_from("<H", data, payload_start + 24)[0]
                audio_format = subformat_tag
        elif chunk_id == b"data":
            pcm_bytes = data[payload_start:payload_end]
        pos = payload_start + chunk_size + (chunk_size & 1)

    if n_ch <= 0 or sr <= 0 or bits <= 0 or not pcm_bytes:
        return np.zeros((0, 2), dtype=np.float32), sr or STEM_SAMPLE_RATE

    sw = bits // 8
    frame_size = n_ch * sw
    pcm_bytes = pcm_bytes[: (len(pcm_bytes) // frame_size) * frame_size]
    if not pcm_bytes:
        return np.zeros((0, n_ch), dtype=np.float32), sr

    if audio_format == 3 and bits == 32:
        samples = np.frombuffer(pcm_bytes, dtype="<f4").astype(np.float32, copy=False)
    elif audio_format == 3 and bits == 64:
        samples = np.frombuffer(pcm_bytes, dtype="<f8").astype(np.float32)
    elif audio_format == 1 and bits == 16:
        samples = np.frombuffer(pcm_bytes, dtype="<i2").astype(np.float32) / 32768.0
    elif audio_format == 1 and bits == 24:
        arr = np.frombuffer(pcm_bytes, dtype=np.uint8).reshape(-1, 3)
        vals = (
            arr[:, 0].astype(np.int32)
            | (arr[:, 1].astype(np.int32) << 8)
            | (arr[:, 2].astype(np.int32) << 16)
        )
        vals = np.where(vals >= 0x800000, vals - 0x1000000, vals)
        samples = vals.astype(np.float32) / 8388608.0
    elif audio_format == 1 and bits == 32:
        samples = np.frombuffer(pcm_bytes, dtype="<i4").astype(np.float32) / 2147483648.0
    elif audio_format == 1 and bits == 8:
        samples = np.frombuffer(pcm_bytes, dtype=np.uint8).astype(np.float32) / 128.0 - 1.0
    else:
        # Last resort via stdlib wave module
        with wave.open(str(path), "rb") as wf:
            n_ch = wf.getnchannels()
            sr = wf.getframerate()
            raw = wf.readframes(wf.getnframes())
            samples = np.frombuffer(raw, dtype="<i2").astype(np.float32) / 32768.0

    arr = samples.reshape(-1, n_ch)
    return arr.astype(np.float32, copy=False), int(sr)


def _resample_stereo(stereo: np.ndarray, src_sr: int, dst_sr: int) -> np.ndarray:
    """Band-limited polyphase resampler (ratio reduced via math.gcd) returning (N, 2) float32."""
    if stereo.ndim == 1:
        stereo = np.stack([stereo, stereo], axis=1)
    elif stereo.shape[1] == 1:
        stereo = np.repeat(stereo, 2, axis=1)
    elif stereo.shape[1] > 2:
        stereo = stereo[:, :2]

    if src_sr == dst_sr or stereo.shape[0] <= 1 or src_sr <= 0:
        return stereo.astype(np.float32, copy=False)

    from scipy.signal import resample_poly

    g = math.gcd(int(src_sr), int(dst_sr))
    up = int(dst_sr) // g
    down = int(src_sr) // g
    return resample_poly(stereo.astype(np.float32, copy=False), up, down, axis=0).astype(np.float32, copy=False)


def _normalize_to_44k_float32_wav(src_path: Path, dst_path: Path) -> None:
    arr, sr = read_wav_float32_any(src_path)
    if arr.size == 0:
        raise StemSeparationError(f"Separated stem is empty: {src_path.name}")
    stereo = _resample_stereo(arr, sr, STEM_SAMPLE_RATE)
    if not np.all(np.isfinite(stereo)):
        raise StemSeparationError(f"Separated stem contains non-finite samples: {src_path.name}")
    write_wav_float32(dst_path, stereo, STEM_SAMPLE_RATE)


def _locate_separated_files(output_files: List[str], out_dir: Path) -> Tuple[Optional[Path], Optional[Path]]:
    vocals_p: Optional[Path] = None
    bg_p: Optional[Path] = None
    candidates: List[Path] = []
    for f in output_files:
        p = Path(f)
        if not p.is_absolute():
            p = out_dir / p
        if p.is_file():
            candidates.append(p)

    for p in candidates:
        low = p.name.lower()
        if any(tok in low for tok in ("instrumental", "no_vocal", "no vocal", "accompaniment", "music", "background")):
            bg_p = p
        elif "vocal" in low:
            vocals_p = p
    return vocals_p, bg_p


def _build_separator_instance(output_dir: Path, providers: List[str]) -> Any:
    """Create an audio_separator Separator instance with normalization_threshold=1.0."""
    from audio_separator.separator import Separator  # type: ignore

    sig = inspect.signature(Separator.__init__)
    params = sig.parameters
    model_dir = get_stem_model_dir()
    model_dir.mkdir(parents=True, exist_ok=True)
    kwargs: Dict[str, Any] = {
        "model_file_dir": str(model_dir),
        "output_dir": str(output_dir),
        "output_format": "WAV",
    }
    if "normalization_threshold" in params:
        kwargs["normalization_threshold"] = 1.0
    if "amplification_threshold" in params:
        kwargs["amplification_threshold"] = 0.0
    if "sample_rate" in params:
        kwargs["sample_rate"] = STEM_SAMPLE_RATE
    if "use_autocast" in params:
        kwargs["use_autocast"] = False
    if "onnx_execution_provider" in params:
        kwargs["onnx_execution_provider"] = providers[0] if len(providers) == 1 else providers
    elif "onnxruntime_providers" in params:
        kwargs["onnxruntime_providers"] = providers

    sep = Separator(**kwargs)
    # Explicitly override ORT provider list (audio-separator 0.49.2 omits a ROCm branch in setup_torch_device)
    if hasattr(sep, "onnx_execution_provider"):
        try:
            sep.onnx_execution_provider = providers
        except Exception:
            pass
    sep.load_model(model_filename=STEM_MODEL_FILENAME)
    return sep


def _detect_separator_actual_device(sep: Any, fallback_provider: str) -> str:
    """Inspect active ONNX Runtime session providers so UI/DB reflect real GPU vs CPU execution."""
    gpu_names = {ep for ep, _ in GPU_PROVIDER_LABELS}
    try:
        mi = getattr(sep, "model_instance", None)
        for attr in ("onnx_session", "model_run", "session", "ort_session"):
            sess = getattr(mi, attr, None)
            if sess is not None and hasattr(sess, "get_providers"):
                active = list(sess.get_providers() or [])
                return "gpu" if any(p in gpu_names for p in active) else "cpu"
    except Exception:
        pass
    return "gpu" if fallback_provider in gpu_names else "cpu"


def _run_separation_once(
    orig_wav_path: Path,
    stems_dir: Path,
    vocals_dst: Path,
    bg_dst: Path,
    providers: List[str],
) -> Tuple[Path, Path]:
    global _ACTIVE_SEPARATOR, _ACTIVE_PROVIDER, _ACTIVE_ACTUAL_DEVICE
    if not is_stem_separator_available():
        raise StemSeparationUnavailableError(
            "Local AI stem separation requires 'audio-separator' and 'onnxruntime' "
            "installed in the server Python environment."
        )

    tmp_dir = Path(tempfile.mkdtemp(prefix="_tmp_sep_", dir=str(stems_dir)))
    try:
        provider_key = providers[0]
        if _ACTIVE_SEPARATOR is None or _ACTIVE_PROVIDER != provider_key:
            release_separator()
            with contextlib.redirect_stdout(_NULL_IO), contextlib.redirect_stderr(_NULL_IO):
                sep = _build_separator_instance(tmp_dir, providers)
            with _SEPARATOR_LOCK:
                _ACTIVE_SEPARATOR = sep
                _ACTIVE_PROVIDER = provider_key
                _ACTIVE_ACTUAL_DEVICE = _detect_separator_actual_device(sep, provider_key)
        else:
            sep = _ACTIVE_SEPARATOR
            if hasattr(sep, "output_dir"):
                sep.output_dir = str(tmp_dir)

        logger.info(
            "Running stem separation (%s) on %s with providers=%s (active=%s)",
            STEM_MODEL_FILENAME,
            orig_wav_path.name,
            providers,
            _ACTIVE_ACTUAL_DEVICE,
        )
        # Guard against tqdm / print / StreamHandler writing to a closed/deleted PTY (Errno 5 EIO).
        with contextlib.redirect_stdout(_NULL_IO), contextlib.redirect_stderr(_NULL_IO):
            raw_outputs = sep.separate(str(orig_wav_path))
        if not raw_outputs:
            raise StemSeparationError("audio-separator returned no output files.")

        vocals_src, bg_src = _locate_separated_files(list(raw_outputs), tmp_dir)
        if vocals_src is None or bg_src is None:
            raise StemSeparationError(
                f"Could not locate both vocals and background stems in outputs: {raw_outputs}"
            )

        _normalize_to_44k_float32_wav(vocals_src, vocals_dst)
        _normalize_to_44k_float32_wav(bg_src, bg_dst)
        return vocals_dst, bg_dst
    finally:
        shutil.rmtree(tmp_dir, ignore_errors=True)


def separate_voice_and_bed(
    orig_wav_path: Path,
    stems_dir: Path,
    device: str = "gpu",
) -> Tuple[Path, Path]:
    """
    Separate original audio into cached 44.1 kHz float32 vocals.wav and background.wav.

    - Returns immediately if both cached stems already exist (never re-runs inference).
    - Serializes inference with `_INFERENCE_LOCK` so concurrent requests never corrupt
      shared `_ACTIVE_SEPARATOR` state or temp dirs, and keeps the model warm for reuse.
    - Respects device='gpu' (uses detected GPU ONNX Execution Provider; falls back safely
      to CPUExecutionProvider on init/runtime error) and device='cpu' (forces CPU, 0 VRAM).
    """
    orig_wav = Path(orig_wav_path)
    out_dir = Path(stems_dir)
    vocals_path = out_dir / "vocals.wav"
    background_path = out_dir / "background.wav"

    def _has_cached() -> bool:
        return (
            vocals_path.is_file()
            and background_path.is_file()
            and vocals_path.stat().st_size > 44
            and background_path.stat().st_size > 44
        )

    if _has_cached():
        logger.debug("Using cached AI stems in %s", out_dir)
        return vocals_path, background_path

    if not orig_wav.is_file():
        raise FileNotFoundError(f"Original audio WAV not found: {orig_wav}")

    with _INFERENCE_LOCK:
        if _has_cached():
            return vocals_path, background_path

        out_dir.mkdir(parents=True, exist_ok=True)
        want_gpu = (device or "cpu").strip().lower() == "gpu"
        gpu_ep = detect_gpu_execution_provider() if want_gpu else None

        try:
            if want_gpu and gpu_ep:
                try:
                    return _run_separation_once(
                        orig_wav,
                        out_dir,
                        vocals_path,
                        background_path,
                        [gpu_ep, "CPUExecutionProvider"],
                    )
                except StemSeparationUnavailableError:
                    raise
                except Exception as exc:
                    logger.warning(
                        "GPU stem separation (%s) failed (%s); falling back to CPUExecutionProvider.",
                        gpu_ep,
                        exc,
                    )
                    release_separator()

            if want_gpu and not gpu_ep:
                logger.info("GPU requested for stem separation, but no GPU ONNX provider is available; using CPU.")

            return _run_separation_once(
                orig_wav,
                out_dir,
                vocals_path,
                background_path,
                ["CPUExecutionProvider"],
            )
        finally:
            # Safe under _INFERENCE_LOCK: never unloads mid-inference on another thread
            release_separator()
