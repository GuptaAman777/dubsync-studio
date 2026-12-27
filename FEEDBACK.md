# DubSync Studio — Sarvam `bulbul:v4-pro` Beta Engineering Report

> Generated automatically on **2026-12-27 12:13 UTC**  
> Mode: `DRY_RUN=true` | Models: `saaras:v4` · `sarvam-105b` · `bulbul:v4-pro` vs `bulbul:v4-flash`

## 1. Aggregate Telemetry & DSP QA Summary

| Metric | Value |
| --- | --- |
| Synthesized segments | 2 |
| Mean TTFA (ms) | 165.0 |
| Mean Latency (ms) | 420.0 |
| p95 Latency (ms) | 420.0 |
| Mean Real-Time Factor (RTF) | 0.18 |
| Timing Fit Rate (≤1.25x atempo) | 100.0% |
| Clipping Flags (≥3 samples ≥0.999) | 0 |
| Abrupt Cutoff Flags | 0 |
| Dead Air Flags | 0 |
| API `warnings` Returned | 0 |
| Credit Ledger (Live / Cache / Mock) | 0 / 0 / 8 (Cap: 5) |

## 2. Tested Projects

| Project | Target Lang | Style | Duration (s) |
| --- | --- | --- | --- |
| demo (`715f993bcd51`) | `hi-IN` | `hinglish_creator` | 6.0 |

## 3. Logged `bulbul:v4-pro` Quirks & Bug Tickets

### [P1] Shout tag volume spike (`prosody`)
- **Ticket ID:** `bug_2f63f2df` | **Segment:** `715f993bcd51_seg_000` | **Logged:** 2026-12-27T12:13:49.146933+00:00
- **Notes:** Repro using key $SARVAM_API_KEY
- **QA Snapshot:** duration=`2331ms`, peak=`-10.1dBFS`, clipping=`0`, cutoff=`False`, warnings=`[]`
- **Sanitized Repro cURL:**
```bash
curl -X POST https://api.sarvam.ai/text-to-speech \
  --max-time 90 \
  -H "api-subscription-key: $SARVAM_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{
  "text": "<shout>वाह दोस्तों, ये तो बिल्कुल कमाल हो गया! [LAUGH]",
  "language_code": "hi-IN",
  "model": "bulbul:v4-pro",
  "speaker": "rehan_hi_social",
  "pace": 1.12,
  "pitch": 0.05,
  "loudness": 1.08,
  "speech_sample_rate": 44100,
  "output_audio_codec": "wav"
}'
```
