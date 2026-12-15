/** Client-safe helpers for the discovery panel (no database imports). */

/** Cumulative % from the first point on or after `from`. */
export function rebase<T>(points: T[], day: (p: T) => string, value: (p: T) => number, from: string): { day: string; pct: number }[] {
  const rows = points.filter((p) => day(p) >= from);
  if (!rows.length) return [];
  const v0 = value(rows[0]);
  return v0 ? rows.map((p) => ({ day: day(p), pct: value(p) / v0 - 1 })) : [];
}
