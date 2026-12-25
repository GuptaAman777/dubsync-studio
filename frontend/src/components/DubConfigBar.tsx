import { useEffect, useState } from "react";
import { Globe2, Loader2, RefreshCw } from "lucide-react";
import type { ConfigCatalog, SpeakerOption } from "../types";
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
const FLASH_ONLY_TOOLTIP = "bulbul:v4-flash only (no emotion/sound tags; cannot be sent to bulbul:v4-pro)";

function speakerModels(sp: SpeakerOption): Array<"pro" | "flash"> {
  return sp.models && sp.models.length > 0 ? sp.models : ["pro", "flash"];
}

function isProCompatible(sp: SpeakerOption): boolean {
  return speakerModels(sp).includes("pro");
}

function buildSpeakerBadges(
  sp: SpeakerOption,
  targetLang: string,
  isCrossLingual: boolean
): PixelSelectBadge[] {
  const models = speakerModels(sp);
  const proOk = models.includes("pro");
  const badges: PixelSelectBadge[] = [];

  if (proOk) {
    badges.push({ text: "PRO", tone: "pro", title: PRO_TOOLTIP });
  } else {
    badges.push({ text: "FLASH", tone: "flash", title: FLASH_ONLY_TOOLTIP });
  }

  if (isCrossLingual) {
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

  const allSpeakers = catalog?.speakers ?? [];
  const nativeSpeakers = allSpeakers.filter((sp) => sp.lang === targetLang);
  const crossLingualProSpeakers = allSpeakers.filter(
    (sp) => sp.lang !== targetLang && isProCompatible(sp)
  );
  const hasNativePro = nativeSpeakers.some(isProCompatible);
  const selectedSpeaker = allSpeakers.find((sp) => sp.id === speakerId);
  const selectedIsCross = Boolean(selectedSpeaker && selectedSpeaker.lang !== targetLang);

  // Auto-collapse when switching to a language with native Pro voices (unless selected voice is cross-lingual)
  useEffect(() => {
    if (hasNativePro && !selectedIsCross) {
      setShowCrossLingual(false);
    }
  }, [targetLang, hasNativePro, selectedIsCross]);

  const effectiveShowCross = !hasNativePro || showCrossLingual;

  const nativeGroupLabel = `Native ${targetLang} voices (${nativeSpeakers.length})`;
  const crossGroupLabel = `Cross-lingual Pro style voices (${crossLingualProSpeakers.length})`;

  const toOption = (sp: SpeakerOption, isCross: boolean, group: string): PixelSelectOption => {
    const proOk = isProCompatible(sp);
    return {
      value: sp.id,
      label: sp.label,
      group,
      disabled: !proOk,
      badges: buildSpeakerBadges(sp, targetLang, isCross),
      title: proOk ? PRO_TOOLTIP : FLASH_ONLY_TOOLTIP,
      hint: proOk
        ? isCross
          ? `${sp.use_case} · Multilingual Pro (${sp.lang} → ${targetLang})`
          : `${sp.use_case} · Supports <emotion> & [SOUND] tags`
        : `${sp.use_case} · Flash-only baseline (no emotion tags; disabled for Pro)`,
    };
  };

  const speakerOptions: PixelSelectOption[] = [
    ...nativeSpeakers.map((sp) => toOption(sp, false, nativeGroupLabel)),
    ...(effectiveShowCross
      ? crossLingualProSpeakers.map((sp) => toOption(sp, true, crossGroupLabel))
      : []),
  ];

  const fallbackNote = !hasNativePro ? (
    <div className="flex items-start gap-1.5">
      <Globe2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#FFB053]" />
      <span>
        No native <strong>{targetLang}</strong> Pro voice yet — any <strong>PRO</strong> voice
        works with <code>language_code={targetLang}</code>.
      </span>
    </div>
  ) : undefined;

  const crossToggleFooter = hasNativePro ? (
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
        Show cross-lingual Pro voices
      </span>
      <span className="font-pixel text-[8px] uppercase">
        {showCrossLingual ? "ON" : `+${crossLingualProSpeakers.length}`}
      </span>
    </button>
  ) : undefined;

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
                Voice Cast (Pro)
              </span>
              <span
                title={
                  hasNativePro
                    ? `${nativeSpeakers.length} native ${targetLang} voices (${crossLingualProSpeakers.length} cross-lingual Pro available)`
                    : `No native ${targetLang} Pro voice yet — showing cross-lingual Pro voices`
                }
                className={`font-pixel text-[8px] uppercase ${
                  hasNativePro ? "text-[#6FD39C]" : "text-[#FFB053]"
                }`}
              >
                {hasNativePro
                  ? `${nativeSpeakers.length} ${targetLang}${showCrossLingual ? " + X-LING" : ""}`
                  : "CROSS-LINGUAL PRO"}
              </span>
            </div>
            <PixelSelect
              ariaLabel="Voice Cast"
              value={speakerId}
              options={speakerOptions}
              onChange={onSpeakerChange}
              searchable={speakerOptions.length > 4}
              align="right"
              menuMinWidth={420}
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

      {!hasNativePro && (
        <div className="mt-2.5 flex items-center gap-1.5 rounded-[4px] border border-[#FFB053]/40 bg-[#211B3F] px-3 py-1.5 text-[11px] text-[#FFB053]">
          <Globe2 className="h-3.5 w-3.5 shrink-0" />
          <span>
            No native <strong>{targetLang}</strong> Pro voice yet — any <strong>PRO</strong> voice
            works with <code>language_code={targetLang}</code>.
          </span>
        </div>
      )}
    </div>
  );
}
