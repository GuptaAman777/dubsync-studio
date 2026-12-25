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
    <header className="sticky top-0 z-30 border-b border-white/15 bg-[#1B1C4B]/95 backdrop-blur-md">
      <div className="mx-auto flex max-w-[1600px] items-center justify-between gap-4 px-5 py-3">
        {/* Brand */}
        <div className="flex shrink-0 items-center gap-3">
          <div className="flex h-9 w-9 items-center justify-center rounded-[4px] border-2 border-[#131313] bg-[#E96C2F] shadow-[2px_2px_0_#F1F1F7]">
            <PixelIcon kind="wave" className="h-5 w-5" />
          </div>
          <div className="flex items-center gap-2">
            <h1 className="whitespace-nowrap text-[16px] font-bold tracking-[-0.02em] text-[#FBFAFA]">
              DubSync Studio
            </h1>
            <span
              title={`Active stack: ${stackTooltip}`}
              className="font-pixel whitespace-nowrap rounded-[4px] border border-[#FFB053]/60 bg-[#3A2A12]/80 px-1.5 py-0.5 text-[8.5px] uppercase leading-tight text-[#FFB053]"
            >
              BETA
            </span>
          </div>
        </div>

        {/* Status HUD & Actions */}
        <div className="flex shrink-0 items-center gap-2.5">
          <div
            className={`pixel-badge flex shrink-0 items-center gap-1.5 whitespace-nowrap px-2.5 py-1 text-[10px] uppercase ${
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
            <div className="hidden shrink-0 items-center gap-2 whitespace-nowrap rounded-[6px] border border-[#2A2D55] bg-[#0E0F26] px-3 py-1 text-xs text-[#A6A9C8] sm:flex">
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
            className="pixel-btn-pri flex shrink-0 items-center gap-1.5 whitespace-nowrap px-4 py-1.5 text-xs disabled:cursor-not-allowed disabled:opacity-40 disabled:shadow-none"
          >
            <Download className="h-3.5 w-3.5" />
            Export
          </button>

          <button
            onClick={onToggleXRay}
            className={`flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full border-2 px-3.5 py-1.5 text-xs font-semibold transition ${
              xrayOpen
                ? "border-[#FFB053] bg-[#3A2A12] text-[#FFB053]"
                : "border-[#F1F1F7] bg-[#181A3A] text-[#F1F1F7] hover:bg-[#22255A]"
            }`}
          >
            <Activity className="h-3.5 w-3.5" />
            Beta X-Ray
          </button>

          <button
            onClick={onOpenSettings}
            aria-label="Settings"
            title="Studio Settings & API Key"
            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full border-2 border-[#2A2D55] bg-[#181A3A] text-[#A6A9C8] transition hover:border-[#F1F1F7] hover:bg-[#22255A] hover:text-[#F1F1F7]"
          >
            <Settings className="h-4 w-4" />
          </button>
        </div>
      </div>
    </header>
  );
}
