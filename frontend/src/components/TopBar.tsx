import { Activity, Download, Globe, Settings } from "lucide-react";
import { UI_LANGUAGES, type UiLang, useI18n } from "../i18n";
import type { HealthInfo } from "../types";
import { PixelIcon } from "./PixelIcon";
import { PixelSelect } from "./PixelSelect";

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
  const { lang, setLang, t } = useI18n();
  const ledger = health?.ledger;
  const isChecking = health === null;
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

  const langOptions = UI_LANGUAGES.map((l) => ({
    value: l.code,
    label: l.nativeLabel,
    badge: l.short,
    hint: l.hint,
  }));

  return (
    <header className="sticky top-0 z-30 border-b-2 border-[#2A2D55] bg-[#1B1C4B]">
      <div className="mx-auto flex max-w-[1600px] items-center justify-between gap-2 px-3 py-3 sm:gap-3 sm:px-5">
        {/* Brand — crisp Sarvam pixel wave mark, no extra pills */}
        <div
          title={`DubSync Studio · ${stackTooltip}`}
          className="flex min-w-0 shrink-0 items-center gap-2 select-none sm:gap-3"
        >
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-[4px] border-2 border-[#131313] bg-[#E96C2F] shadow-[3px_3px_0_#F1F1F7] sm:h-11 sm:w-11">
            <PixelIcon kind="wave" className="h-5 w-5 sm:h-7 sm:w-7" />
          </div>
          <h1 className="hidden whitespace-nowrap text-[15px] font-bold tracking-[-0.02em] text-[#FBFAFA] min-[430px]:block sm:text-[18px]">
            DubSync Studio
          </h1>
        </div>

        {/* Status HUD, Language Selector & Actions (responsive down to 360px) */}
        <div className="flex shrink-0 items-center gap-1.5 sm:gap-2">
          <div
            className={`pixel-badge flex shrink-0 items-center gap-1.5 whitespace-nowrap px-2 py-1 text-[9px] uppercase sm:px-2.5 sm:text-[10px] ${
              isChecking
                ? "bg-[#181A3A] text-[#A6A9C8]"
                : isDry
                ? "bg-[#181A3A] text-[#6FD39C]"
                : "bg-[#211B3F] text-[#FFB053]"
            }`}
          >
            <span
              className={`inline-block h-2 w-2 shrink-0 ${
                isChecking
                  ? "pixel-blink bg-[#8196F8]"
                  : isDry
                  ? "bg-[#6FD39C]"
                  : "pixel-blink bg-[#E96C2F]"
              }`}
            />
            {isChecking ? (
              <span>{t("top.connecting")}</span>
            ) : (
              <>
                <span className="sm:hidden">{isDry ? t("top.dry") : t("top.live")}</span>
                <span className="hidden sm:inline">{isDry ? t("top.dryRun") : t("top.live")}</span>
              </>
            )}
          </div>

          {ledger && (
            <div className="hidden shrink-0 items-center gap-2 whitespace-nowrap rounded-[4px] border-2 border-[#F1F1F7] bg-[#0E0F26] px-2.5 py-1 text-xs text-[#A6A9C8] shadow-[2px_2px_0_#F1F1F7] xl:flex">
              <span>
                {t("top.live")}:{" "}
                <strong className="font-mono font-bold tabular-nums text-[#F1F1F7]">
                  {ledger.live_calls}
                </strong>
                /{ledger.max_live_calls}
              </span>
              <span className="text-[#2A2D55]">|</span>
              <span>
                {t("top.cache")}:{" "}
                <strong className="font-mono font-bold tabular-nums text-[#6FD39C]">
                  {ledger.cache_hits}
                </strong>
              </span>
            </div>
          )}

          {/* UI Language Selector */}
          <div className="flex shrink-0 items-center gap-1" title={t("top.uiLang")}>
            <Globe className="hidden h-3.5 w-3.5 text-[#8196F8] sm:block" />
            <PixelSelect
              size="sm"
              ariaLabel={t("top.uiLang")}
              value={lang}
              options={langOptions}
              onChange={(val) => setLang(val as UiLang)}
              align="right"
              searchable
              searchPlaceholder="Search language..."
              menuMinWidth={230}
              framed
              className="w-[82px] sm:w-[116px]"
            />
          </div>

          <button
            type="button"
            onClick={onOpenExport}
            disabled={!canExport}
            aria-label={t("top.export")}
            title={t("top.exportTitle")}
            className="pixel-btn-pri flex shrink-0 items-center gap-1.5 whitespace-nowrap px-2.5 py-1.5 text-xs disabled:cursor-not-allowed disabled:border-[#55587A] disabled:bg-[#232544] disabled:text-[#7D81A3] disabled:shadow-[2px_2px_0_#3A3D63] sm:px-3.5"
          >
            <Download className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">{t("top.export")}</span>
          </button>

          <button
            type="button"
            onClick={onToggleXRay}
            aria-label={t("top.xray")}
            title={t("top.xrayTitle")}
            className={`flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full border-2 px-2.5 py-1.5 text-xs font-semibold transition sm:px-3 ${
              xrayOpen
                ? "border-[#FFB053] bg-[#3A2A12] text-[#FFB053] shadow-[2px_2px_0_#FFB053]"
                : "border-[#F1F1F7] bg-[#181A3A] text-[#F1F1F7] shadow-[2px_2px_0_#F1F1F7] hover:bg-[#22255A]"
            }`}
          >
            <Activity className="h-3.5 w-3.5" />
            <span className="hidden lg:inline">{t("top.xray")}</span>
            <span className="hidden sm:inline lg:hidden">{t("top.xrayShort")}</span>
          </button>

          <button
            type="button"
            onClick={onOpenSettings}
            aria-label={t("top.settings")}
            title={t("top.settingsTitle")}
            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-[4px] border-2 border-[#F1F1F7] bg-[#181A3A] text-[#F1F1F7] shadow-[2px_2px_0_#F1F1F7] transition hover:bg-[#22255A] active:translate-x-[1px] active:translate-y-[1px] active:shadow-[1px_1px_0_#F1F1F7] sm:h-9 sm:w-9"
          >
            <Settings className="h-4 w-4" />
          </button>
        </div>
      </div>
    </header>
  );
}
