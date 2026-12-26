# DubSync Studio Dev — Local Change Log

Clean copy of [dubsync-studio](file:///home/guptaaman/Desktop/dubsync-studio) (`main` @ `1a60798`) on local-only branch **`local/animations-and-tab-order`**.

- Extra local models (`SenseVoiceSmall`, `Kim_Vocal_2.onnx`) and packages (`sherpa-onnx`, `sherpa-onnx-core`, `onnxruntime`, `pedalboard`) were wiped from the machine; the previous experimental tree was archived to `dubsync-studio-dev-OLD`.
- Zero backend changes, zero model additions, zero edits to `railway.json`, `Dockerfile`, or `requirements.txt`.
- Local only — nothing committed to `main`, pushed to GitHub, or deployed to Railway.

---

## 2026-12-26

### Fresh Clean `dev` Copy — Pipeline Map Animations & New Tabs at Top Only
- **`frontend/src/components/PipelineMap.tsx`**: Added the animated branching SVG DAG pipeline map tailored strictly to clean `dubsync-studio`'s real stack (`FFmpeg` -> `Saaras STT` + `Prosody DSP` -> `Translate` + `Sarvam Prism` -> `Sarvam 105B` -> `Bulbul TTS` -> `Original Bed` + `Master Mix` -> `Mux MP4`), with glowing `<animateMotion>` flow beads and `LOCAL` / `API` badges (no dead MDX-Net / SER / Pedalboard nodes).
- **`frontend/src/index.css`**: Added `pipe-edge-dash`, `pipe-screen-exit` (`750 ms` vanish), and `pipe-studio-enter` (`520 ms` reveal) keyframes/classes.
- **`frontend/src/App.tsx`**:
  - Displayed `PipelineMap` strictly as a full-width centered loading screen (`max-w-5xl`) while processing, with `600 ms` step catch-up pacing, `450 ms` mint `100%` hold, `750 ms` exit fade, and `520 ms` studio reveal.
  - Changed all four new-tab creation paths (`handleNewHomeTab`, `handleOpenProject`, and fallback branches in `handleUpload` / `handleUseSampleVideo`) to prepend `[nextTab, ...prev]` so newly created tabs always appear at the top.
- **`frontend/src/components/UploadDropzone.tsx`**: Removed the legacy inline linear progress bar so no processing box renders at start or end.
