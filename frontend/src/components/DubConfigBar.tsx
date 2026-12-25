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

  const speakerOptions = (catalog?.speakers ?? []).map((sp) => ({
    value: sp.id,
    label: sp.label,
    badge: sp.lang,
    hint: sp.use_case,
  }));

  return (
    <div
      className={`mx-auto rounded-[6px] border-2 border-[#2A2D55] bg-[#181A3A] ${
        compact ? "mb-5 px-4 py-3" : "max-w-5xl px-5 py-4"
      }`}
    >
      <div className="flex flex-col gap-3 md:flex-row md:items-end md:gap-4">
        <div className="hidden shrink-0 items-center gap-2.5 self-center pr-2 lg:flex">
          <div className="flex h-9 w-9 items-center justify-center rounded-[4px] border-2 border-[#131313] bg-[#8196F8]">
            <PixelIcon kind="sliders" className="h-5 w-5" />
          </div>
          <div>
            <div className="font-pixel text-[9px] uppercase text-[#FFB053]">DUB SETTINGS</div>
            <div className="text-xs font-semibold text-[#F1F1F7]">Target &amp; Voice</div>
          </div>
        </div>

        <div className="grid flex-1 gap-3 sm:grid-cols-3">
          <div className="flex flex-col gap-1">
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

          <div className="flex flex-col gap-1">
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

          <div className="flex flex-col gap-1">
            <span className="font-pixel text-[9px] uppercase text-[#A6A9C8]">
              Voice Cast (Pro)
            </span>
            <PixelSelect
              ariaLabel="Voice Cast"
              value={speakerId}
              options={speakerOptions}
              onChange={onSpeakerChange}
              searchable
              align="right"
              menuMinWidth={300}
            />
          </div>
        </div>
      </div>
    </div>
  );
}
