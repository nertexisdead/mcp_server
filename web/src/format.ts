export function fmtTime(ts: number): string {
  const d = new Date(ts);
  const hh = String(d.getHours()).padStart(2, "0");
  const mm = String(d.getMinutes()).padStart(2, "0");
  return `${hh}:${mm}`;
}

export function fmtDuration(ms: number): string {
  if (!Number.isFinite(ms) || ms < 0) ms = 0;
  const min = Math.floor(ms / 60000);
  const d = Math.floor(min / 1440);
  const h = Math.floor((min % 1440) / 60);
  const m = min % 60;
  if (d > 0) return `${d}d ${h}h`;
  if (h > 0) return `${h}h ${m}m`;
  return `${m}m`;
}

export function fmtMs(ms: number | null | undefined): string {
  return ms == null ? "—" : `${Math.round(ms)} ms`;
}

export function midTruncate(s: string, max = 56): string {
  if (s.length <= max) return s;
  const head = Math.max(8, Math.floor(max * 0.25));
  const tail = Math.max(4, max - head - 1);
  return `${s.slice(0, head)}…${s.slice(-tail)}`;
}
