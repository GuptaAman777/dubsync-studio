import { Activity, Check, FileDown, Globe, Loader2, MoreVertical, Settings } from "lucide-react";
import { useEffect, useRef, useState } from "react";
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
  labMode?: boolean;
  onGoHome?: () => void;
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
  labMode = false,
  onGoHome,
}: TopBarProps) {
  const { lang, setLang, t } = useI18n();
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const headerRef = useRef<HTMLElement>(null);
  const mobileMenuRef = useRef<HTMLDivElement>(null);
  const mobileTriggerRef = useRef<HTMLButtonElement>(null);
  const menuListRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const el = headerRef.current;
    if (!el) return;
    const sync = () => {
      const h = Math.round(el.getBoundingClientRect().height);
      if (h > 0) document.documentElement.style.setProperty("--topbar-h", `${h}px`);
    };
    sync();
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(sync);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  useEffect(() => {
    if (!mobileMenuOpen) return;
    const items = () =>
      Array.from(menuListRef.current?.querySelectorAll<HTMLButtonElement>('[role="menuitem"]:not(:disabled)') ?? []);
    const raf = window.requestAnimationFrame(() => items()[0]?.focus());
    const onDocDown = (e: MouseEvent) => {
      if (mobileMenuRef.current && !mobileMenuRef.current.contains(e.target as Node)) {
        setMobileMenuOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setMobileMenuOpen(false);
        mobileTriggerRef.current?.focus();
        return;
      }
      const list = items();
      if (list.length === 0) return;
      const idx = list.indexOf(document.activeElement as HTMLButtonElement);
      if (e.key === "ArrowDown") {
        e.preventDefault();
        list[(idx + 1) % list.length]?.focus();
      } else if (e.key === "ArrowUp") {
        e.preventDefault();
        list[(idx - 1 + list.length) % list.length]?.focus();
      } else if (e.key === "Home") {
        e.preventDefault();
        list[0]?.focus();
      } else if (e.key === "End") {
        e.preventDefault();
        list[list.length - 1]?.focus();
      }
    };
    document.addEventListener("mousedown", onDocDown);
    document.addEventListener("keydown", onKey);
    return () => {
      window.cancelAnimationFrame(raf);
      document.removeEventListener("mousedown", onDocDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [mobileMenuOpen]);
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
    <header ref={headerRef} className="sticky top-0 z-30 border-b border-hair/[0.08] bg-chrome/95 pt-[env(safe-area-inset-top)] backdrop-blur-sm">
      <div className="mx-auto flex max-w-[1600px] items-center justify-between gap-1.5 px-2 py-2 min-[390px]:px-2.5 sm:gap-3 sm:px-5 sm:py-2.5">
        {/* Brand — animated smooth pill equalizer mark */}
        <button
          type="button"
          onClick={onGoHome}
          title={`DubSync Studio · ${stackTooltip}`}
          aria-label="DubSync Studio — Go to Home"
          className="logo-brand-mark group flex min-w-0 items-center gap-2 rounded-lg text-start select-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sig-ind sm:shrink-0 sm:gap-2.5"
        >
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-hair/[0.12] bg-sig-or transition-shadow duration-300 group-hover:shadow-[0_0_16px_rgba(233,108,47,0.4)]">
            <PixelIcon kind="wave" animated className="h-5 w-5" />
          </div>
          <h1 className="sr-only min-w-0 truncate text-[15px] font-semibold tracking-[-0.02em] text-ink min-[400px]:not-sr-only sm:whitespace-nowrap sm:text-[17px]">
            DubSync<span className="hidden sm:inline"> Studio</span>
          </h1>
        </button>

        {/* Status HUD, Language Selector & Actions (fits cleanly from 320px up) */}
        <div className="flex shrink-0 items-center gap-1 min-[390px]:gap-1.5 sm:gap-2">
          {/* Unified 1-click LIVE / DRY segmented mode switch + telemetry pill */}
          <button
            type="button"
            role="switch"
            dir="ltr"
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
            className={`mode-switch-pill font-mono-num flex h-9 shrink-0 items-center gap-2 whitespace-nowrap rounded-lg border px-1 text-[11px] text-ink-2 [unicode-bidi:isolate] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sig-ind disabled:cursor-wait disabled:opacity-80 sm:h-8 sm:px-1.5 ${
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
                    className={`mode-switch-thumb pointer-events-none absolute inset-y-[2px] left-[2px] w-[calc(50%-2px)] rounded-[4px] ${
                      isDry ? "bg-sig-ok" : "bg-sig-or"
                    }`}
                    data-active={isDry ? "dry" : "live"}
                    data-saving={togglingMode ? "true" : undefined}
                  />
                  <span
                    className={`mode-switch-label relative z-10 text-center text-[11px] font-semibold leading-none tracking-[0.02em] ${
                      isDry ? "text-sig-on-or" : "text-mute"
                    }`}
                  >
                    {t("top.dry")}
                  </span>
                  <span
                    className={`mode-switch-label relative z-10 text-center text-[11px] font-semibold leading-none tracking-[0.02em] ${
                      isDry ? "text-mute" : "text-sig-on-or"
                    }`}
                  >
                    {t("top.live")}
                  </span>
                </span>
                {ledger && (
                  <span dir="ltr" className="hidden items-center gap-1.5 pe-1 [unicode-bidi:isolate] md:inline-flex">
                    <span className="font-semibold text-ink">{displayLiveUsed}</span>
                    <span className="text-mute">/{displayLiveMax}</span>
                    <span className="hidden items-center gap-1.5 xl:inline-flex">
                      <span className="text-hair/20">|</span>
                      <span className="text-mute">{t("top.cache")}</span>
                      <span className="font-semibold text-sig-ok-ink">{ledger.cache_hits}</span>
                    </span>
                  </span>
                )}
              </>
            )}
          </button>

          {/* UI Language Selector — icon-only Globe on phones, full dropdown on sm+ */}
          <div className="shrink-0" title={t("top.uiLang")}>
            <PixelSelect
              size="sm"
              compactMobile
              ariaLabel={t("top.uiLang")}
              value={lang}
              options={langOptions}
              onChange={(val) => setLang(val as UiLang)}
              align="right"
              searchable
              searchPlaceholder="Search language..."
              menuMinWidth={230}
              leadingIcon={<Globe className="h-4 w-4 text-sig-ind-ink sm:h-3.5 sm:w-3.5" />}
              className="w-9 sm:w-[132px]"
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
              <Loader2 className="h-3.5 w-3.5 motion-safe:animate-spin text-sig-am-ink" />
            ) : feedbackExported ? (
              <Check className="h-3.5 w-3.5 text-sig-ok-ink" />
            ) : (
              <FileDown className="h-3.5 w-3.5 text-sig-am-ink" />
            )}
            <span className="hidden sm:inline">
              {feedbackExported ? t("top.exported") : t("top.export")}
            </span>
          </button>

          {(labMode || xrayOpen) && (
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
          )}

          <ThemeToggle />

          <button
            type="button"
            onClick={onOpenSettings}
            aria-label={t("top.settings")}
            title={t("top.settingsTitle")}
            className="studio-btn studio-btn-secondary h-9 w-9 shrink-0 p-0 sm:h-8 sm:w-8"
          >
            <Settings className="h-4 w-4 sm:h-3.5 sm:w-3.5" />
          </button>

          {/* Compact mobile overflow menu (< sm) so Feedback, Quota & X-Ray stay discoverable */}
          <div ref={mobileMenuRef} className="relative sm:hidden">
            <button
              ref={mobileTriggerRef}
              type="button"
              onClick={() => setMobileMenuOpen((v) => !v)}
              aria-expanded={mobileMenuOpen}
              aria-haspopup="menu"
              aria-label="More tools"
              className="studio-btn studio-btn-secondary h-9 w-9 shrink-0 p-0"
            >
              <MoreVertical className="h-4 w-4" />
            </button>
            {mobileMenuOpen && (
              <div
                ref={menuListRef}
                role="menu"
                className="studio-card absolute end-0 top-11 z-50 flex min-w-[188px] flex-col gap-1 border border-hair/[0.12] p-1.5 shadow-[var(--shadow-menu)]"
              >
                {ledger && (
                  <div className="font-mono-num flex items-center justify-between gap-2 rounded-md bg-inset px-2.5 py-1.5 text-[11px] text-mute">
                    <span>{displayLiveUsed}/{displayLiveMax} calls</span>
                    <span className="text-sig-ok-ink">{ledger.cache_hits} cached</span>
                  </div>
                )}
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setMobileMenuOpen(false);
                    mobileTriggerRef.current?.focus();
                    onExportFeedback();
                  }}
                  disabled={exportingFeedback}
                  className="flex min-h-[40px] w-full items-center gap-2 rounded-lg px-2.5 text-start text-xs font-medium text-ink hover:bg-inset disabled:opacity-60"
                >
                  <FileDown className="h-3.5 w-3.5 text-sig-am-ink" />
                  <span>{feedbackExported ? t("top.exported") : "Feedback .md"}</span>
                </button>
                {(labMode || xrayOpen) && (
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setMobileMenuOpen(false);
                      mobileTriggerRef.current?.focus();
                      onToggleXRay();
                    }}
                    className="flex min-h-[40px] w-full items-center gap-2 rounded-lg px-2.5 text-start text-xs font-medium text-ink hover:bg-inset"
                  >
                    <Activity className="h-3.5 w-3.5 text-sig-ind-ink" />
                    <span>{t("top.xray")}</span>
                  </button>
                )}
              </div>
            )}
          </div>
        </div>
      </div>
    </header>
  );
}
