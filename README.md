# DubSync Studio

**Dub your videos into 11 Indian languages without making them sound robotic.**

**Live Demo (Safe Demo Mode — 0 credits used):** https://dubsync-studio-production.up.railway.app

---

## The Problem

If you're an Indian creator, podcaster, or teacher who wants to reach Hindi, Tamil, Telugu, Bengali, or other regional audiences, normal AI dubbing tools have three big issues:

1. **Flat, robotic voice** — they translate the words properly, but kill the energy, speed, and emotion of how you actually spoke.
2. **All-or-nothing re-dubbing** — if even one sentence sounds wrong or awkward, you have to re-run the entire video and waste time and API credits.
3. **Bad timing** — translated Hindi/regional lines are often longer than English, so the dubbed voice drifts out of sync with the video.

---

## The Solution (What DubSync Studio Does)

DubSync Studio turns dubbing into a simple, editable studio workflow:

- **Keeps your vibe & timing** — before translating, it listens to the original audio locally (using Python audio analysis, 0 credits) to catch loud/quiet, fast/slow, and energetic parts of each line, then writes a shorter, natural spoken script that actually fits the video slot.
- **Adds real expression** — uses Sarvam's **`bulbul:v4-pro`** emotion and sound tags (`<happy>`, `<sad>`, `<confused>`, `[LAUGH]`, `[SIGH]`, etc.) so the dub sounds natural instead of monotone.
- **Edit & re-dub just 1 line** — didn't like line #7? Change the text, emotion tag, pace, or pitch and click **Re-Dub Line**. Only that one line gets regenerated. Everything else stays cached.
- **Compare side-by-side** — switch the player between **Original**, **Dubbed**, and **Side-by-Side** audio, or click **A/B Baseline** on any line to compare `bulbul:v4-pro` against `bulbul:v4-flash`.
- **Clean lossless export** — adjust how much original background audio stays underneath (ducking %), and download `.mp4` (no video re-encoding), `.wav`, and `.srt` subtitles.
- **Built-in beta QA (`Beta X-Ray`)** — tracks latency, clipping, cutoff, timing overflow, and exports a sanitized `FEEDBACK.md` bug report (never leaks your API key).

---

## How It Works (Step by Step)

```text
1. Upload a video (.mp4 / .mov / .mkv / .webm)
      ↓
2. FFmpeg extracts audio locally (0 credits)
      ↓
3. saaras:v4 (STT) transcribes with word-level timestamps
   (auto-splits videos longer than 28s on silence gaps)
      ↓
4. Local Python DSP checks volume, speed & pitch per line (0 credits)
      ↓
5. sarvam-105b writes a natural, duration-aware script + picks emotion tags
      ↓
6. bulbul:v4-pro generates expressive dubbed audio for each line
      ↓
7. Edit any single line → compare with bulbul:v4-flash → export .mp4 / .wav / .srt
```

---

## What's Working Now (Checkpoint 1) & What's Next

**Working right now:**
- Full end-to-end pipeline verified both in `DRY_RUN=true` mode and on a real 61-second clip with live Sarvam API credits (`24/25` capped test run).
- Persistent per-video tabs (`Home` + saved videos library), collapsible timeline rows, single-audio Play/Pause preview (no overlapping audio), custom searchable voice picker, and in-app **Studio Settings** modal for managing `.env` safely.
- Hosted live on Railway in locked **`PUBLIC_DEMO_MODE=true`** (`DRY_RUN=true`, read-only settings).

**Still to improve next:**
- Keeping voice, energy, and pacing **consistent across longer videos**.
- Tightening script length automatically (in our first 61s live test, `7/16` Hindi lines needed extra speed-up to fit the English timing).
- Building a **better custom emotion-judging algorithm** instead of relying only on simple audio heuristics.

---

## Demo Videos

### How to Use DubSync Studio (43s Walkthrough)
> [▶️ Watch / Download `dubsync-how-to-use.mp4` (1280×720 H.264, 1.4 MB)](https://github.com/GuptaAman777/dubsync-studio/releases/download/checkpoint-1/dubsync-how-to-use.mp4) · [GitHub Release (`checkpoint-1`)](https://github.com/GuptaAman777/dubsync-studio/releases/tag/checkpoint-1)
>
> Quick step-by-step tour of uploading videos, browser-style tabs, searchable Pro voice picker, pure Dubbed vs. Side-by-Side L/R mixer, 1-line re-dub, lossless Export, Beta X-Ray QA, and encrypted BYOK Settings.

[![Watch How to Use DubSync Studio](docs/screenshots/01-home-landing.png)](https://github.com/GuptaAman777/dubsync-studio/releases/download/checkpoint-1/dubsync-how-to-use.mp4)

### Sample Dubbed Output (59s Hindi Dub)
- [▶️ Watch / Download `dubsync-demo-hi.mp4` (720×1280 H.264, ~11 MB)](https://github.com/GuptaAman777/dubsync-studio/releases/download/checkpoint-1/dubsync-demo-hi.mp4) — generated end-to-end locally (`saaras:v4` → local DSP → `sarvam-105b` → `bulbul:v4-pro`). Source clip credit: [Zach's Tech Turf](https://www.youtube.com/watch?v=1Dnwf4qpDkU).

---

## Screenshots

### Home & Upload Workflow
![Home Landing](docs/screenshots/01-home-landing.png)

### Studio Workspace (Side-by-Side Mixer, L/R Stereo Split & Accordion Timeline)
![Studio Workspace](docs/screenshots/02-studio-workspace.png)

### How It Works, Checkpoint 1 Tracker & Sarvam Design Credit
![Checkpoint 1 Tracker and Footer](docs/screenshots/03-checkpoint-tracker-footer.png)

### Beta X-Ray Telemetry Drawer
![Beta X-Ray Drawer](docs/screenshots/04-beta-xray-drawer.png)

### Studio Settings Modal (`.env` Key & Credit Guard)
![Studio Settings Modal](docs/screenshots/05-studio-settings-modal.png)

---

## Tech Stack (Sarvam Models)

| Step | Tool / Model | Why |
| --- | --- | --- |
| Audio extraction & muxing | `FFmpeg` / `ffprobe` | Fast local audio split & lossless `-c:v copy` video export |
| Speech-to-Text | `saaras:v4` | Word-level timestamps, auto-chunked under 28s |
| Localization & direction | `sarvam-105b` | Native-script, duration-aware script + emotion tags (`reasoning_effort: "none"`) |
| Expressive TTS | `bulbul:v4-pro` | 12 English inline emotion/sound tags, explicit Pro speaker catalog |
| A/B Baseline TTS | `bulbul:v4-flash` | Public baseline comparison (tags stripped automatically) |
| Caching & Backend | FastAPI + SQLite | SHA-256 disk/SQLite cache + hard `MAX_LIVE_API_CALLS` budget guard |
| Frontend | React + Vite + Tailwind | UI design language credited to [Sarvam Year-End Hackathon](https://www.sarvam.ai/year-end-hackathon#tracks) |

Extra technical docs:
- [`docs/bulbul_v4_pro.md`](docs/bulbul_v4_pro.md) — Captured Sarvam preview docs for `bulbul:v4-pro`.
- [`docs/SCHEMA_NOTES.md`](docs/SCHEMA_NOTES.md) — Exact endpoints, headers, model strings, 12 allowed tags, 11 BCP-47 language codes, and speaker catalog.

---

## Run Locally (0 Credits in `DRY_RUN=true`)

Make sure `ffmpeg`, `ffprobe`, Python 3.11+, and Node 18+ are installed.

### 1. Backend (FastAPI)
```bash
python3 -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt
# Create .env with DRY_RUN=true (and SARVAM_API_KEY only when ready for live calls)
uvicorn backend.main:app --reload --port 8000
```

### 2. Frontend (React + Vite)
```bash
cd frontend
npm install
npm run dev
```
Open `http://localhost:5173`. You can also add/manage your API key and credit cap later from the **Settings** gear icon inside the app (saved only in local `.env` with `0600` permissions, never returned to the browser).

### 3. Run Tests
```bash
.venv/bin/pytest -v backend/tests/
cd frontend && npm run build
```

### Moving to Live Mode (Paid/Indus Credits)
1. Open **Settings** in the app (or edit `.env`).
2. Add your `SARVAM_API_KEY`, switch `DRY_RUN=false`, and set a safe `MAX_LIVE_API_CALLS` cap (e.g. `25`).
3. Start with a short 15–20s clip first.

---

## Future Idea: Live Stream / YouTube Translation
[`backend/core/segment_pipeline.py`](backend/core/segment_pipeline.py) already exposes `SegmentPipeline.process_audio_chunk(...)` as a stateless async function decoupled from file uploads, so a browser extension or WebSocket stream can reuse the same dubbing engine later.
