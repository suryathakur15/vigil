/** Mock aggregates, computed from the mock session store so every screen agrees. */
import { dayKey, exact, duration, compact, cost } from '../lib/format';
import type * as T from '../lib/types';
import { SOURCE_META, TOOL_STATS } from './catalog';

export type Filter = { from?: number; to?: number; source?: string; model?: string; project?: string };

const ZERO: T.Totals = {
  sessions: 0, messages: 0, user_turns: 0, tool_calls: 0, errors: 0,
  tokens_in: 0, tokens_out: 0, cache_read: 0, cache_write: 0, cost_micros: 0,
};

function add(t: T.Totals, s: T.Session): T.Totals {
  return {
    sessions: t.sessions + 1,
    messages: t.messages + s.message_count,
    user_turns: t.user_turns + s.user_turns,
    tool_calls: t.tool_calls + s.tool_calls,
    errors: t.errors + s.errors,
    tokens_in: t.tokens_in + s.tokens_in,
    tokens_out: t.tokens_out + s.tokens_out,
    cache_read: t.cache_read + s.cache_read,
    cache_write: t.cache_write + s.cache_write,
    cost_micros: t.cost_micros + s.cost_micros,
  };
}

export function select(all: T.Session[], f: Filter): T.Session[] {
  return all.filter(
    (s) =>
      (f.from === undefined || s.last_at >= f.from) &&
      (f.to === undefined || s.last_at < f.to) &&
      (!f.source || s.source === f.source) &&
      (!f.model || s.model === f.model) &&
      (!f.project || s.cwd === f.project),
  );
}

const sum = (rows: T.Session[]): T.Totals => rows.reduce(add, ZERO);

export function overview(all: T.Session[], f: Filter): T.Overview {
  const current = sum(select(all, f));
  if (f.from === undefined) return { current, previous: ZERO };
  const to = f.to ?? Date.now();
  const previous = sum(select(all, { ...f, from: f.from - (to - f.from), to: f.from }));
  return { current, previous };
}

function startOfDay(ts: number): number {
  const d = new Date(ts);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

function startOfHour(ts: number): number {
  return Math.floor(ts / 3_600_000) * 3_600_000;
}

export function timeseries(all: T.Session[], f: Filter, bucket: string, group: string): T.TimePoint[] {
  const acc = new Map<string, T.TimePoint>();
  for (const s of select(all, f)) {
    const t = bucket === 'hour' ? startOfHour(s.last_at) : startOfDay(s.last_at);
    const g = group === 'source' ? s.source : group === 'model' ? s.model : group === 'project' ? s.cwd : '';
    const key = `${t}|${g}`;
    const cur = acc.get(key) ?? { t, group: g, ...ZERO };
    acc.set(key, { t, group: g, ...add(cur, s) });
  }
  return [...acc.values()].sort((a, b) => a.t - b.t || a.group.localeCompare(b.group));
}

export function breakdown(all: T.Session[], f: Filter, dim: string, limit: number): T.BreakdownRow[] {
  const acc = new Map<string, T.Totals>();
  for (const s of select(all, f)) {
    const key = dim === 'source' ? s.source : dim === 'model' ? s.model : s.cwd;
    acc.set(key, add(acc.get(key) ?? ZERO, s));
  }
  const size = (t: T.Totals): number => t.tokens_in + t.tokens_out + t.cache_read + t.cache_write;
  return [...acc.entries()]
    .map(([key, t]) => ({ key, ...t }))
    .sort((a, b) => size(b) - size(a))
    .slice(0, limit);
}

export function tools(all: T.Session[], f: Filter, limit: number): T.ToolStat[] {
  const total = sum(select(all, f)).tool_calls;
  return TOOL_STATS.map(([name, share, failRate]) => {
    const calls = Math.round(total * share);
    return { name, calls, errors: Math.round(calls * failRate) };
  })
    .filter((t) => t.calls > 0)
    .slice(0, limit);
}

export function heatmap(all: T.Session[], f: Filter): T.HeatDay[] {
  const acc = new Map<string, T.HeatDay>();
  for (const s of select(all, f)) {
    const day = dayKey(s.last_at);
    const cur = acc.get(day) ?? { day, messages: 0, tokens: 0, cost_micros: 0 };
    acc.set(day, {
      day,
      messages: cur.messages + s.message_count,
      tokens: cur.tokens + s.tokens_in + s.tokens_out,
      cost_micros: cur.cost_micros + s.cost_micros,
    });
  }
  return [...acc.values()].sort((a, b) => a.day.localeCompare(b.day));
}

export function hours(all: T.Session[], f: Filter): T.HourCell[] {
  const acc = new Map<number, number>();
  for (const s of select(all, f)) {
    const d = new Date(s.started_at);
    const key = d.getDay() * 24 + d.getHours();
    acc.set(key, (acc.get(key) ?? 0) + s.message_count);
  }
  return [...acc.entries()]
    .map(([key, messages]) => ({ weekday: Math.floor(key / 24), hour: key % 24, messages }))
    .sort((a, b) => a.weekday - b.weekday || a.hour - b.hour);
}

export function projects(all: T.Session[]): T.Project[] {
  const acc = new Map<string, T.Project & { set: Set<string> }>();
  for (const s of all) {
    const cur = acc.get(s.cwd) ?? { path: s.cwd, sessions: 0, messages: 0, tokens: 0, cost_micros: 0, last_at: 0, sources: '', set: new Set<string>() };
    cur.set.add(s.source);
    acc.set(s.cwd, {
      ...cur,
      sessions: cur.sessions + 1,
      messages: cur.messages + s.message_count,
      tokens: cur.tokens + s.tokens_in + s.tokens_out + s.cache_read + s.cache_write,
      cost_micros: cur.cost_micros + s.cost_micros,
      last_at: Math.max(cur.last_at, s.last_at),
    });
  }
  return [...acc.values()]
    .map(({ set, ...p }) => ({ ...p, sources: [...set].sort().join(',') }))
    .sort((a, b) => b.last_at - a.last_at);
}

export function sources(all: T.Session[]): T.Source[] {
  return SOURCE_META.map((m) => {
    // Claude Desktop reads no transcripts of its own: it tags Claude Code sessions, so it reports those.
    const metadata = m.id === 'claudedesktop';
    const rows = all.filter((s) => (metadata ? s.client === 'Claude Desktop' : s.source === m.id));
    // One source in an error state, so "needs attention" has something to show. A brand-new archive has none.
    const broken = m.id === 'copilot' && all.length > 0;
    return {
      ...m,
      status: broken ? 'error' : rows.length > 0 ? 'ok' : 'no_data',
      detail: broken ? `permission denied reading ${m.detail}` : m.detail,
      sessions: rows.length,
      messages: rows.reduce((n, s) => n + s.message_count, 0),
      last_at: rows.reduce((n, s) => Math.max(n, s.last_at), 0),
      kind: metadata ? ('metadata' as const) : ('transcripts' as const),
    };
  });
}

function longestStreak(days: string[]): number {
  let best = 0;
  let run = 0;
  let prev = 0;
  for (const d of days) {
    const t = new Date(`${d}T00:00:00`).getTime();
    run = prev && Math.round((t - prev) / 86_400_000) === 1 ? run + 1 : 1;
    best = Math.max(best, run);
    prev = t;
  }
  return best;
}

export function facts(all: T.Session[]): T.Fact[] {
  if (all.length === 0) return [];
  const t = sum(all);
  const heat = heatmap(all, {});
  const busiest = heat.reduce((a, b) => (b.messages > a.messages ? b : a), { day: '–', messages: 0, tokens: 0, cost_micros: 0 });
  const longest = all.reduce((a, b) => (b.last_at - b.started_at > a.last_at - a.started_at ? b : a));
  const priciest = all.reduce((a, b) => (b.cost_micros > a.cost_micros ? b : a));
  const night = all.filter((s) => { const h = new Date(s.started_at).getHours(); return h >= 22 || h < 5; }).length;
  const words = Math.round(t.tokens_out * 0.75);
  const hit = t.cache_read / Math.max(1, t.cache_read + t.tokens_in);
  const fav = breakdown(all, {}, 'source', 1)[0]?.key ?? '–';
  return [
    { id: 'streak', title: 'Longest streak', value: `${longestStreak(heat.map((h) => h.day))} days`, detail: 'Consecutive days with at least one session.' },
    { id: 'longest', title: 'Longest session', value: duration(longest.last_at - longest.started_at), detail: longest.title || 'Untitled session', session_id: longest.id },
    { id: 'busiest_day', title: 'Busiest day', value: busiest.day, detail: `${exact(busiest.messages)} messages in one day.` },
    { id: 'priciest', title: 'Most expensive session', value: cost(priciest.cost_micros), detail: priciest.title || 'Untitled session', session_id: priciest.id },
    { id: 'words', title: 'Words written by agents', value: compact(words), detail: `About ${(words / 90_000).toFixed(1)} novels.` },
    { id: 'night', title: 'Night-owl score', value: `${Math.round((night / Math.max(1, all.length)) * 100)}%`, detail: 'Sessions started between 22:00 and 05:00.' },
    { id: 'top_tool', title: 'Favourite tool', value: fav, detail: 'By total tokens.' },
    { id: 'cache', title: 'Cache hit rate', value: `${Math.round(hit * 100)}%`, detail: `${compact(t.cache_read)} tokens served from cache.` },
  ];
}
