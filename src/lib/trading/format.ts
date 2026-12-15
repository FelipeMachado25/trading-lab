export interface DataMeta {
  source: "cache" | "network" | "cache-stale";
  stale: boolean;
  last_bar: string | null;
  checked_at: string | null;
  error?: string | null;
}

/** "hace 5 min", "hace 3 h", "hace 2 días". */
export function formatAge(iso: string | null | undefined, now: Date = new Date()): string | null {
  if (!iso) return null;
  const ms = now.getTime() - new Date(iso).getTime();
  if (!Number.isFinite(ms)) return null;
  const min = Math.max(0, Math.round(ms / 60_000));
  if (min < 1) return "hace un momento";
  if (min < 60) return `hace ${min} min`;
  const h = Math.round(min / 60);
  if (h < 48) return `hace ${h} h`;
  return `hace ${Math.round(h / 24)} días`;
}

const DAY = new Intl.DateTimeFormat("es-ES", { day: "numeric", month: "short", timeZone: "UTC" });

/** Label for the data's freshness; null when there is nothing worth flagging. */
export function staleNotice(meta: DataMeta | null | undefined, now: Date = new Date()): string | null {
  if (!meta) return null;
  if (!meta.last_bar) return meta.stale ? "Sin conexión con el proveedor y sin datos en caché." : null;
  if (!meta.stale) return null;
  const day = DAY.format(new Date(meta.last_bar));
  const age = formatAge(meta.checked_at, now);
  return `Sin conexión con el proveedor: datos de la caché, última vela del ${day}${age ? ` (actualizados ${age})` : ""}.`;
}
