import { Activity, Download } from "lucide-react";
import type { ConfigCatalog, HealthInfo } from "../types";
import { PixelIcon } from "./PixelIcon";

interface TopBarProps {
  catalog: ConfigCatalog | null;
  health: HealthInfo | null;
  targetLang: string;
  dubStyle: string;
  speakerId: string;
  onTargetLangChange: (val: string) => void;
  onDubStyleChange: (val: string) => void;
  onSpeakerChange: (val: string) => void;
  onOpenExport: () => void;
  onToggleXRay: () => void;
  canExport: boolean;
  xrayOpen: boolean;
}

export function TopBar({
  catalog,
  health,
  targetLang,
  dubStyle,
  speakerId,
  onTargetLangChange,
  onDubStyleChange,
  onSpeakerChange,
  onOpenExport,
  onToggleXRay,
  canExport,
  xrayOpen,
}: TopBarProps) {
  const ledger = health?.ledger;
  const isDry = health?.dry_run ?? true;

  return (
    <header className="sticky top-0 z-30 border-b border-white/15 bg-[#1B1C4B]/95 backdrop-blur-md">
      <div className="mx-auto flex max-w-[1600px] items-center justify-between gap-2 overflow-x-auto px-4 py-2.5">
        {/* Brand */}
        <div className="flex shrink-0 items-center gap-2.5">
          <div className="flex h-9 w-9 items-center justify-center rounded-[4px] border-2 border-[#131313] bg-[#E96C2F] shadow-[2px_2px_0_#F1F1F7]">
            <PixelIcon kind="wave" className="h-5 w-5" />
          </div>
          <div className="flex items-center gap-2">
            <h1 className="whitespace-nowrap text-[15px] font-bold tracking-[-0.02em] text-[#FBFAFA]">
              DubSync Studio
            </h1>
            <span className="font-pixel whitespace-nowrap rounded-[4px] border-[1.5px] border-[#131313] bg-[#E96C2F] px-1.5 py-0.5 text-[9px] uppercase leading-tight text-[#131313]">
              bulbul:v4-pro
            </span>
          </div>
        </div>

        {/* Selectors */}
        <div className="flex shrink-0 items-center gap-1.5">
          <select
            value={targetLang}
            onChange={(e) => onTargetLangChange(e.target.value)}
            className="pixel-select px-2.5 py-1.5 text-xs font-medium"
            aria-label="Target Language"
          >
            {(catalog?.languages ?? [{ code: "hi-IN", name: "Hindi" }]).map((l) => (
              <option key={l.code} value={l.code}>
                {l.name} ({l.code})
              </option>
            ))}
          </select>

          <select
            value={dubStyle}
            onChange={(e) => onDubStyleChange(e.target.value)}
            className="pixel-select px-2.5 py-1.5 text-xs font-medium"
            aria-label="Localization Style"
          >
            {(catalog?.styles ?? [{ id: "hinglish_creator", description: "Hinglish Creator" }]).map(
              (s) => (
                <option key={s.id} value={s.id}>
                  {s.id.replace(/_/g, " ")}
                </option>
              )
            )}
          </select>

          <select
            value={speakerId}
            onChange={(e) => onSpeakerChange(e.target.value)}
            className="pixel-select max-w-[230px] px-2.5 py-1.5 text-xs font-medium"
            aria-label="Voice Cast"
          >
            {(catalog?.speakers ?? []).map((sp) => (
              <option key={sp.id} value={sp.id}>
                {sp.label}
              </option>
            ))}
          </select>
        </div>

        {/* Status HUD & Actions */}
        <div className="flex shrink-0 items-center gap-2">
          <div
            className={`pixel-badge flex shrink-0 items-center gap-1.5 whitespace-nowrap px-2 py-1 text-[10px] uppercase ${
              isDry ? "bg-[#181A3A] text-[#6FD39C]" : "bg-[#211B3F] text-[#FFB053]"
            }`}
          >
            <span
              className={`inline-block h-2 w-2 shrink-0 ${
                isDry ? "bg-[#6FD39C]" : "pixel-blink bg-[#E96C2F]"
              }`}
            />
            <span>{isDry ? "DRY RUN" : "LIVE"}</span>
          </div>

          {ledger && (
            <div className="hidden shrink-0 items-center gap-2 whitespace-nowrap rounded-[6px] border border-[#2A2D55] bg-[#0E0F26] px-2.5 py-1 text-[11px] text-[#A6A9C8] lg:flex">
              <span>
                Live: <strong className="font-pixel text-[10px] text-[#F1F1F7]">{ledger.live_calls}</strong>/{ledger.max_live_calls}
              </span>
              <span className="text-[#2A2D55]">|</span>
              <span>
                Cache: <strong className="font-pixel text-[10px] text-[#6FD39C]">{ledger.cache_hits}</strong>
              </span>
            </div>
          )}

          <button
            onClick={onOpenExport}
            disabled={!canExport}
            className="pixel-btn-pri flex shrink-0 items-center gap-1.5 whitespace-nowrap px-3.5 py-1 text-xs disabled:cursor-not-allowed disabled:opacity-40 disabled:shadow-none"
          >
            <Download className="h-3.5 w-3.5" />
            Export
          </button>

          <button
            onClick={onToggleXRay}
            className={`flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full border-2 px-3 py-1 text-xs font-semibold transition ${
              xrayOpen
                ? "border-[#FFB053] bg-[#3A2A12] text-[#FFB053]"
                : "border-[#F1F1F7] bg-[#181A3A] text-[#F1F1F7] hover:bg-[#22255A]"
            }`}
          >
            <Activity className="h-3.5 w-3.5" />
            Beta X-Ray
          </button>
        </div>
      </div>
    </header>
  );
}
