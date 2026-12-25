import { Loader2, RefreshCw } from "lucide-react";
import type { ConfigCatalog } from "../types";
import { PixelIcon } from "./PixelIcon";
import { PixelSelect } from "./PixelSelect";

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
  const langSpeakers = allSpeakers.filter((sp) => sp.lang === targetLang);
  const fallbackId = catalog?.default_speaker_by_lang[targetLang];
  const usingFallback = langSpeakers.length === 0;
  const visibleSpeakers = usingFallback
    ? allSpeakers.filter((sp) => sp.id === fallbackId || sp.lang === "en-IN" || sp.lang === "hi-IN").slice(0, 3)
    : langSpeakers;

  const speakerOptions = visibleSpeakers.map((sp) => ({
    value: sp.id,
    label: sp.label,
    badge: usingFallback ? "FALLBACK" : sp.lang,
    hint: usingFallback
      ? `No native ${targetLang} Pro voice yet — ${sp.use_case}`
      : sp.use_case,
  }));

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
              <span className="font-pixel text-[8px] uppercase text-[#6FD39C]">
                {usingFallback ? "Fallback" : `${langSpeakers.length} ${targetLang}`}
              </span>
            </div>
            <PixelSelect
              ariaLabel="Voice Cast"
              value={speakerId}
              options={speakerOptions}
              onChange={onSpeakerChange}
              searchable={speakerOptions.length > 4}
              align="right"
              menuMinWidth={300}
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
    </div>
  );
}
