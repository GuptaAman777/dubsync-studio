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
      className="border-b-2 border-[#2A2D55] bg-[#131438]"
    >
      <div className="mx-auto flex max-w-[1600px] items-end gap-1.5 overflow-x-auto px-5 pt-2">
        {tabs.map((tab) => {
          const active = tab.id === activeTabId;
          const isHome = tab.kind === "home";
          const proj = tab.projectId ? projectsBySummary.get(tab.projectId) : undefined;
          const label = isHome ? "Home" : proj?.title || "Video";

          return (
            <div
              key={tab.id}
              className={`group flex max-w-[230px] shrink-0 items-center gap-1.5 rounded-t-[6px] border-x-2 border-t-2 pl-3 pr-1.5 py-2 text-xs transition-all duration-150 ${
                active
                  ? isHome
                    ? "-mb-[2px] border-[#F1F1F7] bg-[#0E0F26] pb-[10px] font-semibold text-[#F1F1F7]"
                    : "-mb-[2px] border-[#E96C2F] bg-[#0E0F26] pb-[10px] font-semibold text-[#F1F1F7]"
                  : "border-transparent bg-[#181A3A]/70 font-medium text-[#A6A9C8] hover:border-[#2A2D55] hover:bg-[#181A3A] hover:text-[#F1F1F7]"
              }`}
            >
              <button
                type="button"
                onClick={() => onSelectTab(tab.id)}
                className="flex min-w-0 flex-1 items-center gap-2 text-left"
                title={label}
              >
                {isHome ? (
                  <Home className={`h-3.5 w-3.5 shrink-0 ${active ? "text-[#E96C2F]" : ""}`} />
                ) : (
                  <>
                    <span
                      className={`inline-block h-2 w-2 shrink-0 rounded-[1px] ${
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
                  className="ml-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-[3px] text-[#A6A9C8] opacity-70 transition hover:bg-[#22255A] hover:text-[#FF8A80] hover:opacity-100"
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
          className="mb-1.5 ml-1 flex h-6 w-6 shrink-0 items-center justify-center rounded-[4px] border border-[#2A2D55] bg-[#181A3A] text-[#A6A9C8] transition hover:border-[#F1F1F7] hover:bg-[#22255A] hover:text-[#F1F1F7]"
        >
          <Plus className="h-3.5 w-3.5" />
        </button>
      </div>
    </nav>
  );
}
