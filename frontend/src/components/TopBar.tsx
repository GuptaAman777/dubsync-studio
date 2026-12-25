import { Activity, Download, Settings } from "lucide-react";
import type { HealthInfo } from "../types";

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
    <header className="sticky top-0 z-30 border-b border-white/10 bg-[#1B1C4B]/95 backdrop-blur-md">
      <div className="mx-auto flex max-w-[1600px] items-center justify-between gap-4 px-5 py-2.5">
        {/* Brand */}
        <div
          title={`DubSync Studio · ${stackTooltip}`}
          className="group flex shrink-0 items-center gap-2.5 select-none"
        >
          <div className="relative flex h-9 w-9 items-center justify-center rounded-[9px] bg-gradient-to-br from-[#FF8E42] via-[#E96C2F] to-[#C94D18] ring-1 ring-inset ring-white/25 shadow-[0_2px_10px_rgba(233,108,47,0.35)] transition-transform duration-150 group-hover:scale-[1.04]">
            <svg
              viewBox="0 0 24 24"
              className="h-5 w-5"
              fill="none"
              aria-hidden="true"
            >
              {/* Original wave (crisp white) */}
              <rect x="3" y="9" width="2.4" height="6" rx="1.2" fill="#FBFAFA" />
              <rect x="7" y="5.5" width="2.4" height="13" rx="1.2" fill="#FBFAFA" />
              {/* Synced center bar */}
              <rect x="11" y="3.5" width="2.4" height="17" rx="1.2" fill="#131313" />
              {/* Dubbed wave (echoed dark ink + warm highlight) */}
              <rect x="15" y="6.5" width="2.4" height="11" rx="1.2" fill="#131313" opacity="0.88" />
              <rect x="19" y="9.5" width="2.4" height="5" rx="1.2" fill="#FFE0B5" />
            </svg>
          </div>
          <div className="flex flex-col leading-none">
            <h1 className="flex items-baseline gap-1 whitespace-nowrap text-[17px] tracking-[-0.025em]">
              <span className="font-bold text-[#FBFAFA]">DubSync</span>
              <span className="font-medium text-[#A6A9C8]">Studio</span>
            </h1>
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
