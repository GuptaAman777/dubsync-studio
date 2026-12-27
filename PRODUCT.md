# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

Indian content creators, podcasters, and educators dubbing short or multi-speaker creator videos, reels, and explainers into regional Indian languages without losing natural pacing, vocal energy, or original music and ambience.

## Product Purpose

DubSync Studio turns a creator video into prosody-preserving dubs across 11 target Indian languages (with 23 source languages supported via Saaras STT and Content Studio). Success means dubbed lines sound expressive and natural, fit their original video slots without harsh time-stretching, preserve background audio when available, and let creators fix individual lines cheaply instead of re-dubbing the whole clip.

## Positioning

Unlike all-or-nothing auto-dubbers that produce flat delivery and force full-clip regeneration for a single bad line, DubSync Studio pairs:
- **Exact Clean Voice by default** (bit-exact `bulbul` PCM passthrough at native `48 kHz` / `44.1 kHz` with zero FFmpeg speed-stretch filters), backed by closed-loop AI self-trim (`sarvam-105b`) and native Bulbul `pace` auto-fit.
- **Line-level editing and SHA-256 caching** so tweaking one segment's script, emotion/sound tags, voice, pace, pitch, or loudness only re-dubs that single line.
- **Local 0-credit AI stem separation** (`UVR-MDX-NET-Inst_HQ_3.onnx` on GPU/CPU, gracefully gated on CPU-only cloud hosts without ML weights).
- **Side-by-side A/B comparison** (`bulbul:v4-pro` vs `v4-flash` vs `v3`, plus opt-in Sarvam Content Studio benchmark).

## Operating Context

- **Inputs:** Local video uploads (`.mp4`, `.mov`, `.mkv`, `.webm`), SSRF-hardened URL import via `yt-dlp`, or the bundled 73.7s sample test reel.
- **Sarvam AI stack (6 products):** `saaras:v4`/`v3` (STT & diarization), `mayura:v1`/`sarvam-translate:v1` (draft translation), `sarvam-prism` (emotion & sound-cue scoring with zero-credit `local_dsp` fallback), `sarvam-105b` (localization & overflow self-trim), `bulbul:v4-pro`/`v4-flash`/`v3` (expressive TTS), and opt-in Content Studio dubbing benchmark.
- **Modes:** Local unrestricted studio (optional GPU stems, `.env` key) and hosted Railway CPU-only demo (`PUBLIC_DEMO_SHARED_KEY=true`, `50 MB` / `120s` caps, `100`-call session cap, Fernet-encrypted BYOK override via signed `HttpOnly` cookie, automatic session-end wipe).
- **Export & QA:** Lossless `-c:v copy` `.mp4`, master `.wav`, dubbed/bilingual `.srt`, live `Beta X-Ray` telemetry drawer (TTFA, p95, RTF, credit ledger, sanitized `$SARVAM_API_KEY` cURL repros), and 1-click `FEEDBACK.md` export.

## Capabilities and Constraints

- Target UI must strictly distinguish `bulbul:v4-pro` (supports inline `<emotion>` & `[SOUND]` tags, 500-char limit) from `bulbul:v4-flash` / `bulbul:v3` (no tags; stripped automatically, 2500-char limit).
- Hosted CPU-only deployments without ML stem weights gate **Preserve Original Background** off to avoid Mid/Side vocal bleed.
- `DRY RUN` mode runs at 0 Sarvam credits; live calls are ledger-tracked against configurable caps.
- API keys must never be exposed to the browser, logs, cURL repros, or `FEEDBACK.md`.
- Multi-speaker diarization supports 1–4 speakers with preview clips, gender filtering, and zero-STT-rerun voice reassignment.
- Not used in this product: `Token Factory`, `Voice Agents`, `Dictate`, `Document AI`, or `Cowork`.

## Brand Commitments

- **Name:** DubSync Studio
- **Voice:** Direct, plain-English, creator-friendly studio language. Name actions explicitly (`Re-Dub Line`, `Download Video`, `Preserve Original Background`) and explain cost/credit impact honestly (`0 credits`, `DRY RUN`, `LIVE`).
- **Hackathon context:** Built for the Sarvam Year-End Hackathon using 6 Sarvam AI products.

## Evidence on Hand

- Live hosted demo URL: `https://dubsync-studio-production.up.railway.app`
- Three 60 fps walkthrough videos in `docs/demo/` and `backend/static/demos/` (12-language audio tracks in-app).
- Bundled sample video (`73.7s`, `13.5 MB`).
- Verified backend test suite (`86/86` `pytest` tests per README) and production Vite/TypeScript build.

## Product Principles

1. **Zero surprise credits:** Surface mode (`DRY RUN` vs `LIVE`), ledger counts, and zero-credit local operations before spending API calls.
2. **Unprocessed fidelity first:** Keep raw Bulbul voice unmodified by default; gate mastering DSP behind explicit opt-in controls.
3. **Surgical edits over full re-runs:** Make single-line edits, previews, and A/B checks instantaneous and isolated without invalidating cached segments.
4. **Honest hardware & model limits:** Disable or clearly disclose unsupported features (CPU-only stems, non-tag voices, missing native voices) rather than failing silently.
5. **Multilingual parity:** Maintain full key parity across all 24 UI locales, including RTL layout support for Kashmiri, Sindhi, and Urdu.

## Accessibility & Inclusion

- 24/24 UI locales supported with lazy-loaded dictionaries and dynamic `lang`/`dir` attributes (`dir="rtl"` for `ks`, `sd`, `ur`).
- WCAG AA text contrast (≥ 4.5:1 for normal text, ≥ 3:1 for large text) across dark surfaces.
- Keyboard-operable modals, drawers, tabs, dropdowns, and transport shortcuts (`J`/`L` ±5s), with visible focus rings and an intentional `prefers-reduced-motion` policy.
