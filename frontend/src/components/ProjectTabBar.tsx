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
      className="border-b border-[#2A2D55] bg-[#14153A]"
    >
      <div className="mx-auto flex max-w-[1600px] items-end gap-1 overflow-x-auto px-5 pt-2">
        {tabs.map((tab) => {
          const active = tab.id === activeTabId;
          const isHome = tab.kind === "home";
          const proj = tab.projectId ? projectsBySummary.get(tab.projectId) : undefined;
          const label = isHome ? "Home" : proj?.title || "Video";

          return (
            <div
              key={tab.id}
              className={`group relative flex max-w-[236px] shrink-0 items-center gap-1.5 rounded-t-[8px] border-x border-t pl-3 pr-2 py-2 text-xs transition-all duration-150 ${
                active
                  ? "-mb-[1px] border-[#2A2D55] bg-[#0E0F26] pb-[9px] font-semibold text-[#FBFAFA] shadow-[0_-2px_10px_rgba(0,0,0,0.2)]"
                  : "mb-0.5 border-transparent bg-transparent font-medium text-[#8F93B8] hover:border-[#2A2D55]/70 hover:bg-[#1B1D47]/80 hover:text-[#F1F1F7]"
              }`}
            >
              {active && (
                <span
                  aria-hidden="true"
                  className={`pointer-events-none absolute inset-x-2 -top-[1px] h-[2px] rounded-full ${
                    isHome ? "bg-[#E96C2F]" : "bg-[#FFB053]"
                  }`}
                />
              )}

              <button
                type="button"
                onClick={() => onSelectTab(tab.id)}
                className="flex min-w-0 flex-1 items-center gap-2 text-left"
                title={label}
              >
                {isHome ? (
                  <Home
                    className={`h-3.5 w-3.5 shrink-0 transition-colors ${
                      active ? "text-[#E96C2F]" : "text-[#8F93B8] group-hover:text-[#FFB053]"
                    }`}
                  />
                ) : (
                  <>
                    <span
                      className={`inline-block h-1.5 w-1.5 shrink-0 rounded-full ${
                        proj ? statusDotClass(proj.status) : "bg-[#8196F8]"
                      }`}
                    />
                    <Film
                      className={`h-3.5 w-3.5 shrink-0 transition-colors ${
                        active ? "text-[#FFB053]" : "text-[#8F93B8] group-hover:text-[#F1F1F7]"
                      }`}
                    />
                  </>
                )}
                <span className="truncate">{label}</span>
              </button>

              {tabs.length > 1 && (
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    onCloseTab(tab.id);
                  }}
                  aria-label={`Close ${label}`}
                  title={isHome ? "Close Home tab" : "Close tab (project stays saved)"}
                  className={`ml-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-[#8F93B8] transition ${
                    active
                      ? "opacity-80 hover:bg-[#22255A] hover:text-[#FF8A80] hover:opacity-100"
                      : "opacity-0 group-hover:opacity-80 hover:bg-[#22255A] hover:text-[#FF8A80] hover:!opacity-100"
                  }`}
                >
                  <X className="h-3 w-3" />
                </button>
              )}
            </div>
          );
        })}

        {/* Plus icon creates a brand-new Home tab */}
        <button
          type="button"
          onClick={onNewHomeTab}
          title="New Home tab"
          aria-label="New Home tab"
          className="mb-1.5 ml-1.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-[7px] border border-transparent bg-[#1B1D47]/60 text-[#8F93B8] transition hover:border-[#E96C2F]/50 hover:bg-[#22255A] hover:text-[#FFB053]"
        >
          <Plus className="h-3.5 w-3.5" />
        </button>
      </div>
    </nav>
  );
}
