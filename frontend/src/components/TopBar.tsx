import { Activity, Download, Settings } from "lucide-react";
import type { HealthInfo } from "../types";
import { PixelIcon } from "./PixelIcon";

interface TopBarProps {
  health: HealthInfo | null;
  activeTtsModel?: string;
  onOpenExport: () => void;
  onOpenSettings: () => void;
  onToggleXRay: () => void;
  canExport: boolean;
  xrayOpen: boolean;
}

export function TopBar({
  health,
  activeTtsModel,
  onOpenExport,
  onOpenSettings,
  onToggleXRay,
  canExport,
  xrayOpen,
}: TopBarProps) {
  const ledger = health?.ledger;
  const isDry = health?.dry_run ?? true;
  const displayModel = activeTtsModel || health?.models?.tts_beta || "bulbul:v4-pro";
  const stackTooltip = [
    health?.models?.stt || "saaras:v4",
    health?.models?.translate && health.models.translate !== "sarvam-105b"
      ? health.models.translate
      : null,
    health?.models?.emotion === "sarvam-prism" ? health.models.prism || "sarvam-prism" : null,
    health?.models?.llm || "sarvam-105b",
    displayModel,
  ]
    .filter(Boolean)
    .join(" → ");

  return (
    <header className="sticky top-0 z-30 border-b-2 border-[#2A2D55] bg-[#1B1C4B]">
      <div className="mx-auto flex max-w-[1600px] items-center justify-between gap-2 px-3 py-2.5 sm:gap-4 sm:px-5">
        {/* Brand — crisp Sarvam pixel wave mark, no extra pills */}
        <div
          title={`DubSync Studio · ${stackTooltip}`}
          className="flex min-w-0 shrink-0 items-center gap-2.5 select-none sm:gap-3"
        >
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-[4px] border-2 border-[#131313] bg-[#E96C2F] shadow-[3px_3px_0_#F1F1F7] sm:h-11 sm:w-11">
            <PixelIcon kind="wave" className="h-6 w-6 sm:h-7 sm:w-7" />
          </div>
          <h1 className="whitespace-nowrap text-[15px] font-bold tracking-[-0.02em] text-[#FBFAFA] sm:text-[18px]">
            DubSync Studio
          </h1>
        </div>

        {/* Status HUD & Actions (responsive down to 360px) */}
        <div className="flex shrink-0 items-center gap-1.5 sm:gap-2.5">
          <div
            className={`pixel-badge flex shrink-0 items-center gap-1.5 whitespace-nowrap px-2 py-1 text-[9px] uppercase sm:px-2.5 sm:text-[10px] ${
              isDry ? "bg-[#181A3A] text-[#6FD39C]" : "bg-[#211B3F] text-[#FFB053]"
            }`}
          >
            <span
              className={`inline-block h-2 w-2 shrink-0 ${
                isDry ? "bg-[#6FD39C]" : "pixel-blink bg-[#E96C2F]"
              }`}
            />
            <span className="sm:hidden">{isDry ? "DRY" : "LIVE"}</span>
            <span className="hidden sm:inline">{isDry ? "DRY RUN" : "LIVE"}</span>
          </div>

          {ledger && (
            <div className="hidden shrink-0 items-center gap-2 whitespace-nowrap rounded-[4px] border-2 border-[#2A2D55] bg-[#0E0F26] px-2.5 py-1 text-xs text-[#A6A9C8] md:flex">
              <span>
                Live:{" "}
                <strong className="font-mono font-bold tabular-nums text-[#F1F1F7]">
                  {ledger.live_calls}
                </strong>
                /{ledger.max_live_calls}
              </span>
              <span className="text-[#2A2D55]">|</span>
              <span>
                Cache:{" "}
                <strong className="font-mono font-bold tabular-nums text-[#6FD39C]">
                  {ledger.cache_hits}
                </strong>
              </span>
            </div>
          )}

          <button
            onClick={onOpenExport}
            disabled={!canExport}
            aria-label="Export"
            title="Export MP4, WAV & SRT"
            className="pixel-btn-pri flex shrink-0 items-center gap-1.5 whitespace-nowrap px-2.5 py-1.5 text-xs disabled:cursor-not-allowed disabled:opacity-40 disabled:shadow-none sm:px-4"
          >
            <Download className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">Export</span>
          </button>

          <button
            onClick={onToggleXRay}
            aria-label="Beta X-Ray"
            title="Open Beta X-Ray QA Drawer"
            className={`flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full border-2 px-2.5 py-1.5 text-xs font-semibold transition sm:px-3.5 ${
              xrayOpen
                ? "border-[#FFB053] bg-[#3A2A12] text-[#FFB053] shadow-[2px_2px_0_#FFB053]"
                : "border-[#F1F1F7] bg-[#181A3A] text-[#F1F1F7] shadow-[2px_2px_0_#F1F1F7] hover:bg-[#22255A]"
            }`}
          >
            <Activity className="h-3.5 w-3.5" />
            <span className="hidden lg:inline">Beta X-Ray</span>
            <span className="hidden sm:inline lg:hidden">X-Ray</span>
          </button>

          <button
            onClick={onOpenSettings}
            aria-label="Settings"
            title="Studio Settings & API Key"
            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-[4px] border-2 border-[#2A2D55] bg-[#181A3A] text-[#A6A9C8] transition hover:border-[#F1F1F7] hover:bg-[#22255A] hover:text-[#F1F1F7] sm:h-9 sm:w-9"
          >
            <Settings className="h-4 w-4" />
          </button>
        </div>
      </div>
    </header>
  );
}
