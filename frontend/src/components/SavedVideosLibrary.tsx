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
          <h2 className="text-xl font-semibold tracking-[-0.02em] text-ink">
            {t("drop.savedVideos")}
          </h2>
          <span className="font-mono-num rounded-md border border-hair/[0.09] bg-inset px-2 py-0.5 text-[11px] text-sig-ok-ink">
            {projects.length}
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="relative">
            <Search className="pointer-events-none absolute start-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-mute" />
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Filter videos..."
              aria-label="Filter saved videos"
              className="h-8 w-48 rounded-lg border border-hair/[0.09] bg-canvas ps-8 pe-2.5 text-xs text-ink placeholder:text-mute focus:border-sig-ind focus:outline-none focus:ring-2 focus:ring-sig-ind/25 sm:w-56"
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
                <ArrowDownWideNarrow className="h-3.5 w-3.5 text-sig-ind-ink" />
                Newest first
              </>
            ) : (
              <>
                <ArrowUpNarrowWide className="h-3.5 w-3.5 text-sig-ind-ink" />
                Oldest first
              </>
            )}
          </button>
        </div>
      </div>

      <div className="studio-card overflow-hidden">
        {filtered.length === 0 ? (
          <div className="space-y-3 px-6 py-12 text-center text-sm text-mute">
            <p>{projects.length === 0 ? "No saved videos yet." : "No videos match your filter."}</p>
            {projects.length > 0 && query.trim() && (
              <button
                type="button"
                onClick={() => setQuery("")}
                className="studio-btn studio-btn-secondary px-3.5 py-1.5 text-xs"
              >
                Clear search
              </button>
            )}
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[680px] border-collapse text-start text-xs">
              <thead>
                <tr className="border-b border-hair/[0.08] bg-inset/55 text-[11px] font-semibold uppercase tracking-[0.06em] text-mute">
                  <th scope="col" className="px-4 py-2.5">Video</th>
                  <th scope="col" className="px-3 py-2.5">Date &amp; Time</th>
                  <th scope="col" className="px-3 py-2.5">Lang</th>
                  <th scope="col" className="px-3 py-2.5">Length</th>
                  <th scope="col" className="px-3 py-2.5">Status</th>
                  <th scope="col" className="px-4 py-2.5 text-end">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-hair/[0.06]">
                {filtered.map((p) => (
                  <tr
                    key={p.id}
                    onClick={() => onOpenProject(p.id)}
                    className="group cursor-pointer bg-transparent transition-colors duration-100 hover:bg-elevated"
                  >
                    <td className="max-w-[320px] px-4 py-3">
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onOpenProject(p.id);
                        }}
                        className="flex w-full items-center gap-2.5 rounded text-start focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sig-ind"
                      >
                        <Film className="h-3.5 w-3.5 shrink-0 text-mute transition-colors group-hover:text-sig-am-ink" />
                        <span dir="auto" className="truncate text-[13px] font-semibold text-ink transition-colors group-hover:text-ink">
                          {p.title}
                        </span>
                      </button>
                    </td>
                    <td className="font-mono-num whitespace-nowrap px-3 py-3 text-[11px] text-ink-2 transition-colors group-hover:text-ink">
                      {formatDateTime(p.created_at)}
                    </td>
                    <td className="whitespace-nowrap px-3 py-3">
                      <span className="font-mono-num rounded border border-hair/[0.09] bg-canvas px-1.5 py-0.5 text-[11px] uppercase text-sig-ind-ink transition-colors group-hover:border-sig-ind/40">
                        {p.target_language}
                      </span>
                    </td>
                    <td className="font-mono-num whitespace-nowrap px-3 py-3 text-[11px] text-ink-2 transition-colors group-hover:text-ink">
                      {formatTimecodeMs(p.duration_ms, true)}
                    </td>
                    <td className="whitespace-nowrap px-3 py-3">
                      <span
                        className={`inline-flex items-center gap-1.5 text-[11px] font-medium ${
                          p.status === "completed"
                            ? "text-sig-ok-ink"
                            : p.status === "processing"
                            ? "text-sig-am-ink"
                            : p.status === "awaiting_voices"
                            ? "text-sig-am-ink"
                            : p.status === "error"
                            ? "text-sig-no-ink"
                            : "text-ink-2"
                        }`}
                      >
                        <span
                          className={`h-1.5 w-1.5 rounded-full ${
                            p.status === "completed"
                              ? "bg-sig-ok"
                              : p.status === "processing"
                              ? "bg-sig-or"
                              : p.status === "awaiting_voices"
                              ? "bg-sig-am"
                              : p.status === "error"
                              ? "bg-sig-no"
                              : "bg-sig-ind"
                          }`}
                        />
                        {p.status === "completed"
                          ? t("status.completed")
                          : p.status === "processing"
                          ? `${t("status.processing")} ${p.progress_pct ?? 0}%`
                          : p.status === "error"
                          ? t("status.error")
                          : p.status === "awaiting_voices"
                          ? t("status.awaitingVoices")
                          : t("status.uploaded")}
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
                          className="inline-flex items-center gap-1 text-[11px] font-medium text-sig-am-ink transition group-hover:text-sig-am-soft"
                        >
                          {t("common.open")}
                          <ArrowRight className="h-3 w-3 transition-transform group-hover:translate-x-0.5 rtl:rotate-180 rtl:group-hover:-translate-x-0.5" />
                        </button>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            onDeleteProject(p.id);
                          }}
                          title={t("drop.deleteTitle")}
                          aria-label={`Delete ${p.title}`}
                          className="flex h-7 w-7 items-center justify-center rounded-lg border border-transparent text-mute opacity-70 transition hover:border-sig-no/30 hover:bg-sig-no/10 hover:text-sig-no-ink hover:opacity-100"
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
