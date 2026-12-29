import { useEffect, useRef, useState } from "react";
import { Film, FolderOpen, Home, Milestone, PanelLeftClose, PanelLeftOpen, Pencil, Plus, X } from "lucide-react";
import { useI18n } from "../i18n";
import type { ProjectSummary } from "../types";
import { formatTimecodeMs } from "../utils/time";

export type TabLayout = "horizontal" | "vertical";

export interface TabItem {
  id: string;
  kind: "home" | "project" | "library" | "checkpoints";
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
  const [collapsed, setCollapsed] = useState<boolean>(() => {
    try {
      return window.localStorage.getItem("dubsync_sidebar_collapsed") === "1";
    } catch {
      return false;
    }
  });
  const inputRef = useRef<HTMLInputElement>(null);
  const editingIdRef = useRef<string | null>(null);
  editingIdRef.current = editingId;

  useEffect(() => {
    if (editingId && inputRef.current) {
      inputRef.current.focus();
      inputRef.current.select();
    }
  }, [editingId]);

  useEffect(() => {
    if (!mobileDrawerOpen) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !editingIdRef.current) {
        setMobileDrawerOpen(false);
      }
    };
    const mq = window.matchMedia("(min-width: 768px)");
    const onMqChange = (e: MediaQueryListEvent) => {
      if (e.matches) setMobileDrawerOpen(false);
    };

    window.addEventListener("keydown", onKeyDown);
    mq.addEventListener("change", onMqChange);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener("keydown", onKeyDown);
      mq.removeEventListener("change", onMqChange);
    };
  }, [mobileDrawerOpen]);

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

  const isSystemTab = (tab: TabItem) =>
    tab.kind === "library" || tab.kind === "checkpoints";

  const getLabel = (tab: TabItem) => {
    if (tab.kind === "library") return t("drop.savedVideos");
    if (tab.kind === "checkpoints") return t("tabs.checkpoints");
    if (tab.customTitle?.trim()) return tab.customTitle.trim();
    if (tab.kind === "home") return t("tabs.home");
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
    if (tab.kind === "checkpoints") return t("tabs.checkpointsMeta");
    if (tab.kind === "home") return t("tabs.uploadLibrary");
    return proj ? `${proj.target_language} · ${formatTimecodeMs(proj.duration_ms, true)}` : null;
  };

  const renderLeadingIcon = (tab: TabItem, proj: ProjectSummary | undefined, active: boolean, iconCls = "h-3.5 w-3.5") => {
    if (tab.kind === "home") {
      return <Home className={`${iconCls} shrink-0 ${active ? "text-sig-or-ink" : "text-mute"}`} />;
    }
    if (tab.kind === "library") {
      return <FolderOpen className={`${iconCls} shrink-0 ${active ? "text-sig-ind-ink" : "text-mute"}`} />;
    }
    if (tab.kind === "checkpoints") {
      return <Milestone className={`${iconCls} shrink-0 ${active ? "text-sig-am-ink" : "text-mute"}`} />;
    }
    return (
      <span
        className={`inline-block h-2 w-2 shrink-0 rounded-full ${
          proj ? statusDotClass(proj.status) : "bg-sig-ind"
        }`}
      />
    );
  };

  const closeMobileDrawer = () => {
    if (editingIdRef.current) cancelRename();
    setMobileDrawerOpen(false);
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
        className="relative z-10 mx-auto flex max-w-[1600px] touch-pan-x items-end gap-1.5 overflow-x-auto px-3 pt-2 [-webkit-overflow-scrolling:touch] sm:px-5"
      >
        {tabs.map((tab) => {
          const active = tab.id === activeTabId;
          const isHome = tab.kind === "home";
          const isLibrary = tab.kind === "library";
          const isCheckpoints = tab.kind === "checkpoints";
          const proj = tab.projectId ? projectsBySummary.get(tab.projectId) : undefined;
          const label = getLabel(tab);
          const hasClose = tabs.length > 1;
          const canRename = !isSystemTab(tab);
          const isEditing = canRename && editingId === tab.id;

          return (
            <div
              key={tab.id}
              onDoubleClick={() => {
                if (canRename) startRename(tab);
              }}
              className={`group flex h-10 max-w-[220px] shrink-0 items-center rounded-t-lg border text-xs transition-colors duration-150 sm:h-9 sm:max-w-[260px] ${
                active
                  ? isHome || isLibrary || isCheckpoints
                    ? "border-hair/[0.14] border-b-canvas bg-canvas font-semibold text-ink"
                    : "border-sig-or/65 border-b-canvas bg-canvas font-semibold text-ink"
                  : "border-hair/[0.08] bg-inset font-medium text-mute hover:border-hair/[0.14] hover:border-b-white/[0.10] hover:bg-elevated hover:text-ink"
              }`}
            >
              {isEditing ? (
                <div className="flex h-full items-center px-2.5">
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
                    className="w-[128px] rounded-md border border-sig-am bg-canvas px-2 py-1 text-base font-medium text-ink outline-none sm:w-[160px] sm:text-xs"
                  />
                </div>
              ) : (
                <>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={active}
                    onClick={() => onSelectTab(tab.id)}
                    className="flex h-full min-w-0 flex-1 items-center justify-start gap-2 self-stretch rounded-tl-lg ps-3.5 pe-2 text-start focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-sig-ind"
                    title={canRename ? `${label} (double-click to rename)` : label}
                  >
                    {isHome ? (
                      <Home
                        className={`h-3.5 w-3.5 shrink-0 ${
                          active ? "text-sig-or-ink" : "text-mute"
                        }`}
                      />
                    ) : isLibrary ? (
                      <FolderOpen
                        className={`h-3.5 w-3.5 shrink-0 ${
                          active ? "text-sig-ind-ink" : "text-mute"
                        }`}
                      />
                    ) : isCheckpoints ? (
                      <Milestone
                        className={`h-3.5 w-3.5 shrink-0 ${
                          active ? "text-sig-am-ink" : "text-mute"
                        }`}
                      />
                    ) : (
                      <>
                        <span
                          className={`inline-block h-2 w-2 shrink-0 rounded-full ${
                            proj ? statusDotClass(proj.status) : "bg-sig-ind"
                          }`}
                        />
                        <Film
                          className={`h-3.5 w-3.5 shrink-0 ${
                            active ? "text-sig-am-ink" : "text-mute"
                          }`}
                        />
                      </>
                    )}
                    <span className="truncate leading-none">{label}</span>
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
          );
        })}

        <button
          type="button"
          onClick={onNewHomeTab}
          title={t("tabs.newHome")}
          aria-label={t("tabs.newHome")}
          className="mb-[3px] ms-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-hair/[0.08] bg-inset text-mute transition-[color,background-color,border-color] duration-150 hover:border-hair/[0.16] hover:bg-elevated hover:text-sig-am-ink focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-sig-ind sm:h-[32px] sm:w-[32px]"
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
          onClick={() => setMobileDrawerOpen(true)}
          aria-expanded={mobileDrawerOpen}
          aria-controls="mobile-vertical-tabs-drawer"
          aria-label={`Open tabs drawer (${tabs.length} open). Current tab: ${activeLabel}`}
          className={`flex min-h-[44px] min-w-0 flex-1 items-center gap-2.5 rounded-lg border px-3 text-start transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sig-ind ${
            activeTab?.kind === "project"
              ? "border-sig-or/45 bg-inset text-ink"
              : "border-hair/[0.10] bg-inset text-ink"
          }`}
        >
          <PanelLeftOpen className="h-4 w-4 shrink-0 text-mute" />
          <span className="flex shrink-0 items-center">
            {activeTab && renderLeadingIcon(activeTab, activeProj, true, "h-3.5 w-3.5")}
          </span>
          <span className="min-w-0 flex-1">
            <span className="block truncate text-[13px] font-semibold leading-tight text-ink">
              {activeLabel}
            </span>
            {activeMeta && (
              <span className="font-mono-num mt-0.5 block truncate text-[11px] leading-tight text-mute">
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
            setMobileDrawerOpen(false);
          }}
          title={t("tabs.newHome")}
          aria-label={t("tabs.newHome")}
          className="flex h-[44px] w-[44px] shrink-0 items-center justify-center rounded-lg border border-hair/[0.10] bg-inset text-ink-2 transition-colors duration-150 active:bg-elevated active:text-sig-am-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sig-ind"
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
          className="step-backdrop-in fixed inset-0 z-40 flex justify-start bg-scrim/70 backdrop-blur-[2px] md:hidden"
        >
          <aside
            id="mobile-vertical-tabs-drawer"
            role="dialog"
            aria-modal="true"
            aria-label={t("tabs.tabs")}
            className="drawer-slide-in-start flex h-[100dvh] w-[min(86vw,320px)] flex-col border-e border-hair/[0.10] bg-chrome shadow-2xl shadow-black/75"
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
                aria-label="Close tabs drawer"
                className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border border-hair/[0.08] bg-inset text-ink-2 active:bg-elevated focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sig-ind"
              >
                <PanelLeftClose className="h-4 w-4" />
              </button>
            </div>

            {/* New Home Tab CTA */}
            <div className="p-3 pb-2">
              <button
                type="button"
                onClick={() => {
                  onNewHomeTab();
                  setMobileDrawerOpen(false);
                }}
                className="flex min-h-[44px] w-full items-center justify-center gap-2 rounded-lg border border-dashed border-hair/[0.16] bg-panel px-3 text-sm font-medium text-ink transition-colors active:border-sig-am/60 active:bg-inset focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sig-ind"
              >
                <Plus className="h-4 w-4 shrink-0 text-sig-am-ink" />
                <span>{t("tabs.newHome")}</span>
              </button>
            </div>

            {/* Scrollable Vertical Tab Cards */}
            <div
              role="tablist"
              aria-orientation="vertical"
              aria-label="Open tabs"
              className="flex-1 space-y-2 overflow-y-auto px-3 pb-[max(1rem,env(safe-area-inset-bottom))] pt-1 [-webkit-overflow-scrolling:touch]"
            >
              {tabs.map((tab) => {
                const active = tab.id === activeTabId;
                const isHome = tab.kind === "home";
                const isLibrary = tab.kind === "library";
                const isCheckpoints = tab.kind === "checkpoints";
                const proj = tab.projectId ? projectsBySummary.get(tab.projectId) : undefined;
                const label = getLabel(tab);
                const hasClose = tabs.length > 1;
                const canRename = !isSystemTab(tab);
                const isEditing = canRename && editingId === tab.id;
                const metaText = getMetaText(tab, proj);

                return (
                  <div
                    key={tab.id}
                    className={`flex min-h-[60px] items-stretch rounded-xl border transition-colors duration-150 ${
                      active
                        ? isHome || isLibrary || isCheckpoints
                          ? "border-sig-ind/55 bg-inset text-ink"
                          : "border-sig-or/60 bg-inset text-ink"
                        : "border-hair/[0.07] bg-panel/70 text-ink-2"
                    }`}
                  >
                    {isEditing ? (
                      <div className="flex flex-1 items-center gap-2 px-3 py-2.5">
                        <span className="flex shrink-0 items-center">
                          {renderLeadingIcon(tab, proj, active, "h-4 w-4")}
                        </span>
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
                          className="min-w-0 flex-1 rounded-lg border border-sig-am bg-canvas px-2.5 py-2 text-base font-medium text-ink outline-none"
                        />
                      </div>
                    ) : (
                      <>
                        <button
                          type="button"
                          role="tab"
                          aria-selected={active}
                          onClick={() => {
                            onSelectTab(tab.id);
                            setMobileDrawerOpen(false);
                          }}
                          className="flex min-w-0 flex-1 items-center gap-3 self-stretch rounded-s-xl px-3.5 py-2.5 text-start active:bg-hair/[0.04] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-sig-ind"
                        >
                          <span className="flex shrink-0 items-center">
                            {renderLeadingIcon(tab, proj, active, "h-4 w-4")}
                          </span>
                          <span className="min-w-0 flex-1">
                            <span
                              className={`block truncate text-[14px] leading-snug ${
                                active ? "font-semibold text-ink" : "font-medium text-ink-2"
                              }`}
                            >
                              {label}
                            </span>
                            {metaText && (
                              <span className="font-mono-num mt-0.5 block truncate text-[11px] text-mute">
                                {metaText}
                              </span>
                            )}
                          </span>
                        </button>

                        {/* Always-visible Rename (non-system tabs only) & Close buttons */}
                        <div
                          className={`flex shrink-0 flex-col items-center gap-1.5 py-1.5 pe-1.5 ${
                            canRename ? "justify-between" : "justify-center"
                          }`}
                        >
                          {hasClose ? (
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                onCloseTab(tab.id);
                              }}
                              aria-label={`Close ${label}`}
                              className="flex h-9 w-9 items-center justify-center rounded-lg text-mute active:bg-sig-no/20 active:text-sig-no-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sig-ind"
                            >
                              <X className="h-4 w-4" />
                            </button>
                          ) : (
                            <span className="h-9 w-9" aria-hidden="true" />
                          )}
                          {canRename && (
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                startRename(tab);
                              }}
                              aria-label={`Rename ${label}`}
                              className="flex h-9 w-9 items-center justify-center rounded-lg text-mute active:bg-hair/[0.10] active:text-sig-am-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sig-ind"
                            >
                              <Pencil className="h-3.5 w-3.5" />
                            </button>
                          )}
                        </div>
                      </>
                    )}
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
        className={`hidden shrink-0 border-e border-hair/[0.08] bg-chrome md:block md:self-stretch transition-[width] duration-150 ${
          collapsed ? "w-[58px]" : "w-[244px]"
        }`}
      >
        <div className="flex h-full flex-col md:sticky md:top-[57px] md:h-[calc(100dvh-57px)] md:max-h-[calc(100dvh-57px)]">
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
            className="studio-btn studio-btn-secondary h-7 w-7 shrink-0 p-0"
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
            className={`flex w-full items-center justify-center gap-2 rounded-lg border border-dashed border-hair/[0.11] bg-transparent py-2 text-xs font-medium text-mute transition hover:border-hair/[0.20] hover:bg-inset/70 hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sig-ind ${
              collapsed ? "px-0" : "px-3"
            }`}
          >
            <Plus className="h-3.5 w-3.5 shrink-0" />
            {!collapsed && <span>{t("tabs.newHome")}</span>}
          </button>
        </div>

        {/* Vertical Tab List */}
        <div role="tablist" aria-orientation="vertical" aria-label="Open tabs" className="flex-1 space-y-1.5 overflow-y-auto px-2.5 pb-3">
          {tabs.map((tab) => {
            const active = tab.id === activeTabId;
            const isHome = tab.kind === "home";
            const isLibrary = tab.kind === "library";
            const isCheckpoints = tab.kind === "checkpoints";
            const proj = tab.projectId ? projectsBySummary.get(tab.projectId) : undefined;
            const label = getLabel(tab);
            const hasClose = tabs.length > 1;
            const canRename = !isSystemTab(tab);
            const isEditing = canRename && editingId === tab.id;
            const metaText = getMetaText(tab, proj);

            return (
              <div
                key={tab.id}
                onDoubleClick={() => {
                  if (!collapsed && canRename) startRename(tab);
                }}
                className={`group flex items-start gap-2 rounded-lg border transition-colors ${
                  collapsed ? "justify-center p-2" : "px-2.5 py-2"
                } ${
                  active
                    ? isHome || isLibrary || isCheckpoints
                      ? "border-sig-ind/45 bg-inset text-ink"
                      : "border-sig-or/50 bg-inset text-ink"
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
                    ) : isCheckpoints ? (
                      <Milestone
                        className={`h-4 w-4 ${active ? "text-sig-am-ink" : "text-mute"}`}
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
                    <div className="mt-0.5 flex shrink-0 items-center gap-1.5">
                      {renderLeadingIcon(tab, proj, active, "h-3.5 w-3.5")}
                    </div>

                    <div className="min-w-0 flex-1">
                      {isEditing ? (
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
                          className="w-full rounded border border-sig-am bg-canvas px-1.5 py-0.5 text-xs font-medium text-ink outline-none"
                        />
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
                            className={`truncate text-xs leading-snug ${
                              active ? "font-bold text-ink" : "font-medium"
                            }`}
                          >
                            {label}
                          </div>
                          {metaText && (
                            <div className="font-mono-num mt-0.5 truncate text-[11px] text-mute">
                              {metaText}
                            </div>
                          )}
                        </button>
                      )}
                    </div>

                    {!isEditing && (
                      <div
                        className={`flex shrink-0 flex-col items-center gap-2 self-stretch ${
                          canRename ? "justify-between" : "justify-center"
                        }`}
                      >
                        {hasClose ? (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              onCloseTab(tab.id);
                            }}
                            aria-label={`Close ${label}`}
                            title={isHome ? t("tabs.closeHome") : t("tabs.closeTab")}
                            className="flex h-6 w-6 items-center justify-center rounded-md text-mute opacity-75 transition-[color,background-color,opacity] duration-150 hover:bg-sig-no/15 hover:text-sig-no-ink hover:opacity-100 focus-visible:opacity-100 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-sig-ind"
                          >
                            <X className="h-3.5 w-3.5" />
                          </button>
                        ) : (
                          <span className="h-6 w-6" aria-hidden="true" />
                        )}
                        {canRename && (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              startRename(tab);
                            }}
                            aria-label={`Rename ${label}`}
                            title="Rename tab"
                            className={`flex h-6 w-6 items-center justify-center rounded-md text-mute transition-[color,background-color,opacity] duration-150 hover:bg-hair/[0.08] hover:text-sig-am-ink focus-visible:opacity-100 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-sig-ind ${
                              active ? "opacity-70 hover:opacity-100" : "opacity-0 group-hover:opacity-70 hover:opacity-100"
                            }`}
                          >
                            <Pencil className="h-3 w-3" />
                          </button>
                        )}
                      </div>
                    )}
                  </>
                )}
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
