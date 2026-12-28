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
      return "bg-[#6FD39C]";
    case "processing":
      return "pixel-blink bg-[#E96C2F]";
    case "awaiting_voices":
      return "bg-[#FFB053]";
    case "error":
      return "bg-[#FF8A80]";
    default:
      return "bg-[#8196F8]";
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

  const getLabel = (tab: TabItem) => {
    if (tab.customTitle?.trim()) return tab.customTitle.trim();
    if (tab.kind === "home") return t("tabs.home");
    if (tab.kind === "library") return t("drop.savedVideos");
    if (tab.kind === "checkpoints") return "Checkpoints";
    return (tab.projectId && projectsBySummary.get(tab.projectId)?.title) || t("tabs.video");
  };

  const startRename = (tab: TabItem) => {
    setEditingId(tab.id);
    setDraftTitle(getLabel(tab));
  };

  const commitRename = (tabId: string) => {
    if (editingIdRef.current !== tabId) return;
    editingIdRef.current = null;
    onRenameTab(tabId, draftTitle.trim().slice(0, 60));
    setEditingId(null);
  };

  const cancelRename = () => {
    editingIdRef.current = null;
    setEditingId(null);
  };

  const renderHorizontal = (extraCls = "") => (
    <nav aria-label="Project tabs" className={`relative bg-[#121428] ${extraCls}`}>
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-x-0 bottom-0 z-0 h-px bg-white/[0.08]"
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
          const isEditing = editingId === tab.id;

          return (
            <div
              key={tab.id}
              onDoubleClick={() => startRename(tab)}
              className={`group flex h-10 max-w-[220px] shrink-0 items-center rounded-t-lg border text-xs transition-colors duration-150 sm:h-9 sm:max-w-[260px] ${
                active
                  ? isHome || isLibrary || isCheckpoints
                    ? "border-white/[0.14] border-b-[#101223] bg-[#101223] font-semibold text-[#E4E6F2]"
                    : "border-[#E96C2F]/65 border-b-[#101223] bg-[#101223] font-semibold text-[#E4E6F2]"
                  : "border-white/[0.08] bg-[#181B33] font-medium text-[#8E93B8] hover:border-white/[0.14] hover:border-b-white/[0.10] hover:bg-[#1F2340] hover:text-[#E4E6F2]"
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
                    placeholder={isHome ? t("tabs.home") : isLibrary ? t("drop.savedVideos") : proj?.title || t("tabs.video")}
                    aria-label={t("tabs.renamePlaceholder")}
                    className="w-[128px] rounded-md border border-[#FFB053] bg-[#101223] px-2 py-1 text-xs font-medium text-[#E4E6F2] outline-none sm:w-[160px]"
                  />
                </div>
              ) : (
                <>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={active}
                    onClick={() => onSelectTab(tab.id)}
                    className="flex h-full min-w-0 flex-1 items-center justify-start gap-2 self-stretch rounded-tl-lg ps-3.5 pe-2 text-start focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-[#8196F8]"
                    title={`${label} (double-click to rename)`}
                  >
                    {isHome ? (
                      <Home
                        className={`h-3.5 w-3.5 shrink-0 ${
                          active ? "text-[#E96C2F]" : "text-[#8E93B8]"
                        }`}
                      />
                    ) : isLibrary ? (
                      <FolderOpen
                        className={`h-3.5 w-3.5 shrink-0 ${
                          active ? "text-[#8196F8]" : "text-[#8E93B8]"
                        }`}
                      />
                    ) : isCheckpoints ? (
                      <Milestone
                        className={`h-3.5 w-3.5 shrink-0 ${
                          active ? "text-[#FFB053]" : "text-[#8E93B8]"
                        }`}
                      />
                    ) : (
                      <>
                        <span
                          className={`inline-block h-2 w-2 shrink-0 rounded-full ${
                            proj ? statusDotClass(proj.status) : "bg-[#8196F8]"
                          }`}
                        />
                        <Film
                          className={`h-3.5 w-3.5 shrink-0 ${
                            active ? "text-[#FFB053]" : "text-[#8E93B8]"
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
                        className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-[#8E93B8] opacity-75 transition-[color,background-color,opacity] duration-150 hover:bg-[#FF8A80]/15 hover:text-[#FF8A80] hover:opacity-100 focus-visible:opacity-100 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[#8196F8] sm:h-6 sm:w-6"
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
          className="mb-[3px] ms-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-white/[0.08] bg-[#181B33] text-[#8E93B8] transition-[color,background-color,border-color] duration-150 hover:border-white/[0.16] hover:bg-[#232746] hover:text-[#FFB053] focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[#8196F8] sm:h-[32px] sm:w-[32px]"
        >
          <Plus className="h-4 w-4" />
        </button>
      </div>
    </nav>
  );

  if (layout === "horizontal") {
    return renderHorizontal();
  }

  return (
    <>
      {/* Mobile falls back cleanly to horizontal strip so narrow screens keep full canvas width */}
      {renderHorizontal("md:hidden")}

      {/* Desktop Vertical Sidebar */}
      <aside
        aria-label="Project tabs sidebar"
        className={`hidden shrink-0 border-r border-white/[0.08] bg-[#121428] md:block md:self-stretch transition-[width] duration-150 ${
          collapsed ? "w-[58px]" : "w-[244px]"
        }`}
      >
        <div className="flex h-full flex-col md:sticky md:top-[57px] md:h-[calc(100vh-57px)] md:max-h-[calc(100vh-57px)]">
        {/* Sidebar Header */}
        <div
          className={`flex items-center border-b border-white/[0.08] px-3 py-2.5 ${
            collapsed ? "justify-center" : "justify-between"
          }`}
        >
          {!collapsed && (
            <div className="flex items-center gap-2 text-[11px] font-semibold uppercase tracking-wider text-[#8E93B8]">
              <span>{t("tabs.tabs")}</span>
              <span className="font-mono-num rounded bg-white/[0.06] px-1.5 py-px text-[11px] text-[#B8BCD4]">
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
            className={`flex w-full items-center justify-center gap-2 rounded-lg border border-dashed border-white/[0.11] bg-transparent py-2 text-xs font-medium text-[#8E93B8] transition hover:border-white/[0.20] hover:bg-[#1C1F38]/70 hover:text-[#E4E6F2] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#8196F8] ${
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
            const isEditing = editingId === tab.id;
            const metaText = isLibrary
              ? `${savedCount ?? projectsBySummary.size} files · by date`
              : isCheckpoints
              ? "Milestones & changelog"
              : !isHome && proj
              ? `${proj.target_language} · ${formatTimecodeMs(proj.duration_ms, true)}`
              : isHome
              ? t("tabs.uploadLibrary")
              : null;

            return (
              <div
                key={tab.id}
                onDoubleClick={() => {
                  if (!collapsed) startRename(tab);
                }}
                className={`group flex items-start gap-2 rounded-lg border transition-colors ${
                  collapsed ? "justify-center p-2" : "px-2.5 py-2"
                } ${
                  active
                    ? isHome || isLibrary || isCheckpoints
                      ? "border-[#8196F8]/45 bg-[#1C1F38] text-[#E4E6F2]"
                      : "border-[#E96C2F]/50 bg-[#1C1F38] text-[#E4E6F2]"
                    : "border-transparent bg-transparent text-[#B8BCD4] hover:border-white/[0.08] hover:bg-[#1C1F38]/60 hover:text-[#E4E6F2]"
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
                    className="relative flex h-6 w-6 items-center justify-center rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#8196F8]"
                  >
                    {isHome ? (
                      <Home
                        className={`h-4 w-4 ${active ? "text-[#E96C2F]" : "text-[#8E93B8]"}`}
                      />
                    ) : isLibrary ? (
                      <FolderOpen
                        className={`h-4 w-4 ${active ? "text-[#8196F8]" : "text-[#8E93B8]"}`}
                      />
                    ) : isCheckpoints ? (
                      <Milestone
                        className={`h-4 w-4 ${active ? "text-[#FFB053]" : "text-[#8E93B8]"}`}
                      />
                    ) : (
                      <>
                        <Film
                          className={`h-4 w-4 ${active ? "text-[#FFB053]" : "text-[#8E93B8]"}`}
                        />
                        <span
                          className={`absolute -right-0.5 -top-0.5 h-2 w-2 rounded-full ring-2 ring-[#121428] ${
                            proj ? statusDotClass(proj.status) : "bg-[#8196F8]"
                          }`}
                        />
                      </>
                    )}
                  </button>
                ) : (
                  <>
                    <div className="mt-0.5 flex shrink-0 items-center gap-1.5">
                      {isHome ? (
                        <Home
                          className={`h-3.5 w-3.5 ${
                            active ? "text-[#E96C2F]" : "text-[#8E93B8]"
                          }`}
                        />
                      ) : isLibrary ? (
                        <FolderOpen
                          className={`h-3.5 w-3.5 ${
                            active ? "text-[#8196F8]" : "text-[#8E93B8]"
                          }`}
                        />
                      ) : isCheckpoints ? (
                        <Milestone
                          className={`h-3.5 w-3.5 ${
                            active ? "text-[#FFB053]" : "text-[#8E93B8]"
                          }`}
                        />
                      ) : (
                        <span
                          className={`inline-block h-2 w-2 rounded-full ${
                            proj ? statusDotClass(proj.status) : "bg-[#8196F8]"
                          }`}
                        />
                      )}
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
                          placeholder={isHome ? t("tabs.home") : isLibrary ? t("drop.savedVideos") : proj?.title || t("tabs.video")}
                          aria-label={t("tabs.renamePlaceholder")}
                          className="w-full rounded border border-[#FFB053] bg-[#101223] px-1.5 py-0.5 text-xs font-medium text-[#E4E6F2] outline-none"
                        />
                      ) : (
                        <button
                          type="button"
                          role="tab"
                          aria-selected={active}
                          onClick={() => onSelectTab(tab.id)}
                          title={`${label} (double-click to rename)`}
                          className="block w-full rounded text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#8196F8]"
                        >
                          <div
                            className={`truncate text-xs leading-snug ${
                              active ? "font-bold text-[#E4E6F2]" : "font-medium"
                            }`}
                          >
                            {label}
                          </div>
                          {metaText && (
                            <div className="font-mono-num mt-0.5 truncate text-[11px] text-[#8E93B8]">
                              {metaText}
                            </div>
                          )}
                        </button>
                      )}
                    </div>

                    {!isEditing && (
                      <div className="flex shrink-0 flex-col items-center justify-between gap-2 self-stretch">
                        {hasClose ? (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              onCloseTab(tab.id);
                            }}
                            aria-label={`Close ${label}`}
                            title={isHome ? t("tabs.closeHome") : t("tabs.closeTab")}
                            className="flex h-6 w-6 items-center justify-center rounded-md text-[#8E93B8] opacity-75 transition-[color,background-color,opacity] duration-150 hover:bg-[#FF8A80]/15 hover:text-[#FF8A80] hover:opacity-100 focus-visible:opacity-100 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[#8196F8]"
                          >
                            <X className="h-3.5 w-3.5" />
                          </button>
                        ) : (
                          <span className="h-6 w-6" aria-hidden="true" />
                        )}
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            startRename(tab);
                          }}
                          aria-label={`Rename ${label}`}
                          title="Rename tab"
                          className={`flex h-6 w-6 items-center justify-center rounded-md text-[#8E93B8] transition-[color,background-color,opacity] duration-150 hover:bg-white/[0.08] hover:text-[#FFB053] focus-visible:opacity-100 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[#8196F8] ${
                            active ? "opacity-70 hover:opacity-100" : "opacity-0 group-hover:opacity-70 hover:opacity-100"
                          }`}
                        >
                          <Pencil className="h-3 w-3" />
                        </button>
                      </div>
                    )}
                  </>
                )}
              </div>
            );
          })}
        </div>

        {!collapsed && (
          <div className="border-t border-white/[0.08] px-3 py-2 text-xs text-[#8E93B8]">
            {t("tabs.renameHint")}
          </div>
        )}
        </div>
      </aside>
    </>
  );
}
