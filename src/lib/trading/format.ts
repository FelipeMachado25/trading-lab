export interface DataMeta {
  source: "cache" | "network" | "cache-stale";
  stale: boolean;
  last_bar: string | null;
  checked_at: string | null;
  error?: string | null;
}

/** "5 min ago", "3 h ago", "2 days ago". */
export function formatAge(iso: string | null | undefined, now: Date = new Date()): string | null {
  if (!iso) return null;
  const ms = now.getTime() - new Date(iso).getTime();
  if (!Number.isFinite(ms)) return null;
  const min = Math.max(0, Math.round(ms / 60_000));
  if (min < 1) return "just now";
  if (min < 60) return `${min} min ago`;
  const h = Math.round(min / 60);
  if (h < 48) return `${h} h ago`;
  return `${Math.round(h / 24)} days ago`;
}

const DAY = new Intl.DateTimeFormat("en-US", { day: "numeric", month: "short", timeZone: "UTC" });

/** Label for the data's freshness; null when there is nothing worth flagging. */
export function staleNotice(meta: DataMeta | null | undefined, now: Date = new Date()): string | null {
  if (!meta) return null;
  if (!meta.last_bar) return meta.stale ? "Data provider unreachable and nothing cached." : null;
  if (!meta.stale) return null;
  const day = DAY.format(new Date(meta.last_bar));
  const age = formatAge(meta.checked_at, now);
  return `Data provider unreachable: showing cached data, last bar ${day}${age ? ` (updated ${age})` : ""}.`;
}
