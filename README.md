# DubSync Studio

Prosody-preserving AI Video Dubbing Studio powered by the 3-product Sarvam stack:
- **Saaras (`saaras:v4`)** — timestamped speech-to-text with silence-boundary chunking (>28s)
- **Sarvam-105B (`sarvam-105b`)** — batched duration-aware cultural localization & emotion direction
- **Bulbul v4 Pro (`bulbul:v4-pro`)** — expressive tag-directed dubbing (with on-demand A/B baseline comparison against `bulbul:v4-flash`)

Built with **zero-credit local Python DSP prosody extraction & audio QA**, **SHA-256 SQLite + disk caching**, and a **`DRY_RUN=true` mock mode** to protect Indus credits.

## Screenshots

### Studio Workspace (Persistent Video Tabs + Accordion Timeline)
![Studio Workspace](docs/screenshots/02-studio-tabs-accordion.png)

### Home & Upload Workflow
![Home Landing](docs/screenshots/01-home-landing.png)

### Dub Settings & Custom PixelSelect Dropdowns
![Dub Settings](docs/screenshots/03-dub-config-pixelselect.png)

### Beta X-Ray Telemetry Drawer
![Beta X-Ray Drawer](docs/screenshots/04-beta-xray-drawer.png)

### Studio Settings Modal (`.env` Key & Credit Guard)
![Studio Settings Modal](docs/screenshots/05-studio-settings-modal.png)

## Verified Schema Docs
- `docs/bulbul_v4_pro.md` — Captured verbatim from the Sarvam Fern preview documentation.
- `docs/SCHEMA_NOTES.md` — Exact endpoints, headers, model strings, 12 allowed expressive tags, 11 BCP-47 codes, Pro speaker catalog, and ignored parameters.

## Quick Start (DRY_RUN=true — 0 Credits)

### 1. Backend (FastAPI)
```bash
cp .env.example .env
.venv/bin/uvicorn backend.main:app --reload --port 8000
```

### 2. Frontend (React + Vite)
```bash
cd frontend
npm run dev
```
Open `http://localhost:5173`.

### 3. Run All Tests (Gate 1 + Gate 2)
```bash
.venv/bin/pytest -v backend/tests/
```

## Future YouTube Live Translation Readiness
`backend/core/segment_pipeline.py` exposes `SegmentPipeline.process_audio_chunk(...)` as a stateless async service decoupled from file uploads so a WebSocket stream / browser extension can plug directly into the exact same engine.

## Moving to Phase 4 (Live Calibration)
1. Copy `.env.example` to `.env`.
2. Set `SARVAM_API_KEY=<your_key>`, `DRY_RUN=false`, and `MAX_LIVE_API_CALLS=25`.
3. Restart Uvicorn and test with a short 15–20s video clip.
