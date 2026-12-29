#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$ROOT_DIR"

DEV_MODE=0
REBUILD=0
PORT="${PORT:-8000}"

for arg in "$@"; do
  case "$arg" in
    --dev) DEV_MODE=1 ;;
    --rebuild) REBUILD=1 ;;
    -h|--help)
      echo "Usage: ./start.sh [--dev] [--rebuild]"
      echo "  (default)  Builds frontend (if needed) and serves app at http://localhost:${PORT}"
      echo "  --dev      Runs FastAPI (--reload on :${PORT}) + Vite dev server (:5173)"
      echo "  --rebuild  Forces rebuilding frontend/dist"
      exit 0
      ;;
    *)
      echo "Unknown option: $arg (use --help)" >&2
      exit 1
      ;;
  esac
done

missing=()
for bin in ffmpeg ffprobe python3 node npm; do
  command -v "$bin" >/dev/null 2>&1 || missing+=("$bin")
done

if (( ${#missing[@]} > 0 )); then
  echo "Missing required tools: ${missing[*]}" >&2
  echo "Install them first:" >&2
  echo "  macOS:          brew install ffmpeg python@3.12 node" >&2
  echo "  Ubuntu/Debian:  sudo apt update && sudo apt install -y ffmpeg python3 python3-venv python3-pip nodejs npm" >&2
  echo "  Arch/CachyOS:   sudo pacman -S --needed ffmpeg python nodejs npm" >&2
  exit 1
fi

if [[ -L .venv && ! -e .venv ]]; then
  echo ".venv symlink points to a missing path: $(readlink .venv)" >&2
  echo "Mount/restore that path, or remove .venv and re-run ./start.sh." >&2
  exit 1
fi

if [[ ! -d .venv ]]; then
  echo "Creating Python virtual environment (.venv)..."
  python3 -m venv .venv
fi

VENV_PY="$ROOT_DIR/.venv/bin/python"
REQ_STAMP="$ROOT_DIR/.venv/.req.sha256"
REQ_HASH="$(python3 -c 'import hashlib, pathlib; print(hashlib.sha256(pathlib.Path("requirements.txt").read_bytes()).hexdigest())')"

if [[ ! -f "$REQ_STAMP" ]] || [[ "$(cat "$REQ_STAMP")" != "$REQ_HASH" ]]; then
  echo "Installing backend dependencies from requirements.txt..."
  "$VENV_PY" -m pip install --upgrade pip
  "$VENV_PY" -m pip install -r requirements.txt
  echo "$REQ_HASH" > "$REQ_STAMP"
fi

if [[ ! -d frontend/node_modules ]]; then
  echo "Installing frontend dependencies (npm ci)..."
  (cd frontend && npm ci)
fi

if (( DEV_MODE == 1 )); then
  echo "Starting DubSync Studio (dev mode): http://localhost:5173 (API: http://127.0.0.1:${PORT})"
  cleanup() {
    kill "$BACK_PID" "$FRONT_PID" 2>/dev/null || true
    wait "$BACK_PID" "$FRONT_PID" 2>/dev/null || true
  }
  trap cleanup INT TERM EXIT
  "$VENV_PY" -m uvicorn backend.main:app --reload --port "$PORT" &
  BACK_PID=$!
  (cd frontend && exec ./node_modules/.bin/vite --port 5173) &
  FRONT_PID=$!
  wait "$BACK_PID" "$FRONT_PID"
fi

NEED_BUILD=$REBUILD
if [[ ! -f frontend/dist/index.html ]]; then
  NEED_BUILD=1
elif [[ -n "$(find frontend/src frontend/index.html frontend/package.json -newer frontend/dist/index.html -print -quit 2>/dev/null)" ]]; then
  NEED_BUILD=1
fi

if (( NEED_BUILD == 1 )); then
  echo "Building frontend (frontend/dist)..."
  (cd frontend && npm run build)
fi

echo "Starting DubSync Studio at http://localhost:${PORT}"
exec "$VENV_PY" -m uvicorn backend.main:app --host 127.0.0.1 --port "$PORT"
