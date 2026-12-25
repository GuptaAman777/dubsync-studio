# DubSync Studio — 22 Scheduled Languages Translation Prompt Kit

Copy and paste the **Prompt Template** below into any AI (ChatGPT, Claude, Gemini, Sarvam, etc.) to translate all **239 UI keys** into India's 22 Scheduled Languages at **0 Sarvam API credits**.

> **Tip for best quality:** Ask the AI for **1–2 languages per message** so it doesn't truncate the JSON or drift into robotic textbook wording.

---

## Language Checklist (All 22 Scheduled Languages of India)

Already built in `frontend/src/i18n/`:
- `en` — English (source template)
- `hi` — हिन्दी (Natural everyday Hindi)
- `hinglish` — Hinglish (Roman everyday Hindi)

Remaining **21** Scheduled Languages to generate:

| # | Language | Code | Native Name | Script / Direction |
|---|---|---|---|---|
| 1 | Assamese | `as` | অসমীয়া | Bengali–Assamese (LTR) |
| 2 | Bengali | `bn` | বাংলা | Bengali (LTR) |
| 3 | Bodo | `brx` | बर' | Devanagari (LTR) |
| 4 | Dogri | `doi` | डोगरी | Devanagari (LTR) |
| 5 | Gujarati | `gu` | ગુજરાતી | Gujarati (LTR) |
| 6 | Hindi | `hi` | हिन्दी | *(Done — `frontend/src/i18n/hi.ts`)* |
| 7 | Kannada | `kn` | ಕನ್ನಡ | Kannada (LTR) |
| 8 | Kashmiri | `ks` | کٲشُر / कॉशुर | Perso-Arabic (RTL) or Devanagari |
| 9 | Konkani | `kok` | कोंकणी | Devanagari (LTR) |
| 10 | Maithili | `mai` | मैथिली | Devanagari (LTR) |
| 11 | Malayalam | `ml` | മലയാളം | Malayalam (LTR) |
| 12 | Manipuri (Meitei) | `mni` | ꯃꯩꯇꯩꯂꯣꯟ | Meitei Mayek (LTR) |
| 13 | Marathi | `mr` | मराठी | Devanagari (LTR) |
| 14 | Nepali | `ne` | नेपाली | Devanagari (LTR) |
| 15 | Odia | `or` | ଓଡ଼ିଆ | Odia (LTR) |
| 16 | Punjabi | `pa` | ਪੰਜਾਬੀ | Gurmukhi (LTR) |
| 17 | Sanskrit | `sa` | संस्कृतम् | Devanagari (LTR) |
| 18 | Santali | `sat` | ᱥᱟᱱᱛᱟᱲᱤ | Ol Chiki (LTR) |
| 19 | Sindhi | `sd` | سنڌي / सिन्धी | Perso-Arabic (RTL) or Devanagari |
| 20 | Tamil | `ta` | தமிழ் | Tamil (LTR) |
| 21 | Telugu | `te` | తెలుగు | Telugu (LTR) |
| 22 | Urdu | `ur` | اردو | Perso-Arabic (RTL) |

---

## Prompt Template (Copy Everything Below)

```text
Translate the JSON UI dictionary below for "DubSync Studio" (an AI video dubbing app for Indian creators) into: <LANGUAGE_NAME> (<LOCALE_CODE>).

STRICT TONE & QUALITY RULES (VERY IMPORTANT):
1. Use NATURAL, EVERYDAY, CONVERSATIONAL phrasing — how real speakers actually talk and use apps on their phone.
2. Do NOT use stiff, textbook, overly formal, or heavy Sanskritized/Persianized words (for example in Hindi: say "सेटिंग्स" not "विन्यास", "एक्सपोर्ट" not "निर्यात", "डाउनलोड" not "अवतरण", "प्रोसेस हो रहा है" not "प्रसंस्करण", "API की" not "प्रमाणीकरण कुंजी", "फोन" not "दूरभाष"). Apply the exact same everyday principle to <LANGUAGE_NAME>.
3. Keep familiar tech/product terms natural in the target script or English where real users expect them:
   - Keep untranslated verbatim: DubSync Studio, Sarvam, Sarvam AI, Content Studio, DRY RUN, LIVE, MP4, MOV, MKV, WebM, WAV, SRT, AAC, .m4a, FFmpeg, -c:v copy, cURL, FEEDBACK.md, API, STT, LLM, TTS, QA, P0–P3, PRO, FLASH, v3, v4-pro, A/B, Beta X-Ray, language_code, bulbul:v4-pro, bulbul:v4-flash, mayura:v1.
   - Keep currency & symbols verbatim: ₹, %, ×, →, ·
4. NEVER translate, rename, or remove placeholders in curly braces:
   {hours}, {model}, {pct}, {count}, {lang}, {mb}, {sec}, {size}, {mult}
5. Keep button labels and badges SHORT (roughly the same length as English so they fit on mobile).
6. Output ONLY a single valid JSON object with the exact same 239 keys — no explanations, no missing keys, no extra keys.

SOURCE JSON (en):
{
  "top.dry": "DRY",
  "top.dryRun": "DRY RUN",
  "top.live": "LIVE",
  "top.cache": "Cache",
  "top.export": "Export",
  "top.exportTitle": "Export MP4, WAV & SRT",
  "top.xray": "Beta X-Ray",
  "top.xrayShort": "X-Ray",
  "top.xrayTitle": "Open Beta X-Ray QA Drawer",
  "top.settings": "Settings",
  "top.settingsTitle": "Studio Settings & API Key",
  "top.uiLang": "App language",
  "tabs.home": "Home",
  "tabs.video": "Video",
  "tabs.tabs": "TABS",
  "tabs.newHome": "New Home tab",
  "tabs.uploadLibrary": "Upload / Library",
  "tabs.renamePlaceholder": "Rename tab",
  "tabs.renameHint": "Double-click or tap pencil to rename",
  "tabs.expand": "Expand sidebar",
  "tabs.collapse": "Collapse sidebar",
  "tabs.closeHome": "Close Home tab",
  "tabs.closeTab": "Close tab (project stays saved)",
  "app.tempWarningTitle": "Heads up — temporary session:",
  "app.tempWarningBody": "Closing this browser or clearing cookies will lose access, and hosted files auto-delete after {hours}h. Export your .mp4 / .wav / .srt before leaving!",
  "app.clearSession": "Clear my session now",
  "app.loadingProject": "Loading project...",
  "app.uploadAnother": "+ Upload another video",
  "app.deleteVideo": "Delete video",
  "config.changed": "SETTINGS CHANGED",
  "config.title": "Dub Settings",
  "config.targetVoice": "Target & Voice",
  "config.targetLang": "Target Language",
  "config.style": "Localization Style",
  "config.voiceModel": "Voice & Model",
  "config.loadingVoices": "Loading voices...",
  "config.selectVoice": "Select voice...",
  "config.redub": "Re-Dub",
  "config.redubVideo": "Re-Dub Video",
  "config.redubbing": "Re-Dubbing… {pct}%",
  "config.voiceGender": "Voice Gender",
  "config.allVoices": "All Voices",
  "config.male": "Male",
  "config.female": "Female",
  "config.matchingVoices": "{count} matching voices",
  "config.matchingVoiceOne": "1 matching voice",
  "config.showCross": "Show cross-lingual v4 voices",
  "config.noNativeV4": "No native {lang} v4 voice yet — pick any PRO or FLASH voice with language_code={lang}",
  "config.orClassicV3": " (or a Classic v3 multilingual voice).",
  "config.style.hinglish_creator": "Hinglish Creator",
  "config.style.natural_hindi": "Natural Spoken",
  "config.style.formal_explainer": "Formal Explainer",
  "config.style.regional_colloquial": "Regional Colloquial",
  "drop.readyToDub": "READY TO DUB",
  "drop.tryIt": "TRY IT · NO KEY NEEDED FOR DEMO",
  "drop.title": "Drop a creator video to start dubbing",
  "drop.subtitle": "Supports MP4, MOV, MKV, and WebM. Without your own API key, it runs safely in DRY RUN mode (0 credits).",
  "drop.maxSize": "Max {mb} MB",
  "drop.maxDur": "Max {sec}s",
  "drop.autoClean": "Auto-cleans after {hours}h",
  "drop.autoDubBtn": "Auto-Dub Video with {model}",
  "drop.pipelineError": "Pipeline error:",
  "drop.processing": "Processing...",
  "drop.savedVideos": "Saved Videos",
  "drop.deleteTitle": "Delete video & free disk space",
  "drop.howItWorks": "How it works",
  "drop.howItWorksSub": "Three simple steps from raw creator video to expressive dubbed clip.",
  "drop.step1Title": "Upload your clip",
  "drop.step1Desc": "Drop any MP4, MOV, MKV or WebM. Audio is split locally via FFmpeg (0 credits).",
  "drop.step2Title": "Fix just 1 line",
  "drop.step2Desc": "Open any segment, edit native script & emotion tags, and re-dub only that line.",
  "drop.step3Title": "Compare & export",
  "drop.step3Desc": "Test Pro vs. Flash baseline, tune background ducking %, and download MP4, WAV & SRT.",
  "drop.heroTagline": "Turn any creator video into natural Indian-language dubs with full control over every single line, emotion, and voice.",
  "drop.heroBadge": "CHECKPOINT 2",
  "drop.heroTitle": "Dub creator videos into natural Indian voices",
  "drop.chipFlat": "Flat voice →",
  "drop.chipRedo": "Redo whole clip →",
  "drop.chipRedoVal": "1-line re-dub",
  "drop.chipKeys": "Shared keys →",
  "drop.chipKeysVal": "encrypted private sessions",
  "drop.step.extract": "Extract Audio",
  "drop.step.transcribe": "Transcribe",
  "drop.step.translate": "Translate",
  "drop.step.prosody": "Prosody DSP",
  "drop.step.emotions": "Emotions",
  "drop.step.localize": "Localize",
  "drop.step.dubExpressive": "Expressive Dub",
  "drop.step.dubFast": "Fast Dub",
  "drop.step.dubClassic": "Classic Dub",
  "drop.step.mux": "Mux Video",
  "drop.status.uploaded": "uploaded",
  "drop.status.processing": "processing",
  "drop.status.completed": "completed",
  "drop.status.error": "error",
  "player.original": "Original Audio",
  "player.dubbed": "Dubbed ({model})",
  "player.sideBySide": "Side-by-Side",
  "player.liveSubs": "Live Subs",
  "player.origVol": "Original Audio",
  "player.dubVol": "Dubbed (Pure Voice)",
  "player.stereoSplit": "Stereo L/R Split",
  "player.centerMix": "Center Mix",
  "player.origLDubR": "Orig L · Dub R",
  "player.dubLOrigR": "Dub L · Orig R",
  "seg.title": "Timeline Segments",
  "seg.expandAll": "Expand all",
  "seg.collapseAll": "Collapse all",
  "seg.tightenText": "Tighten text",
  "seg.flag": "Flag",
  "seg.originalTranscript": "Original Transcript",
  "seg.draft": "draft:",
  "seg.dubbedScript": "Dubbed Script",
  "seg.noEmotionTag": "No emotion tag",
  "seg.noTagsModel": "No emotion/sound tags on {model} (automatically stripped)",
  "seg.pace": "Pace",
  "seg.pitch": "Pitch",
  "seg.play": "Play {model}",
  "seg.pause": "Pause {model}",
  "seg.redubLine": "Re-Dub Line",
  "seg.abCompare": "A/B Compare",
  "cs.badge": "6TH PRODUCT · OPT-IN BENCHMARK",
  "cs.title": "Sarvam Content Studio Dubbing",
  "cs.ready": "READY",
  "cs.audioOnly": "Audio Only",
  "cs.fast": "FAST",
  "cs.audioSub": "~{size} · remuxed locally",
  "cs.fullVideo": "Full Video",
  "cs.slower": "SLOWER",
  "cs.videoSub": "{size} · takes more time",
  "cs.estCostHeader": "EST. COST · {sec}S BILLED (₹1 = 1 CREDIT)",
  "cs.costCompare": "Better quality · ~{mult}× more cost",
  "cs.costRegular": " ({mult}× regular)",
  "cs.promoOff": "{pct}% OFF",
  "cs.promoBanner": "Limited-time discount: Content Studio starts at ₹40/min until 31 Dec 2026 (will be ₹80/min later).",
  "cs.csLabelPromo": "Content Studio (₹40/min promo)",
  "cs.csLabelRegular": "Content Studio (₹80/min)",
  "cs.dubsyncEst": "DubSync 5-product est.",
  "cs.sourceLang": "Source language",
  "cs.targetLang": "Target language",
  "cs.autoDetect": "Auto-detect",
  "cs.numSpeakers": "Number of speakers",
  "cs.translationStyle": "Translation style",
  "cs.voice": "Voice",
  "cs.cloneVoice": "Clone speaker voice",
  "cs.cloneHint": "Preserve original speaker identity",
  "cs.videoWarn": "Video takes longer to upload and process on Content Studio than Audio Only, with the same credit cost. Use it when you want Sarvam's direct video export.",
  "cs.audioInfo": "Uploads a compact AAC .m4a audio track only (much faster), then remuxes the dubbed audio back onto your original video locally with FFmpeg -c:v copy (0 extra credits).",
  "cs.runAudio": "Run Audio Only",
  "cs.runVideo": "Run Full Video",
  "cs.retryAudio": "Retry (Audio Only)",
  "cs.retryVideo": "Retry (Full Video)",
  "cs.rerunAudio": "Re-run (Audio)",
  "cs.rerunVideo": "Re-run (Video)",
  "cs.videoSlowNote": "Video mode takes longer to upload & export than Audio Only.",
  "cs.videoShortNote": "Video takes more time to upload & process.",
  "cs.audioShortNote": "Audio Only uploads faster & remuxes locally.",
  "export.kicker": "LOSSLESS MASTER OUTPUT",
  "export.title": "Export Studio",
  "export.subtitle": "Re-mixing & exporting uses local FFmpeg (0 Sarvam credits)",
  "export.ducking": "Original Ambient / BGM Ducking",
  "export.duck0": "0% (Full replace)",
  "export.duck8": "8% (Subtle bed)",
  "export.duck25": "25% (Ambient mix)",
  "export.srtMode": "Subtitle Track (.SRT) Mode",
  "export.srtDub": "Localized Only",
  "export.srtBilingual": "Bilingual (Dub + Orig)",
  "export.rebuild": "Rebuild & Mix Master Outputs (-c:v copy)",
  "export.mp4": "Dubbed .MP4",
  "export.wav": "Stem .WAV",
  "export.srt": "Subtitles .SRT",
  "settings.kicker": "STUDIO PREFERENCES",
  "settings.title": "Studio Settings",
  "settings.loading": "Loading settings...",
  "settings.loadFail": "Could not load current settings, so saving is disabled to prevent overwriting your saved configuration.",
  "settings.retryLoad": "Retry Loading Settings",
  "settings.apiGuard": "API Key & Credit Guard",
  "settings.keyMissing": "KEY MISSING",
  "settings.clear": "Clear",
  "settings.dryTitle": "DRY RUN (0 Credits)",
  "settings.drySub": "Local mocks only",
  "settings.liveTitle": "LIVE API Mode",
  "settings.liveSub": "Uses real Sarvam credits",
  "settings.maxLive": "Max Live API Calls Cap",
  "settings.used": "{count} used",
  "settings.sarvamPipeline": "Sarvam Pipeline",
  "settings.enabledModels": "Enabled TTS Voice Models (show in Voice Cast)",
  "settings.tabLayout": "Tab Layout",
  "settings.layoutVertical": "Vertical Sidebar",
  "settings.layoutVerticalDesc": "More space for long names & renaming",
  "settings.layoutHorizontal": "Horizontal Strip",
  "settings.layoutHorizontalDesc": "Compact browser-style tabs on top",
  "settings.advanced": "Advanced",
  "settings.close": "Close",
  "settings.save": "Save Settings",
  "settings.saved": "Saved!",
  "settings.sttModel": "STT Model",
  "settings.llmModel": "LLM Model",
  "settings.abBaseline": "A/B Baseline",
  "settings.streaming": "HTTP Streaming (v4-pro)",
  "settings.ttsTimeout": "TTS Timeout (s)",
  "settings.sttTimeout": "STT Timeout (s)",
  "settings.llmTimeout": "LLM Timeout (s)",
  "settings.parallelism": "TTS Parallelism",
  "settings.limits": "Upload & Cleanup Limits",
  "settings.localData": "Local Data Usage",
  "ab.kicker": "A/B COMPARE · 1 LINE",
  "ab.title": "Choose Model, Language & Voice",
  "ab.step1": "1 · Model",
  "ab.step2": "2 · Language",
  "ab.step3": "3 · Gender & Voice",
  "ab.cancel": "Cancel",
  "ab.generate": "Generate Compare",
  "flag.kicker": "BETA FEEDBACK",
  "flag.title": "Flag {model} Quirk",
  "flag.severity": "Severity",
  "flag.category": "Category",
  "flag.fieldTitle": "Title",
  "flag.notes": "Notes (auto-attaches sanitized cURL & DSP QA snapshot)",
  "flag.cancel": "Cancel",
  "flag.submit": "Log Ticket",
  "flag.saving": "Logging...",
  "xray.kicker": "SPECIAL TRACK · TELEMETRY",
  "xray.title": "Beta X-Ray · {model} QA",
  "xray.ledger": "Credit Protection Ledger",
  "xray.liveCalls": "Live Calls",
  "xray.cacheHits": "Cache Hits",
  "xray.mockCalls": "Mock Calls",
  "xray.inspector": "Inspector",
  "xray.curl": "Sanitized Repro cURL",
  "xray.rawQa": "Raw QA & Warnings",
  "xray.logged": "Logged Quirks ({count})",
  "xray.noBugs": "No quirks flagged yet. Use Flag on any segment card to log P0–P3 issues.",
  "xray.exportBtn": "Export FEEDBACK.md (1-Click)",
  "xray.exportedBtn": "FEEDBACK.md Generated!",
  "footer.poweredBy": "powered by",
  "footer.uiCredit": "UI design language inspired by and credited to the",
  "footer.uiCreditEnd": "Visual theme & design credit belong to Sarvam.",
  "footer.hackathon": "Sarvam Hackathon"
}
```

---

## How to Add Returned Translations Back Into the App

1. Save each returned JSON object as `frontend/src/i18n/<code>.ts` (or just paste it into chat and I'll wire it in for you):

```ts
import type { TranslationDict } from "./en";

export const bn: TranslationDict = {
  // paste returned JSON contents here
};
```

2. Register it in `frontend/src/i18n/index.tsx` inside `UI_LANGUAGES` and `DICTS` (for RTL languages `ur`, `ks`, `sd`, also set `document.documentElement.dir = "rtl"`).
3. Rebuild with `npm --prefix frontend run build` — TypeScript will immediately catch any missing or misspelled key!
