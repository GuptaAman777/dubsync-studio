# DubSync Studio Dev — Local Change Log

Clean copy of [dubsync-studio](file:///home/guptaaman/Desktop/dubsync-studio) (`main` @ `1a60798`) on local-only branch **`local/animations-and-tab-order`**.

- Extra local models (`SenseVoiceSmall`, `Kim_Vocal_2.onnx`) and packages (`sherpa-onnx`, `sherpa-onnx-core`, `onnxruntime`, `pedalboard`) were wiped from the machine; the previous experimental tree was archived to `dubsync-studio-dev-OLD`.
- Zero backend changes, zero model additions, zero edits to `railway.json`, `Dockerfile`, or `requirements.txt`.
- Local only — nothing committed to `main`, pushed to GitHub, or deployed to Railway.

---

## 2026-12-26

### Fix `RawHTTPResult.elapsed` Crash in AI Overflow Self-Trim
- **`backend/adapters/sarvam_llm.py`**: Fixed `tighten_overflow_batch()` to read `raw.ttfa_ms`, `raw.total_latency_ms`, and `raw.repro_curl` (matching `localize_batch()`) instead of nonexistent `raw.elapsed`.
- **`backend/tests/test_pipeline_mock.py`**: Added a live-mode `RawHTTPResult` regression check inside `test_ai_self_trim_and_native_pace_autofit()`.

### `7c01477` — Closed-Loop AI Self-Trim & Native Bulbul `pace` Auto-Fit (0 FFmpeg Filters)
- **Root cause (`cea430b6e07f`, *India vs China: 1962 War*)**: `sarvam-105b` was given an unrealistically tiny `1.85 w/s` budget (`310` words for `168.4 s`), ignored it and echoed `813` words (`2.62×` over budget), and Bulbul `pace` ignored slot duration (`~1.04`), yielding `286.0 s` of Hindi audio for a `175.3 s` video (drifting `+108.5 s` behind and dropping `seg[33]`–`seg[52]`).
- **`backend/adapters/sarvam_llm.py`**, **`backend/core/segment_pipeline.py`**:
  - Calibrated `build_messages()` budgets to real Bulbul speaking rates (`2.85 w/s` / `14.5 chars/s` Indic, `3.1 w/s` / `18.0 chars/s` English) + `fast_narrator` flag (`>= 3.2 w/s`) and tightened Rule `3` so the LLM actively condenses verbose drafts instead of copying them.
  - Added cached `tighten_overflow_batch()` (uses `reasoning_effort="none"`, `max_tokens=8192`, accepts only strictly shorter rewrites) to shorten overflowing lines in ONE single batched `sarvam-105b` call using measured Bulbul durations.
- **`backend/core/job_runner.py`**:
  - Added `_autofit_overflow_segments()` (Step 5b) keeping **0 FFmpeg filters**: measures every Pass-1 WAV against its true slot (`next.start_ms - cur.start_ms - 50`), runs 1 batched AI self-trim call, re-synthesizes changed/overflowing lines with native Bulbul `pace` (capped at `1.50`), and runs 1 targeted straggler polish pass (capped at `1.75`) — all guarded by `live_remaining` and labeled `Dubbing — ...` so `PipelineMap` stays locked on the `Dubbing` node.
- **`backend/core/media_engine.py`**, **`frontend/src/types/index.ts`**, **`frontend/src/components/LiveTonePanel.tsx`**:
  - Tracked `max_shift_ms` and `shifted_segments` in `_build_clean_passthrough_wav()` and added an amber **Timing drift detected** banner inside `Exact Clean Voice` whenever lines lag `> 0.5 s` or clip at the video end.
- **`backend/tests/test_pipeline_mock.py`**: Added `test_ai_self_trim_and_native_pace_autofit()` covering realistic budgets, `tighten_overflow_batch()` caching, `_autofit_overflow_segments()` loop, `Dubbing — ` progress labels, and `max_shift_ms` QA reporting.

### `8f8d2a4` — Live Progress Bar & Step Status for URL Video Import
- **`backend/core/url_import.py`**, **`backend/main.py`**:
  - Added optional `on_progress` callback to `download_video_from_url()` emitting real-time phase updates: `validating` (3%), `metadata` (8%), `downloading` (10%–88% mapped cleanly across single or separate video/audio streams with live `downloaded_bytes`, `total_bytes`, `speed_bps`, `eta_sec`, throttled to ~100 ms), `merging` (92%–95% via `yt-dlp` `postprocessor_hooks`), and `probing` (96%).
  - Added `POST /api/projects/from-url/stream` (`text/event-stream`, `Cache-Control: no-cache`, `X-Accel-Buffering: no`), sharing `_save_imported_url_project()` with `POST /api/projects/from-url`.
- **`frontend/src/api/client.ts`**, **`frontend/src/components/UploadDropzone.tsx`**, **`frontend/src/App.tsx`**:
  - Added `UrlImportProgress` and `api.importFromUrlStream()`, wired into `handleImportUrl()`.
  - Rendered a live progress bar right below the URL input showing the active step label, `%`, video title / phase, `MB / MB`, `↓ MB/s`, and ETA.
- **`backend/tests/test_pipeline_mock.py`**: Extended `test_url_import_ssrf_guards_and_endpoint()` to verify SSE event ordering (`validating` → `downloading` → `probing` → `done`) and SSRF `error` events.

### `f0a4fee` — 39 New Dec 23, 2026 `bulbul:v4-flash` Regional Voices & `yt-dlp` URL Video Import
- **Follow-up runtime fix (`.venv` shebangs)**:
  - Fixed all 16 copied console-script shebangs in `dubsync-studio-dev/.venv/bin/*` (`uvicorn`, `pip`, `pytest`, `fastapi`, etc.) from `#!/home/guptaaman/Desktop/dubsync-studio/.venv/bin/python3` -> `#!/home/guptaaman/Desktop/dubsync-studio-dev/.venv/bin/python3`.
  - Restarted the dev server via `.venv/bin/python3 -m uvicorn` so `POST /api/projects/from-url` loads `yt_dlp 2026.12.12` from the dev `.venv` instead of returning `503` (verified against `https://example.com/` -> `400 Unsupported URL` from `yt-dlp`).
- **`backend/config.py`**:
  - Added all **39** verified Dec 23, 2026 `bulbul:v4-flash`-only regional voices from Sarvam's official OpenAPI 3.1 spec (`docs.sarvam.ai/openapi/apis.json`, `Sarvam_Model_API_TextToSpeechSpeaker`): **12 Odia** (`_or_`, mapped to `od-IN`), **10 Telugu** (`te-IN`), **7 Kannada** (`kn-IN`), **6 Tamil** (`ta-IN`), and **4 Malayalam** (`ml-IN`).
  - Marked all 39 strictly as `models: ["flash"]` so `bulbul:v4-pro` rejects them before burning an API call, and omitted `gender` intentionally (never guessed — unverified in Sarvam OpenAPI/docs).
  - Kept `DEFAULT_SPEAKER_BY_LANG["od-IN"]` / `["ml-IN"]` Pro-compatible so default Pro uploads omitting `default_speaker_id` stay valid; noted Dec 23 speaker-relative `pace=1.0` update.
- **`backend/core/url_import.py`**, **`backend/db/models.py`**, **`backend/main.py`**:
  - Installed `yt-dlp` (`2026.12.12`) strictly into the isolated `dubsync-studio-dev/.venv` (no changes to `requirements.txt`, `railway.json`, or `Dockerfile`).
  - Added SSRF-hardened `validate_public_http_url()` + `download_video_from_url()` (allows only `http`/`https`, blocks embedded creds, `localhost`/`.local`/`.internal`, loopback/private/link-local/CGNAT/reserved/IPv4-mapped IPs both before and after extractor resolution; rejects playlists and live streams; enforces `max_upload_mb` via pre-check + progress hook + post-check and `max_video_duration_sec` via pre-check + `ffprobe`; cleans partial files on error).
  - Added `FromUrlRequest` and `POST /api/projects/from-url` matching upload/sample session ownership and model validation rules.
- **`frontend/src/api/client.ts`**, **`frontend/src/components/UploadDropzone.tsx`**, **`frontend/src/App.tsx`**:
  - Added `api.importFromUrl()`, `handleImportUrl()` (turns active Home tab into the imported project tab), and a compact **Or Import From Video URL** strip under the dropzone (YouTube, Instagram, X, TikTok, direct MP4 & more via `yt-dlp`).
  - Fixed `handleTargetLangChange()` so switching to `od-IN` or `ml-IN` automatically switches `ttsModel` to `bulbul:v4-flash` when selecting a Flash-only voice instead of leaving `bulbul:v4-pro` selected.
- **`backend/tests/test_pipeline_mock.py`**:
  - Updated speaker catalog assertions for the 39 Flash-only voices (exact language breakdown, no guessed genders, Pro rejection, Flash acceptance for `ipsita_or_customer` / `od-IN`) and added `test_url_import_ssrf_guards_and_endpoint()`.

### `d67a845` — Saaras v4 Batch API for `> 30 s` Audio (Zero Chunk-Edge Splits)
- **`backend/adapters/sarvam_stt.py`**:
  - Added `transcribe_file_batch()` implementing the official `/speech-to-text/job/v1` lifecycle (`POST` init -> `upload-files` -> HTTPS `PUT` with `x-ms-blob-type: BlockBlob` on Azure -> `start` -> poll `/status` -> `download-files` -> HTTPS `GET` JSON result without leaking API key), cached under `stt_batch` in `api_cache`.
  - Updated `transcribe_file()` to route live `> 30 s` clips through the single-pass Batch API so `saaras:v4` hears the entire video at once (eliminating 28 s chunk-edge artifacts like `for. film.` and `and then / This`), with automatic fallback to chunked REST on error.
  - Reports live `0/4 -> 4/4` progress events to `PipelineMap`'s `Saaras STT` node.
- **`backend/tests/test_pipeline_mock.py`**: Added mocked-HTTP unit test verifying the full 5-step Batch API flow, Azure `BlockBlob` header, API-key isolation on storage URLs, caching, and segment output.

### `1ad3bb8` — Complete-Sentence STT Regrouping & Full-Script Meaning Check in `sarvam-105b`
- **`backend/adapters/sarvam_stt.py`**:
  - Rewrote `group_words_into_segments()` so it never chops mid-clause at `7.5 s` (`pause_split_ms=500`, `target_max_ms=12500`, `max_chars=220`) and backtracks to the best comma/clause/pause boundary when a run-on exceeds limits.
  - Added `_is_dangling_token()` (never splits mid-phrase on bare numbers or function words; still splits on terminated numbers like `24.` / `144.`) and spurious chunk-edge period repair only when followed by a lowercase word (fixes `for. film.` -> `for film.` while preserving `going on. But`).
  - Verified on all `263` real cached *Andrew Bond* STT words: cleanly collapsed `15` broken fragments into **`12` complete sentences** (all `<= 204` chars).
- **`backend/adapters/sarvam_llm.py`**:
  - Added `full_source_script` to the `sarvam-105b` user payload and updated rule `0` (`FULL-SCRIPT MEANING CHECK`) so Mayura's `translated_draft` is treated as a starting reference and corrected against the full transcript when literal, awkward, or mistranslated (e.g., idioms or increments like `"going up by 30"`).
  - Softened rule `3` (`TIMING BUDGET`) so meaning and grammar are never broken just to hit `max_words`.

### `5176b2e` — Language-Aware Localization Style Label & LLM Prompt
- **`frontend/src/components/DubConfigBar.tsx`**: Made the `hinglish_creator` style label and hint dynamic based on `targetLang`: `hi-IN` keeps `Hinglish Creator`, `en-IN` shows `Conversational Creator`, and any other language (e.g., `mr-IN`) shows `<Language> Creator (Code-Mix)` (e.g., `Marathi Creator (Code-Mix)`).
- **`backend/adapters/sarvam_llm.py`**: Stopped passing the word `"Hinglish"` inside the `sarvam-105b` system prompt for non-Hindi targets; non-Hindi/non-English targets now explicitly request `<Language> + English code-mixed creator vibe ... — do not mix in Hindi`. Internal style ID `hinglish_creator` stays unchanged for backward compatibility.

### `6fe6187` — Live Sub-Step Progress Percentages on Slow Pipeline Stages
- **`backend/adapters/sarvam_stt.py`**, **`backend/adapters/sarvam_prism.py`**, **`backend/core/segment_pipeline.py`**, **`backend/core/job_runner.py`**:
  - Added optional `on_progress(done, total)` callbacks on `Saaras STT` chunk loops (`30% -> 49%`), `Sarvam Prism` batch loops (`58% -> 63%`), and `Bulbul TTS` segment synthesis (`76% -> 89%`).
  - Progress text now reports exact counters and percentages (e.g., `Dubbing (bulbul:v4-pro) — 7/15 (47%)`).
- **`frontend/src/App.tsx`**, **`frontend/src/components/PipelineMap.tsx`**:
  - Passed real backend `progress_step` and `progress_pct` through once the paced animation catches up to the active step (instead of freezing at static stage %).
  - Added an inline percentage badge (`47%`), counter (`7/15 · v4-pro`), and glowing mini progress bar directly inside active `Saaras STT`, `Sarvam Prism`, and `Bulbul TTS` nodes.

### `38e72bc` — Exact Raw Clean Voice by Default (All Filters Opt-In Under Advanced Settings)
- **`backend/core/media_engine.py`**: Added `_build_clean_passthrough_wav()` and gated all DSP (`trim_edge_silence_adaptive`, `compress_internal_pauses`, `rubberband`/`atempo`, RMS normalize, FIR EQ, loudness match, soft limiter, bed ducking, ghost-voice cut) behind `advanced_filters: bool = False`. Default (`False`) preserves Bulbul's native sample rate, fixes `np.rint(stereo * 32768.0)` rounding for `0 LSB` bit-exact PCM equality, and queues overflowing clean lines sequentially back-to-back instead of cutting mid-sentence (only fading `10 ms` if audio exceeds the video end). On `3423378becc0`: `14/15` segments verified `max_lsb_diff=0` (`seg[14]` runs `0.557 s` past `73.67 s` video end).
- **`backend/db/models.py`**, **`backend/core/job_runner.py`**, **`backend/main.py`**: Defaulted `advanced_filters=False`, `original_duck_volume=0.0`, `eq_match_strength=0.0`, `vocal_suppress_bed=False`, `dynamic_ducking=False` on both auto-dub and `/export`.
- **`frontend/src/components/LiveTonePanel.tsx`**, **`frontend/src/components/ExportModal.tsx`**, **`frontend/src/components/DualVideoPlayer.tsx`**, **`frontend/src/components/PipelineMap.tsx`**, **`frontend/src/types/index.ts`**, **`frontend/src/api/client.ts`**, **`frontend/src/App.tsx`**:
  - Default UI displays **`Exact Clean Voice`** (`RAW BULBUL · 0 FILTERS`) with all extra DSP controls hidden behind an opt-in **`Advanced Audio Processing`** toggle (default OFF).
  - Updated `DualVideoPlayer` cache key (`mixSig`) and `PipelineMap` `Clean Voice` node label.
- **`backend/tests/test_audio_master.py`**, **`backend/tests/test_media_engine.py`**: Passed `advanced_filters=True` on existing DSP tests and added `test_build_master_default_is_exact_raw_passthrough()` verifying bit-exact PCM equality.

### `f471403` — Clean Generated Voice by Default & Residue Cleanup
- **`backend/adapters/sarvam_tts.py`**, **`backend/db/models.py`**, **`backend/core/job_runner.py`**:
  - Upgraded TTS/master sample rate defaults from `22050 Hz` to `48000 Hz` (for 48 kHz sources) / `44100 Hz` (`24000 Hz` when streaming).
  - Changed default `eq_match_strength` from `0.90` to `0.0` (pure generated voice unless the user turns Tone Match on).
  - Added per-project `_REBUILD_LOCKS` around `rebuild_and_export()` to prevent overlapping WAV write races.
- **`backend/core/audio_master.py`**:
  - Set `DEFAULT_EQ_MATCH_STRENGTH = 0.0`.
  - Fixed `build_rubberband_filter()` to use `:transients=smooth:detector=soft` (prevents `librubberband` `0.00 dBFS` onset impulse pops).
- **`backend/core/media_engine.py`**:
  - Replaced whole-clip `tanh(1.15x)/tanh(1.15)` in `_soft_peak_limit()` with a true unity-gain knee limiter (`0.00 dB` shift below `72%` of ceiling).
  - Stopped `_normalize_segment_array()` from altering segments already within `±2.0 dB` of `-16.5 dBFS`, and bypassed FFmpeg entirely when `speed_factor <= 1.02` and `sr == master_sample_rate`.
  - Added `-6 dB` headroom + `55 Hz` HPF + `pcm_s24le` intermediate + `soxr` 28-bit resampling when stretching, gentler `pause_compression=0.48`, atomic WAV writes, and `256k` AAC export.
  - Deleted dead duplicate `_build_atempo_chain()`.
- **`frontend/src/components/LiveTonePanel.tsx`**, **`frontend/src/components/ExportModal.tsx`**: Defaulted `eqMatch` to `0.0`.
- **`frontend/src/components/UploadDropzone.tsx`**, **`frontend/src/App.tsx`**: Removed unused `sttModel`, `translateModel`, `emotionEngine`, and `llmModel` residue props left after removing the legacy linear progress grid.

### `18086d3` — Fresh Clean `dev` Copy — Pipeline Map Animations & New Tabs at Top Only
- **`frontend/src/components/PipelineMap.tsx`**: Added the animated branching SVG DAG pipeline map tailored strictly to clean `dubsync-studio`'s real stack (`FFmpeg` -> `Saaras STT` + `Prosody DSP` -> `Translate` + `Sarvam Prism` -> `Sarvam 105B` -> `Bulbul TTS` -> `Original Bed` + `Master Mix` -> `Mux MP4`), with glowing `<animateMotion>` flow beads and `LOCAL` / `API` badges (no dead MDX-Net / SER / Pedalboard nodes).
- **`frontend/src/index.css`**: Added `pipe-edge-dash`, `pipe-screen-exit` (`750 ms` vanish), and `pipe-studio-enter` (`520 ms` reveal) keyframes/classes.
- **`frontend/src/App.tsx`**:
  - Displayed `PipelineMap` strictly as a full-width centered loading screen (`max-w-5xl`) while processing, with `600 ms` step catch-up pacing, `450 ms` mint `100%` hold, `750 ms` exit fade, and `520 ms` studio reveal.
  - Changed all four new-tab creation paths (`handleNewHomeTab`, `handleOpenProject`, and fallback branches in `handleUpload` / `handleUseSampleVideo`) to prepend `[nextTab, ...prev]` so newly created tabs always appear at the top.
- **`frontend/src/components/UploadDropzone.tsx`**: Removed the legacy inline linear progress bar so no processing box renders at start or end.
