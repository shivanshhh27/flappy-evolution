/**
 * Server-side timezone policy: every reset happens on UTC boundaries.
 *  - daily missions / streaks / daily challenge: 00:00 UTC
 *  - weekly missions / weekly leaderboard: Monday 00:00 UTC (ISO-8601 weeks)
 */

export function dayKey(d: Date): string {
  return d.toISOString().slice(0, 10);
}

/** ISO-8601 week key, e.g. 2026-W50 */
export function weekKey(d: Date): string {
  const t = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
  const dayNum = t.getUTCDay() || 7;
  t.setUTCDate(t.getUTCDate() + 4 - dayNum);
  const yearStart = new Date(Date.UTC(t.getUTCFullYear(), 0, 1));
  const week = Math.ceil(((t.getTime() - yearStart.getTime()) / 86400000 + 1) / 7);
  return `${t.getUTCFullYear()}-W${String(week).padStart(2, '0')}`;
}

/** Next daily reset instant. */
export function nextDayReset(d: Date): Date {
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + 1));
}

/** Next weekly reset instant (Monday 00:00 UTC). */
export function nextWeekReset(d: Date): Date {
  const day = d.getUTCDay() || 7; // 1..7, Monday = 1
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + (8 - day)));
}

/** Previous calendar day key. */
export function previousDayKey(key: string): string {
  const d = new Date(`${key}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() - 1);
  return dayKey(d);
}
