import { describe, expect, it } from 'vitest';
import { DAY_MS, rangeForDays } from '../lib/range';
import type { BreakdownRow, Session, Source, TimePoint } from '../lib/types';
import { continueList, deriveAttention, hourTotals, pickPeriod, previousLabel, sourceHealth, sparkSeries, topBy, VERIFY_STALE_MS } from './dashboard';

const ZERO = { sessions: 0, messages: 0, user_turns: 0, tool_calls: 0, errors: 0, tokens_in: 0, tokens_out: 0, cache_read: 0, cache_write: 0, cost_micros: 0 };
const NOW = new Date(2026, 5, 15, 14, 30).getTime();

const point = (t: number, patch: Partial<TimePoint>): TimePoint => ({ t, group: '', ...ZERO, ...patch });
const session = (patch: Partial<Session>): Session => ({
  id: 'x:1', source: 'claudecode', native_id: '1', title: 't', cwd: '/a', git_branch: '', model: 'm', parent_id: '', relation: '', spawn_call_id: '',
  started_at: 0, last_at: 0, message_count: 1, user_turns: 1, tool_calls: 0, errors: 0, tokens_in: 0, tokens_out: 0, cache_read: 0, cache_write: 0,
  cost_micros: 0, archived: false, client: '', client_archived: false, ...patch,
});
const source = (id: string, status: Source['status'], detail = ''): Source => ({ id, name: id, provider: '', status, detail, verified: true, sessions: 0, messages: 0, last_at: 0, kind: 'transcripts' });
const usage = (key: string, tokens: number): BreakdownRow => ({ key, ...ZERO, tokens_in: tokens });

describe('period', () => {
  it('reads the period from the URL and defaults to Today', () => {
    expect(pickPeriod('7')).toBe(7);
    expect(pickPeriod('30')).toBe(30);
    expect(pickPeriod(null)).toBe(1);
    expect(pickPeriod('90')).toBe(1);
  });
  it('names the comparison window', () => {
    expect(previousLabel(1)).toBe('vs all of yesterday');
    expect(previousLabel(30)).toBe('vs previous 30 days');
  });
});

describe('sparkSeries', () => {
  it('fills every day of the period, zero where the API sent nothing', () => {
    const range = rangeForDays(7, NOW);
    const first = range.from!;
    const series = sparkSeries([point(first, { cost_micros: 5 }), point(first + 2 * DAY_MS, { cost_micros: 7 }), point(first + 6 * DAY_MS, { cost_micros: 1 })], range, 7, (p) => p.cost_micros);
    expect(series).toEqual([5, 0, 7, 0, 0, 0, 1]);
  });
  it('sums groups that share a bucket and ignores points outside the period', () => {
    const range = rangeForDays(7, NOW);
    const series = sparkSeries([point(range.from!, { sessions: 2 }), point(range.from! + 3_600_000, { sessions: 3 }), point(range.from! - DAY_MS, { sessions: 9 })], range, 7, (p) => p.sessions);
    expect(series[0]).toBe(5);
    expect(series.reduce((a, b) => a + b, 0)).toBe(5);
  });
  it('uses 24 local hours for Today', () => {
    const range = rangeForDays(1, NOW);
    const series = sparkSeries([point(range.from! + 9 * 3_600_000, { messages: 4 }), point(range.from! + 9 * 3_600_000 + 60_000, { messages: 1 })], range, 1, (p) => p.messages);
    expect(series).toHaveLength(24);
    expect(series[9]).toBe(5);
    expect(series.reduce((a, b) => a + b, 0)).toBe(5);
  });
  it('is empty without a range', () => {
    expect(sparkSeries([], {}, 7, () => 1)).toEqual([]);
  });
});

describe('hourTotals', () => {
  it('sums each hour over the weekdays', () => {
    const totals = hourTotals([{ weekday: 1, hour: 9, messages: 3 }, { weekday: 4, hour: 9, messages: 2 }, { weekday: 0, hour: 23, messages: 1 }]);
    expect(totals).toHaveLength(24);
    expect(totals[9]).toBe(5);
    expect(totals[23]).toBe(1);
  });
});

describe('continueList', () => {
  it('keeps the newest top-level session of each project', () => {
    const list = continueList(
      [
        session({ id: 'a1', cwd: '/a', last_at: 10 }),
        session({ id: 'a2', cwd: '/a', last_at: 30 }),
        session({ id: 'b-sub', cwd: '/b', last_at: 50, relation: 'subagent' }),
        session({ id: 'b1', cwd: '/b', last_at: 20 }),
        session({ id: 'c-archived', cwd: '/c', last_at: 60, archived: true }),
      ],
      5,
    );
    expect(list.map((s) => s.id)).toEqual(['a2', 'b1']);
  });
  it('stops at the limit', () => {
    const many = Array.from({ length: 9 }, (_, i) => session({ id: `s${i}`, cwd: `/p${i}`, last_at: i }));
    expect(continueList(many, 3).map((s) => s.id)).toEqual(['s8', 's7', 's6']);
  });
});

describe('topBy', () => {
  it('sorts by value, drops zero rows and cuts to the limit', () => {
    expect(topBy([{ k: 'a', v: 1 }, { k: 'b', v: 0 }, { k: 'c', v: 9 }, { k: 'd', v: 4 }], (r) => r.v, 2).map((r) => r.k)).toEqual(['c', 'd']);
  });
});

describe('sourceHealth', () => {
  it('counts readable sources out of those present, and lists the broken ones', () => {
    const h = sourceHealth([source('a', 'ok'), source('b', 'ok'), source('c', 'error'), source('d', 'no_data')]);
    expect(h.ok).toBe(2);
    expect(h.watching).toBe(3);
    expect(h.errors.map((s) => s.id)).toEqual(['c']);
  });
});

describe('deriveAttention', () => {
  const healthy = { now: NOW, days: 7 as const, errorSessions: { count: 0, more: false }, toolErrors: 0, models: [], modelUsage: [], sources: [source('a', 'ok')], vault: { last_verify: { at: NOW - DAY_MS, ok: true, problems: [] } } };

  it('is empty when everything is healthy, and while nothing has loaded', () => {
    expect(deriveAttention(healthy)).toEqual([]);
    expect(deriveAttention({ now: NOW, days: 1 })).toEqual([]);
  });

  it('reports sessions with errors, linking to the filtered list for the same period', () => {
    const [item] = deriveAttention({ ...healthy, errorSessions: { count: 3, more: false }, toolErrors: 11 });
    expect(item).toMatchObject({ kind: 'errors', tone: 'warn', title: '3 sessions with errors in the last 7 days', detail: '11 failed tool calls in all.', to: '/sessions?errors=1&days=7' });
    expect(deriveAttention({ ...healthy, days: 1, errorSessions: { count: 1, more: false } })[0]?.title).toBe('1 session with errors today');
    expect(deriveAttention({ ...healthy, errorSessions: { count: 50, more: true } })[0]?.title).toBe('50+ sessions with errors in the last 7 days');
  });

  it('reports unpriced models only when they were used in the period', () => {
    const models = [{ id: 'local-a', provider: 'local', priced: false }, { id: 'local-b', provider: 'local', priced: false }, { id: 'paid', provider: 'x', priced: true }];
    expect(deriveAttention({ ...healthy, models, modelUsage: [usage('paid', 100), usage('local-b', 0)] })).toEqual([]);
    const [item] = deriveAttention({ ...healthy, models, modelUsage: [usage('paid', 100), usage('local-a', 40)] });
    expect(item).toMatchObject({ kind: 'unpriced', title: '1 model has usage but no price', to: '/settings?tab=pricing' });
    expect(item?.detail).toContain('local-a');
  });

  it('reports each source in an error state with its detail', () => {
    const items = deriveAttention({ ...healthy, sources: [source('a', 'ok'), source('copilot', 'error', 'permission denied'), source('z', 'no_data')] });
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({ kind: 'source', tone: 'err', title: 'copilot cannot be read', detail: 'permission denied', to: '/settings?tab=sources' });
  });

  it('reports a failed, missing or stale verification, and not a recent good one', () => {
    expect(deriveAttention({ ...healthy, vault: { last_verify: { at: NOW - 1000, ok: false, problems: ['segment 3: checksum'] } } })[0]).toMatchObject({ kind: 'verify', tone: 'err', title: 'The last vault verification failed' });
    expect(deriveAttention({ ...healthy, vault: { last_verify: null } })[0]).toMatchObject({ kind: 'verify', tone: 'warn', title: 'The vault has never been verified' });
    expect(deriveAttention({ ...healthy, vault: { last_verify: { at: NOW - VERIFY_STALE_MS - 1, ok: true, problems: [] } } })[0]?.title).toBe('The vault has not been verified for over a week');
    expect(deriveAttention({ ...healthy, vault: { last_verify: { at: NOW - VERIFY_STALE_MS + 60_000, ok: true, problems: [] } } })).toEqual([]);
  });

  it('puts failures before warnings', () => {
    const items = deriveAttention({
      ...healthy,
      errorSessions: { count: 2, more: false },
      sources: [source('copilot', 'error', 'x')],
      vault: { last_verify: { at: NOW - 1000, ok: false, problems: ['a', 'b'] } },
    });
    expect(items.map((x) => x.kind)).toEqual(['verify', 'source', 'errors']);
    expect(items[0]?.detail).toContain('2 problems found');
  });
});
