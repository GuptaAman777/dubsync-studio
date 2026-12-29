import { Activity, Check, FileDown, Globe, Loader2, Settings } from "lucide-react";
import { UI_LANGUAGES, type UiLang, useI18n } from "../i18n";
import type { HealthInfo } from "../types";
import { PixelIcon } from "./PixelIcon";
import { PixelSelect } from "./PixelSelect";
import { ThemeToggle } from "./ThemeToggle";

interface TopBarProps {
  health: HealthInfo | null;
  activeTtsModel?: string;
  onToggleDryRun?: () => void;
  togglingMode?: boolean;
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
  onToggleDryRun,
  togglingMode = false,
  onExportFeedback,
  exportingFeedback = false,
  feedbackExported = false,
  onOpenSettings,
  onToggleXRay,
  xrayOpen,
}: TopBarProps) {
  const { lang, setLang, t } = useI18n();
  const ledger = health?.ledger;
  const hostedQuota = health?.hosted_quota && health.hosted_quota.ip_limit > 0 ? health.hosted_quota : null;
  const displayLiveUsed = hostedQuota ? hostedQuota.ip_used : (ledger?.live_calls ?? 0);
  const displayLiveMax = hostedQuota ? hostedQuota.ip_limit : (ledger?.max_live_calls ?? 0);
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
    <header className="sticky top-0 z-30 border-b border-hair/[0.08] bg-chrome/95 pt-[env(safe-area-inset-top)] backdrop-blur-sm">
      <div className="mx-auto flex max-w-[1600px] items-center justify-between gap-1.5 px-2.5 py-2 sm:gap-3 sm:px-5 sm:py-2.5">
        {/* Brand — animated smooth pill equalizer mark */}
        <div
          title={`DubSync Studio · ${stackTooltip}`}
          className="logo-brand-mark group flex min-w-0 shrink-0 items-center gap-2.5 select-none"
        >
          <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-hair/[0.12] bg-sig-or transition-shadow duration-300 group-hover:shadow-[0_0_16px_rgba(233,108,47,0.4)] sm:h-9 sm:w-9">
            <PixelIcon kind="wave" animated className="h-5 w-5" />
          </div>
          <h1 className="hidden whitespace-nowrap text-[15px] font-semibold tracking-[-0.02em] text-ink min-[430px]:block sm:text-[17px]">
            DubSync Studio
          </h1>
        </div>

        {/* Status HUD, Language Selector & Actions (responsive down to 360px) */}
        <div className="flex shrink-0 items-center gap-1.5 sm:gap-2">
          {/* Unified 1-click LIVE / DRY segmented mode switch + telemetry pill */}
          <button
            type="button"
            role="switch"
            aria-checked={!isDry}
            data-mode={isDry ? "dry" : "live"}
            aria-label={
              isChecking
                ? t("top.connecting")
                : isDry
                ? health?.has_api_key
                  ? "DRY RUN mode — click to switch to LIVE"
                  : "DRY RUN mode — click to add API key in Settings"
                : "LIVE mode — click to switch to DRY RUN"
            }
            disabled={isChecking || togglingMode || !onToggleDryRun}
            onClick={() => onToggleDryRun?.()}
            className={`mode-switch-pill font-mono-num flex h-9 shrink-0 items-center gap-2 whitespace-nowrap rounded-lg border px-1 text-[11px] text-ink-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sig-ind disabled:cursor-wait disabled:opacity-80 sm:h-8 sm:px-1.5 ${
              isChecking
                ? "border-hair/[0.09] bg-inset px-2.5"
                : isDry
                ? "cursor-pointer border-hair/[0.09] bg-inset hover:border-sig-ok/45"
                : "cursor-pointer border-sig-or/45 bg-sig-or/[0.10] hover:border-sig-or/70"
            }`}
            title={
              isChecking
                ? t("top.connecting")
                : `${isDry ? t("top.dryRun") : t("top.live")}${
                    ledger
                      ? hostedQuota
                        ? ` · IP ${hostedQuota.ip_used}/${hostedQuota.ip_limit} (${hostedQuota.ip_window_hours}h) · Global ${hostedQuota.global_used}/${hostedQuota.global_limit} · ${ledger.cache_hits} cached`
                        : ` · ${ledger.live_calls}/${ledger.max_live_calls} live · ${ledger.cache_hits} cached`
                      : ""
                  } — click to switch to ${isDry ? (health?.has_api_key ? "LIVE" : "Settings") : "DRY RUN"}`
            }
          >
            {isChecking ? (
              <>
                <span className="inline-block h-1.5 w-1.5 shrink-0 rounded-full bg-sig-ind" />
                <span className="text-mute">{t("top.connecting")}</span>
              </>
            ) : (
              <>
                <span
                  aria-hidden="true"
                  className="relative grid h-[24px] w-[76px] shrink-0 grid-cols-2 items-center rounded-md border border-hair/[0.08] bg-canvas p-[2px] sm:h-[22px] sm:w-[88px]"
                >
                  <span
                    className={`mode-switch-thumb pointer-events-none absolute inset-y-[2px] start-[2px] w-[calc(50%-2px)] rounded-[4px] ${
                      isDry ? "bg-sig-ok" : "bg-sig-or"
                    }`}
                    data-active={isDry ? "dry" : "live"}
                    data-saving={togglingMode ? "true" : undefined}
                  />
                  <span
                    className={`mode-switch-label relative z-10 text-center text-[11px] font-semibold leading-none tracking-[0.02em] ${
                      isDry ? "text-[#131313]" : "text-mute"
                    }`}
                  >
                    {t("top.dry")}
                  </span>
                  <span
                    className={`mode-switch-label relative z-10 text-center text-[11px] font-semibold leading-none tracking-[0.02em] ${
                      isDry ? "text-mute" : "text-[#131313]"
                    }`}
                  >
                    {t("top.live")}
                  </span>
                </span>
                {ledger && (
                  <span className="hidden items-center gap-1.5 pe-1 xl:inline-flex">
                    <span className="font-semibold text-ink">{displayLiveUsed}</span>
                    <span className="text-mute">/{displayLiveMax}</span>
                    <span className="text-hair/20">|</span>
                    <span className="text-mute">{t("top.cache")}</span>
                    <span className="font-semibold text-sig-ok-ink">{ledger.cache_hits}</span>
                  </span>
                )}
              </>
            )}
          </button>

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
              leadingIcon={<Globe className="h-3.5 w-3.5 text-sig-ind-ink" />}
              className="w-[126px] sm:w-[132px]"
            />
          </div>

          <button
            type="button"
            onClick={onExportFeedback}
            disabled={exportingFeedback}
            aria-label={t("top.exportFeedbackTitle")}
            title={t("top.exportFeedbackTitle")}
            className={`studio-btn hidden h-8 shrink-0 whitespace-nowrap px-3 text-xs disabled:cursor-wait disabled:opacity-60 sm:inline-flex ${
              feedbackExported
                ? "border border-sig-ok/45 bg-sig-ok/[0.12] text-sig-ok-ink"
                : "studio-btn-secondary"
            }`}
          >
            {exportingFeedback ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin text-sig-am-ink" />
            ) : feedbackExported ? (
              <Check className="h-3.5 w-3.5 text-sig-ok-ink" />
            ) : (
              <FileDown className="h-3.5 w-3.5 text-sig-am-ink" />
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
            className={`studio-btn hidden h-8 shrink-0 whitespace-nowrap px-3 text-xs sm:inline-flex ${
              xrayOpen
                ? "border border-sig-am/45 bg-sig-am/[0.12] text-sig-am-ink"
                : "studio-btn-secondary"
            }`}
          >
            <Activity className={`h-3.5 w-3.5 ${xrayOpen ? "text-sig-am-ink" : "text-sig-ind-ink"}`} />
            <span className="hidden lg:inline">{t("top.xray")}</span>
            <span className="hidden sm:inline lg:hidden">{t("top.xrayShort")}</span>
          </button>

          <ThemeToggle />

          <button
            type="button"
            onClick={onOpenSettings}
            aria-label={t("top.settings")}
            title={t("top.settingsTitle")}
            className="studio-btn studio-btn-secondary h-9 w-9 shrink-0 p-0 sm:h-8 sm:w-8"
          >
            <Settings className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>
    </header>
  );
}
