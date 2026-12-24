# DubSync Studio — Sarvam API Schema Notes

> Generated strictly from `docs/bulbul_v4_pro.md` (Sarvam Fern preview docs, captured 2026-12-24) and official `docs.sarvam.ai` REST API references. Zero guessed schema fields.

---

## 1. Authentication & Security

- **Auth Header (all REST endpoints):** `api-subscription-key: <SARVAM_API_KEY>`
- Note: `POST /v2/chat/completions` additionally accepts `Authorization: Bearer <key>`, but DubSync Studio standardizes on `api-subscription-key` across all three Sarvam products.
- **Masking rule:** Never expose `SARVAM_API_KEY` to the frontend, logs, SQLite bug exports, or generated cURL commands — always emit `$SARVAM_API_KEY`.

---

## 2. Beta TTS — `bulbul:v4-pro`

| Property | Value |
| --- | --- |
| **Model string** | `bulbul:v4-pro` *(colon, NOT hyphen!)* |
| **REST endpoint** | `POST https://api.sarvam.ai/text-to-speech` |
| **HTTP Stream endpoint** | `POST https://api.sarvam.ai/text-to-speech/stream` *(separately enabled; returns raw audio bytes, `mp3` default)* |
| **WebSocket support** | **NOT available** on `bulbul:v4-pro` |
| **Client timeout** | **90 seconds** (SDK default 60s is too short for Pro) |
| **Max text length** | **500 characters per request**, **tags included**, on both REST and HTTP stream |
| **Required request fields** | `model`, `text`, `language_code`, `speaker` |
| **Default speaker trap** | Omitting `speaker` defaults to `shubh_en_narration_gentle` (English voice) regardless of `language_code`. **Always set `speaker` explicitly.** |
| **Default output (REST)** | JSON `{ "request_id": "...", "audios": ["<base64>"], "warnings": [...] }` (`wav` when `output_audio_codec="wav"`) |
| **Warnings** | REST: `warnings` JSON array in body + `request_id`. Stream: `x-tts-warnings` HTTP response header (JSON list). Always log both. |

### Supported Language Codes (BCP-47, case-sensitive)

| Language | Code |
| --- | --- |
| Hindi | `hi-IN` |
| English (Indian) | `en-IN` |
| Bengali | `bn-IN` |
| Tamil | `ta-IN` |
| Telugu | `te-IN` |
| Gujarati | `gu-IN` |
| Kannada | `kn-IN` |
| Malayalam | `ml-IN` *(use any Pro voice + `language_code="ml-IN"`)* |
| Marathi | `mr-IN` |
| Punjabi | `pa-IN` |
| Odia | `od-IN` *(use any Pro voice + `language_code="od-IN"`)* |

*(Lowercase codes like `hi-in` are rejected.)*

### Optional Pro Request Parameters

| Field | Type / Range | Default | Notes |
| --- | --- | --- | --- |
| `pace` | float `0.5` to `2.0` | `1.0` | Speech speed |
| `pitch` | float `-0.5` to `0.5` | `0.0` | Deeper or higher; keep changes small |
| `loudness` | float `0.1` to `2.5` | `1.0` | Output volume |
| `speech_sample_rate` | int `8000, 16000, 22050, 24000` (REST also `32000, 44100, 48000`) | `22050` | Hz |
| `output_audio_codec` | `wav`, `mp3`, `aac`, `flac`, `opus`, `linear16`, `mulaw`, `alaw` | `wav` (recommended for editing) | `opus` requires a non-default sample rate |
| `dict_id` | string `^p_[0-9a-f]{8}$` | none | Pronunciation dictionary ID for brands/names |

### Parameters With NO Effect on `bulbul:v4-pro` (DO NOT send or expect change)

- `temperature` — ignored on Pro
- `enable_preprocessing` — ignored on Pro
- `enable_cached_responses` — ignored on Pro

### Expressive Inline Tags (Exact 12 — English Only)

**8 Emotion Tags** (place before sentence; fade over long text; optionally close e.g. `</sad>` to end early):
- `<happy>`, `<sad>`, `<angry>`, `<fear>`, `<confused>`, `<lust>`, `<whisper>`, `<shout>`

**4 Sound Tags** (never closed; place exactly where sound should occur, usually at a pause):
- `[LAUGH]`, `[CRY]`, `[SIGH]`, `[COUGH]`

**Tag & Text Rules:**
- At most 1 emotion tag and 1–2 sound tags per sentence.
- Tags count toward the 500-char limit.
- Never send emotion tags with no spoken words (returns `400`).
- Never send unsupported tags (`[YAWN]`, `[/LAUGH]`, SSML, HTML, Markdown, `(whispering)`) — they get read aloud verbatim.
- Write each language in its native script (even for Indian names/places inside English text, e.g., `वाराणसी`). Do not romanize Indic words.
- Dates/numbers: write naturally (`3 November`, not `3/11`).
- Reliability notes: `<happy>`, `<angry>`, `<shout>` are most reliable; `[CRY]`, `[COUGH]`, `<lust>` may need multiple takes.

### Supported Speakers (Pro-Compatible Catalog)

> Do **NOT** use the 39 Odia/Telugu/Kannada/Tamil/Malayalam voices added in Dec 2026 — those are Flash-only and return `400` on `bulbul:v4-pro`.

Curated defaults by use case/language:
- **Hindi / Hinglish Creator & Reels:** `rehan_hi_social`, `shalini_hi_social`, `chirag_hi_social`, `ritu_hi_social_lively`, `sunny_hi_reels`, `vipul_hi_social`, `suhani_hi_social`, `ratan_hi_social`
- **Podcast & Conversational:** `ritu_hi_conversation`, `simran_hi_conversation`, `mohit_hi_conversational`, `sarika_hi_conversation`, `roopa_hi_conversational`, `dev_en_conversational`, `deven_en_conversation`
- **Friendly Companion:** `aparna_en_companion`, `roopa_hi_companion`, `suman_hi_companion`, `shalini_hi_companion`, `shubh_enhi_companion`, `simran_en_therapist`
- **Soft / Whisper-like:** `simran_hi_latenight`, `ratan_hi_latenight_warm`, `chandrika_en_stories`, `ratan_hi_latenight`, `roopa_hi_narration`, `sanchita_enhi_companion`, `neha_en_latenight`
- **Horror / Suspense:** `mukul_hi_suspense`, `rustom_en_suspense`, `aravind_ta_suspense`, `varun_en_suspense`, `bimal_bn_suspense`, `shubh_hi_stories_mixed`
- **Documentary & Narration:** `anand_hi_documentary`, `mahesh_hi_documentary`, `ratan_hi_documentary`, `simran_hi_narration`, `girish_en_documentary`, `shubh_en_narration`
- **Ads & Promos:** `ishita_hi_ads_informal`, `shubh_hi_ads`, `sunny_hi_ads`, `ritu_hi_ads_informal`, `sanchita_hi_ads_formal`, `mukul_hi_ads`, `varun_en_ads`, `aryaman_hi_ads`, `nachiket_en_ads`, `ishita_hi_ads`, `simran_en_ads`
- **News & Anchors:** `ashok_hi_news`, `shreya_hi_news`, `anand_hi_news`, `simran_hi_news`, `simran_hi_news_breaking`
- **Sports:** `ratan_hi_sports`, `ashwin_en_sports_energetic`, `ashwin_en_sports`, `shubh_en_sports`
- **EdTech:** `shruti_hi_edtech`, `ishita_hi_edtech`, `ritu_hi_edtech`, `sanchita_hi_edtech`, `payal_en_edtech`, `shabana_en_edtech`, `kalpit_en_edtech`
- **Kids & Character:** `chhavi_hi_kids`, `kunal_hi_kids`, `ashok_hi_character`, `ritu_hi_kids`, `advait_hi_character`, `nupur_en_kids`
- **Devotional:** `girish_hi_devotional`, `nachiket_hi_devotional`, `ratan_hi_devotional`, `mani_hi_devotional`, `ishita_hi_devotional`, `shubh_hi_devotional`
- **Romantic:** `sanchita_hi_romantic`, `ishita_enhi_companion`
- **Regional Narration:**
  - Marathi: `mrunal_mr_narration`, `mukul_mr_stories`
  - Tamil: `gokul_ta_narration`
  - Telugu: `kavitha_te_narration`, `tarun_te_narration`
  - Kannada: `suchitra_kn_narration`
  - Punjabi: `harpreet_pa_narration`
  - Bengali: `bimal_bn_suspense`
  - Odia / Malayalam: any Pro voice + explicit `language_code` (`od-IN` / `ml-IN`)

### Error Codes on `bulbul:v4-pro`

| Status | Meaning |
| --- | --- |
| `400` | Text > 500 chars, tags-only text, invalid voice/language/setting, or streaming not enabled |
| `403` | Missing or invalid `api-subscription-key` |
| `422` | `bulbul:v4-pro` not enabled for account |
| `429` / `503` / `504` | Rate limit / busy / timeout — retry with backoff, honoring `Retry-After` header |

---

## 3. Public Baseline TTS — `bulbul:v4-flash`

| Property | Value |
| --- | --- |
| **Model string** | `bulbul:v4-flash` *(or legacy `bulbul:v3`)* |
| **REST endpoint** | `POST https://api.sarvam.ai/text-to-speech` |
| **Max text length** | 2,500 chars (REST) |
| **Voice compatibility** | Shares the exact same voice IDs as `bulbul:v4-pro` (strip Pro emotion/sound tags before calling baseline so tags are not read aloud!) |

---

## 4. Speech-to-Text — Saaras (`saaras:v4`)

| Property | Value |
| --- | --- |
| **Model string** | `saaras:v4` *(default, latest; `saaras:v3` is legacy)* |
| **REST endpoint** | `POST https://api.sarvam.ai/speech-to-text` (`multipart/form-data`) |
| **Max duration (REST)** | **30 seconds per request** — longer audio MUST be chunked on silence boundaries via FFmpeg `silencedetect` |
| **Key form fields** | `file`, `model="saaras:v4"`, `mode="transcribe"` (also `translate`, `verbatim`, `translit`, `codemix`), `language_code` (BCP-47 or `"unknown"` for auto-detect), `timestamp_granularity="word"` (returns `words: [{text, start, end}]`) or `"segment"` (returns `segments`) |
| **Legacy timestamps** | `with_timestamps=true` returns parallel lists (deprecated in favor of `timestamp_granularity`) |
| **Response fields** | `request_id`, `transcript`, `language_code`, `language_probability`, `words` / `segments` |

---

## 5. LLM — Sarvam-105B (`sarvam-105b`)

| Property | Value |
| --- | --- |
| **Model string** | `sarvam-105b` *(flagship, 128K ctx)* or `sarvam-105b-conversations` *(dialogue-tuned, 32K ctx, reasoning off)* |
| **REST endpoint** | `POST https://api.sarvam.ai/v2/chat/completions` *(OpenAI-compatible; `/v1` is legacy)* |
| **Auth header** | `api-subscription-key: <SARVAM_API_KEY>` *(also supports `Authorization: Bearer`)* |
| **Usage in DubSync** | 1 batched call per video returning strict JSON: `dub_text` (native script, duration-aware), `emotion_label`, `emotion_tag` (from the exact 8 Pro emotion tags or `null`), `sound_tags` (from the exact 4 Pro sound tags), `pro_params` (`pace`, `pitch`, `loudness`), and `speaker_id`. |
| **Important constraint** | Ensure final `tagged_text` length <= **500 chars** (tags included) per segment and uses native script for Indic words/names. |
