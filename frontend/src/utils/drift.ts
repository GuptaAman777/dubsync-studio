// A pure selector for LiveTonePanel. All counts refer to the current render.
// null means unknown. The backend persists fit_state separately from mix QA counts.
export type FitState =
  | "unknown"
  | "not_run"
  | "running"
  | "completed"
  | "budget_exhausted"
  | "failed"
  | "no_improvement";

export type SyncQA = {
  revision: string;
  mode: "clean" | "transparent";
  fit: FitState;
  maxAbsShiftMs: number | null;
  over150: number | null;
  dropped: number | null;
  missing: number | null;
  lostFrames: number | null;
  sampleRate: number | null;
  truncatedLineNumbers?: number[] | null;
  overlapCount: number | null;
  gapViolations: number | null;
  unresolvedLines: number | null;
  paceLimitedLines: number | null;
  creditsAvailable: boolean | null;
};

export type SyncNotice = {
  severity: "error" | "warning" | "info";
  message: string;
  action: "inspect" | "preview_sync" | "run_fit" | "refresh" | "none";
};

export function syncNotice(q: SyncQA, revision: string): SyncNotice | null {
  if (q.revision !== revision) {
    return {
      severity: "info",
      message: "Timing has changed. Refresh the preview.",
      action: "refresh",
    };
  }
  if ((q.dropped ?? 0) > 0 || (q.missing ?? 0) > 0) {
    return {
      severity: "error",
      message: "Some lines have no rendered voice. Review them before export.",
      action: "inspect",
    };
  }
  if ((q.overlapCount ?? 0) > 0 || (q.gapViolations ?? 0) > 0) {
    return {
      severity: "error",
      message: "Some lines overlap or have too little space between them.",
      action: "inspect",
    };
  }
  if ((q.lostFrames ?? 0) > 0) {
    const amount =
      q.sampleRate && q.sampleRate > 0
        ? ((q.lostFrames ?? 0) * 1000 / q.sampleRate).toFixed(2) + " ms"
        : "some audio";
    const lines = (q.truncatedLineNumbers ?? []).filter((n) => Number.isFinite(n));
    const target =
      lines.length === 1
        ? `line #${lines[0]}`
        : lines.length > 1
        ? `lines ${lines.slice(0, 4).map((n) => `#${n}`).join(", ")}${lines.length > 4 ? ` (+${lines.length - 4})` : ""}`
        : "line endings";
    return {
      severity: "warning",
      message: `The mix cut ${amount} from ${target}. Listen to the affected ${lines.length === 1 ? "line" : "lines"}.`,
      action: "inspect",
    };
  }
  if ((q.unresolvedLines ?? 0) > 0) {
    return {
      severity: "warning",
      message: "Some lines exceed their timing limits. Check where they end.",
      action: "inspect",
    };
  }
  if (q.fit === "running") {
    return { severity: "info", message: "Auto-fit is running.", action: "none" };
  }
  if (q.maxAbsShiftMs === null) {
    return {
      severity: "info",
      message: "Timing measurements are unavailable.",
      action: "refresh",
    };
  }
  if (q.maxAbsShiftMs > 500) {
    const count =
      q.over150 == null
        ? ""
        : " " + q.over150 + (q.over150 === 1 ? " line shifted" : " lines shifted") + " by over 150 ms.";
    const status = {
      unknown: "Auto-fit history is unavailable.",
      not_run: "Auto-fit hasn’t run.",
      completed: "Auto-fit already ran.",
      budget_exhausted: "The auto-fit budget ran out.",
      failed: "Auto-fit failed.",
      no_improvement: "Auto-fit found no better take.",
    }[q.fit];
    const action =
      q.fit === "not_run" && q.creditsAvailable === true
        ? "run_fit"
        : q.mode === "clean"
          ? "preview_sync"
          : "inspect";
    return {
      severity: "warning",
      message: status + " Largest shift was " + (q.maxAbsShiftMs / 1000).toFixed(3) + " s." + count,
      action,
    };
  }
  if ((q.paceLimitedLines ?? 0) > 0) {
    return {
      severity: "info",
      message: "Some lines reached the pace limit. Listen for rushed speech.",
      action: "inspect",
    };
  }
  return null;
}
