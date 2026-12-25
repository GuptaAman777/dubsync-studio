import { useEffect, useState } from "react";
import { Globe2, Loader2, RefreshCw } from "lucide-react";
import type { ConfigCatalog, SpeakerOption, VoiceModel } from "../types";
import { PixelIcon } from "./PixelIcon";
import { PixelSelect, type PixelSelectBadge, type PixelSelectOption } from "./PixelSelect";

interface DubConfigBarProps {
  catalog: ConfigCatalog | null;
  targetLang: string;
  dubStyle: string;
  speakerId: string;
  onTargetLangChange: (val: string) => void;
  onDubStyleChange: (val: string) => void;
  onSpeakerChange: (val: string) => void;
  compact?: boolean;
  showRedubAction?: boolean;
  hasConfigChanged?: boolean;
  isProcessing?: boolean;
  progressPct?: number;
  onRedubVideo?: () => void;
}

const STYLE_LABELS: Record<string, string> = {
  hinglish_creator: "Hinglish Creator",
  natural_hindi: "Natural Spoken",
  formal_explainer: "Formal Explainer",
  regional_colloquial: "Regional Colloquial",
};

const PRO_TOOLTIP = "Supports emotion & sound tags (<happy>, [LAUGH], etc.) on bulbul:v4-pro";
const FLASH_TOOLTIP = "Works on bulbul:v4-flash (faster baseline; no emotion/sound tags)";
const FLASH_ONLY_TOOLTIP = "bulbul:v4-flash only (no emotion/sound tags; cannot be sent to bulbul:v4-pro)";
const V3_TOOLTIP = "Classic bulbul:v3 multilingual voice (works across all 11 languages; no emotion tags)";

const MODEL_ID_TO_KEY: Record<string, VoiceModel> = {
  "bulbul:v4-pro": "pro",
  "bulbul:v4-flash": "flash",
  "bulbul:v3": "v3",
};

function speakerModels(sp: SpeakerOption): VoiceModel[] {
  return sp.models && sp.models.length > 0 ? sp.models : ["pro", "flash"];
}

function buildSpeakerBadges(
  sp: SpeakerOption,
  targetLang: string,
  isCrossLingual: boolean,
  enabledKeys: Set<VoiceModel>
): PixelSelectBadge[] {
  const models = speakerModels(sp);
  const badges: PixelSelectBadge[] = [];

  if (models.includes("pro") && enabledKeys.has("pro")) {
    badges.push({ text: "PRO", tone: "pro", title: PRO_TOOLTIP });
  }
  if (models.includes("flash") && enabledKeys.has("flash")) {
    const flashOnly = !models.includes("pro");
    badges.push({
      text: "FLASH",
      tone: "flash",
      title: flashOnly ? FLASH_ONLY_TOOLTIP : FLASH_TOOLTIP,
    });
  }
  if (models.includes("v3") && enabledKeys.has("v3")) {
    badges.push({ text: "V3", tone: "v3", title: V3_TOOLTIP });
  }

  if (sp.lang === "multi") {
    badges.push({ text: "ALL LANGS", tone: "lang", title: `Works natively across all 11 languages incl. ${targetLang}` });
  } else if (isCrossLingual) {
    badges.push({
      text: "CROSS-LINGUAL",
      tone: "cross",
      title: `Trained natively on ${sp.lang}; passed with language_code=${targetLang}`,
    });
    badges.push({
      text: `${sp.lang} → ${targetLang}`,
      tone: "lang",
      title: `Native language ${sp.lang} speaking ${targetLang}`,
    });
  } else {
    badges.push({ text: sp.lang, tone: "lang", title: `Native ${sp.lang} voice` });
  }

  return badges;
}

export function DubConfigBar({
  catalog,
  targetLang,
  dubStyle,
  speakerId,
  onTargetLangChange,
  onDubStyleChange,
  onSpeakerChange,
  compact = false,
  showRedubAction = false,
  hasConfigChanged = false,
  isProcessing = false,
  progressPct = 0,
  onRedubVideo,
}: DubConfigBarProps) {
  const [showCrossLingual, setShowCrossLingual] = useState(false);

  const enabledModelIds =
    catalog?.enabled_tts_models && catalog.enabled_tts_models.length > 0
      ? catalog.enabled_tts_models
      : ["bulbul:v4-pro", "bulbul:v4-flash", "bulbul:v3"];
  const enabledKeys = new Set<VoiceModel>(
    enabledModelIds.map((id) => MODEL_ID_TO_KEY[id]).filter(Boolean)
  );
  if (enabledKeys.size === 0) {
    enabledKeys.add("pro");
    enabledKeys.add("flash");
    enabledKeys.add("v3");
  }

  const langOptions = (catalog?.languages ?? [{ code: "hi-IN", name: "Hindi" }]).map((l) => ({
    value: l.code,
    label: l.name,
    badge: l.code,
  }));

  const styleOptions = (
    catalog?.styles ?? [
      { id: "hinglish_creator", description: "Code-mixed creator energy" },
    ]
  ).map((s) => ({
    value: s.id,
    label: STYLE_LABELS[s.id] ?? s.id.replace(/_/g, " "),
    hint: s.description,
  }));

  const allSpeakers = (catalog?.speakers ?? []).filter((sp) =>
    speakerModels(sp).some((m) => enabledKeys.has(m))
  );
  const v3Speakers = allSpeakers.filter((sp) => sp.lang === "multi");
  const v4Speakers = allSpeakers.filter((sp) => sp.lang !== "multi");
  const nativeSpeakers = v4Speakers.filter((sp) => sp.lang === targetLang);
  const crossLingualSpeakers = v4Speakers.filter((sp) => sp.lang !== targetLang);

  const hasNativeV4 = nativeSpeakers.length > 0;
  const hasAnyV4Enabled = enabledKeys.has("pro") || enabledKeys.has("flash");
  const selectedSpeaker = allSpeakers.find((sp) => sp.id === speakerId);
  const selectedIsCross = Boolean(
    selectedSpeaker && selectedSpeaker.lang !== "multi" && selectedSpeaker.lang !== targetLang
  );

  // Auto-collapse cross-lingual section when switching to a language with native v4 voices
  useEffect(() => {
    if (hasNativeV4 && !selectedIsCross) {
      setShowCrossLingual(false);
    }
  }, [targetLang, hasNativeV4, selectedIsCross]);

  const effectiveShowCross = hasAnyV4Enabled && (!hasNativeV4 || showCrossLingual);

  const nativeGroupLabel = `Native ${targetLang} voices (${nativeSpeakers.length})`;
  const v3GroupLabel = `Classic bulbul:v3 multilingual voices (${v3Speakers.length})`;
  const crossGroupLabel = `Cross-lingual v4 style voices (${crossLingualSpeakers.length})`;

  const toOption = (sp: SpeakerOption, isCross: boolean, group: string): PixelSelectOption => {
    const models = speakerModels(sp);
    const isProActive = models.includes("pro") && enabledKeys.has("pro");
    const isV3 = models.includes("v3") && !models.includes("pro") && !models.includes("flash");
    const flashOnly = !models.includes("pro") && models.includes("flash");
    return {
      value: sp.id,
      label: sp.label,
      group,
      disabled: flashOnly && enabledKeys.has("pro") && !enabledKeys.has("flash"),
      badges: buildSpeakerBadges(sp, targetLang, isCross, enabledKeys),
      title: isV3 ? V3_TOOLTIP : isProActive ? PRO_TOOLTIP : FLASH_TOOLTIP,
      hint: isV3
        ? `Routes to bulbul:v3 · Multilingual (${targetLang}) · No emotion tags`
        : isProActive
        ? isCross
          ? `${sp.use_case} · Multilingual Pro (${sp.lang} → ${targetLang})`
          : `${sp.use_case} · Supports <emotion> & [SOUND] tags`
        : `${sp.use_case} · Routes to bulbul:v4-flash (no emotion tags)`,
    };
  };

  const speakerOptions: PixelSelectOption[] = [
    ...nativeSpeakers.map((sp) => toOption(sp, false, nativeGroupLabel)),
    ...v3Speakers.map((sp) => toOption(sp, false, v3GroupLabel)),
    ...(effectiveShowCross
      ? crossLingualSpeakers.map((sp) => toOption(sp, true, crossGroupLabel))
      : []),
  ];

  const fallbackNote =
    hasAnyV4Enabled && !hasNativeV4 ? (
      <div className="flex items-start gap-1.5">
        <Globe2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#FFB053]" />
        <span>
          No native <strong>{targetLang}</strong> v4 persona yet — any <strong>PRO/FLASH</strong>{" "}
          voice works with <code>language_code={targetLang}</code>
          {v3Speakers.length > 0 ? " (or pick a Classic v3 multilingual voice below)." : "."}
        </span>
      </div>
    ) : undefined;

  const crossToggleFooter =
    hasAnyV4Enabled && hasNativeV4 && crossLingualSpeakers.length > 0 ? (
      <button
        type="button"
        onClick={(e) => {
          e.preventDefault();
          e.stopPropagation();
          setShowCrossLingual((v) => !v);
        }}
        className={`flex w-full items-center justify-between gap-2 rounded-[4px] border px-2.5 py-1.5 text-[11px] font-semibold transition ${
          showCrossLingual
            ? "border-[#6FD39C]/70 bg-[#13262B] text-[#6FD39C]"
            : "border-[#2A2D55] bg-[#181A3A] text-[#A6A9C8] hover:border-[#FFB053] hover:text-[#FFB053]"
        }`}
      >
        <span className="flex items-center gap-1.5">
          <Globe2 className="h-3.5 w-3.5" />
          Show cross-lingual v4 voices
        </span>
        <span className="font-pixel text-[8px] uppercase">
          {showCrossLingual ? "ON" : `+${crossLingualSpeakers.length}`}
        </span>
      </button>
    ) : undefined;

  const voiceCountBadge =
    !hasAnyV4Enabled && v3Speakers.length > 0
      ? `${v3Speakers.length} V3`
      : hasNativeV4
      ? `${nativeSpeakers.length} ${targetLang}${v3Speakers.length > 0 ? ` + V3` : ""}${showCrossLingual ? " + X-LING" : ""}`
      : "CROSS-LINGUAL + V3";

  return (
    <div
      className={`mx-auto rounded-[6px] border-2 transition ${
        hasConfigChanged && showRedubAction
          ? "border-[#E96C2F] bg-[#1F1B42] shadow-[4px_4px_0_#E96C2F]"
          : "border-[#2A2D55] bg-[#181A3A]"
      } ${compact ? "mb-5 px-4 py-3" : "max-w-5xl px-5 py-4"}`}
    >
      <div className="flex flex-col gap-3 md:flex-row md:items-end md:gap-4">
        <div className="hidden shrink-0 items-center gap-2.5 self-center pr-2 lg:flex">
          <div className="flex h-9 w-9 items-center justify-center rounded-[4px] border-2 border-[#131313] bg-[#8196F8]">
            <PixelIcon kind="sliders" className="h-5 w-5" />
          </div>
          <div>
            <div className="font-pixel text-[9px] uppercase text-[#FFB053]">
              {hasConfigChanged && showRedubAction ? "SETTINGS CHANGED" : "DUB SETTINGS"}
            </div>
            <div className="text-xs font-semibold text-[#F1F1F7]">Target &amp; Voice</div>
          </div>
        </div>

        <div className="grid flex-1 gap-3 sm:grid-cols-3">
          <div className={`flex flex-col gap-1 ${isProcessing ? "pointer-events-none opacity-60" : ""}`}>
            <span className="font-pixel text-[9px] uppercase text-[#A6A9C8]">
              Target Language
            </span>
            <PixelSelect
              ariaLabel="Target Language"
              value={targetLang}
              options={langOptions}
              onChange={onTargetLangChange}
            />
          </div>

          <div className={`flex flex-col gap-1 ${isProcessing ? "pointer-events-none opacity-60" : ""}`}>
            <span className="font-pixel text-[9px] uppercase text-[#A6A9C8]">
              Localization Style
            </span>
            <PixelSelect
              ariaLabel="Localization Style"
              value={dubStyle}
              options={styleOptions}
              onChange={onDubStyleChange}
              menuMinWidth={290}
            />
          </div>

          <div className={`flex flex-col gap-1 ${isProcessing ? "pointer-events-none opacity-60" : ""}`}>
            <div className="flex items-center justify-between gap-2">
              <span className="font-pixel text-[9px] uppercase text-[#A6A9C8]">
                Voice Cast
              </span>
              <span
                title={`Active models: ${enabledModelIds.join(", ")}`}
                className={`font-pixel text-[8px] uppercase ${
                  hasNativeV4 || !hasAnyV4Enabled ? "text-[#6FD39C]" : "text-[#FFB053]"
                }`}
              >
                {voiceCountBadge}
              </span>
            </div>
            <PixelSelect
              ariaLabel="Voice Cast"
              value={speakerId}
              options={speakerOptions}
              onChange={onSpeakerChange}
              searchable={speakerOptions.length > 4}
              align="right"
              menuMinWidth={430}
              headerBanner={fallbackNote}
              footer={crossToggleFooter}
            />
          </div>
        </div>

        {showRedubAction && onRedubVideo && (
          <div className="flex shrink-0 items-end">
            <button
              type="button"
              disabled={isProcessing}
              onClick={onRedubVideo}
              className={`flex h-[38px] items-center justify-center gap-2 whitespace-nowrap px-4 text-xs font-bold transition ${
                isProcessing
                  ? "cursor-wait rounded-full border-2 border-[#E96C2F] bg-[#211B3F] text-[#FFB053]"
                  : hasConfigChanged
                  ? "pixel-btn-pri"
                  : "pixel-btn-sec"
              }`}
              title={
                hasConfigChanged
                  ? "Re-dub this entire video with the new language, style, or voice (STT stays cached)"
                  : "Re-dub this video with current settings"
              }
            >
              {isProcessing ? (
                <>
                  <Loader2 className="h-3.5 w-3.5 animate-spin text-[#E96C2F]" />
                  <span>Re-Dubbing… {progressPct}%</span>
                </>
              ) : (
                <>
                  <RefreshCw className={`h-3.5 w-3.5 ${hasConfigChanged ? "animate-spin" : ""}`} style={hasConfigChanged ? { animationDuration: "3s" } : undefined} />
                  <span>{hasConfigChanged ? "Re-Dub Video" : "Re-Dub"}</span>
                </>
              )}
            </button>
          </div>
        )}
      </div>

      {hasAnyV4Enabled && !hasNativeV4 && (
        <div className="mt-2.5 flex items-center gap-1.5 rounded-[4px] border border-[#FFB053]/40 bg-[#211B3F] px-3 py-1.5 text-[11px] text-[#FFB053]">
          <Globe2 className="h-3.5 w-3.5 shrink-0" />
          <span>
            No native <strong>{targetLang}</strong> v4 persona yet — any <strong>PRO/FLASH</strong>{" "}
            voice works with <code>language_code={targetLang}</code>
            {v3Speakers.length > 0 ? " (or choose a Classic v3 multilingual voice)." : "."}
          </span>
        </div>
      )}
    </div>
  );
}
