import { useMemo, useState } from "react";
import { ArrowDownWideNarrow, ArrowRight, ArrowUpNarrowWide, Film, Search, Trash2 } from "lucide-react";
import { useI18n } from "../i18n";
import type { ProjectSummary } from "../types";
import { formatTimecodeMs } from "../utils/time";

interface SavedVideosLibraryProps {
  projects: ProjectSummary[];
  onOpenProject: (projectId: string) => void;
  onDeleteProject: (projectId: string) => void;
}

const DATE_TIME_FMT = new Intl.DateTimeFormat(undefined, {
  year: "numeric",
  month: "short",
  day: "numeric",
  hour: "2-digit",
  minute: "2-digit",
});

function formatDateTime(iso: string): string {
  const ts = Date.parse(iso);
  if (!Number.isFinite(ts)) return iso || "—";
  return DATE_TIME_FMT.format(new Date(ts));
}

function getTimestamp(iso: string): number {
  const ts = Date.parse(iso);
  return Number.isFinite(ts) ? ts : 0;
}

export function SavedVideosLibrary({
  projects,
  onOpenProject,
  onDeleteProject,
}: SavedVideosLibraryProps) {
  const { t } = useI18n();
  const [query, setQuery] = useState("");
  const [sortOrder, setSortOrder] = useState<"desc" | "asc">("desc");

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = q
      ? projects.filter(
          (p) =>
            p.title.toLowerCase().includes(q) ||
            p.target_language.toLowerCase().includes(q) ||
            p.status.toLowerCase().includes(q)
        )
      : [...projects];
    list.sort((a, b) => {
      const diff = getTimestamp(a.created_at) - getTimestamp(b.created_at);
      return sortOrder === "desc" ? -diff : diff;
    });
    return list;
  }, [projects, query, sortOrder]);

  return (
    <div className="mx-auto max-w-5xl space-y-4 py-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <h2 className="text-xl font-semibold tracking-[-0.02em] text-[#E4E6F2]">
            {t("drop.savedVideos")}
          </h2>
          <span className="font-mono-num rounded-md border border-white/[0.09] bg-[#1C1F38] px-2 py-0.5 text-[11px] text-[#6FD39C]">
            {projects.length}
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="relative">
            <Search className="pointer-events-none absolute start-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#8E93B8]" />
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Filter videos..."
              aria-label="Filter saved videos"
              className="h-8 w-48 rounded-lg border border-white/[0.09] bg-[#101223] ps-8 pe-2.5 text-xs text-[#E4E6F2] placeholder:text-[#8E93B8] focus:border-[#8196F8] focus:outline-none focus:ring-2 focus:ring-[#8196F8]/25 sm:w-56"
            />
          </div>
          <button
            type="button"
            onClick={() => setSortOrder((prev) => (prev === "desc" ? "asc" : "desc"))}
            className="studio-btn studio-btn-secondary h-8 gap-1.5 px-2.5 text-xs"
            title="Toggle date sort order"
          >
            {sortOrder === "desc" ? (
              <>
                <ArrowDownWideNarrow className="h-3.5 w-3.5 text-[#8196F8]" />
                Newest first
              </>
            ) : (
              <>
                <ArrowUpNarrowWide className="h-3.5 w-3.5 text-[#8196F8]" />
                Oldest first
              </>
            )}
          </button>
        </div>
      </div>

      <div className="studio-card overflow-hidden">
        {filtered.length === 0 ? (
          <div className="px-6 py-12 text-center text-sm text-[#8E93B8]">
            {projects.length === 0 ? "No saved videos yet." : "No videos match your filter."}
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[680px] border-collapse text-left text-xs">
              <thead>
                <tr className="border-b border-white/[0.08] bg-[#1C1F38]/55 text-[11px] font-semibold uppercase tracking-[0.06em] text-[#8E93B8]">
                  <th className="px-4 py-2.5">Video</th>
                  <th className="px-3 py-2.5">Date &amp; Time</th>
                  <th className="px-3 py-2.5">Lang</th>
                  <th className="px-3 py-2.5">Length</th>
                  <th className="px-3 py-2.5">Status</th>
                  <th className="px-4 py-2.5 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/[0.06]">
                {filtered.map((p) => (
                  <tr
                    key={p.id}
                    onClick={() => onOpenProject(p.id)}
                    className="group cursor-pointer bg-transparent transition-colors duration-100 hover:bg-[#272C52]"
                  >
                    <td className="max-w-[320px] border-l-2 border-l-transparent px-4 py-3 transition-colors group-hover:border-l-[#E96C2F]">
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onOpenProject(p.id);
                        }}
                        className="flex w-full items-center gap-2.5 rounded text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#8196F8]"
                      >
                        <Film className="h-3.5 w-3.5 shrink-0 text-[#8E93B8] transition-colors group-hover:text-[#FFB053]" />
                        <span className="truncate text-[13px] font-semibold text-[#E4E6F2] transition-colors group-hover:text-white">
                          {p.title}
                        </span>
                      </button>
                    </td>
                    <td className="font-mono-num whitespace-nowrap px-3 py-3 text-[11px] text-[#B8BCD4] transition-colors group-hover:text-[#E4E6F2]">
                      {formatDateTime(p.created_at)}
                    </td>
                    <td className="whitespace-nowrap px-3 py-3">
                      <span className="font-mono-num rounded border border-white/[0.09] bg-[#101223] px-1.5 py-0.5 text-[11px] uppercase text-[#8196F8] transition-colors group-hover:border-[#8196F8]/40">
                        {p.target_language}
                      </span>
                    </td>
                    <td className="font-mono-num whitespace-nowrap px-3 py-3 text-[11px] text-[#B8BCD4] transition-colors group-hover:text-[#E4E6F2]">
                      {formatTimecodeMs(p.duration_ms, true)}
                    </td>
                    <td className="whitespace-nowrap px-3 py-3">
                      <span
                        className={`inline-flex items-center gap-1.5 text-[11px] font-medium ${
                          p.status === "completed"
                            ? "text-[#6FD39C]"
                            : p.status === "processing"
                            ? "text-[#FFB053]"
                            : p.status === "awaiting_voices"
                            ? "text-[#FFB053]"
                            : p.status === "error"
                            ? "text-[#FF8A80]"
                            : "text-[#B8BCD4]"
                        }`}
                      >
                        <span
                          className={`h-1.5 w-1.5 rounded-full ${
                            p.status === "completed"
                              ? "bg-[#6FD39C]"
                              : p.status === "processing"
                              ? "bg-[#E96C2F]"
                              : p.status === "awaiting_voices"
                              ? "bg-[#FFB053]"
                              : p.status === "error"
                              ? "bg-[#FF8A80]"
                              : "bg-[#8196F8]"
                          }`}
                        />
                        {p.status === "completed"
                          ? "Completed"
                          : p.status === "processing"
                          ? "Processing"
                          : p.status === "error"
                          ? "Error"
                          : p.status === "awaiting_voices"
                          ? "Awaiting voices"
                          : "Uploaded"}
                      </span>
                    </td>
                    <td className="whitespace-nowrap px-4 py-3">
                      <div className="flex items-center justify-end gap-2.5">
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            onOpenProject(p.id);
                          }}
                          className="inline-flex items-center gap-1 text-[11px] font-medium text-[#FFB053] transition group-hover:text-[#FFD099]"
                        >
                          Open
                          <ArrowRight className="h-3 w-3 transition-transform group-hover:translate-x-0.5" />
                        </button>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            onDeleteProject(p.id);
                          }}
                          title={t("drop.deleteTitle")}
                          aria-label={`Delete ${p.title}`}
                          className="flex h-7 w-7 items-center justify-center rounded-lg border border-transparent text-[#8E93B8] opacity-70 transition hover:border-[#FF8A80]/30 hover:bg-[#FF8A80]/10 hover:text-[#FF8A80] hover:opacity-100"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
