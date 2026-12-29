# DubSync Studio

**Dub creator videos into 11 Indian languages without making them sound robotic.**

**Live Demo (Hosted Live Key · Isolated Private Sessions):** https://dubsync-studio-production.up.railway.app · **[Quick Start (Install)](#quick-start)**

> **Cloud (Railway) vs. Local GPU Note:** The live Railway deployment runs on **CPU** without optional ML stem weights (`INSTALL_ML_STEMS=false`) and uses fast **Mid/Side STFT** background handling to keep cloud startup lightweight. **Running locally unlocks 0-credit GPU-accelerated AI Stem Separation** (`UVR-MDX-NET-Inst_HQ_3.onnx` via **AMD ROCm, NVIDIA CUDA, MIGraphX, or DirectML**, with automatic CPU fallback) plus unlimited upload size and video duration.

## Demo Videos (3-Step Walkthrough · English)

**1920×1080 · 60 fps H.264/AAC · English narration with `bulbul:v4-pro` (`aparna_en_companion`, `en-IN`)**
*(Inside the live app, the built-in demo player also streams synced walkthrough narration across **12 languages**.)*

| Step | Video |
| --- | --- |
| **1 · Upload your clip** | [▶️ Watch / Download `step1-upload-en.mp4` (19.5s, 2.5 MB)](docs/demo/step1-upload-en.mp4) |
| **2 · Fix just 1 line** | [▶️ Watch / Download `step2-fix-line-en.mp4` (19.5s, 2.7 MB)](docs/demo/step2-fix-line-en.mp4) |
| **3 · Compare & export** | [▶️ Watch / Download `step3-compare-export-en.mp4` (19.5s, 2.5 MB)](docs/demo/step3-compare-export-en.mp4) |

- Pre-configured server-side `SARVAM_API_KEY` (never exposed to the browser) with a `100`-call session cap, **`Max 50 MB · Max 120s`**, optional Fernet-encrypted BYOK override, and automatic session wipe on close.
- **1-click `Try Sample Video`** bundled right on the home screen (`Andrew Bond — Sample Test Reel`, `73.7s`, `13.5 MB`) — or paste a **Video URL** (`yt-dlp`), or switch to **`DRY RUN`** in Settings for `0` credits.

---

## Quick Start

DubSync Studio starts in **`DRY_RUN=true`** mode by default — **0 Sarvam credits required** to install, explore, upload videos, and run the full pipeline locally.

### 1. Clone the repository

```bash
git clone https://github.com/GuptaAman777/dubsync-studio.git
cd dubsync-studio
```

### 2. Choose how to run it

#### Option A — Docker (Easiest · Single Command)

Only [Docker](https://docs.docker.com/get-docker/) is required (FFmpeg, Python, and the built React frontend are bundled automatically):

```bash
docker build -t dubsync-studio .
docker run --rm -p 8000:8000 -v dubsync-data:/app/data dubsync-studio
```

Open **`http://localhost:8000`**.

> - To use your own `.env` (for example, Live Mode), copy `.env.example` to `.env` and add `--env-file .env` to `docker run`.
> - To bundle optional **CPU** AI stem separation into the image, build with `--build-arg INSTALL_ML_STEMS=true`.

#### Option B — Local Setup (Recommended for Development & GPU Stems)

**Step 1 — Install prerequisites:** FFmpeg (`ffmpeg` + `ffprobe`), Python **3.11+** (`3.12` recommended), and Node.js **18+** (`20` or `22` LTS recommended).

| OS | Command |
| --- | --- |
| **macOS** (Homebrew) | `brew install ffmpeg python@3.12 node` |
| **Ubuntu / Debian** | `sudo apt update && sudo apt install -y ffmpeg python3 python3-venv python3-pip nodejs npm` |
| **Arch / CachyOS** | `sudo pacman -S --needed ffmpeg python nodejs npm` |
| **Windows** (PowerShell) | `winget install Gyan.FFmpeg Python.Python.3.12 OpenJS.NodeJS.LTS` |

Restart your terminal if needed, then verify:

```bash
ffmpeg -version && ffprobe -version && python3 --version && node -v && npm -v
```

*(On Windows, use `python` or `py -3.12` if `python3` is not found.)*

**Step 2 — (Optional) Create `.env`:**

```bash
cp .env.example .env      # macOS / Linux (Windows PowerShell: Copy-Item .env.example .env)
```

You can skip this for `DRY_RUN=true` — defaults work out of the box, and you can also configure everything from the **Settings** gear icon in the app.

**Step 3 — Start the backend (Terminal 1):**

```bash
python3 -m venv .venv
source .venv/bin/activate        # Windows PowerShell: .venv\Scripts\Activate.ps1
                                 # Windows cmd:        .venv\Scripts\activate.bat

python -m pip install --upgrade pip
pip install -r requirements.txt
uvicorn backend.main:app --reload --port 8000
```

Quick check: open `http://localhost:8000/api/health` — you should see `{"status":"ok",...}`.

**Step 4 — Start the frontend (Terminal 2, keep Terminal 1 running):**

```bash
cd frontend
npm ci
npm run dev
```

Open **`http://localhost:5173`**.

*(Prefer a single local server without Vite dev mode? Run `cd frontend && npm ci && npm run build`, then start only `uvicorn backend.main:app --port 8000` and open `http://localhost:8000`.)*

### 3. Enable Live Mode (Optional · Sarvam API Key)

1. Open the **Settings** gear icon inside the app.
2. Paste your `SARVAM_API_KEY` and click **Verify Key** (`0` credits).
3. Switch from **`DRY RUN`** to **`LIVE`**, check **`MAX_LIVE_API_CALLS`** (default `25`), and click **Save Settings**.

*(Alternatively, set `SARVAM_API_KEY=...`, `DRY_RUN=false`, and `MAX_LIVE_API_CALLS=25` in `.env` and restart the backend. Keys stay server-side in `.env` or your encrypted session cookie and are never returned to the browser.)*

<details>
<summary><strong>Optional: Local AI Stem Separation (0 Credits · GPU / CPU)</strong></summary>

By default (and on Railway), DubSync Studio stays lightweight and uses fast **Mid/Side STFT** background handling. To unlock **0-credit `UVR-MDX-NET-Inst_HQ_3.onnx` vocal/music separation** locally, install one of the options below inside your active `.venv`:

```bash
# CPU runtime (works everywhere)
pip install -r requirements-ml.txt

# NVIDIA CUDA GPU (install instead of plain onnxruntime)
pip install "audio-separator>=0.24.0" "onnxruntime-gpu>=1.19.0"

# AMD ROCm GPU (install audio-separator, then the matching onnxruntime-rocm wheel)
pip install "audio-separator>=0.24.0"
```

- Model weights (`UVR-MDX-NET-Inst_HQ_3.onnx`) download automatically on first use to `~/.cache/dubsync/audio-separator-models` (override with `STEM_MODEL_DIR` or **Settings → Advanced → Model Weights Folder**).
- If ROCm/CUDA shared libraries live outside standard system paths, set `STEM_GPU_LIB_DIR` or **Settings → Advanced → ROCm / GPU Lib Folder (optional)**.
- Set `STEM_DEVICE=gpu` or `STEM_DEVICE=cpu` in `.env` (leave empty to auto-detect), or toggle **GPU / CPU** live under **Settings → Audio / Local Processing** without restarting.

</details>

<details>
<summary><strong>Verify Installation (Tests & Build)</strong></summary>

Test tools (`pytest` and `pytest-asyncio`) are not bundled in `requirements.txt`, so install them once in your active `.venv`:

```bash
pip install pytest pytest-asyncio
pytest -v backend/tests/
cd frontend && npx tsc --noEmit && npm run build
```

</details>

<details>
<summary><strong>Hosted / Railway Environment Variables</strong></summary>

These are optional and only needed when deploying publicly (local mode works with defaults):

| Variable | Purpose |
| --- | --- |
| `PUBLIC_DEMO_MODE=true` | Enables per-session isolation, upload/duration caps, and automatic session cleanup |
| `PUBLIC_DEMO_SHARED_KEY=true` | Allows visitors to use the server-side `SARVAM_API_KEY` within quota caps |
| `MAX_UPLOAD_MB` / `MAX_VIDEO_DURATION_SEC` | Per-file caps (defaults in demo mode: `50` MB / `60`s; Railway sets `120`s) |
| `SESSION_TTL_HOURS` / `SESSION_END_GRACE_SEC` | Ephemeral session cleanup timers (defaults: `1` hr / `30`s) |
| `ADMIN_CAP_PASSWORD` | Password-gated unlock for raising `MAX_LIVE_API_CALLS` in hosted mode |
| `IP_HOSTED_LIVE_CAP` / `IP_HOSTED_WINDOW_HOURS` | Per-IP hosted live-call cap and rolling window (default window: `10`h) |
| `GLOBAL_HOSTED_LIVE_CAP` / `GLOBAL_HOSTED_WINDOW_HOURS` | Global hosted live-call cap and rolling window (default window: `24`h) |
| `SESSION_SECRET` / `CORS_ALLOWED_ORIGINS` | Explicit cookie/Fernet secret and comma-separated allowed browser origins |
| `STEM_DEVICE=cpu` | Forces CPU stem mode on hosts without a GPU (`INSTALL_ML_STEMS=false` in `Dockerfile`) |
| `DATA_DIR` | Storage directory for SQLite DB, uploads, cache, and exports (default: `data`) |

</details>

<details>
<summary><strong>Troubleshooting</strong></summary>

- **`Missing required system binaries on PATH: ffmpeg, ffprobe`** — Install FFmpeg from Step 1 above, then open a new terminal so `PATH` refreshes.
- **`No module named venv` / `ensurepip is not available` (Ubuntu/Debian)** — Run `sudo apt install -y python3-venv`, delete `.venv`, and re-create it.
- **Frontend loads, API calls fail** — Confirm Terminal 1 (`uvicorn`) is still running and `http://localhost:8000/api/health` returns JSON.
- **Port `8000` or `5173` already in use** — Stop the other process, or run `uvicorn` on another port and update `server.proxy["/api"].target` in [`frontend/vite.config.ts`](frontend/vite.config.ts).
- **Notice: `audio-separator / onnxruntime not installed yet`** — Safe to ignore unless you want local AI stem separation; DubSync falls back to Mid/Side STFT automatically.
- **URL import fails** — Update `yt-dlp` (`pip install -U yt-dlp`) and ensure the URL is a public `http://` or `https://` link (private/localhost addresses are blocked for security).
- **Docker permission issues with bind mounts** — Use the named volume `-v dubsync-data:/app/data` shown above (the container runs as non-root UID `10001`).

</details>

---

## Sarvam Products Used (6 Products)

Every product below is wired directly into the codebase (verified against `backend/adapters/`):

| # | Sarvam Product | Model / Endpoint | Role in DubSync Studio |
| --- | --- | --- | --- |
| 1 | **Saaras** | `saaras:v4` / `saaras:v3` · `POST /speech-to-text/job/v1` & `/speech-to-text` | Word-level transcription & multi-speaker diarization; routes live clips `> 30s` through the single-pass Batch API (zero chunk-edge splits) with silence-aware chunked REST fallback, then regroups into complete sentences. |
| 2 | **Mayura / Sarvam Translate** | `mayura:v1` / `sarvam-translate:v1` · `POST /translate` | Optional fast style-mapped translation draft (`11` languages on Mayura; auto-switches to `sarvam-translate:v1` for all `23` Indian source/target languages) alongside default `sarvam-105b` translation. |
| 3 | **Sarvam Prism** | `sarvam-prism` · `POST /v2/systemone` | Calibrated emotion & sound-cue classification (with zero-credit `local_dsp` acoustic fallback and `sarvam-105b` option). |
| 4 | **Sarvam 105B** | `sarvam-105b` · `POST /v2/chat/completions` | Default full-script translation & meaning check, duration-aware cultural localization, strict 1:1 segment bijection with automatic retry/chunking, inline tag direction, and closed-loop AI overflow self-trim. |
| 5 | **Bulbul** | `bulbul:v4-pro`, `bulbul:v4-flash`, `bulbul:v3` · `POST /text-to-speech` & `/text-to-speech/stream` | Expressive TTS with 12 English emotion/sound tags on `v4-pro`, A/B compare vs `v4-flash` (including **39 Dec 2026 regional voices** across Odia, Telugu, Kannada, Tamil & Malayalam), and **37 classic `v3`** voices (`11` target languages). |
| 6 | **Content Studio** | `POST /dubbing/jobs`, `/start`, `/live-status`, `/export-status` | Opt-in 6th-product dubbing benchmark (`23` source / `12` target languages incl. `as-IN`, Audio Only vs Video modes, cost estimate, and Sync Status). |

> **Not used in this repo:** `Token Factory`, `Voice Agents`, `Dictate`, `Document AI`, and `Cowork`.

---

## The Problem

Normal AI dubbing tools have three big issues for Indian creators, podcasters, and educators:

1. **Flat, robotic delivery** — words get translated, but the energy, pace, and emotion disappear.
2. **All-or-nothing re-dubbing** — fixing one awkward line means regenerating the whole video and burning credits.
3. **Timing drift & harsh audio processing** — regional lines run longer than English, overlap adjacent lines, lose background music/SFX, or get mangled by aggressive time-stretch filters.

---

## The Solution (What DubSync Studio Does)

- **Exact Clean Voice by Default (`RAW BULBUL · 0 FILTERS`)** — preserves bit-exact Bulbul PCM audio at native sample rate (`48 kHz` / `44.1 kHz`) with zero FFmpeg time-stretch artifacts, paired with **closed-loop AI self-trim & native Bulbul `pace` auto-fit** so lines fit their video slots naturally.
- **Local AI Stem Separation (GPU / CPU · 0 Credits)** — separates vocals from original music & SFX locally via `UVR-MDX-NET-Inst_HQ_3.onnx` with automatic **GPU acceleration (AMD ROCm, NVIDIA CUDA, MIGraphX, DirectML)** and live GPU/CPU switching in Settings. On CPU-only cloud hosts without ML packages (like the hosted Railway demo), it falls back cleanly to fast Mid/Side STFT bed extraction.
- **Multi-Speaker Diarization & Voice Casting** — detects multiple speakers in a video, lets you preview each speaker's original clip and assign distinct regional/gender-filtered voices (`SpeakerAssignModal`), and mixes overlapping turns cleanly.
- **Upload or Import From Video URL** — drag-and-drop local videos (`.mp4` / `.mov` / `.mkv` / `.webm`) with XHR speed/ETA tracking, click **Try Sample Video**, or import directly from **YouTube, Instagram, X, TikTok, or direct MP4 links** via SSRF-hardened `yt-dlp` with a live SSE progress bar.
- **Expressive Speech Tags & 1-Line Re-Dub** — leverages **`bulbul:v4-pro`** emotion/sound tags (`<happy>`, `<sad>`, `<confused>`, `[LAUGH]`, `[SIGH]`, etc.) with **A/B Compare** against `bulbul:v4-flash` and classic **`bulbul:v3`**. Edit any line's text, tag, **Pace**, **Pitch**, or **Loudness** and re-dub just that segment with SHA-256 caching.
- **Opt-In Advanced Audio Mastering & Lossless Export** — toggle **Advanced Audio Processing** in the live **Tone & Mix** panel (`0` credits, instant audio-only remix) for **3-pass FIR EQ Mic & Room Tone Match**, **Original Bed Ducking**, **Cut Ghost Voice**, **Dynamic Ducking**, unity-gain knee limiting, and **Trim Clip**. Export lossless **`-c:v copy` `.mp4`**, stem **`.wav`**, scheduled **`.srt`** (localized or bilingual), or hit **Download Video** directly from the TopBar.
- **Animated Pipeline Map & Built-In QA (`Beta X-Ray`)** — live branching SVG DAG with sub-step percentages (`Saaras STT`, `MDX-Net Stems`, `Sarvam Prism`, `Sarvam 105B`, `Bulbul TTS`), TTFA/P95/RTF telemetry, timing-drift banners, credit ledger, sanitized repro cURL (`$SARVAM_API_KEY`), and 1-click **`FEEDBACK.md`** export in the TopBar.

---

## How It Works (Step by Step)

```text
1. Upload a video (.mp4 / .mov / .mkv / .webm), paste a Video URL (yt-dlp + SSE progress),
   or click "Try Sample Video (74s · 13.5 MB)"
      ↓
2. FFmpeg extracts audio locally (0 credits)
   + Optional Local AI Stem Separation (UVR-MDX-NET-Inst_HQ_3.onnx on GPU/CPU · 0 credits)
     separates vocals from music/SFX bed (falls back to Mid/Side STFT when ML extras aren't installed)
      ↓
3. Saaras (saaras:v4 / v3) transcribes with word-level timestamps & multi-speaker diarization
   (single-pass Batch API for > 30s live clips → zero chunk-edge splits → complete sentences)
      ↓
4. Sarvam 105B (default) or Mayura / Sarvam Translate drafts culturally adapted lines
   + Sarvam Prism (or local_dsp) scores emotion & vocal energy per segment
      ↓
5. Sarvam 105B enforces strict 1:1 segment bijection, full-script meaning check,
   language-aware code-mix style & inline expressive tag placement
      ↓
6. Bulbul (v4-pro / v4-flash / v3) synthesizes each line with SHA-256 caching
   + Closed-loop AI overflow self-trim & native Bulbul pace auto-fit (0 FFmpeg speed filters)
      ↓
7. Exact Clean Voice passthrough by default (or toggle Advanced Audio Processing in Tone & Mix)
   → Assign multi-speaker voices → Re-dub 1 line → A/B compare → Export lossless .mp4 / .wav / .srt
   (Optional: benchmark against Sarvam Content Studio in-app)
```

---

## Highlights & Latest Updates

- **Local GPU/CPU AI Stem Separation (`UVR-MDX-NET-Inst_HQ_3.onnx`)**: Zero-credit vocal/background stem separation via `audio-separator` + ONNX Runtime with auto-detection for **AMD ROCm**, **NVIDIA CUDA**, **MIGraphX**, and **DirectML**, live GPU/CPU toggle in Settings (no restart), dead-PTY `EIO` protection, and graceful fallback to CPU or Mid/Side STFT.
- **Exact Clean Voice (`RAW BULBUL · 0 FILTERS`) + Closed-Loop Pace Auto-Fit**: Bit-exact raw Bulbul PCM passthrough by default (`48 kHz` / `44.1 kHz`), calibrated speaking-rate budgets, single-batch AI overflow self-trim (`sarvam-105b`), and native Bulbul `pace` auto-fit with zero FFmpeg stretching unless opt-in Advanced DSP is enabled.
- **Multi-Speaker Diarization & Casting**: First-appearance speaker ordering, overlap-safe word assignment, interactive **`SpeakerAssignModal`** with clip previews and gender filters, and additive overlap mixing.
- **Saaras v4 Batch API & Complete-Sentence Regrouping**: Single-pass `/speech-to-text/job/v1` lifecycle for live clips `> 30s` (eliminating 28s chunk-edge breaks) and clause-aware sentence regrouping.
- **39 New Dec 2026 `bulbul:v4-flash` Regional Voices**: 12 Odia, 10 Telugu, 7 Kannada, 6 Tamil, and 4 Malayalam voices verified from Sarvam's OpenAPI spec, with automatic model validation so Flash-only voices never burn failed `v4-pro` calls.
- **URL Video Import (`yt-dlp`) + Live SSE Progress**: SSRF-hardened URL import with real-time `validating → metadata → downloading → merging → probing` progress, speed, and ETA.
- **Strict 1:1 LLM Bijection & Default `sarvam-105b` Translation**: Prevents LLM line splits/merges with automatic retry/chunking, cache poisoning protection, and language-aware code-mix prompts.
- **Interactive UI Upgrades**: Animated branching SVG **`PipelineMap`** with live sub-step percentages, 12-language in-app **`DemoVideoPlayer`**, searchable **`SavedVideosLibrary`**, TopBar **`Export FEEDBACK.md`** + direct **`Download Video`** button, **24/24 UI locales** with RTL support (`ur`, `ks`, `sd`), and WCAG AA contrast / keyboard focus-trap polish across the Studio Workspace.
- **Hosted Security & Session Isolation**: Server-side hosted key mode (`PUBLIC_DEMO_SHARED_KEY=true`), per-session Fernet-encrypted BYOK override via signed `HttpOnly` cookies, automatic session-end wipe (`POST /api/session/end`), and rate-limited password-gated admin cap unlock.
- **Verified Test Suite**: **`86/86` backend `pytest` tests passing** + clean `tsc --noEmit && vite build`.

---

## Tech Stack

| Layer | Tool / Model | Purpose |
| --- | --- | --- |
| Audio & video engine | `FFmpeg` / `ffprobe` + NumPy/SciPy DSP | Audio extraction, clean PCM passthrough, opt-in 3-pass FIR EQ mic match, dynamic ducking, unity-gain limiter, lossless `-c:v copy` mux |
| Local AI Stems *(Optional / Local)* | `audio-separator` + ONNX Runtime (`UVR-MDX-NET-Inst_HQ_3.onnx`) | 0-credit vocal/background separation with GPU (`ROCm` / `CUDA` / `MIGraphX` / `DirectML`) or CPU fallback |
| URL Ingestion | `yt-dlp` | SSRF-hardened video import with SSE progress streaming |
| STT & Diarization | `saaras:v4` / `saaras:v3` | Batch API (`> 30s`) & REST word-level transcription + multi-speaker diarization |
| Translation & Localization | `sarvam-105b` *(default)* + `mayura:v1` / `sarvam-translate:v1` | Full-script translation, strict 1:1 bijection, duration-aware adaptation, inline tags & overflow self-trim |
| Emotion Scoring | `sarvam-prism` / `local_dsp` / `sarvam-105b` | Calibrated emotion & sound-cue scoring (or local zero-credit acoustic fallback) |
| Expressive TTS | `bulbul:v4-pro` / `bulbul:v4-flash` / `bulbul:v3` | Tagged expressive dubbing, 39 Dec 2026 regional Flash voices, A/B baseline, and 37 classic v3 voices |
| Benchmark Dubbing | `Sarvam Content Studio` | Opt-in `/dubbing/jobs` end-to-end comparison |
| Backend | FastAPI + SQLite + Fernet | Per-session isolation, SHA-256 cache, hard `MAX_LIVE_API_CALLS` guard, auto session wipe |
| Frontend | React + Vite + Tailwind + TypeScript | 24 locales, animated SVG pipeline DAG, browser-style project tabs, live audio remix; design language credited to [Sarvam Year-End Hackathon](https://www.sarvam.ai/year-end-hackathon#tracks) |

Technical docs:
- [`PRODUCT.md`](PRODUCT.md) — Product truth, users, capabilities, constraints, and principles.
- [`DESIGN.md`](DESIGN.md) — Design system tokens, typography, layout, elevation, and component rules.
- [`docs/bulbul_v4_pro.md`](docs/bulbul_v4_pro.md) — Captured Sarvam preview docs for `bulbul:v4-pro`.
- [`docs/SCHEMA_NOTES.md`](docs/SCHEMA_NOTES.md) — Endpoints, headers, model strings, tags, language codes, and speaker catalog.

---

## Future Idea: Live Stream / YouTube Translation

[`backend/core/segment_pipeline.py`](backend/core/segment_pipeline.py) exposes `SegmentPipeline.process_audio_chunk(...)` as a stateless async function decoupled from file uploads so a browser extension or WebSocket stream can reuse the same dubbing engine later.
