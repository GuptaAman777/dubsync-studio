export function formatTimecode(sec: number, showTenths = true): string {
  const s = Math.max(0, Number.isFinite(sec) ? sec : 0);
  const mins = Math.floor(s / 60);
  const rem = s % 60;
  const remStr = showTenths
    ? rem.toFixed(1).padStart(4, "0")
    : Math.floor(rem).toString().padStart(2, "0");
  return `${mins}:${remStr}`;
}

export function formatTimecodeMs(ms: number, showTenths = true): string {
  return formatTimecode((Number.isFinite(ms) ? ms : 0) / 1000, showTenths);
}
