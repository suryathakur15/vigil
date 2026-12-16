/** Pure helpers that shape analytics rows for charts. */
import type { HeatDay, HourCell, TimePoint, Totals } from '../lib/types';

export type Metric = 'tokens' | 'cost';

/** Tokens the model read fresh or wrote. Cache reads are shown on their own card. */
export function metricValue(t: Totals, metric: Metric): number {
  return metric === 'cost' ? t.cost_micros : t.tokens_in + t.tokens_out;
}

export type Stacked = {
  /** Bucket starts, unix milliseconds, ascending. */
  times: number[];
  groups: string[];
  /** values[g][i] is group g at times[i]. */
  values: number[][];
  totals: number[];
};

export const OTHER = 'Other';

/** Pivot grouped time points into one aligned series per group, keeping the top N groups. */
export function stackSeries(points: TimePoint[], metric: Metric, topN = 6): Stacked {
  const times = [...new Set(points.map((p) => p.t))].sort((a, b) => a - b);
  const index = new Map(times.map((t, i) => [t, i]));
  const sums = new Map<string, number>();
  for (const p of points) sums.set(p.group, (sums.get(p.group) ?? 0) + metricValue(p, metric));
  const ranked = [...sums.entries()].sort((a, b) => b[1] - a[1]).map(([g]) => g);
  const kept = ranked.slice(0, topN);
  const groups = ranked.length > topN ? [...kept, OTHER] : kept;
  const slot = new Map(groups.map((g, i) => [g, i]));
  const values = groups.map(() => times.map(() => 0));
  for (const p of points) {
    const g = slot.get(p.group) ?? slot.get(OTHER);
    const i = index.get(p.t);
    const row = g === undefined ? undefined : values[g];
    if (row === undefined || i === undefined) continue;
    row[i] = (row[i] ?? 0) + metricValue(p, metric);
  }
  const totals = groups.map((_, g) => (values[g] ?? []).reduce((a, b) => a + b, 0));
  return { times, groups, values, totals };
}

/** Running totals per group, bottom to top: out[g][i] = sum of groups 0..g at i. */
export function cumulative(values: number[][]): number[][] {
  const out: number[][] = [];
  values.forEach((row, g) => {
    const below = out[g - 1];
    out.push(row.map((v, i) => v + (below?.[i] ?? 0)));
  });
  return out;
}

export type HeatCell = { day: string; messages: number; tokens: number; cost_micros: number; level: number; future: boolean };

const DAY_MS = 86_400_000;
const MAX_WEEKS = 53;

function key(d: Date): string {
  const p = (n: number): string => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

function parseDay(day: string): number {
  return new Date(`${day}T00:00:00`).getTime();
}

/** Intensity 0–4 against the busiest day. Level 0 is reserved for no activity. */
export function level(value: number, max: number): number {
  if (value <= 0 || max <= 0) return 0;
  return Math.min(4, Math.ceil((value / max) * 4));
}

/**
 * Calendar columns (weeks, Sunday first) from `from` to `to`. Without a start
 * the calendar begins at the first active day. At most 53 weeks are shown.
 */
export function heatWeeks(days: HeatDay[], from: number | undefined, now: number): HeatCell[][] {
  const byDay = new Map(days.map((d) => [d.day, d]));
  const first = days[0] ? parseDay(days[0].day) : now;
  const end = new Date(now);
  end.setHours(0, 0, 0, 0);
  const start = new Date(Math.max(from ?? first, end.getTime() - (MAX_WEEKS * 7 - 1) * DAY_MS));
  start.setHours(0, 0, 0, 0);
  start.setDate(start.getDate() - start.getDay());
  const max = days.reduce((m, d) => Math.max(m, d.messages), 0);
  const weeks: HeatCell[][] = [];
  const cur = new Date(start);
  while (cur.getTime() <= end.getTime() || cur.getDay() !== 0) {
    if (cur.getDay() === 0) weeks.push([]);
    const k = key(cur);
    const d = byDay.get(k);
    weeks[weeks.length - 1]?.push({
      day: k,
      messages: d?.messages ?? 0,
      tokens: d?.tokens ?? 0,
      cost_micros: d?.cost_micros ?? 0,
      level: level(d?.messages ?? 0, max),
      future: cur.getTime() > end.getTime(),
    });
    cur.setDate(cur.getDate() + 1);
  }
  return weeks;
}

/** 7 × 24 matrix of message counts, weekday rows (0 = Sunday). */
export function hourMatrix(cells: HourCell[]): { rows: number[][]; max: number } {
  const rows = Array.from({ length: 7 }, () => Array.from({ length: 24 }, () => 0));
  let max = 0;
  for (const c of cells) {
    const row = rows[c.weekday];
    if (!row || c.hour < 0 || c.hour > 23) continue;
    row[c.hour] = (row[c.hour] ?? 0) + c.messages;
    max = Math.max(max, row[c.hour] ?? 0);
  }
  return { rows, max };
}

export const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] as const;
