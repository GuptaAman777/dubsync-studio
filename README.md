# DubSync Studio

**Dub creator videos into 11 Indian languages without making them sound robotic.**

**Live Demo (Hosted Live Key · Isolated Private Sessions):** https://dubsync-studio-production.up.railway.app

## Demo Videos (3-Step Walkthrough · English)

**1280×720 · 60 fps H.264/AAC · English narration with `bulbul:v4-pro` (`aparna_en_companion`, `en-IN`)**

| Step | Preview | Video |
| --- | --- | --- |
| **1 · Upload your clip** | [![Step 1 — Upload your clip](backend/static/demos/step1_poster.jpg)](docs/demo/step1-upload-en.mp4) | [▶️ Watch / Download `step1-upload-en.mp4` (19.5s, 3.0 MB)](docs/demo/step1-upload-en.mp4) |
| **2 · Fix just 1 line** | [![Step 2 — Fix just 1 line](backend/static/demos/step2_poster.jpg)](docs/demo/step2-fix-line-en.mp4) | [▶️ Watch / Download `step2-fix-line-en.mp4` (19.5s, 3.4 MB)](docs/demo/step2-fix-line-en.mp4) |
| **3 · Compare & export** | [![Step 3 — Compare & export](backend/static/demos/step3_poster.jpg)](docs/demo/step3-compare-export-en.mp4) | [▶️ Watch / Download `step3-compare-export-en.mp4` (19.5s, 3.1 MB)](docs/demo/step3-compare-export-en.mp4) |

- Pre-configured server-side `SARVAM_API_KEY` (never exposed to the browser) with a `100`-call session cap, **`Max 50 MB · Max 120s`**, optional BYOK override, and automatic session wipe on close.
- **1-click `Try Sample Video`** bundled right on the home screen (`Andrew Bond — Sample Test Reel`, `73.7s`, `13.5 MB`) — test immediately without uploading anything, or switch to **`DRY RUN`** in Settings for `0` credits.

---

## Sarvam Products Used (6 Products)

Every product below is wired directly into the codebase (verified against `backend/adapters/`):

| # | Sarvam Product | Model / Endpoint | Role in DubSync Studio |
| --- | --- | --- | --- |
| 1 | **Saaras** | `saaras:v4` / `saaras:v3` · `POST /speech-to-text` | Speech-to-text with word-level timestamps; auto-splits audio over `28s` on silence boundaries. |
| 2 | **Mayura / Sarvam Translate** | `mayura:v1` / `sarvam-translate:v1` · `POST /translate` | Fast style-mapped translation draft (`11` languages on Mayura; auto-switches to `sarvam-translate:v1` for all `23` Indian source/target languages). |
| 3 | **Sarvam Prism** | `sarvam-prism` · `POST /v2/systemone` | Calibrated emotion & sound-cue classification (with zero-credit `local_dsp` acoustic fallback option). |
| 4 | **Sarvam 105B** | `sarvam-105b` · `POST /v2/chat/completions` | Duration-aware cultural localization, inline tag direction, JSON repair & retry/fallback. |
| 5 | **Bulbul** | `bulbul:v4-pro`, `bulbul:v4-flash`, `bulbul:v3` · `POST /text-to-speech` & `/text-to-speech/stream` | Expressive TTS with 12 English emotion/sound tags on `v4-pro`, A/B compare vs `v4-flash`, and classic `v3` voices (`11` target languages). |
| 6 | **Content Studio** | `POST /dubbing/jobs`, `/start`, `/live-status`, `/export-status` | Opt-in 6th-product dubbing benchmark (`23` source / `12` target languages incl. `as-IN`, Audio Only vs Video modes, cost estimate, and Sync Status). |

> **Not used in this repo:** `Token Factory`, `Voice Agents`, `Dictate`, `Document AI`, and `Cowork`.

---

## The Problem

Normal AI dubbing tools have three big issues for Indian creators, podcasters, and educators:

1. **Flat, robotic delivery** — words get translated, but the energy, pace, and emotion disappear.
2. **All-or-nothing re-dubbing** — fixing one awkward line means regenerating the whole video and burning credits.
3. **Timing drift & harsh mic mismatch** — regional lines run longer than English, overlap adjacent lines, or sound pasted over the original room tone.

---

## The Solution (What DubSync Studio Does)

- **Keeps your vibe & timing** — analyzes vocal energy/pace/emotion with `sarvam-prism` (or zero-credit `local_dsp`), drafts with `mayura:v1` / `sarvam-translate:v1`, and rewrites a spoken, slot-fitting script with `sarvam-105b`.
- **Expressive speech tags** — uses **`bulbul:v4-pro`** emotion & sound tags (`<happy>`, `<sad>`, `<confused>`, `[LAUGH]`, `[SIGH]`, etc.), with **A/B Compare** against `bulbul:v4-flash` and classic **`bulbul:v3`** voice support.
- **Edit & re-dub just 1 line** — tweak the script, emotion/sound tag, **Pace**, **Pitch**, or **Loudness** and click **Re-Dub Line**. Only that single segment regenerates; everything else stays cached.
- **Live Tone & Mix (0 credits)** — adjust **Mic & Room Tone Match (3-pass FIR EQ)**, **Original Bed Ducking**, **Cut Ghost Voice**, and **Dynamic Ducking** right below the video player with instant audio-only remix (`skip_video_mux: true`).
- **Collision-free elastic mastering & lossless export** — reclaims dead air, prevents overlapping lines (`0 OVERLAPS`), matches loudness/peak, trims clips, and exports lossless **`-c:v copy` `.mp4`**, stem **`.wav`**, and localized or bilingual **`.srt`**.
- **Built-in QA (`Beta X-Ray`)** — tracks TTFA, P95 latency, RTF, timing fit, clipping/cutoffs, credit ledger, sanitized repro cURL (`$SARVAM_API_KEY`), and 1-click `FEEDBACK.md` export.

---

## How It Works (Step by Step)

```text
1. Upload a video (.mp4 / .mov / .mkv / .webm, up to 50 MB / 120s)
   or click "Try Sample Video (74s · 13.5 MB)"
      ↓  (XHR upload progress bar with live speed & ETA)
2. FFmpeg extracts audio locally (0 credits)
      ↓
3. Saaras (saaras:v4 / v3) transcribes with word-level timestamps
   (auto-chunks audio > 28s on silence gaps)
      ↓
4. Mayura / Sarvam Translate generates style-mapped translation draft
      ↓
5. Sarvam Prism (or local_dsp) scores emotion & vocal energy per segment
      ↓
6. Sarvam 105B localizes for duration & places expressive inline tags
      ↓
7. Bulbul (v4-pro / v4-flash / v3) synthesizes each line with per-line caching
      ↓
8. Tune live in Tone & Mix (FIR EQ mic match + ducking, 0 credits)
   → Re-dub 1 line → A/B compare → Export lossless .mp4 / .wav / .srt
   (Optional: benchmark against Sarvam Content Studio in-app)
```

---

## What's New in v2 (Checkpoint 2)

- **6-product Sarvam integration** (`Saaras`, `Mayura / Sarvam Translate`, `Sarvam Prism`, `Sarvam 105B`, `Bulbul v4-pro/v4-flash/v3`, and opt-in `Content Studio`).
- **Live Tone & Mix panel** right below the video player with debounced audio-only remix (`0` credits), `Off / 35% / 65% / 90%` FIR EQ mic-match presets, `Cut Ghost Voice`, and `Dynamic Ducking`.
- **Audio mastering engine**: collision-free elastic scheduler (`0 OVERLAPS`), 3-pass FIR EQ mic matching, dead-air reclamation, per-segment **Loudness** control, and **Trim Clip**.
- **Upload UX & bundled sample reel**: XHR upload progress bar with EMA speed (`KB/s` / `MB/s`) & ETA, plus 1-click **Try Sample Video** and **Download**.
- **24/24 UI locales at 100% key parity (`283/283` keys each)** in `frontend/src/i18n/` (`en`, `hi`, `hinglish`, `bn`, `ta`, `te`, `gu`, `kn`, `ml`, `mr`, `pa`, `or`, `as`, `ur`, `ne`, `ks`, `kok`, `mai`, `doi`, `brx`, `mni`, `sa`, `sat`, `sd`), with RTL support (`ur`, `ks`, `sd`), localized Checkpoint cards/modal chrome, `Open tab →`, `Try Sample Video`, and Globe icon inside the language selector.
- **Full language routing fixes**: auto-routes all `23` non-Mayura source languages detected by `saaras:v4` to `sarvam-translate:v1`, passes full language names (`ALL_INDIC_LANGUAGES`) to `sarvam-105b`, and exposes `23` source / `12` target languages on Content Studio (`od-IN` → `or-IN`) while keeping Bulbul strictly at `11`.
- **UI & playback fixes**: fixed Content Studio video self-pause bug (`csPauseSignal`), aligned Checkpoint progress bars (`0px` offset), removed the sidebar-to-footer gap, and matched the footer background (`#131438`) to the theme.
- **Hosted security & session isolation**:
  - Server-side hosted key mode (`PUBLIC_DEMO_SHARED_KEY=true`) without exposing keys to the browser.
  - Per-session Fernet-encrypted BYOK override tied to signed `HttpOnly` session cookies.
  - Automatic session-end wipe (`POST /api/session/end` beacon + heartbeat grace window) leaving the server key intact.
  - Password-gated admin API call cap **Unlock / Lock** (`ADMIN_CAP_PASSWORD`, constant-time SHA-256 verification, rate limited).
- **Resilient LLM parsing**: `_repair_llm_json` + retry/fallback in `sarvam_llm.py`, `[current_step]` error context in `job_runner.py`.
- **Test coverage**: `37/37` backend `pytest` tests passing + clean `tsc && vite build`.

---

## Screenshots

Captured from the live Railway deployment in `DRY RUN` mode (`0` live credits) using the bundled sample reel.

### Home, Upload & Sample Video (`CHECKPOINT 2`)
![Home Landing](docs/screenshots/01-home-landing.png)

### Studio Workspace (Player, Dub Settings & Expanded Segment Editor)
![Studio Workspace](docs/screenshots/02-studio-workspace.png)

### Live Tone & Mix (FIR EQ Mic Match, Ducking & Content Studio Benchmark)
![Live Tone & Mix](docs/screenshots/06-live-tone-mix.png)

### Lossless Export Studio (`0 OVERLAPS`, Acoustic Match, `.MP4` / `.WAV` / `.SRT`)
![Export Studio Modal](docs/screenshots/03-export-modal.png)

### Beta X-Ray Telemetry & Sanitized Repro Drawer
![Beta X-Ray Drawer](docs/screenshots/04-beta-xray-drawer.png)

### Studio Settings (Hosted Key, Credit Guard, Admin Unlock & Pipeline Models)
![Studio Settings Modal](docs/screenshots/05-studio-settings-modal.png)

---

## Tech Stack

| Layer | Tool / Model | Purpose |
| --- | --- | --- |
| Audio & video engine | `FFmpeg` / `ffprobe` + NumPy/SciPy DSP | Audio extraction, silence chunking, 3-pass FIR EQ mic match, dynamic ducking, lossless `-c:v copy` mux |
| STT | `saaras:v4` / `saaras:v3` | Word-level transcription with silence-aware chunking |
| Translation | `mayura:v1` / `sarvam-translate:v1` | Style-mapped regional translation draft |
| Emotion scoring | `sarvam-prism` / `local_dsp` | Calibrated emotion & sound-cue scoring (or local zero-credit fallback) |
| Script localization | `sarvam-105b` | Duration-aware spoken adaptation & tag direction |
| Expressive TTS | `bulbul:v4-pro` / `bulbul:v4-flash` / `bulbul:v3` | Tagged expressive dubbing, A/B baseline, and classic v3 voices |
| Benchmark dubbing | `Sarvam Content Studio` | Opt-in `/dubbing/jobs` end-to-end comparison |
| Backend | FastAPI + SQLite + Fernet | Per-session isolation, SHA-256 cache, hard `MAX_LIVE_API_CALLS` guard, auto session wipe |
| Frontend | React + Vite + Tailwind + TypeScript | 24 locales, browser-style project tabs, live audio remix; design language credited to [Sarvam Year-End Hackathon](https://www.sarvam.ai/year-end-hackathon#tracks) |

Technical docs:
- [`docs/bulbul_v4_pro.md`](docs/bulbul_v4_pro.md) — Captured Sarvam preview docs for `bulbul:v4-pro`.
- [`docs/SCHEMA_NOTES.md`](docs/SCHEMA_NOTES.md) — Endpoints, headers, model strings, tags, language codes, and speaker catalog.

---

## Run Locally (`0` Credits in `DRY_RUN=true`)

Prerequisites: `ffmpeg`, `ffprobe`, Python 3.11+, and Node 18+.

### 1. Backend (FastAPI)
```bash
python3 -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt
# Default DRY_RUN=true runs the full pipeline with 0 Sarvam credits
uvicorn backend.main:app --reload --port 8000
```

### 2. Frontend (React + Vite)
```bash
cd frontend
npm install
npm run dev
```

Open `http://localhost:5173`. Manage your API key, mode (`DRY RUN` / `LIVE`), call cap, and active Sarvam models inside the **Settings** gear icon (stored encrypted in your session or locally in `.env`, never returned to the browser).

### 3. Verify
```bash
.venv/bin/pytest -v backend/tests/
cd frontend && npm run build
```

### Moving to Live Mode
1. Open **Settings** (or set `SARVAM_API_KEY`, `DRY_RUN=false`, and `MAX_LIVE_API_CALLS=25` in `.env`).
2. Start with a short clip or the bundled sample video, watching the live call counter in the top bar.
3. Optional hosted env vars: `PUBLIC_DEMO_MODE=true`, `PUBLIC_DEMO_SHARED_KEY=true`, `MAX_VIDEO_DURATION_SEC=120`, `SESSION_END_GRACE_SEC=30`, `ADMIN_CAP_PASSWORD`.

---

## Future Idea: Live Stream / YouTube Translation

[`backend/core/segment_pipeline.py`](backend/core/segment_pipeline.py) exposes `SegmentPipeline.process_audio_chunk(...)` as a stateless async function decoupled from file uploads so a browser extension or WebSocket stream can reuse the same dubbing engine later.
