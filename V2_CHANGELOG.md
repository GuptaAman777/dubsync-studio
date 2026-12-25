# DubSync Studio v2 — Engineering & Product Changelog

Isolated local v2 rebuild created in `/home/guptaaman/Desktop/dubsync-studio-v2` (no remote, zero live Sarvam API calls — `DRY_RUN=true`, `MAX_LIVE_API_CALLS=0`). Original `/home/guptaaman/Desktop/dubsync-studio` (and its running `:8000` server) were left completely untouched.

---

## 1. Backend Core, Security & Cost Safety
- **Atomic Live Budget Ledger (`backend/core/cache.py`, `backend/db/database.py`):**
  - Added `reserve_live_slot()` (`BEGIN IMMEDIATE` SQLite transaction) and `finalize_live_slot()` with a `credit_ledger.status` column (`pending` / `ok` / `failed` / `unknown_timeout` / `cancelled`) so concurrent TTS calls can never overshoot `MAX_LIVE_API_CALLS` (TOCTOU-safe).
  - Added `reconcile_ledger()` on server startup to mark stranded `pending` rows as `unknown_timeout`.
  - Atomic temp-file + `os.replace()` writes for cached audio WAVs.
  - Added missing SQLite indexes: `idx_projects_created`, `idx_segments_beta_cache`, `idx_segments_baseline_cache`, `idx_ledger_owner_budget`.
- **Hardened HTTP Transport (`backend/adapters/base.py`):**
  - Shared `parse_retry_after()` supporting numeric and HTTP-date headers (capped at `10s`).
  - Transient retry on `httpx.ConnectError` / `httpx.RemoteProtocolError` across both `post_json_raw` and `post_multipart_raw`.
  - Structured Python logging (`dubsync.*`) across adapters, media engine, and API.
- **Content Studio Streaming & Crash Recovery (`backend/adapters/sarvam_content_studio.py`, `backend/main.py`):**
  - Replaced `read_bytes()` with chunked async streaming uploads (`Content-Length` header set explicitly).
  - Replaced `r_dl.content` with `_safe_stream_download()` streaming signed export URLs directly to disk via `.part` temp files (keeps strict HTTPS + exact origin redirect key-stripping).
  - Fast-fail on `401`/`403`/`404` and repeated `5xx` polling errors; safe `_parse_progress_pct()` for `"50%"` / float strings; brief grace polls for secondary `.srt` exports; unique temp `.m4a` filenames.
  - Atomic `claim_processing_slot()` (`409 Conflict` on double-click / duplicate job).
  - Added `sync_existing_job()` + `POST /api/projects/{id}/content-studio/sync` and startup recovery in `lifespan()` so server restarts never permanently strand paid jobs.
- **Adapter & API Hardening:**
  - `sarvam_tts.py`: mode-aware `speech_sample_rate` validation (stream vs REST), `dict_id` regex (`^p_[0-9a-f]{8}$`), RIFF magic check on HTTP streaming responses (rejects MP3-as-WAV cleanly), broader tag/stage-direction stripping, `shlex.quote` mock cURL repros via `build_sanitized_json_curl()`.
  - `sarvam_translate.py` / `sarvam_stt.py`: skip caching blank responses, `sanitize_secret()` on all error messages, `shlex.quote` mock cURLs, structured fallback logs.
  - `sarvam_prism.py` / `sarvam_llm.py`: safe numeric/dict guards (`_safe_prob`, `_safe_float`, non-list `sound_tags`, non-dict items).
  - `models.py`: full Pydantic validators on `ProParams` + new `TrimVideoRequest`.
  - `main.py`: strict RFC 9110 `_range_stream_file` (`bytes=-N` suffix ranges, `416 Range Not Satisfiable` for empty/out-of-bounds/malformed ranges), `POST /api/projects/{id}/trim`, disabled `/dub-sync` when `PUBLIC_DEMO_MODE=true` (`403`), preserved `projects.last_srt_mode` on single-line beta re-dub, returned `audio_url` instead of raw server `audio_path` in `/api/bugs`, fixed `is_relative_to()` SPA check, fixed float timeout writes in local `PUT /api/settings`, forced `DRY_RUN=true` on `clear_api_key`, allowed `max_live_api_calls` `0..500` (`0` = hard lock), removed duplicate `_mask_api_key`, added `_FFMPEG_SEM` concurrency semaphore.
  - `feedback_exporter.py`: escaped triple backticks inside sanitized cURL blocks.
  - `Dockerfile` & `.dockerignore`: non-root `USER dubsync`, `npm ci`, excluded `FEEDBACK.md` & `docs/demo`.

## 2. Audio Engine, Smart Length Alignment & Zero-Credit Emotion DSP
- **Frame-Accurate Video Trimming (`backend/core/media_engine.py`):**
  - Added `trim_video_lossless(src, dst, start_ms, end_ms)` — tries fast `-c copy` first, verifies actual duration within `350ms` of target, and automatically falls back to frame-accurate `libx264 -preset veryfast -crf 19` + `aac` re-encode when keyframes don't align (caught and verified by `test_v2_core.py`!).
  - Added `timeout_sec` + kill/reap + 64 KB stderr tail cap in `_run_proc()`, safe `ffprobe` `"N/A"` parsing, and automatic `libx264` fallback in `mux_video_with_audio()` for `.webm`/`.mkv` sources.
- **Smart Silence Trimming & Mastering (`backend/core/media_engine.py`):**
  - Added `_trim_edge_silence()` (trims leading/trailing dead air while keeping `25ms` natural breath padding) **before** computing slot fit ratio so dead air never triggers unnecessary speeding up.
  - Soft `-1 dBTP` (`0.891`) tanh peak limiter + smooth `12ms` fade in/out + `trimmed_ms` / `fit_ratio` / `recommended_max_words` metadata.
- **24-bit WAV + Local DSP Emotion Classifier (`backend/analysis/prosody.py`):**
  - Added 24-bit signed little-endian PCM decoding (`sampwidth == 3`) and a `128 MB` hard safety cap in `read_wav_frames_safely`.
  - Added zero-credit `classify_emotions_local_dsp()` combining RMS energy delta, F0 pitch spread, speech rate, zero-crossing rate, pause density, punctuation, and EN/HI/Hinglish lexical cues — returns the exact same calibrated schema as `SarvamPrismAdapter` (wired as `local_dsp` in `config.py`, `segment_pipeline.py`, `job_runner.py`, and `SettingsModal.tsx`).

## 3. Frontend Product Rebuild, Mobile 360px & Accessibility
- **Shared `<Modal>` Primitive (`frontend/src/components/Modal.tsx`):** `role="dialog"`, `aria-modal="true"`, global Escape stack (closes topmost modal only), body scroll lock, focus restore, solid opaque entry animation (`opacity: 1`). Migrated `ExportModal`, `FlagQuirkModal`, `SettingsModal`, and `ABCompareModal`.
- **Portaled & Viewport-Clamped `PixelSelect.tsx`:** Uses `createPortal(..., document.body)` (`z-[9999]`), dynamically clamps `left`/`top`/`maxHeight` inside viewport bounds (zero clipping at `360px`, zero bleed-through over sibling modal sections, zero `dir="rtl"` issues), `stopPropagation()` on `Escape`, skips disabled options on Arrow keys, `scrollIntoView`, `Tab` closes, `disabled` prop, dynamic `searchPlaceholder`.
- **New Features Wired End-to-End:**
  - **Trim Clip (0 credits)** bar inside `UploadDropzone.tsx` for uploaded clips (`Start (s)` / `End (s)` / `Trim Clip`).
  - **Loudness slider (`0.50–2.00`)** inside `SegmentTimeline.tsx` wired straight to `pro_params.loudness` and TTS payload.
  - **Sync Status** button inside `ContentStudioCard.tsx` (`POST .../content-studio/sync`).
  - **Inline confirmation dialog** in `App.tsx` (Delete Video, Clear Session) and inline confirm in `SettingsModal.tsx` (Clear Key).
  - **Keyboard shortcuts:** `J` / `L` (`±5s` seek), `Esc` closes topmost dropdown/modal.
  - **`local_dsp (0 credits)`** emotion engine option in `SettingsModal.tsx`.
- **Audio, Stability & Perf Polish:**
  - `DualVideoPlayer.tsx`: `v.play()`-first sync, preserved play/pause & volume/mode/pan across single-line re-dubs, URL built via `URLSearchParams`, error banner, `tabular-nums`, wrapping `360px` pill bar.
  - `ContentStudioCard.tsx`: `pauseSignal`, `cs_job_id` cache-buster, dynamic promo copy gated on `est.promo_active`, local error banner, spinner on re-run.
  - `SegmentTimeline.tsx`: per-segment `busyMap`, accurate `charLen` (incl. emotion + sound tags + `maxLength`), max-2 sound tag hint, lazy-rendered collapsed segment bodies, fixed nested `<button>` inside `role="button"`, `devicePixelRatio`-scaled `MiniWaveform`.
  - `App.tsx`: monotonic `refreshMeta` request-ID guard, `lastSyncedProjIdRef` preventing catalog reload from wiping unsaved `DubConfigBar` edits, dismissable `role="alert"` error banner, `min-w-0 overflow-x-clip` layout shell.
  - `TopBar.tsx`: honest `CHECKING` badge while `health === null`.
  - `ProjectTabBar.tsx`: `editingIdRef` Escape/blur guard, `maxLength={60}`, touch-accessible rename pencil, `role="tablist"` / `role="tab"` / `aria-selected`.
  - `index.css`: `:focus-visible` outlines, Firefox scrollbars, `@media (prefers-reduced-motion: reduce)`, higher muted-text contrast (`#b4b7d6`).
  - `i18n`: added 15 new keys in `en.ts`, `hi.ts`, and `hinglish.ts`; updated `TranslationDict` to `Partial<Record<I18nKey, string>>` so all 21 other scheduled locales fall back gracefully to English for new keys.

## 4. Verification Summary
- **Backend tests (`pytest`):** `26/26 passed` (`test_media_engine.py`, `test_pipeline_mock.py`, `test_prosody_and_qa.py`, `test_security_isolation.py`, and new `test_v2_core.py`).
- **Frontend build (`tsc && vite build`):** `0 errors`, 24 lazy-loaded locale chunks.
- **Live Browser E2E (`http://127.0.0.1:8010`, `DRY_RUN=true`, 0 live API calls):**
  - Verified full workflow: Home → Settings (`local_dsp` + Advanced) → Upload `v2_demo_12s.mp4` → Trim (`1.0–9.0s` → `8.0s`) → Auto-Dub (`Ready`) → DualVideoPlayer (`Original` / `Dubbed` / `Side-by-Side` + L/R stereo split) → SegmentTimeline (`Loudness 1.30`, max-2 sound tag hint, Re-Dub Line, A/B Compare Escape stack) → ContentStudioCard (`50% OFF` / `₹40/min`, Audio Only dry-run `Ready`) → Export modal → Beta X-Ray (`0 Live Calls`) → Hindi (`hi`) & Urdu RTL (`ur`, `dir="rtl"`).
  - Verified post-fix pass at **`360×800` mobile**: **`0px` horizontal overflow** (`scrollWidth = innerWidth`), TopBar language dropdown bounded inside `left=8.03..right=237.97`, Settings `Emotions` dropdown rendered cleanly above `TAB LAYOUT` with zero bleed-through, `KEY MISSING` single-line badge, `aria-label="Close"` on Settings close button, **`0` console errors**.
- **Follow-up bug fixed after E2E:** Allowed `max_live_api_calls` `0..500` (was `1..500`, which blocked saving Settings when hard-locked to `0` in `DRY_RUN=true`) and removed translucent `/70` opacity from `SettingsModal` inner cards.

---

## 5. Collision-Free Timeline & Acoustic Scene Mastering (`backend/core/audio_master.py`)

Forensic comparison of your two real past dubbed projects (`3dca29e1b482` English→Hindi & `769b0ee6d922` Hindi→Telugu) against **Original** and **Sarvam Content Studio** pinpointed the exact two reasons the old dubs overlapped and felt "out of place":
1. **Severe overlapping speech:** `3dca29e1b482` had **9/15 overlapping segments** (up to **1.26s** of two voices talking simultaneously!) because `voice_canvas += chunk` summed overflowing tracks directly.
2. **+5 to +17 dB mic/EQ mismatch & clipped peaks:** Raw TTS had `+5.9 dB` harsh presence, `+9–10 dB` extra air hiss, `-0.1 dB` clipped peaks, and `+17.3 dB` excess bass on phone-mic video `769b0ee6d922`.

### Upgrades Built (0 Extra Credits)
- **Adaptive Edge-Silence Trimming + Internal Pause Compression:** Reclaims dead leading/trailing silence (`22ms` breath padding) and tightens long internal TTS pauses (`>130–185ms` → `72–105ms` with `14ms` raised-cosine crossfades) before stretching (`3.24s` reclaimed on `3dca29e1b482`, `2.25s` on `769b0ee6d922`!).
- **Global Collision-Free Elastic Scheduler (`solve_collision_free_schedule`):** Shifts overflowing lines slightly into adjacent silence gaps, borrows slack from neighbors, uses formant-preserving FFmpeg `rubberband` (fallback: `atempo`), and guarantees **`0` overlapping samples** via direct non-overlapping slot placement + gentle `45ms` fade-out safety.
- **3-Pass Linear-Phase FIR Spectral Matching (`match_spectral_eq`):** Matches active-speech LTAS directly to the original video's microphone & room tonal curve (`cut-biased -18 dB / +6 dB`, zero phase distortion, plus exact residual sub/warm/sibilance/air shelf matching).
- **Vocal-Suppressed Dynamic Ducking Bed:** Smoothly attenuates `250–3800 Hz` (`-10 dB`) on the ducked original bed to eliminate source-language "ghost speech" while gently swelling ambience during pauses (`attack=28ms, release=320ms`).
- **True Unity-Gain Knee Limiter (`-1.5 dBTP`):** Leaves signals below `72%` of ceiling strictly unchanged (`0.00 dB` gain shift) and softly limits transient peaks (`0` clipped samples!).
- **Tighter LLM Word Budgets (`sarvam_llm.py`):** `1.85 wps` Indic / `2.1 wps` English so future live dubs fit slots naturally.
- **UI Controls & Mix QA (`ExportModal.tsx`):** Added `Mic & Room Tone Match` slider (`0–100%`), `Cut Original Ghost Voice` toggle, `Dynamic Speech Ducking` toggle, and live `0 OVERLAPS · Mic Match dB · Peak dB · Reclaimed silence` telemetry badges.

### Objective Head-to-Head Benchmark (Real Cached Sarvam Audio, 0 Extra Credits)
| Project | Track | Overlaps | RMS | Peak | Spectral RMSE vs Original |
|---|---|---:|---:|---:|---:|
| `3dca29e1b482` (`hi-IN`) | Original | 0 | -18.0 dB | -1.1 dB | — |
| `3dca29e1b482` (`hi-IN`) | DubSync v1 | **9** | -15.7 dB | -0.1 dB | 5.33 dB |
| `3dca29e1b482` (`hi-IN`) | Sarvam Content Studio | 0 | -18.2 dB | -1.8 dB | 2.67 dB |
| `3dca29e1b482` (`hi-IN`) | **DubSync v2** | **0** | **-18.0 dB** | **-1.6 dB** | **0.50 dB** |
| `769b0ee6d922` (`te-IN`) | Original | 0 | -16.3 dB | -2.2 dB | — |
| `769b0ee6d922` (`te-IN`) | DubSync v1 | **2** | -17.2 dB | -0.5 dB | 9.07 dB |
| `769b0ee6d922` (`te-IN`) | Sarvam Content Studio | 0 | -16.6 dB | -1.8 dB | 1.33 dB |
| `769b0ee6d922` (`te-IN`) | **DubSync v2** | **0** | **-16.6 dB** | **-2.0 dB** | **1.28 dB** |

### Listen Yourself (Generated Locally, 0 Credits)
- `/home/guptaaman/Desktop/dubsync-studio-v2/docs/demo_v2_master/zach_hindi_v2_mastered.mp4`
- `/home/guptaaman/Desktop/dubsync-studio-v2/docs/demo_v2_master/whatsapp_telugu_v2_mastered.mp4`
