# DubSync Studio

**Dub creator videos into 11 Indian languages without making them sound robotic.**

**Live Demo (Hosted Live Key · Isolated Private Sessions):** https://dubsync-studio-production.up.railway.app

> **Cloud (Railway) vs. Local GPU Note:** The live Railway deployment runs on **CPU** without optional ML stem weights (`INSTALL_ML_STEMS=false`) and uses fast **Mid/Side STFT** background handling to keep cloud startup lightweight. **Running locally unlocks 0-credit GPU-accelerated AI Stem Separation** (`UVR-MDX-NET-Inst_HQ_3.onnx` via **AMD ROCm, NVIDIA CUDA, MIGraphX, or DirectML**, with automatic CPU fallback) plus unlimited upload size and video duration.

## Demo Videos (3-Step Walkthrough · English)

**1280×720 · 60 fps H.264/AAC · English narration with `bulbul:v4-pro` (`aparna_en_companion`, `en-IN`)**
*(Inside the live app, the built-in demo player also streams synced walkthrough narration across **12 languages**.)*

| Step | Preview | Video |
| --- | --- | --- |
| **1 · Upload your clip** | [![Step 1 — Upload your clip](backend/static/demos/step1_poster.jpg)](docs/demo/step1-upload-en.mp4) | [▶️ Watch / Download `step1-upload-en.mp4` (19.5s, 2.9 MB)](docs/demo/step1-upload-en.mp4) |
| **2 · Fix just 1 line** | [![Step 2 — Fix just 1 line](backend/static/demos/step2_poster.jpg)](docs/demo/step2-fix-line-en.mp4) | [▶️ Watch / Download `step2-fix-line-en.mp4` (19.5s, 3.3 MB)](docs/demo/step2-fix-line-en.mp4) |
| **3 · Compare & export** | [![Step 3 — Compare & export](backend/static/demos/step3_poster.jpg)](docs/demo/step3-compare-export-en.mp4) | [▶️ Watch / Download `step3-compare-export-en.mp4` (19.5s, 3.0 MB)](docs/demo/step3-compare-export-en.mp4) |

- Pre-configured server-side `SARVAM_API_KEY` (never exposed to the browser) with a `100`-call session cap, **`Max 50 MB · Max 120s`**, optional Fernet-encrypted BYOK override, and automatic session wipe on close.
- **1-click `Try Sample Video`** bundled right on the home screen (`Andrew Bond — Sample Test Reel`, `73.7s`, `13.5 MB`) — or paste a **Video URL** (`yt-dlp`), or switch to **`DRY RUN`** in Settings for `0` credits.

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
- **Interactive UI Upgrades**: Animated branching SVG **`PipelineMap`** with live sub-step percentages, 12-language in-app **`DemoVideoPlayer`**, searchable **`SavedVideosLibrary`**, TopBar **`Export FEEDBACK.md`** + direct **`Download Video`** button, and **24/24 UI locales** with RTL support (`ur`, `ks`, `sd`).
- **Hosted Security & Session Isolation**: Server-side hosted key mode (`PUBLIC_DEMO_SHARED_KEY=true`), per-session Fernet-encrypted BYOK override via signed `HttpOnly` cookies, automatic session-end wipe (`POST /api/session/end`), and rate-limited password-gated admin cap unlock.
- **Verified Test Suite**: **`86/86` backend `pytest` tests passing** + clean `tsc --noEmit && vite build`.

---

## Screenshots

Captured from the live Railway deployment in `DRY RUN` mode (`0` live credits) using the bundled sample reel.

### Home, Upload & Sample Video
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

### 2. Optional: Enable Local AI Stem Separation (GPU / CPU)
By default (and on Railway), DubSync Studio stays lightweight and falls back to Mid/Side STFT background handling. To unlock **0-credit `UVR-MDX-NET-Inst_HQ_3.onnx` vocal/music separation** locally:

```bash
# CPU runtime (works anywhere)
pip install -r requirements-ml.txt

# NVIDIA CUDA GPU (install instead of plain onnxruntime)
pip install "audio-separator>=0.24.0" "onnxruntime-gpu>=1.19.0"

# AMD ROCm GPU (install audio-separator + matching onnxruntime-rocm wheel for your ROCm version)
pip install "audio-separator>=0.24.0"
# then install the matching onnxruntime-rocm wheel into .venv
```

- Set `STEM_DEVICE=gpu` or `STEM_DEVICE=cpu` in `.env` (leave empty to auto-detect GPU), or switch live between **GPU / CPU** under **Settings → Audio / Local Processing** without restarting.
- Docker builds can also opt in via `docker build --build-arg INSTALL_ML_STEMS=true .`.

### 3. Frontend (React + Vite)
```bash
cd frontend
npm install
npm run dev
```

Open `http://localhost:5173`. Manage your API key, mode (`DRY RUN` / `LIVE`), call cap, stem compute device, and active Sarvam models inside the **Settings** gear icon (stored encrypted in your session or locally in `.env`, never returned to the browser).

### 4. Verify
```bash
.venv/bin/pytest -v backend/tests/
cd frontend && npx tsc --noEmit && npm run build
```

### Moving to Live Mode & Hosted Env Vars
1. Open **Settings** (or set `SARVAM_API_KEY`, `DRY_RUN=false`, and `MAX_LIVE_API_CALLS=25` in `.env`).
2. Start with a short clip, a URL import, or the bundled sample video, watching the live call counter in the top bar.
3. Optional hosted / Railway env vars: `PUBLIC_DEMO_MODE=true`, `PUBLIC_DEMO_SHARED_KEY=true`, `MAX_UPLOAD_MB=50`, `MAX_VIDEO_DURATION_SEC=120`, `SESSION_END_GRACE_SEC=30`, `ADMIN_CAP_PASSWORD`, `STEM_DEVICE=cpu` (`INSTALL_ML_STEMS=false` by default in `Dockerfile`).

---

## Future Idea: Live Stream / YouTube Translation

[`backend/core/segment_pipeline.py`](backend/core/segment_pipeline.py) exposes `SegmentPipeline.process_audio_chunk(...)` as a stateless async function decoupled from file uploads so a browser extension or WebSocket stream can reuse the same dubbing engine later.
