import { useEffect, useState } from "react";
import { Globe2, Loader2, RefreshCw } from "lucide-react";
import type { ConfigCatalog, SpeakerOption, VoiceModel } from "../types";
import { PixelIcon } from "./PixelIcon";
import { PixelSelect, type PixelSelectBadge, type PixelSelectOption } from "./PixelSelect";

type GenderFilter = "all" | "Male" | "Female";

interface DubConfigBarProps {
  catalog: ConfigCatalog | null;
  targetLang: string;
  dubStyle: string;
  speakerId: string;
  ttsModel: string;
  onTargetLangChange: (val: string) => void;
  onDubStyleChange: (val: string) => void;
  onVoiceChange: (speakerId: string, ttsModel: string) => void;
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

const PRO_TOOLTIP = "bulbul:v4-pro — supports emotion & sound tags (<happy>, [LAUGH], etc.), max 500 chars";
const FLASH_TOOLTIP = "bulbul:v4-flash — fast v4 baseline (no emotion/sound tags; tags are automatically stripped)";
const V3_TOOLTIP = "bulbul:v3 — classic multilingual voice across all 11 languages (no emotion/sound tags)";

function makeOptionValue(modelId: string, speakerId: string): string {
  return `${modelId}::${speakerId}`;
}

function parseOptionValue(raw: string): { modelId: string; speakerId: string } {
  const idx = raw.indexOf("::");
  if (idx === -1) return { modelId: "bulbul:v4-pro", speakerId: raw };
  return { modelId: raw.slice(0, idx), speakerId: raw.slice(idx + 2) };
}

function speakerModels(sp: SpeakerOption): VoiceModel[] {
  return sp.models && sp.models.length > 0 ? sp.models : ["pro", "flash"];
}

function buildSingleModelBadges(
  modelId: string,
  sp: SpeakerOption,
  targetLang: string,
  isCrossLingual: boolean
): PixelSelectBadge[] {
  const badges: PixelSelectBadge[] = [];
  if (modelId === "bulbul:v4-pro") {
    badges.push({ text: "PRO", tone: "pro", title: PRO_TOOLTIP });
  } else if (modelId === "bulbul:v4-flash") {
    badges.push({ text: "FLASH", tone: "flash", title: FLASH_TOOLTIP });
  } else {
    badges.push({ text: "V3", tone: "v3", title: V3_TOOLTIP });
  }

  if (sp.lang === "multi") {
    badges.push({
      text: "ALL LANGS",
      tone: "lang",
      title: `Works across all 11 languages incl. ${targetLang}`,
    });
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
  ttsModel,
  onTargetLangChange,
  onDubStyleChange,
  onVoiceChange,
  compact = false,
  showRedubAction = false,
  hasConfigChanged = false,
  isProcessing = false,
  progressPct = 0,
  onRedubVideo,
}: DubConfigBarProps) {
  const [showCrossLingual, setShowCrossLingual] = useState(false);
  const [genderFilter, setGenderFilter] = useState<GenderFilter>("all");

  const enabledModelIds =
    catalog?.enabled_tts_models && catalog.enabled_tts_models.length > 0
      ? catalog.enabled_tts_models
      : ["bulbul:v4-pro", "bulbul:v4-flash", "bulbul:v3"];

  const proEnabled = enabledModelIds.includes("bulbul:v4-pro");
  const flashEnabled = enabledModelIds.includes("bulbul:v4-flash");
  const v3Enabled = enabledModelIds.includes("bulbul:v3");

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

  const matchesGender = (sp: SpeakerOption) =>
    genderFilter === "all" || sp.gender === genderFilter;

  const catalogSpeakers = catalog?.speakers ?? [];
  const filteredSpeakers = catalogSpeakers.filter(matchesGender);
  const v4Speakers = filteredSpeakers.filter((sp) => sp.lang !== "multi");
  const nativeV4 = v4Speakers.filter((sp) => sp.lang === targetLang);
  const crossV4 = v4Speakers.filter((sp) => sp.lang !== targetLang);

  const nativePro = proEnabled ? nativeV4.filter((sp) => speakerModels(sp).includes("pro")) : [];
  const nativeFlash = flashEnabled ? nativeV4.filter((sp) => speakerModels(sp).includes("flash")) : [];
  const crossPro = proEnabled ? crossV4.filter((sp) => speakerModels(sp).includes("pro")) : [];
  const crossFlash = flashEnabled ? crossV4.filter((sp) => speakerModels(sp).includes("flash")) : [];
  const v3List = v3Enabled ? filteredSpeakers.filter((sp) => speakerModels(sp).includes("v3")) : [];

  const hasNativeV4 = nativePro.length > 0 || nativeFlash.length > 0;
  const hasAnyV4Enabled = proEnabled || flashEnabled;
  const selectedSpeaker = catalogSpeakers.find((sp) => sp.id === speakerId);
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

  const toOption = (
    sp: SpeakerOption,
    modelId: string,
    isCross: boolean,
    group: string
  ): PixelSelectOption => {
    const isPro = modelId === "bulbul:v4-pro";
    const isV3 = modelId === "bulbul:v3";
    const badges = buildSingleModelBadges(modelId, sp, targetLang, isCross);
    if (sp.gender) {
      badges.push({
        text: sp.gender === "Male" ? "M" : "F",
        tone: "lang",
        title: `${sp.gender} voice`,
      });
    }
    return {
      value: makeOptionValue(modelId, sp.id),
      label: sp.label,
      group,
      badges,
      title: isPro ? PRO_TOOLTIP : isV3 ? V3_TOOLTIP : FLASH_TOOLTIP,
      hint: isPro
        ? isCross
          ? `${sp.use_case} · Multilingual bulbul:v4-pro (${sp.lang} → ${targetLang}) · Tags ON`
          : `${sp.use_case} · bulbul:v4-pro · Supports <emotion> & [SOUND] tags`
        : isV3
        ? `bulbul:v3 · Multilingual (${targetLang}) · No emotion/sound tags`
        : isCross
        ? `${sp.use_case} · Multilingual bulbul:v4-flash (${sp.lang} → ${targetLang}) · No tags`
        : `${sp.use_case} · bulbul:v4-flash · Fast baseline (no emotion/sound tags)`,
    };
  };

  // Strictly separate PRO, FLASH, and V3 sections so users explicitly choose model + voice!
  const speakerOptions: PixelSelectOption[] = [
    ...nativePro.map((sp) =>
      toOption(sp, "bulbul:v4-pro", false, `Native ${targetLang} · bulbul:v4-pro (${nativePro.length})`)
    ),
    ...nativeFlash.map((sp) =>
      toOption(sp, "bulbul:v4-flash", false, `Native ${targetLang} · bulbul:v4-flash (${nativeFlash.length})`)
    ),
    ...v3List.map((sp) =>
      toOption(sp, "bulbul:v3", false, `Classic bulbul:v3 multilingual (${v3List.length})`)
    ),
    ...(effectiveShowCross
      ? [
          ...crossPro.map((sp) =>
            toOption(sp, "bulbul:v4-pro", true, `Cross-lingual · bulbul:v4-pro (${crossPro.length})`)
          ),
          ...crossFlash.map((sp) =>
            toOption(sp, "bulbul:v4-flash", true, `Cross-lingual · bulbul:v4-flash (${crossFlash.length})`)
          ),
        ]
      : []),
  ];

  const activeCompositeValue = makeOptionValue(ttsModel, speakerId);
  const crossCount = crossPro.length + crossFlash.length;

  const fallbackNote =
    hasAnyV4Enabled && !hasNativeV4 ? (
      <div className="flex items-start gap-1.5">
        <Globe2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#FFB053]" />
        <span>
          No native <strong>{targetLang}</strong> v4 persona yet — pick any <strong>PRO</strong> or{" "}
          <strong>FLASH</strong> voice with <code>language_code={targetLang}</code>
          {v3List.length > 0 ? " (or a Classic v3 multilingual voice)." : "."}
        </span>
      </div>
    ) : undefined;

  const crossToggleFooter =
    hasAnyV4Enabled && hasNativeV4 && crossCount > 0 ? (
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
          {showCrossLingual ? "ON" : `+${crossCount}`}
        </span>
      </button>
    ) : undefined;

  const activeShortBadge =
    ttsModel === "bulbul:v4-pro"
      ? { text: "PRO", cls: "text-[#FFB053]" }
      : ttsModel === "bulbul:v4-flash"
      ? { text: "FLASH", cls: "text-[#A8B8FF]" }
      : { text: "V3", cls: "text-[#6FD39C]" };

  const handleGenderClick = (next: GenderFilter) => {
    setGenderFilter(next);
    if (next === "all") return;
    const current = catalogSpeakers.find((sp) => sp.id === speakerId);
    if (current && current.gender === next) return;
    const modelKey: VoiceModel =
      ttsModel === "bulbul:v4-pro" ? "pro" : ttsModel === "bulbul:v4-flash" ? "flash" : "v3";
    const pool = catalogSpeakers.filter(
      (sp) => sp.gender === next && speakerModels(sp).includes(modelKey)
    );
    const sameLang = pool.find((sp) => sp.lang === targetLang || sp.lang === "multi");
    const fallback = sameLang || pool[0];
    if (fallback) {
      onVoiceChange(fallback.id, ttsModel);
    }
  };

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
            <div className="flex h-5 items-center">
              <span className="font-pixel text-[9px] uppercase text-[#A6A9C8]">
                Target Language
              </span>
            </div>
            <PixelSelect
              ariaLabel="Target Language"
              value={targetLang}
              options={langOptions}
              onChange={onTargetLangChange}
            />
          </div>

          <div className={`flex flex-col gap-1 ${isProcessing ? "pointer-events-none opacity-60" : ""}`}>
            <div className="flex h-5 items-center">
              <span className="font-pixel text-[9px] uppercase text-[#A6A9C8]">
                Localization Style
              </span>
            </div>
            <PixelSelect
              ariaLabel="Localization Style"
              value={dubStyle}
              options={styleOptions}
              onChange={onDubStyleChange}
              menuMinWidth={290}
            />
          </div>

          <div className={`flex flex-col gap-1 ${isProcessing ? "pointer-events-none opacity-60" : ""}`}>
            <div className="flex h-5 items-center justify-between gap-2">
              <span className="font-pixel text-[9px] uppercase text-[#A6A9C8]">
                Voice &amp; Model
              </span>
              <span
                title={`Active voice uses ${ttsModel}`}
                className={`font-pixel text-[8px] uppercase ${activeShortBadge.cls}`}
              >
                {activeShortBadge.text}
              </span>
            </div>
            <PixelSelect
              ariaLabel="Voice Cast"
              value={activeCompositeValue}
              options={speakerOptions}
              onChange={(raw) => {
                const { modelId, speakerId: nextSpeaker } = parseOptionValue(raw);
                onVoiceChange(nextSpeaker, modelId);
              }}
              searchable={speakerOptions.length > 4}
              align="right"
              menuMinWidth={430}
              headerBanner={
                <div className="space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-pixel text-[9px] uppercase text-[#A6A9C8]">
                      Gender Filter
                    </span>
                    <div
                      role="group"
                      aria-label="Filter dropdown voices by gender"
                      className="inline-flex overflow-hidden rounded-[6px] border-2 border-[#2A2D55] bg-[#0E0F26]"
                    >
                      {(
                        [
                          { id: "all", label: "All" },
                          { id: "Male", label: "Male" },
                          { id: "Female", label: "Female" },
                        ] as const
                      ).map((g, gi) => (
                        <button
                          key={g.id}
                          type="button"
                          onMouseDown={(e) => e.stopPropagation()}
                          onClick={(e) => {
                            e.stopPropagation();
                            handleGenderClick(g.id);
                          }}
                          aria-pressed={genderFilter === g.id}
                          className={`px-3.5 py-1.5 text-xs font-bold transition ${
                            gi > 0 ? "border-l border-[#2A2D55]" : ""
                          } ${
                            genderFilter === g.id
                              ? "bg-[#E96C2F] text-[#131313]"
                              : "text-[#A6A9C8] hover:bg-[#181A3A] hover:text-[#F1F1F7]"
                          }`}
                        >
                          {g.label}
                        </button>
                      ))}
                    </div>
                  </div>
                  {fallbackNote}
                </div>
              }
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
                  ? "Re-dub this entire video with the new language, style, model, or voice (STT stays cached)"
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

      {/* Prominent Gender selector bar matching dropdown height & readability */}
      <div className="mt-3 flex flex-wrap items-center justify-between gap-3 border-t border-[#2A2D55] pt-3">
        <div className="flex flex-wrap items-center gap-3">
          <span className="font-pixel text-[10px] uppercase text-[#A6A9C8]">Voice Gender</span>
          <div
            role="group"
            aria-label="Filter voices by gender"
            className="inline-flex overflow-hidden rounded-[6px] border-2 border-[#2A2D55] bg-[#0E0F26]"
          >
            {(
              [
                { id: "all", label: "All Voices" },
                { id: "Male", label: "Male" },
                { id: "Female", label: "Female" },
              ] as const
            ).map((g, gi) => (
              <button
                key={g.id}
                type="button"
                onClick={() => handleGenderClick(g.id)}
                aria-pressed={genderFilter === g.id}
                className={`px-4 py-2 text-xs font-bold transition sm:px-5 ${
                  gi > 0 ? "border-l-2 border-[#2A2D55]" : ""
                } ${
                  genderFilter === g.id
                    ? "bg-[#E96C2F] text-[#131313]"
                    : "text-[#F1F1F7]/80 hover:bg-[#181A3A] hover:text-[#F1F1F7]"
                }`}
              >
                {g.label}
              </button>
            ))}
          </div>
        </div>
        <span className="text-xs font-medium text-[#A6A9C8]">
          <strong className="font-mono text-[#F1F1F7]">{speakerOptions.length}</strong> matching voice
          {speakerOptions.length === 1 ? "" : "s"}
        </span>
      </div>

      {hasAnyV4Enabled && !hasNativeV4 && (
        <div className="mt-2.5 flex items-center gap-1.5 rounded-[4px] border border-[#FFB053]/40 bg-[#211B3F] px-3 py-1.5 text-[11px] text-[#FFB053]">
          <Globe2 className="h-3.5 w-3.5 shrink-0" />
          <span>
            No native <strong>{targetLang}</strong> v4 persona yet — pick any <strong>PRO</strong> or{" "}
            <strong>FLASH</strong> voice with <code>language_code={targetLang}</code>
            {v3List.length > 0 ? " (or choose a Classic v3 multilingual voice)." : "."}
          </span>
        </div>
      )}
    </div>
  );
}
