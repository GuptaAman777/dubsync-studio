import { Activity, Check, FileDown, Globe, Loader2, Settings } from "lucide-react";
import { UI_LANGUAGES, type UiLang, useI18n } from "../i18n";
import type { HealthInfo } from "../types";
import { PixelIcon } from "./PixelIcon";
import { PixelSelect } from "./PixelSelect";

interface TopBarProps {
  health: HealthInfo | null;
  activeTtsModel?: string;
  onExportFeedback: () => void;
  exportingFeedback?: boolean;
  feedbackExported?: boolean;
  onOpenSettings: () => void;
  onToggleXRay: () => void;
  xrayOpen: boolean;
}

export function TopBar({
  health,
  activeTtsModel,
  onExportFeedback,
  exportingFeedback = false,
  feedbackExported = false,
  onOpenSettings,
  onToggleXRay,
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
    <header className="sticky top-0 z-30 border-b border-white/[0.08] bg-[#121428]/95 backdrop-blur-sm">
      <div className="mx-auto flex max-w-[1600px] items-center justify-between gap-2 px-3 py-2.5 sm:gap-3 sm:px-5">
        {/* Brand — crisp Sarvam pixel wave mark */}
        <div
          title={`DubSync Studio · ${stackTooltip}`}
          className="flex min-w-0 shrink-0 items-center gap-2.5 select-none"
        >
          <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-white/[0.10] bg-[#E96C2F] sm:h-9 sm:w-9">
            <PixelIcon kind="wave" className="h-5 w-5" />
          </div>
          <h1 className="hidden whitespace-nowrap text-[15px] font-semibold tracking-[-0.02em] text-[#E4E6F2] min-[430px]:block sm:text-[17px]">
            DubSync Studio
          </h1>
        </div>

        {/* Status HUD, Language Selector & Actions (responsive down to 360px) */}
        <div className="flex shrink-0 items-center gap-1.5 sm:gap-2">
          {/* Unified telemetry pill (replaces duplicate LIVE badge + white box) */}
          <div
            className="font-mono-num flex h-8 shrink-0 items-center gap-2 whitespace-nowrap rounded-lg border border-white/[0.09] bg-[#1C1F38] px-2.5 text-[11px] text-[#B8BCD4]"
            title={
              isChecking
                ? t("top.connecting")
                : `${isDry ? t("top.dryRun") : t("top.live")}${
                    ledger ? ` · ${ledger.live_calls}/${ledger.max_live_calls} live · ${ledger.cache_hits} cached` : ""
                  }`
            }
          >
            <span
              className={`inline-block h-1.5 w-1.5 shrink-0 rounded-full ${
                isChecking
                  ? "animate-pulse bg-[#8196F8]"
                  : isDry
                  ? "bg-[#6FD39C]"
                  : "animate-pulse bg-[#E96C2F]"
              }`}
            />
            {isChecking ? (
              <span className="text-[#7C80A3]">{t("top.connecting")}</span>
            ) : (
              <>
                <span className={isDry ? "text-[#6FD39C]" : "text-[#FFB053]"}>
                  {isDry ? t("top.dry") : t("top.live")}
                </span>
                {ledger && (
                  <span className="hidden items-center gap-1.5 xl:inline-flex">
                    <span className="font-semibold text-[#E4E6F2]">{ledger.live_calls}</span>
                    <span className="text-[#7C80A3]">/{ledger.max_live_calls}</span>
                    <span className="text-white/15">|</span>
                    <span className="text-[#7C80A3]">{t("top.cache")}</span>
                    <span className="font-semibold text-[#6FD39C]">{ledger.cache_hits}</span>
                  </span>
                )}
              </>
            )}
          </div>

          {/* UI Language Selector */}
          <div className="shrink-0" title={t("top.uiLang")}>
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
              leadingIcon={<Globe className="h-3.5 w-3.5 text-[#8196F8]" />}
              className="w-[100px] sm:w-[132px]"
            />
          </div>

          <button
            type="button"
            onClick={onExportFeedback}
            disabled={exportingFeedback}
            aria-label={t("top.exportFeedbackTitle")}
            title={t("top.exportFeedbackTitle")}
            className={`studio-btn h-8 shrink-0 whitespace-nowrap px-3 text-xs disabled:cursor-wait disabled:opacity-60 ${
              feedbackExported
                ? "border border-[#6FD39C]/45 bg-[#6FD39C]/[0.12] text-[#6FD39C]"
                : "studio-btn-secondary"
            }`}
          >
            {exportingFeedback ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin text-[#FFB053]" />
            ) : feedbackExported ? (
              <Check className="h-3.5 w-3.5 text-[#6FD39C]" />
            ) : (
              <FileDown className="h-3.5 w-3.5 text-[#FFB053]" />
            )}
            <span className="hidden sm:inline">
              {feedbackExported ? t("top.exported") : t("top.export")}
            </span>
          </button>

          <button
            type="button"
            onClick={onToggleXRay}
            aria-label={t("top.xray")}
            title={t("top.xrayTitle")}
            className={`studio-btn h-8 shrink-0 whitespace-nowrap px-3 text-xs ${
              xrayOpen
                ? "border border-[#FFB053]/45 bg-[#FFB053]/[0.12] text-[#FFB053]"
                : "studio-btn-secondary"
            }`}
          >
            <Activity className={`h-3.5 w-3.5 ${xrayOpen ? "text-[#FFB053]" : "text-[#8196F8]"}`} />
            <span className="hidden lg:inline">{t("top.xray")}</span>
            <span className="hidden sm:inline lg:hidden">{t("top.xrayShort")}</span>
          </button>

          <button
            type="button"
            onClick={onOpenSettings}
            aria-label={t("top.settings")}
            title={t("top.settingsTitle")}
            className="studio-btn studio-btn-secondary h-8 w-8 shrink-0 p-0"
          >
            <Settings className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>
    </header>
  );
}
