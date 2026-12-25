import { Film, Home, Plus, X } from "lucide-react";
import type { ProjectSummary } from "../types";

export interface TabItem {
  id: string;
  kind: "home" | "project";
  projectId?: string;
}

interface ProjectTabBarProps {
  tabs: TabItem[];
  projectsBySummary: Map<string, ProjectSummary>;
  activeTabId: string;
  onSelectTab: (tabId: string) => void;
  onNewHomeTab: () => void;
  onCloseTab: (tabId: string) => void;
}

function statusDotClass(status: ProjectSummary["status"]): string {
  switch (status) {
    case "completed":
      return "bg-[#6FD39C]";
    case "processing":
      return "pixel-blink bg-[#E96C2F]";
    case "error":
      return "bg-[#FF8A80]";
    default:
      return "bg-[#8196F8]";
  }
}

export function ProjectTabBar({
  tabs,
  projectsBySummary,
  activeTabId,
  onSelectTab,
  onNewHomeTab,
  onCloseTab,
}: ProjectTabBarProps) {
  return (
    <nav
      aria-label="Project tabs"
      className="relative bg-[#131438]"
    >
      {/* Full-width bottom seam behind tabs (never clipped by scroll container) */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-x-0 bottom-0 z-0 h-[2px] bg-[#2A2D55]"
      />
      <div className="relative z-10 mx-auto flex max-w-[1600px] items-end gap-1.5 overflow-x-auto px-3 pt-2 sm:px-5">
        {tabs.map((tab) => {
          const active = tab.id === activeTabId;
          const isHome = tab.kind === "home";
          const proj = tab.projectId ? projectsBySummary.get(tab.projectId) : undefined;
          const label = isHome ? "Home" : proj?.title || "Video";
          const hasClose = tabs.length > 1;

          return (
            <div
              key={tab.id}
              className={`group flex h-9 max-w-[180px] shrink-0 items-center gap-1.5 rounded-t-[4px] border-2 text-xs transition-colors sm:max-w-[230px] ${
                hasClose ? "pl-3 pr-2" : "px-3.5"
              } ${
                active
                  ? isHome
                    ? "border-[#F1F1F7] border-b-[#0E0F26] bg-[#0E0F26] font-bold text-[#F1F1F7]"
                    : "border-[#E96C2F] border-b-[#0E0F26] bg-[#0E0F26] font-bold text-[#F1F1F7]"
                  : "border-[#2A2D55] bg-[#181A3A] font-medium text-[#A6A9C8] hover:border-[#F1F1F7]/60 hover:border-b-[#2A2D55] hover:bg-[#22255A] hover:text-[#F1F1F7]"
              }`}
            >
              <button
                type="button"
                onClick={() => onSelectTab(tab.id)}
                className="flex min-w-0 flex-1 items-center justify-center gap-2 text-left focus-visible:outline-none"
                title={label}
              >
                {isHome ? (
                  <Home
                    className={`h-3.5 w-3.5 shrink-0 ${
                      active ? "text-[#E96C2F]" : "text-[#A6A9C8]"
                    }`}
                  />
                ) : (
                  <>
                    <span
                      className={`inline-block h-2 w-2 shrink-0 border border-[#131313] ${
                        proj ? statusDotClass(proj.status) : "bg-[#8196F8]"
                      }`}
                    />
                    <Film
                      className={`h-3.5 w-3.5 shrink-0 ${
                        active ? "text-[#FFB053]" : "text-[#A6A9C8]"
                      }`}
                    />
                  </>
                )}
                <span className="truncate leading-none">{label}</span>
              </button>

              {hasClose && (
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    onCloseTab(tab.id);
                  }}
                  aria-label={`Close ${label}`}
                  title={isHome ? "Close Home tab" : "Close tab (project stays saved)"}
                  className="flex h-5 w-5 shrink-0 items-center justify-center rounded-[2px] border border-transparent text-[#A6A9C8] opacity-80 transition hover:border-[#FF8A80] hover:bg-[#2D1622] hover:text-[#FF8A80] hover:opacity-100 focus-visible:outline-none"
                >
                  <X className="h-3 w-3" />
                </button>
              )}
            </div>
          );
        })}

        {/* Plus icon creates a brand-new Home tab (matches exact tab height) */}
        <button
          type="button"
          onClick={onNewHomeTab}
          title="New Home tab"
          aria-label="New Home tab"
          className="mb-[2px] flex h-[34px] w-[34px] shrink-0 items-center justify-center rounded-[4px] border-2 border-[#2A2D55] bg-[#181A3A] text-[#A6A9C8] transition hover:border-[#F1F1F7] hover:bg-[#22255A] hover:text-[#FFB053] focus-visible:border-[#F1F1F7] focus-visible:outline-none"
        >
          <Plus className="h-4 w-4" />
        </button>
      </div>
    </nav>
  );
}
