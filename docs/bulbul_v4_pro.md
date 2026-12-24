# Bulbul v4 Pro

> Source: `https://sarvam-preview-01a2a6dd-b898-7320-b77f-85dbd2eaa570.docs.buildwithfern.com/api/api-guides-tutorials/text-to-speech/bulbul-v4-pro` (captured 2026-12-24)

Direct an expressive voice performance with emotion and sound tags.
Use `bulbul:v4-pro` for stories, ads and voice-overs. Add emotion and sound tags, write text that performs well, pick a voice by use case, and fix common problems.

Bulbul v4 Pro (`bulbul:v4-pro`) is the expressive Bulbul model. It performs a script instead of only reading it. Add short tags to the text to set the emotion or add a sound. Tags are not spoken.

```text
<happy>You came back! [LAUGH] I knew you would.
```

|                |                                                                                                              |
| -------------- | ------------------------------------------------------------------------------------------------------------ |
| **Best for**   | Stories, audiobooks, audio drama, ads, voice-overs, characters                                               |
| **Languages**  | Hindi, English, Bengali, Tamil, Telugu, Gujarati, Kannada, Malayalam, Marathi, Punjabi, Odia                 |
| **APIs**       | REST (`/text-to-speech`) and HTTP stream (`/text-to-speech/stream`). Not available on WebSocket              |
| **Text limit** | 500 characters per request, tags included, on both APIs                                                      |
| **Voices**     | Bulbul v4 voice IDs (e.g., `aparna_en_companion`) — see Voices by use case below                             |

**Pro or Flash?** Use Pro for recorded content where the performance matters. Use Bulbul v4 Flash for live voice agents, which need a fast reply.

> **Note**
> Bulbul v4 Pro is in limited access. Ask your Sarvam contact to enable it for your account. HTTP streaming is enabled separately, so ask for it if you need it.

## Install the SDK

Bulbul v4 Pro is supported in these alpha versions of the `sarvamai` SDK. Install the exact version, because a normal install gives you the latest stable release.

#### Python

```bash
pip install "sarvamai==0.1.54a1"
```

#### JavaScript

```bash
npm install sarvamai@1.1.27-alpha.1
```

In TypeScript, versions without v4 Pro support report a type error for `bulbul:v4-pro`. cURL needs no SDK.

## Generate a clip

`POST /text-to-speech` returns the finished clip. Pro takes longer than Flash, and the SDKs time out after 60 seconds by default, so these examples set 90.

#### Python

```python
from sarvamai import SarvamAI
from sarvamai.play import save

client = SarvamAI(api_subscription_key="YOUR_SARVAM_API_KEY", timeout=90)

try:
    response = client.text_to_speech.convert(
        text="<happy>You came back! [LAUGH] I knew you would.",
        language_code="en-IN",
        model="bulbul:v4-pro",
        speaker="aparna_en_companion",
    )
    save(response, "output.wav")
    print("Saved output.wav")
except Exception as e:
    print(f"Request failed: {e}")
```

#### JavaScript

```javascript
import { SarvamAIClient } from "sarvamai";
import { writeFileSync } from "fs";

const client = new SarvamAIClient({
  apiSubscriptionKey: "YOUR_SARVAM_API_KEY",
  timeoutInSeconds: 90,
});

try:
  const response = await client.textToSpeech.convert({
    text: "<happy>You came back! [LAUGH] I knew you would.",
    language_code: "en-IN",
    model: "bulbul:v4-pro",
    speaker: "aparna_en_companion",
  });
  writeFileSync("output.wav", Buffer.from(response.audios[0], "base64"));
  console.log("Saved output.wav");
} catch (error) {
  console.error("Request failed:", error);
}
```

#### cURL

```bash
curl -X POST https://api.sarvam.ai/text-to-speech \
  --max-time 90 \
  -H "api-subscription-key: YOUR_SARVAM_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{
    "text": "<happy>You came back! [LAUGH] I knew you would.",
    "language_code": "en-IN",
    "model": "bulbul:v4-pro",
    "speaker": "aparna_en_companion"
  }' | jq -r '.audios[0]' | base64 --decode > output.wav
```

The response can include a `warnings` array, for example when a misspelled or unsupported emotion tag was changed to a supported one, or when part of the audio could not be quality-checked. The audio is still returned. Log `warnings` and the `request_id`, which support needs to trace a request.

## Stream a clip

`POST /text-to-speech/stream` takes the same body and sends audio bytes as they are made, `mp3` by default. Warnings arrive in the `x-tts-warnings` response header, as a JSON list.

#### Python

```python
from sarvamai import SarvamAI

client = SarvamAI(api_subscription_key="YOUR_SARVAM_API_KEY", timeout=90)

try:
    with open("output.mp3", "wb") as f:
        for chunk in client.text_to_speech.convert_stream(
            text="<happy>You came back! [LAUGH] I knew you would.",
            language_code="en-IN",
            model="bulbul:v4-pro",
            speaker="aparna_en_companion",
        ):
            f.write(chunk)
    print("Saved output.mp3")
except Exception as e:
    print(f"Request failed: {e}")
```

#### JavaScript

```javascript
import { SarvamAIClient } from "sarvamai";
import { createWriteStream } from "fs";
import { Readable } from "stream";
import { pipeline } from "stream/promises";

const client = new SarvamAIClient({
  apiSubscriptionKey: "YOUR_SARVAM_API_KEY",
  timeoutInSeconds: 90,
});

try:
  const response = await client.textToSpeech.convertStream({
    text: "<happy>You came back! [LAUGH] I knew you would.",
    language_code: "en-IN",
    model: "bulbul:v4-pro",
    speaker: "aparna_en_companion",
  });
  await pipeline(Readable.fromWeb(response.stream()), createWriteStream("output.mp3"));
  console.log("Saved output.mp3");
} catch (error) {
  console.error("Request failed:", error);
}
```

#### cURL

```bash
curl --fail-with-body -X POST https://api.sarvam.ai/text-to-speech/stream \
  --max-time 90 \
  -H "api-subscription-key: YOUR_SARVAM_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{
    "text": "<happy>You came back! [LAUGH] I knew you would.",
    "language_code": "en-IN",
    "model": "bulbul:v4-pro",
    "speaker": "aparna_en_companion"
  }' --output output.mp3
```

## Tags

Write tags in English, whatever the language of the text. Use only these 12.

| Emotion tag  | Use for                |
| ------------ | ---------------------- |
| `<happy>`    | Joy, good news         |
| `<sad>`      | Grief, a goodbye       |
| `<angry>`    | Anger, a confrontation |
| `<fear>`     | Panic, suspense        |
| `<confused>` | Doubt, puzzlement      |
| `<lust>`     | Romance between adults |
| `<whisper>`  | Secrets, night scenes  |
| `<shout>`    | Warnings, calling out  |

| Sound tag | Use for                   |
| --------- | ------------------------- |
| `[LAUGH]` | Amusement, relief         |
| `[CRY]`   | Grief, being overwhelmed  |
| `[SIGH]`  | Tiredness, giving in      |
| `[COUGH]` | Illness, an awkward pause |

### Place the tags

1. **Put an emotion tag before the sentence.** It is strongest in that sentence and can fade in the ones after it, `<whisper>` most of all. Repeating the tag in the same request doesn't stop the fade, so send each important sentence as its own request. To end an emotion early, close it, as in `</sad>`.
2. **Put a sound tag exactly where the sound should be heard**, usually at a pause. Sound tags are never closed.
3. **Use at most one emotion and one or two sounds per sentence.**

```text
<fear>Who's there? <happy>Oh, it's you! [LAUGH]</happy> Come in.
```

### Get a stronger performance

* **Write words that fit the feeling.** `<fear>The door... it's open. I locked it!` works far better than `<fear>The door is open.`
* **Write the way people talk:** short sentences, repeats, unfinished thoughts.
* **Make two or three takes** of important lines and keep the best. Happy, angry and shout are the most reliable. Cry, cough and lust need the most tries.
* **Try more than one voice for a whisper.** Some voices whisper clearly and others only speak more softly. Start with the soft and whisper-like voices.

## Write the text

| | Do | Don't |
| --------------------------- | --------------------------------------------------------------------------------------------------------------- | -------------------------------------- |
| **Script** | Write each language in its own script: `आपका order confirm हो गया है` | Romanise Indic words |
| **Indian names and places** | Use the native script, even in English text: `Your ticket to वाराणसी is confirmed` | `Your ticket to Varanasi is confirmed` |
| **Dates and numbers** | `3 November` | `3/11` |
| **Brands and other names** | Use a pronunciation dictionary (`dict_id`) | Odd respellings |
| **Markup** | Use only the 12 tags | SSML, HTML, Markdown or `(whispering)` |

Punctuation sets the timing. A comma is a short pause, `...` is a hesitation, `!` adds energy, and a line break is a longer pause.

**For text over 500 characters**, split it between sentences and send one request per part. Repeat the emotion tag at the start of each part, keep the same voice and settings, and join the clips in order.

## Voices by use case

| Use case | Voices |
| ----------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Horror and suspense | `mukul_hi_suspense`, `rustom_en_suspense`, `aravind_ta_suspense`, `varun_en_suspense`, `bimal_bn_suspense`, `shubh_hi_stories_mixed` |
| Romantic story | `sanchita_hi_romantic`, `ishita_enhi_companion`, `chandrika_en_stories`, `ratan_hi_latenight`, `simran_hi_latenight`, `neha_en_latenight` |
| Soft and whisper-like | `simran_hi_latenight`, `ratan_hi_latenight_warm`, `chandrika_en_stories`, `ratan_hi_latenight`, `roopa_hi_narration`, `sanchita_enhi_companion`, `neha_en_latenight` |
| Kids' stories and cartoons | `chhavi_hi_kids`, `kunal_hi_kids`, `ashok_hi_character`, `ritu_hi_kids`, `advait_hi_character`, `nupur_en_kids` |
| Mythology and devotional | `girish_hi_devotional`, `nachiket_hi_devotional`, `ratan_hi_devotional`, `mani_hi_devotional`, `ishita_hi_devotional`, `shubh_hi_devotional` |
| Documentary | `anand_hi_documentary`, `mahesh_hi_documentary`, `ratan_hi_documentary`, `simran_hi_narration`, `girish_en_documentary`, `shubh_en_narration` |
| Ads and promos | `ishita_hi_ads_informal`, `shubh_hi_ads`, `sunny_hi_ads`, `ritu_hi_ads_informal`, `sanchita_hi_ads_formal`, `mukul_hi_ads`, `varun_en_ads` |
| Celebrity-style host | `aryaman_hi_ads`, `ratan_hi_social`, `nachiket_en_ads`, `varun_en_ads`, `ishita_hi_ads`, `simran_en_ads` |
| Reels and social media | `rehan_hi_social`, `shalini_hi_social`, `chirag_hi_social`, `ritu_hi_social_lively`, `sunny_hi_reels`, `vipul_hi_social`, `suhani_hi_social`, `ojas_en_social` |
| News and anchors | `ashok_hi_news`, `shreya_hi_news`, `anand_hi_news`, `simran_hi_news`, `simran_hi_news_breaking` |
| Podcast and casual talk | `ritu_hi_conversation`, `simran_hi_conversation`, `mohit_hi_conversational`, `sarika_hi_conversation`, `roopa_hi_conversational`, `dev_en_conversational`, `deven_en_conversation` |
| Sports commentary | `ratan_hi_sports`, `ashwin_en_sports_energetic`, `ashwin_en_sports`, `shubh_en_sports` |
| Teaching and e-learning | `shruti_hi_edtech`, `ishita_hi_edtech`, `ritu_hi_edtech`, `sanchita_hi_edtech`, `payal_en_edtech`, `shabana_en_edtech`, `kalpit_en_edtech` |
| Customer care | `ishita_enhi_customer_expressive`, `aarti_hi_customer`, `ratan_hi_customer_expressive`, `aparna_hi_customer`, `ritu_hi_customer_warm`, `neha_en_customer`, `simran_en_customer`, `ishita_en_customer` |
| Banking and insurance | `ishita_hi_banking`, `shubh_enhi_banking`, `simran_enhi_banking_expressive`, `ritu_hi_banking`, `sanchita_hi_banking`, `ritu_hi_insurance`, `sanchita_en_insurance` |
| Payment reminder and recovery | `roopa_hi_recovery`, `ratan_hi_recovery`, `simran_hi_recovery`, `shubh_en_recovery`, `rohan_en_recovery`, `dev_en_recovery`, `simran_en_recovery` |
| Sales calls | `tarun_hi_sales`, `simran_hi_sales`, `ritu_hi_sales`, `simran_en_sales` |
| App assistant and phone menu | `simran_hi_assistant`, `sanchita_hi_assistant`, `sanchita_hi_interview`, `sanchita_hi_feedback` |
| Friendly companion | `aparna_en_companion`, `roopa_hi_companion`, `suman_hi_companion`, `shalini_hi_companion`, `shubh_enhi_companion`, `simran_en_therapist` |
| Narration in Marathi | `mrunal_mr_narration`, `mukul_mr_stories` |
| Narration in Tamil | `gokul_ta_narration` |
| Narration in Telugu | `kavitha_te_narration`, `tarun_te_narration` |
| Narration in Kannada | `suchitra_kn_narration` |
| Narration in Punjabi | `harpreet_pa_narration` |

Always set `speaker`. If you leave it out, Pro uses `shubh_en_narration_gentle`, an English voice, whatever the language. The 39 Odia, Telugu, Kannada, Tamil and Malayalam voices added in December 2026 work only on Flash. Sending one to Pro returns a `400` that lists the voices it accepts. For Odia and Malayalam text, use any Pro voice and set `language_code`.

## Settings

Set `model`, `text`, `language_code` and `speaker` on every request. Change the others one at a time.

| Field | What it does |
| -------------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| `pace` | Speed, 0.5 to 2.0 (default 1.0) |
| `pitch` | Deeper or higher, -0.5 to 0.5 (default 0). Keep changes small |
| `loudness` | Volume, 0.1 to 2.5 (default 1.0) |
| `speech_sample_rate` | In Hz: 8000, 16000, 22050 (default) or 24000. REST also accepts 32000, 44100 and 48000 |
| `output_audio_codec` | `wav` (best for editing), `mp3`, `aac`, `flac`, `opus`, `linear16`, `mulaw`, `alaw`. `opus` needs a sample rate other than the default |
| `dict_id` | Your pronunciation dictionary |

`temperature`, `enable_preprocessing` and `enable_cached_responses` have no effect on Pro. Use tags to change the delivery.

## Troubleshooting

| Problem | Fix |
| ----------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Emotion is weak or missing | Generate again, rewrite the line to fit the emotion, or try another voice for your use case |
| Emotion fades in a long line | Send one or two sentences per request, each starting with the tag |
| Emotion lasts too long | Close it, as in `</sad>`, where the normal voice should return |
| A tag is read aloud | Use only the 12 tags, written in English. Other sound tags such as `[YAWN]`, closed sound tags such as `[/LAUGH]`, SSML and HTML are read as words |
| A name or number sounds wrong | Use a pronunciation dictionary, or write the number in words |
| `400` | Text over 500 characters, text with only emotion tags and no words, or a wrong voice, language or setting. Also returned when streaming isn't enabled for your account |
| `403` | Missing or wrong API key |
| `422` | Pro isn't enabled for your account. Ask your Sarvam contact |
| `429`, `503` or `504` | Busy or slow. Wait and retry, or send shorter text. Follow the `Retry-After` header when it is present |

## Before you go live

* Set client timeouts above 60 seconds, and generate content ahead of time.
* Listen to every clip before publishing. Pro can occasionally miss a tag or a word.
* Tell listeners the voice is AI-generated where they could mistake it for a real person.

**Moving from Flash?** Change `model` to `bulbul:v4-pro`, split text over 500 characters, add tags and raise the timeout. Voice IDs work on both models, except the 39 added in December 2026, which work only on Flash.
