# DubSync Studio — Sarvam `bulbul:v4-pro` Beta Engineering Report

> Generated automatically on **2026-12-25 06:38 UTC**  
> Mode: `DRY_RUN=false` | Models: `saaras:v4` · `sarvam-105b` · `bulbul:v4-pro` vs `bulbul:v4-flash`

## 1. Aggregate Telemetry & DSP QA Summary

| Metric | Value |
| --- | --- |
| Synthesized segments | 20 |
| Mean TTFA (ms) | 1134.0 |
| Mean Latency (ms) | 1185.0 |
| p95 Latency (ms) | 1908.8 |
| Mean Real-Time Factor (RTF) | 0.334 |
| Timing Fit Rate (≤1.25x atempo) | 65.0% |
| Clipping Flags (≥3 samples ≥0.999) | 0 |
| Abrupt Cutoff Flags | 0 |
| Dead Air Flags | 0 |
| API `warnings` Returned | 0 |
| Credit Ledger (Live / Cache / Mock) | 23 / 7 / 6 (Cap: 25) |

## 2. Tested Projects

| Project | Target Lang | Style | Duration (s) |
| --- | --- | --- | --- |
| Dimitri Simones - Video by meechscales (`fd22e10da7d2`) | `hi-IN` | `hinglish_creator` | 61.2 |
| test_clip_6s (`b01a9749190f`) | `hi-IN` | `hinglish_creator` | 6.0 |
| test_clip_6s (`873b04006386`) | `hi-IN` | `hinglish_creator` | 6.0 |

## 3. Logged `bulbul:v4-pro` Quirks & Bug Tickets

### [P2] E2E Test Quirk: Happy prosody check on Segment 1 (`prosody`)
- **Ticket ID:** `bug_aabd5653` | **Segment:** `873b04006386_seg_000` | **Logged:** 2026-12-25T06:16:50.881002+00:00
- **Notes:** Automated E2E verification test quirk logged in DRY_RUN mode.
- **QA Snapshot:** duration=`2331ms`, peak=`-13.04dBFS`, clipping=`0`, cutoff=`False`, warnings=`[]`
- **Sanitized Repro cURL:**
```bash
curl -X POST https://api.sarvam.ai/text-to-speech \
  --max-time 90 \
  -H "api-subscription-key: $SARVAM_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{"text": "<happy>नमस्ते दोस्तों! आज हम एक कमाल की चीज़ बनाने वाले हैं। [LAUGH]", "language_code": "hi-IN", "model": "bulbul:v4-pro", "speaker": "rehan_hi_social", "pace": 1.08, "pitch": 0.05, "loudness": 1.0, "speech_sample_rate": 22050, "output_audio_codec": "wav"}'
```
