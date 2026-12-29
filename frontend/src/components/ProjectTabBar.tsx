import { Fragment, useEffect, useLayoutEffect, useRef, useState } from "react";
import { Film, FolderOpen, Home, PanelLeftClose, PanelLeftOpen, Pencil, Plus, X } from "lucide-react";
import { useI18n } from "../i18n";
import type { ProjectSummary } from "../types";
import { formatTimecodeMs } from "../utils/time";
import { useDialogFocusTrap } from "./Modal";

export type TabLayout = "horizontal" | "vertical";

export interface TabItem {
  id: string;
  kind: "home" | "project" | "library";
  projectId?: string;
  customTitle?: string;
}

interface ProjectTabBarProps {
  tabs: TabItem[];
  projectsBySummary: Map<string, ProjectSummary>;
  savedCount?: number;
  activeTabId: string;
  layout?: TabLayout;
  onSelectTab: (tabId: string) => void;
  onNewHomeTab: () => void;
  onCloseTab: (tabId: string) => void;
  onRenameTab: (tabId: string, nextTitle: string) => void;
}

function statusDotClass(status: ProjectSummary["status"]): string {
  switch (status) {
    case "completed":
      return "bg-sig-ok";
    case "processing":
      return "pixel-blink bg-sig-or";
    case "awaiting_voices":
      return "bg-sig-am";
    case "error":
      return "bg-sig-no";
    default:
      return "bg-sig-ind";
  }
}

export function ProjectTabBar({
  tabs,
  projectsBySummary,
  savedCount,
  activeTabId,
  layout = "vertical",
  onSelectTab,
  onNewHomeTab,
  onCloseTab,
  onRenameTab,
}: ProjectTabBarProps) {
  const { t } = useI18n();
  const [editingId, setEditingId] = useState<string | null>(null);
  const [draftTitle, setDraftTitle] = useState("");
  const [mobileDrawerOpen, setMobileDrawerOpen] = useState(false);
  const [drawerClosing, setDrawerClosing] = useState(false);
  const drawerCloseTimerRef = useRef<number | null>(null);
  const verticalListRef = useRef<HTMLDivElement>(null);
  const mobileListRef = useRef<HTMLDivElement>(null);
  const [railPos, setRailPos] = useState<{ y: number; h: number } | null>(null);
  const [mobileRailPos, setMobileRailPos] = useState<{ y: number; h: number } | null>(null);
  const [collapsed, setCollapsed] = useState<boolean>(() => {
    try {
      return window.localStorage.getItem("dubsync_sidebar_collapsed") === "1";
    } catch {
      return false;
    }
  });
  const inputRef = useRef<HTMLInputElement>(null);
  const mobileDrawerRef = useRef<HTMLElement>(null);
  const editingIdRef = useRef<string | null>(null);
  editingIdRef.current = editingId;

  const closeMobileDrawerRef = useRef<() => void>(() => {});

  useDialogFocusTrap(mobileDrawerOpen && !editingId, mobileDrawerRef, () => {
    closeMobileDrawerRef.current();
  });

  useEffect(() => {
    if (editingId && inputRef.current) {
      inputRef.current.focus();
      inputRef.current.select();
    }
  }, [editingId]);

  useEffect(() => {
    return () => {
      if (drawerCloseTimerRef.current !== null) {
        window.clearTimeout(drawerCloseTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    if (!mobileDrawerOpen) return;
    const mq = window.matchMedia("(min-width: 768px)");
    const onMqChange = (e: MediaQueryListEvent) => {
      if (e.matches) {
        setDrawerClosing(false);
        setMobileDrawerOpen(false);
      }
    };
    mq.addEventListener("change", onMqChange);
    return () => {
      mq.removeEventListener("change", onMqChange);
    };
  }, [mobileDrawerOpen]);

  useLayoutEffect(() => {
    if (layout !== "vertical" || collapsed) {
      setRailPos(null);
      return;
    }
    const container = verticalListRef.current;
    if (!container) return;
    const activeEl = container.querySelector<HTMLElement>('[data-tab-active="true"]');
    if (!activeEl) {
      setRailPos(null);
      return;
    }
    setRailPos({ y: activeEl.offsetTop + 9, h: Math.max(18, activeEl.offsetHeight - 18) });
  }, [layout, collapsed, activeTabId, tabs.length, editingId]);

  useLayoutEffect(() => {
    if (!mobileDrawerOpen) {
      setMobileRailPos(null);
      return;
    }
    const container = mobileListRef.current;
    if (!container) return;
    const activeEl = container.querySelector<HTMLElement>('[data-mobile-tab-active="true"]');
    if (!activeEl) {
      setMobileRailPos(null);
      return;
    }
    setMobileRailPos({ y: activeEl.offsetTop + 10, h: Math.max(20, activeEl.offsetHeight - 20) });
  }, [mobileDrawerOpen, activeTabId, tabs.length, editingId]);

  const toggleCollapsed = () => {
    setCollapsed((prev) => {
      const next = !prev;
      try {
        window.localStorage.setItem("dubsync_sidebar_collapsed", next ? "1" : "0");
      } catch {
        // ignore storage errors
      }
      return next;
    });
  };

  const isSystemTab = (tab: TabItem) => tab.kind === "library";

  const homeTabs = tabs.filter((tb) => {
    if (tb.kind !== "home") return false;
    const custom = tb.customTitle?.trim();
    return !custom || custom === t("tabs.home");
  });

  const getLabel = (tab: TabItem) => {
    if (tab.kind === "library") return t("drop.savedVideos");
    const custom = tab.customTitle?.trim();
    if (custom && !(tab.kind === "home" && custom === t("tabs.home"))) return custom;
    if (tab.kind === "home") {
      if (homeTabs.length > 1) {
        // Newer tabs prepend at index 0, so number bottom-to-top (oldest = Home, newest at top = Home N)
        const homeIdx = homeTabs.indexOf(tab);
        const num = homeIdx >= 0 ? homeTabs.length - homeIdx : 1;
        return num > 1 ? `${t("tabs.home")} ${num}` : t("tabs.home");
      }
      return t("tabs.home");
    }
    return (tab.projectId && projectsBySummary.get(tab.projectId)?.title) || t("tabs.video");
  };

  const startRename = (tab: TabItem) => {
    if (isSystemTab(tab)) return;
    setEditingId(tab.id);
    setDraftTitle(getLabel(tab));
  };

  const commitRename = (tabId: string) => {
    if (editingIdRef.current !== tabId) return;
    editingIdRef.current = null;
    const target = tabs.find((tab) => tab.id === tabId);
    if (!target || !isSystemTab(target)) {
      onRenameTab(tabId, draftTitle.trim().slice(0, 60));
    }
    setEditingId(null);
  };

  const cancelRename = () => {
    editingIdRef.current = null;
    setEditingId(null);
  };

  const getMetaText = (tab: TabItem, proj?: ProjectSummary) => {
    if (tab.kind === "library") return t("tabs.libraryMeta", { count: savedCount ?? projectsBySummary.size });
    if (tab.kind === "home") return t("tabs.uploadLibrary");
    return proj ? `${proj.target_language} · ${formatTimecodeMs(proj.duration_ms, true)}` : null;
  };

  const renderLeadingIcon = (
    tab: TabItem,
    proj: ProjectSummary | undefined,
    active: boolean,
    iconCls = "h-3.5 w-3.5",
    showFilmIcon = false,
  ) => {
    if (tab.kind === "home") {
      return <Home className={`${iconCls} shrink-0 ${active ? "text-sig-or-ink" : "text-mute"}`} />;
    }
    if (tab.kind === "library") {
      return <FolderOpen className={`${iconCls} shrink-0 ${active ? "text-sig-ind-ink" : "text-mute"}`} />;
    }
    return (
      <>
        <span
          className={`inline-block h-2 w-2 shrink-0 rounded-full ${
            proj ? statusDotClass(proj.status) : "bg-sig-ind"
          }`}
        />
        {showFilmIcon && (
          <Film className={`${iconCls} shrink-0 ${active ? "text-sig-am-ink" : "text-mute"}`} />
        )}
      </>
    );
  };

  const renderRenameInput = (
    tab: TabItem,
    isHome: boolean,
    proj: ProjectSummary | undefined,
    className: string,
  ) => (
    <input
      ref={inputRef}
      type="text"
      maxLength={60}
      value={draftTitle}
      onChange={(e) => setDraftTitle(e.target.value)}
      onKeyDown={(e) => {
        if (e.key === "Enter") commitRename(tab.id);
        else if (e.key === "Escape") cancelRename();
      }}
      onBlur={() => commitRename(tab.id)}
      placeholder={isHome ? t("tabs.home") : proj?.title || t("tabs.video")}
      aria-label={t("tabs.renamePlaceholder")}
      className={`${className} focus-visible:ring-2 focus-visible:ring-sig-ind/45`}
    />
  );

  const openMobileDrawer = () => {
    if (drawerCloseTimerRef.current !== null) {
      window.clearTimeout(drawerCloseTimerRef.current);
      drawerCloseTimerRef.current = null;
    }
    setDrawerClosing(false);
    setMobileDrawerOpen(true);
  };

  const closeMobileDrawer = () => {
    if (editingIdRef.current) cancelRename();
    if (!mobileDrawerOpen || drawerClosing) return;
    setDrawerClosing(true);
    if (drawerCloseTimerRef.current !== null) {
      window.clearTimeout(drawerCloseTimerRef.current);
    }
    drawerCloseTimerRef.current = window.setTimeout(() => {
      drawerCloseTimerRef.current = null;
      setMobileDrawerOpen(false);
      setDrawerClosing(false);
    }, 155);
  };
  closeMobileDrawerRef.current = closeMobileDrawer;

  const handleVerticalTabKeyDown = (e: React.KeyboardEvent<HTMLElement>) => {
    if (e.key !== "ArrowDown" && e.key !== "ArrowUp" && e.key !== "Home" && e.key !== "End") return;
    const items = Array.from(e.currentTarget.querySelectorAll<HTMLElement>('[role="tab"]'));
    if (items.length === 0) return;
    const curIdx = items.indexOf(document.activeElement as HTMLElement);
    if (curIdx < 0) return;
    e.preventDefault();
    if (e.key === "Home") items[0]?.focus();
    else if (e.key === "End") items[items.length - 1]?.focus();
    else {
      const delta = e.key === "ArrowDown" ? 1 : -1;
      items[(curIdx + delta + items.length) % items.length]?.focus();
    }
  };

  const renderHorizontal = (extraCls = "") => (
    <nav aria-label="Project tabs" className={`relative bg-chrome ${extraCls}`}>
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-x-0 bottom-0 z-0 h-px bg-hair/[0.08]"
      />
      <div
        role="tablist"
        aria-label="Open tabs"
        onKeyDown={(e) => {
          if (e.key !== "ArrowRight" && e.key !== "ArrowLeft") return;
          const items = Array.from(e.currentTarget.querySelectorAll<HTMLElement>('[role="tab"]'));
          if (items.length === 0) return;
          const curIdx = items.indexOf(document.activeElement as HTMLElement);
          if (curIdx < 0) return;
          e.preventDefault();
          const dir = document.documentElement.dir === "rtl" ? -1 : 1;
          const delta = (e.key === "ArrowRight" ? 1 : -1) * dir;
          const next = items[(curIdx + delta + items.length) % items.length];
          next?.focus();
        }}
        className="relative z-10 mx-auto flex max-w-[1600px] touch-pan-x items-end gap-1 overflow-x-auto px-3 pt-2 [-webkit-overflow-scrolling:touch] sm:px-5"
      >
        {tabs.map((tab, idx) => {
          const active = tab.id === activeTabId;
          const prevActive = idx > 0 && tabs[idx - 1].id === activeTabId;
          const showTopDivider = idx > 0 && !active && !prevActive;
          const isHome = tab.kind === "home";
          const isLibrary = tab.kind === "library";
          const proj = tab.projectId ? projectsBySummary.get(tab.projectId) : undefined;
          const label = getLabel(tab);
          const hasClose = tabs.length > 1;
          const canRename = !isSystemTab(tab);
          const isEditing = canRename && editingId === tab.id;

          return (
            <Fragment key={tab.id}>
              {idx > 0 && (
                <div
                  aria-hidden="true"
                  className={`mb-2.5 h-4 w-px shrink-0 bg-hair/[0.12] transition-opacity duration-150 ${
                    showTopDivider ? "opacity-100" : "opacity-0"
                  }`}
                />
              )}
              <div
                role="presentation"
                onDoubleClick={() => {
                  if (canRename) startRename(tab);
                }}
                className={`tab-item-enter group relative flex h-10 max-w-[220px] shrink-0 items-center rounded-t-lg border text-xs transition-[color,background-color,border-color,box-shadow] duration-200 sm:h-9 sm:max-w-[260px] ${
                  active
                    ? isHome || isLibrary
                      ? "border-hair/[0.14] border-b-canvas bg-canvas font-semibold text-ink shadow-sm"
                      : "border-sig-or/65 border-b-canvas bg-canvas font-semibold text-ink shadow-sm"
                    : "border-transparent bg-transparent font-medium text-mute hover:border-hair/[0.10] hover:bg-panel/60 hover:text-ink"
                }`}
              >
                {active && (
                  <span
                    aria-hidden="true"
                    className={`tab-top-indicator pointer-events-none absolute inset-x-2.5 top-0 h-[2px] rounded-b-full ${
                      isHome || isLibrary ? "bg-sig-ind" : "bg-sig-or"
                    }`}
                  />
                )}
              {isEditing ? (
                <div className="flex h-full items-center px-2.5">
                  {renderRenameInput(
                    tab,
                    isHome,
                    proj,
                    "w-[128px] rounded-md border border-sig-am bg-canvas px-2 py-1 text-base font-medium text-ink outline-none focus-visible:ring-2 focus-visible:ring-sig-ind sm:w-[160px] sm:text-xs",
                  )}
                </div>
              ) : (
                <>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={active}
                    onClick={() => onSelectTab(tab.id)}
                    className="flex h-full min-w-0 flex-1 items-center justify-start gap-2 self-stretch rounded-ss-lg ps-3.5 pe-2 text-start focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-sig-ind"
                    title={canRename ? `${label} (double-click to rename)` : label}
                  >
                    {renderLeadingIcon(tab, proj, active, "h-3.5 w-3.5", true)}
                    <span dir="auto" className="truncate leading-none">{label}</span>
                  </button>

                  <div className="flex shrink-0 items-center pe-1.5">
                    {hasClose && (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onCloseTab(tab.id);
                        }}
                        aria-label={`Close ${label}`}
                        title={isHome ? t("tabs.closeHome") : t("tabs.closeTab")}
                        className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-mute opacity-75 transition-[color,background-color,opacity] duration-150 hover:bg-sig-no/15 hover:text-sig-no-ink hover:opacity-100 focus-visible:opacity-100 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-sig-ind sm:h-6 sm:w-6"
                      >
                        <X className="h-3.5 w-3.5" />
                      </button>
                    )}
                  </div>
                </>
              )}
            </div>
            </Fragment>
          );
        })}

        <button
          type="button"
          onClick={onNewHomeTab}
          title={t("tabs.newHome")}
          aria-label={t("tabs.newHome")}
          className="mb-[3px] ms-1 flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-hair/[0.12] bg-panel/70 text-mute shadow-sm transition-colors duration-150 hover:border-hair/[0.20] hover:bg-panel hover:text-sig-am-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sig-ind/65 sm:h-[30px] sm:w-[30px]"
        >
          <Plus className="h-4 w-4" />
        </button>
      </div>
    </nav>
  );

  if (layout === "horizontal") {
    return renderHorizontal();
  }

  const activeTab = tabs.find((tab) => tab.id === activeTabId) ?? tabs[0];
  const activeProj = activeTab?.projectId ? projectsBySummary.get(activeTab.projectId) : undefined;
  const activeLabel = activeTab ? getLabel(activeTab) : t("tabs.home");
  const activeMeta = activeTab ? getMetaText(activeTab, activeProj) : null;

  return (
    <>
      {/* Mobile Vertical Tabs Trigger Bar (< md) */}
      <nav
        aria-label="Project tabs"
        className="flex items-center gap-2 border-b border-hair/[0.08] bg-chrome px-3 py-2 md:hidden"
      >
        <button
          type="button"
          onClick={openMobileDrawer}
          aria-expanded={mobileDrawerOpen && !drawerClosing}
          aria-controls="mobile-vertical-tabs-drawer"
          aria-label={`Open tabs drawer (${tabs.length} open). Current tab: ${activeLabel}`}
          className={`flex min-h-[44px] min-w-0 flex-1 items-center gap-2.5 rounded-lg border px-3 text-start shadow-sm transition-[color,background-color,border-color,transform] duration-150 active:scale-[0.99] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sig-ind/65 ${
            activeTab?.kind === "project"
              ? "border-sig-or/50 bg-panel text-ink"
              : "border-hair/[0.12] bg-panel text-ink"
          }`}
        >
          <PanelLeftOpen className="h-4 w-4 shrink-0 text-mute" />
          <span className="flex shrink-0 items-center">
            {activeTab && renderLeadingIcon(activeTab, activeProj, true, "h-3.5 w-3.5")}
          </span>
          <span className="min-w-0 flex-1">
            <span dir="auto" className="block truncate text-[13px] font-semibold leading-tight text-ink">
              {activeLabel}
            </span>
            {activeMeta && (
              <span
                className={`mt-0.5 block truncate text-[11px] leading-tight text-mute ${
                  activeTab?.kind === "project" ? "font-mono-num" : ""
                }`}
              >
                {activeMeta}
              </span>
            )}
          </span>
          <span className="font-mono-num shrink-0 rounded-md bg-hair/[0.08] px-2 py-0.5 text-[11px] font-semibold text-ink-2">
            {tabs.length}
          </span>
        </button>

        <button
          type="button"
          onClick={() => {
            onNewHomeTab();
            closeMobileDrawer();
          }}
          title={t("tabs.newHome")}
          aria-label={t("tabs.newHome")}
          className="flex h-[44px] w-[44px] shrink-0 items-center justify-center rounded-lg border border-hair/[0.12] bg-panel text-ink-2 shadow-sm transition-[color,background-color,transform] duration-150 active:scale-[0.96] active:bg-elevated active:text-sig-am-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sig-ind/65"
        >
          <Plus className="h-4 w-4" />
        </button>
      </nav>

      {/* Mobile Slide-Over Vertical Tabs Drawer (< md) */}
      {mobileDrawerOpen && (
        <div
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) closeMobileDrawer();
          }}
          className={`fixed inset-0 z-40 flex justify-start bg-scrim/70 backdrop-blur-[2px] md:hidden ${
            drawerClosing ? "step-backdrop-out" : "step-backdrop-in"
          }`}
        >
          <aside
            ref={mobileDrawerRef}
            id="mobile-vertical-tabs-drawer"
            role="dialog"
            aria-modal="true"
            aria-label={t("tabs.tabs")}
            className={`flex h-[100dvh] w-[min(86vw,320px)] flex-col border-e border-hair/[0.10] bg-chrome shadow-[var(--shadow-modal)] ${
              drawerClosing ? "drawer-slide-out-start" : "drawer-slide-in-start"
            }`}
          >
            {/* Drawer Header */}
            <div className="flex items-center justify-between gap-2 border-b border-hair/[0.08] px-4 pb-3 pt-[max(0.75rem,env(safe-area-inset-top))]">
              <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-ink-2">
                <span>{t("tabs.tabs")}</span>
                <span className="font-mono-num rounded bg-hair/[0.08] px-2 py-0.5 text-[11px] text-ink">
                  {tabs.length}
                </span>
              </div>
              <button
                type="button"
                onClick={closeMobileDrawer}
                aria-label="Done viewing tabs"
                className="inline-flex h-10 shrink-0 items-center gap-1.5 rounded-lg border border-hair/[0.10] bg-panel px-3 text-xs font-semibold text-ink shadow-sm transition-colors active:bg-elevated focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sig-ind/65"
              >
                <span>Done</span>
                <PanelLeftClose className="h-3.5 w-3.5 text-mute" />
              </button>
            </div>

            {/* New Home Tab CTA — stays in drawer so users can open/manage multiple tabs */}
            <div className="p-3 pb-2">
              <button
                type="button"
                onClick={() => {
                  onNewHomeTab();
                }}
                className="flex min-h-[44px] w-full items-center justify-center gap-2 rounded-lg border border-hair/[0.12] bg-panel px-3 text-sm font-medium text-ink shadow-sm transition-[color,background-color,transform] active:scale-[0.99] active:bg-inset focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sig-ind/65"
              >
                <Plus className="h-4 w-4 shrink-0 text-sig-am-ink" />
                <span>{t("tabs.newHome")}</span>
              </button>
            </div>

            {/* Scrollable Vertical Tab Cards (desktop-matched sliding rail, stays open on select) */}
            <div
              ref={mobileListRef}
              role="tablist"
              aria-orientation="vertical"
              aria-label="Open tabs"
              onKeyDown={handleVerticalTabKeyDown}
              className="relative flex-1 overflow-y-auto px-3 pb-[max(1rem,env(safe-area-inset-bottom))] pt-1 [-webkit-overflow-scrolling:touch]"
            >
              {mobileRailPos && (
                <span
                  aria-hidden="true"
                  style={{
                    transform: `translateY(${mobileRailPos.y}px)`,
                    height: `${mobileRailPos.h}px`,
                  }}
                  className={`tab-active-rail pointer-events-none absolute start-3 top-0 z-10 w-[3px] rounded-full ${
                    activeTab?.kind === "project" ? "bg-sig-or" : "bg-sig-ind"
                  }`}
                />
              )}
              {tabs.map((tab, idx) => {
                const active = tab.id === activeTabId;
                const prevActive = idx > 0 && tabs[idx - 1].id === activeTabId;
                const showDivider = idx > 0 && !active && !prevActive;
                const isHome = tab.kind === "home";
                const isLibrary = tab.kind === "library";
                const proj = tab.projectId ? projectsBySummary.get(tab.projectId) : undefined;
                const label = getLabel(tab);
                const hasClose = tabs.length > 1;
                const canRename = !isSystemTab(tab);
                const isEditing = canRename && editingId === tab.id;
                const metaText = getMetaText(tab, proj);

                return (
                  <div key={tab.id} role="presentation" className="flex flex-col">
                  {idx > 0 && (
                    <div
                      aria-hidden="true"
                      className={`mx-2 my-1 h-px bg-hair/[0.10] transition-opacity duration-150 ${
                        showDivider ? "opacity-100" : "opacity-0"
                      }`}
                    />
                  )}
                  <div
                    data-mobile-tab-active={active ? "true" : undefined}
                    className={`tab-item-enter flex min-h-[56px] items-center rounded-lg border transition-[color,background-color,border-color,box-shadow,transform] duration-200 active:scale-[0.99] ${
                      active
                        ? isHome || isLibrary
                          ? "border-sig-ind/45 bg-panel text-ink shadow-sm"
                          : "border-sig-or/55 bg-panel text-ink shadow-sm"
                        : "border-transparent bg-transparent text-ink-2 active:bg-inset/70"
                    }`}
                  >
                    {isEditing ? (
                      <div className="flex flex-1 items-center gap-2 ps-4 pe-3 py-2.5">
                        <span className="flex shrink-0 items-center">
                          {renderLeadingIcon(tab, proj, active, "h-4 w-4")}
                        </span>
                        {renderRenameInput(
                          tab,
                          isHome,
                          proj,
                          "min-w-0 flex-1 rounded-lg border border-sig-am bg-canvas px-2.5 py-2 text-base font-medium text-ink outline-none focus-visible:ring-2 focus-visible:ring-sig-ind",
                        )}
                      </div>
                    ) : (
                      <>
                        <button
                          type="button"
                          role="tab"
                          aria-selected={active}
                          onClick={() => onSelectTab(tab.id)}
                          className="flex min-w-0 flex-1 items-center gap-3 self-stretch rounded-s-lg ps-4 pe-2 py-2.5 text-start focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-sig-ind"
                        >
                          <span className="flex shrink-0 items-center">
                            {renderLeadingIcon(tab, proj, active, "h-4 w-4")}
                          </span>
                          <span className="min-w-0 flex-1">
                            <span
                              dir="auto"
                              className={`block truncate text-[14px] leading-snug ${
                                active ? "font-semibold text-ink" : "font-medium text-ink-2"
                              }`}
                            >
                              {label}
                            </span>
                            {metaText && (
                              <span
                                className={`mt-0.5 block truncate text-[11px] text-mute ${
                                  tab.kind === "project" ? "font-mono-num" : ""
                                }`}
                              >
                                {metaText}
                              </span>
                            )}
                          </span>
                        </button>

                        {/* Touch-friendly horizontal Rename & Close buttons (uniform card height) */}
                        <div className="flex shrink-0 items-center gap-0.5 pe-1.5">
                          {canRename && (
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                startRename(tab);
                              }}
                              aria-label={`Rename ${label}`}
                              className={`flex h-9 w-9 items-center justify-center rounded-lg transition-colors active:bg-hair/[0.10] active:text-sig-am-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sig-ind ${
                                active ? "text-ink-2" : "text-mute"
                              }`}
                            >
                              <Pencil className="h-3.5 w-3.5" />
                            </button>
                          )}
                          {hasClose && (
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                onCloseTab(tab.id);
                              }}
                              aria-label={`Close ${label}`}
                              className="flex h-9 w-9 items-center justify-center rounded-lg text-mute transition-colors active:bg-sig-no/20 active:text-sig-no-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sig-ind"
                            >
                              <X className="h-4 w-4" />
                            </button>
                          )}
                        </div>
                      </>
                    )}
                  </div>
                  </div>
                );
              })}
            </div>
          </aside>
        </div>
      )}

      {/* Desktop Vertical Sidebar */}
      <aside
        aria-label="Project tabs sidebar"
        className={`hidden shrink-0 border-e border-hair/[0.08] bg-chrome md:block md:self-stretch transition-[width] duration-200 ease-[var(--ease-desk)] ${
          collapsed ? "w-[58px]" : "w-[244px]"
        }`}
      >
        <div className="flex h-full flex-col md:sticky md:top-[var(--topbar-h,57px)] md:h-[calc(100dvh-var(--topbar-h,57px))] md:max-h-[calc(100dvh-var(--topbar-h,57px))]">
        {/* Sidebar Header */}
        <div
          className={`flex items-center border-b border-hair/[0.08] px-3 py-2.5 ${
            collapsed ? "justify-center" : "justify-between"
          }`}
        >
          {!collapsed && (
            <div className="flex items-center gap-2 text-[11px] font-semibold uppercase tracking-wider text-mute">
              <span>{t("tabs.tabs")}</span>
              <span className="font-mono-num rounded bg-hair/[0.06] px-1.5 py-px text-[11px] text-ink-2">
                {tabs.length}
              </span>
            </div>
          )}
          <button
            type="button"
            onClick={toggleCollapsed}
            aria-label={collapsed ? t("tabs.expand") : t("tabs.collapse")}
            title={collapsed ? t("tabs.expand") : t("tabs.collapse")}
            className="studio-btn studio-btn-secondary h-8 w-8 shrink-0 p-0"
          >
            {collapsed ? (
              <PanelLeftOpen className="h-3.5 w-3.5" />
            ) : (
              <PanelLeftClose className="h-3.5 w-3.5" />
            )}
          </button>
        </div>

        {/* New Home Tab CTA */}
        <div className="p-2.5 pb-2">
          <button
            type="button"
            onClick={onNewHomeTab}
            title={t("tabs.newHome")}
            aria-label={t("tabs.newHome")}
            className={`flex h-9 w-full items-center justify-center gap-2 rounded-lg border border-hair/[0.12] bg-panel/70 text-xs font-medium text-ink-2 shadow-sm transition-colors hover:border-hair/[0.20] hover:bg-panel hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sig-ind/65 ${
              collapsed ? "px-0" : "px-3"
            }`}
          >
            <Plus className="h-3.5 w-3.5 shrink-0 text-mute" />
            {!collapsed && <span>{t("tabs.newHome")}</span>}
          </button>
        </div>

        {/* Vertical Tab List */}
        <div
          ref={verticalListRef}
          role="tablist"
          aria-orientation="vertical"
          aria-label="Open tabs"
          onKeyDown={handleVerticalTabKeyDown}
          className="relative flex-1 overflow-y-auto px-2.5 pb-3 pt-0.5"
        >
          {!collapsed && railPos && (
            <span
              aria-hidden="true"
              style={{
                transform: `translateY(${railPos.y}px)`,
                height: `${railPos.h}px`,
              }}
              className={`tab-active-rail pointer-events-none absolute start-2.5 top-0 z-10 w-[3px] rounded-full ${
                activeTab?.kind === "project" ? "bg-sig-or" : "bg-sig-ind"
              }`}
            />
          )}
          {tabs.map((tab, idx) => {
            const active = tab.id === activeTabId;
            const prevActive = idx > 0 && tabs[idx - 1].id === activeTabId;
            const showDivider = !collapsed && idx > 0 && !active && !prevActive;
            const isHome = tab.kind === "home";
            const isLibrary = tab.kind === "library";
            const proj = tab.projectId ? projectsBySummary.get(tab.projectId) : undefined;
            const label = getLabel(tab);
            const hasClose = tabs.length > 1;
            const canRename = !isSystemTab(tab);
            const isEditing = canRename && editingId === tab.id;
            const metaText = getMetaText(tab, proj);

            return (
              <div key={tab.id} role="presentation" className="flex flex-col">
              {!collapsed && idx > 0 && (
                <div
                  aria-hidden="true"
                  className={`mx-2 my-1 h-px bg-hair/[0.10] transition-opacity duration-150 ${
                    showDivider ? "opacity-100" : "opacity-0"
                  }`}
                />
              )}
              <div
                data-tab-active={active ? "true" : undefined}
                onDoubleClick={() => {
                  if (!collapsed && canRename) startRename(tab);
                }}
                className={`tab-item-enter group relative flex items-center gap-2 rounded-lg border transition-[color,background-color,border-color,box-shadow] duration-200 ${
                  collapsed ? "my-0.5 justify-center p-2" : "ps-3.5 pe-2 py-2"
                } ${
                  active
                    ? isHome || isLibrary
                      ? "border-sig-ind/45 bg-panel text-ink shadow-sm"
                      : "border-sig-or/55 bg-panel text-ink shadow-sm"
                    : "border-transparent bg-transparent text-ink-2 hover:border-hair/[0.08] hover:bg-inset/60 hover:text-ink"
                }`}
              >
                {collapsed ? (
                  <button
                    type="button"
                    role="tab"
                    aria-selected={active}
                    onClick={() => onSelectTab(tab.id)}
                    title={label}
                    aria-label={label}
                    className="relative flex h-6 w-6 items-center justify-center rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sig-ind"
                  >
                    {isHome ? (
                      <Home
                        className={`h-4 w-4 ${active ? "text-sig-or-ink" : "text-mute"}`}
                      />
                    ) : isLibrary ? (
                      <FolderOpen
                        className={`h-4 w-4 ${active ? "text-sig-ind-ink" : "text-mute"}`}
                      />
                    ) : (
                      <>
                        <Film
                          className={`h-4 w-4 ${active ? "text-sig-am-ink" : "text-mute"}`}
                        />
                        <span
                          className={`absolute -end-0.5 -top-0.5 h-2 w-2 rounded-full ring-2 ring-chrome ${
                            proj ? statusDotClass(proj.status) : "bg-sig-ind"
                          }`}
                        />
                      </>
                    )}
                  </button>
                ) : (
                  <>
                    <div className="flex shrink-0 items-center">
                      {renderLeadingIcon(tab, proj, active, "h-3.5 w-3.5")}
                    </div>

                    <div className="min-w-0 flex-1">
                      {isEditing ? (
                        renderRenameInput(
                          tab,
                          isHome,
                          proj,
                          "w-full rounded border border-sig-am bg-canvas px-1.5 py-0.5 text-xs font-medium text-ink outline-none focus-visible:ring-2 focus-visible:ring-sig-ind",
                        )
                      ) : (
                        <button
                          type="button"
                          role="tab"
                          aria-selected={active}
                          onClick={() => onSelectTab(tab.id)}
                          title={canRename ? `${label} (double-click to rename)` : label}
                          className="block w-full rounded text-start focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sig-ind"
                        >
                          <div
                            dir="auto"
                            className={`truncate text-xs leading-snug ${
                              active ? "font-semibold text-ink" : "font-medium"
                            }`}
                          >
                            {label}
                          </div>
                          {metaText && (
                            <div
                              className={`mt-0.5 truncate text-[11px] text-mute ${
                                tab.kind === "project" ? "font-mono-num" : ""
                              }`}
                            >
                              {metaText}
                            </div>
                          )}
                        </button>
                      )}
                    </div>

                    {!isEditing && (hasClose || canRename) && (
                      <div className="relative flex shrink-0 items-center">
                        {canRename && (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              startRename(tab);
                            }}
                            aria-label={`Rename ${label}`}
                            title="Rename tab"
                            className={`absolute top-1/2 z-10 flex h-6 w-6 -translate-y-1/2 items-center justify-center rounded-md text-ink-2 opacity-0 pointer-events-none transition-[color,background-color,opacity] duration-150 hover:bg-hair/[0.10] hover:text-sig-am-ink group-hover:pointer-events-auto group-hover:opacity-100 group-focus-within:pointer-events-auto group-focus-within:opacity-100 focus-visible:pointer-events-auto focus-visible:opacity-100 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-sig-ind ${
                              hasClose ? "end-6" : "end-0"
                            } ${active ? "bg-panel" : "bg-chrome/90 backdrop-blur-[1px]"}`}
                          >
                            <Pencil className="h-3 w-3" />
                          </button>
                        )}
                        {hasClose ? (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              onCloseTab(tab.id);
                            }}
                            aria-label={`Close ${label}`}
                            title={isHome ? t("tabs.closeHome") : t("tabs.closeTab")}
                            className="flex h-6 w-6 items-center justify-center rounded-md text-mute opacity-60 transition-[color,background-color,opacity] duration-150 hover:bg-sig-no/15 hover:text-sig-no-ink hover:opacity-100 focus-visible:opacity-100 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-sig-ind"
                          >
                            <X className="h-3.5 w-3.5" />
                          </button>
                        ) : (
                          <span className="h-6 w-6" aria-hidden="true" />
                        )}
                      </div>
                    )}
                  </>
                )}
              </div>
              </div>
            );
          })}
        </div>

        {!collapsed && (
          <div className="border-t border-hair/[0.08] px-3 py-2 text-xs text-mute">
            {t("tabs.renameHint")}
          </div>
        )}
        </div>
      </aside>
    </>
  );
}
