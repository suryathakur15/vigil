/** Pure logic behind the home page: period maths, sparklines, "continue" and "needs attention". */
import { dayKey, exact, modelLabel, relativeTime } from '../lib/format';
import { DAY_MS, type Range } from '../lib/range';
import type { BreakdownRow, HourCell, ModelInfo, Session, Source, TimePoint, VaultStatus } from '../lib/types';

export const PERIODS = [
  { days: 1, label: 'Today' },
  { days: 7, label: '7 days' },
  { days: 30, label: '30 days' },
] as const;

export type PeriodDays = (typeof PERIODS)[number]['days'];

/** The period named by `?period=`; Today when missing or unknown. */
export function pickPeriod(raw: string | null): PeriodDays {
  return PERIODS.find((p) => String(p.days) === raw)?.days ?? 1;
}

/** What the period is compared with, for the delta hint. */
export function previousLabel(days: PeriodDays): string {
  return days === 1 ? 'vs all of yesterday' : `vs previous ${days} days`;
}

/** Words for "in this period", for sentences. */
export function periodPhrase(days: PeriodDays): string {
  return days === 1 ? 'today' : `in the last ${days} days`;
}

/**
 * One value per bucket across the whole period, zero where nothing happened:
 * 24 local hours for Today, one local day each otherwise. The API omits empty
 * buckets, so they are filled in here.
 */
export function sparkSeries(points: ReadonlyArray<TimePoint>, range: Range, days: PeriodDays, pick: (p: TimePoint) => number): number[] {
  if (range.from === undefined) return [];
  if (days === 1) {
    const out = new Array<number>(24).fill(0);
    for (const p of points) {
      const h = new Date(p.t).getHours();
      out[h] = (out[h] ?? 0) + pick(p);
    }
    return out;
  }
  const byDay = new Map<string, number>();
  for (const p of points) byDay.set(dayKey(p.t), (byDay.get(dayKey(p.t)) ?? 0) + pick(p));
  // Noon avoids landing on the wrong day when a daylight-saving change makes a day 23 or 25 hours long.
  return Array.from({ length: days }, (_, i) => byDay.get(dayKey(range.from! + i * DAY_MS + DAY_MS / 2)) ?? 0);
}

/** Messages per local hour of day (24 values), summed over every weekday. */
export function hourTotals(cells: ReadonlyArray<HourCell>): number[] {
  const out = new Array<number>(24).fill(0);
  for (const c of cells) {
    if (c.hour >= 0 && c.hour < 24) out[c.hour] = (out[c.hour] ?? 0) + c.messages;
  }
  return out;
}

/** The most recent top-level session of each project, newest project first. */
export function continueList(sessions: ReadonlyArray<Session>, limit: number): Session[] {
  const seen = new Set<string>();
  const out: Session[] = [];
  for (const s of [...sessions].sort((a, b) => b.last_at - a.last_at)) {
    if (s.relation === 'subagent' || s.archived || seen.has(s.cwd)) continue;
    seen.add(s.cwd);
    out.push(s);
    if (out.length >= limit) break;
  }
  return out;
}

/** Largest first by `value`, rows worth nothing dropped. */
export function topBy<R>(rows: ReadonlyArray<R>, value: (r: R) => number, limit: number): R[] {
  return [...rows].filter((r) => value(r) > 0).sort((a, b) => value(b) - value(a)).slice(0, limit);
}

export type SourceHealth = { ok: number; watching: number; errors: Source[] };

/** Sources that are being read (`ok`), out of those that are not simply absent, and the broken ones. */
export function sourceHealth(sources: ReadonlyArray<Source>): SourceHealth {
  const errors = sources.filter((s) => s.status === 'error');
  const ok = sources.filter((s) => s.status === 'ok').length;
  return { ok, watching: ok + errors.length, errors };
}

export const VERIFY_STALE_MS = 7 * DAY_MS;

export type AttentionKind = 'errors' | 'unpriced' | 'source' | 'verify';
export type AttentionItem = { kind: AttentionKind; tone: 'err' | 'warn'; title: string; detail: string; to: string; action: string };

export type AttentionInput = {
  now: number;
  days: PeriodDays;
  /** Sessions with errors in the period; `more` when the page was full, so the count is a floor. */
  errorSessions?: { count: number; more: boolean };
  /** Failed tool calls in the period, from the overview. */
  toolErrors?: number;
  models?: ReadonlyArray<ModelInfo>;
  /** Usage by model in the period. */
  modelUsage?: ReadonlyArray<BreakdownRow>;
  sources?: ReadonlyArray<Source>;
  vault?: Pick<VaultStatus, 'last_verify'>;
};

const usedTokens = (r: BreakdownRow): number => r.tokens_in + r.tokens_out + r.cache_read + r.cache_write;

/**
 * Things the user should act on, most serious first. Each part is skipped
 * while its data has not loaded, so nothing is reported from a guess.
 */
export function deriveAttention(i: AttentionInput): AttentionItem[] {
  const out: AttentionItem[] = [];

  const verify = i.vault?.last_verify;
  if (verify && !verify.ok) {
    const n = verify.problems.length;
    out.push({
      kind: 'verify', tone: 'err', to: '/vault', action: 'Open Vault',
      title: 'The last vault verification failed',
      detail: `${exact(n)} ${n === 1 ? 'problem' : 'problems'} found ${relativeTime(verify.at, i.now)}.`,
    });
  }

  for (const s of i.sources?.filter((x) => x.status === 'error') ?? []) {
    out.push({
      kind: 'source', tone: 'err', to: '/settings?tab=sources', action: 'Open Sources',
      title: `${s.name} cannot be read`,
      detail: s.detail || 'The source reported an error.',
    });
  }

  if (i.errorSessions && i.errorSessions.count > 0) {
    const { count, more } = i.errorSessions;
    const calls = i.toolErrors ?? 0;
    out.push({
      kind: 'errors', tone: 'warn', to: `/sessions?errors=1&days=${i.days}`, action: 'Review sessions',
      title: `${exact(count)}${more ? '+' : ''} ${count === 1 && !more ? 'session' : 'sessions'} with errors ${periodPhrase(i.days)}`,
      detail: calls > 0 ? `${exact(calls)} failed tool ${calls === 1 ? 'call' : 'calls'} in all.` : 'At least one tool call failed in each.',
    });
  }

  if (i.models && i.modelUsage) {
    const unpriced = new Set(i.models.filter((m) => !m.priced).map((m) => m.id));
    const used = i.modelUsage.filter((r) => r.key !== '' && unpriced.has(r.key) && usedTokens(r) > 0);
    if (used.length > 0) {
      const names = used.slice(0, 2).map((r) => modelLabel(r.key)).join(', ');
      out.push({
        kind: 'unpriced', tone: 'warn', to: '/settings?tab=pricing', action: 'Add prices',
        title: `${exact(used.length)} ${used.length === 1 ? 'model has' : 'models have'} usage but no price`,
        detail: `${names}${used.length > 2 ? ` and ${used.length - 2} more` : ''}: their cost is not counted ${periodPhrase(i.days)}.`,
      });
    }
  }

  if (i.vault && verify === null) {
    out.push({
      kind: 'verify', tone: 'warn', to: '/vault', action: 'Verify now',
      title: 'The vault has never been verified',
      detail: 'A verification re-reads every record and checks its checksum.',
    });
  } else if (verify && verify.ok && i.now - verify.at > VERIFY_STALE_MS) {
    out.push({
      kind: 'verify', tone: 'warn', to: '/vault', action: 'Verify now',
      title: 'The vault has not been verified for over a week',
      detail: `Last verified ${relativeTime(verify.at, i.now)}.`,
    });
  }

  return out;
}
