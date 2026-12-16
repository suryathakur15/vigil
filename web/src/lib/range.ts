/** Date range presets shared by Sessions and Analytics. 0 days = all time. */

export const DAY_MS = 86_400_000;

export const RANGE_PRESETS = [
  { days: 1, label: 'Today' },
  { days: 7, label: '7 days' },
  { days: 30, label: '30 days' },
  { days: 90, label: '90 days' },
  { days: 0, label: 'All time' },
] as const;

export function startOfDay(ts: number): number {
  const d = new Date(ts);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

export type Range = { from?: number; to?: number };

/**
 * Range covering the last `days` local calendar days including today.
 * `to` is exclusive and lands on the next local midnight so query keys stay
 * stable for the whole day.
 */
export function rangeForDays(days: number, now: number = Date.now()): Range {
  if (days <= 0) return {};
  const to = startOfDay(now) + DAY_MS;
  return { from: to - days * DAY_MS, to };
}

export function rangeLabel(days: number): string {
  return RANGE_PRESETS.find((p) => p.days === days)?.label ?? `${days} days`;
}
