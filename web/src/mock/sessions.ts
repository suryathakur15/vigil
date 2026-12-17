/** Deterministic mock session store: ~300 sessions across ~120 days, plus subagents and a few live ones. */
import type { Session } from '../lib/types';
import { toolCategory } from '../lib/toolSummary';
import { MODELS, PROJECTS, SOURCE_WEIGHTS, TITLE_OBJECTS, TITLE_VERBS } from './catalog';
import { costMicros, resetPrices } from './prices';
import { createRng, type Rng } from './rng';
import { mockScenario } from './scenario';
import { transcript } from './transcript';

const DAY = 86_400_000;
const HOUR = 3_600_000;
export const MARATHON_ID = 'claudecode:mock-marathon';
/** 20,000 messages: the size the virtualised timeline must stay usable at. */
export const ULTRA_ID = 'claudecode:mock-ultra';
/** A session with subagent, resume and fork children. */
export const ORCHESTRATOR_ID = 'claudecode:mock-orchestrator';
/** Each session owns a block of global `seq` / `vault_seq` values this wide. */
export const VAULT_STRIDE = 100_000;

/** Hour-of-day weights: quiet nights, a morning and an afternoon peak, a late tail. */
const HOUR_WEIGHTS: ReadonlyArray<readonly [number, number]> = [
  [0, 2], [1, 1], [2, 1], [7, 2], [8, 5], [9, 9], [10, 12], [11, 12], [12, 6], [13, 8], [14, 11], [15, 12],
  [16, 11], [17, 8], [18, 5], [19, 4], [20, 5], [21, 6], [22, 5], [23, 3],
];

function hex(rng: Rng, len: number): string {
  let s = '';
  for (let i = 0; i < len; i++) s += Math.floor(rng.next() * 16).toString(16);
  return s;
}

export function recost(s: Session): number {
  return costMicros(s.model, { in: s.tokens_in, out: s.tokens_out, cache_read: s.cache_read, cache_write: s.cache_write });
}

function makeSession(rng: Rng, startedAt: number, opts: { live?: boolean; parent?: Session; source?: string } = {}): Session {
  const parent = opts.parent;
  // A forced source still draws, so every value generated after it stays the same.
  const drawn = parent ? parent.source : rng.weighted(SOURCE_WEIGHTS);
  const source = opts.source ?? drawn;
  const candidates = MODELS.filter((m) => m.source === source);
  const model = rng.weighted(candidates.map((m) => [m.id, m.weight] as const));
  const project = parent
    ? PROJECTS.find((p) => p.path === parent.cwd) ?? PROJECTS[0]
    : rng.weighted(PROJECTS.map((p) => [p, p.weight] as const));
  const turns = parent ? 1 : Math.max(1, Math.round(rng.next() ** 2.2 * 22) + 1);
  const toolCalls = Math.round(turns * (1.5 + rng.next() * 5));
  const messageCount = turns * 2 + toolCalls * 2;
  const errors = rng.chance(0.28) ? rng.int(1, Math.max(1, Math.round(toolCalls * 0.12))) : 0;
  const tokensIn = Math.round(turns * (900 + rng.next() * 2600) + toolCalls * 240);
  const tokensOut = Math.round(turns * (500 + rng.next() * 1400) + toolCalls * 130);
  const caches = source === 'claudecode' || source === 'cursor' || rng.chance(0.4);
  const cacheRead = caches ? Math.round(messageCount * (7000 + rng.next() * 18_000)) : 0;
  const cacheWrite = source === 'claudecode' ? Math.round(turns * (1800 + rng.next() * 5000)) : 0;
  const durationMs = Math.round(turns * (40_000 + rng.next() * 200_000) + toolCalls * 4000);
  const nativeId = `${hex(rng, 8)}-${hex(rng, 4)}-${hex(rng, 12)}`;
  const title = parent
    ? `Subagent: ${rng.pick(['explore the codebase', 'run the test suite', 'review the diff', 'search for usages'])}`
    : rng.chance(0.05)
      ? ''
      : `${rng.pick(TITLE_VERBS)} ${rng.pick(TITLE_OBJECTS)}`;
  const s: Session = {
    id: `${source}:${nativeId}`,
    source,
    native_id: nativeId,
    title,
    cwd: project.path,
    git_branch: parent ? parent.git_branch : rng.pick(project.branches),
    model,
    parent_id: parent ? parent.id : '',
    relation: parent ? 'subagent' : '',
    spawn_call_id: '',
    started_at: startedAt,
    last_at: opts.live ? startedAt + durationMs : Math.min(startedAt + durationMs, startedAt + 6 * HOUR),
    message_count: messageCount,
    user_turns: turns,
    tool_calls: toolCalls,
    errors,
    tokens_in: tokensIn,
    tokens_out: tokensOut,
    cache_read: cacheRead,
    cache_write: cacheWrite,
    cost_micros: 0,
    archived: !parent && rng.chance(0.03),
    // Derived without drawing from rng, so every other mock value stays the same as before this field existed.
    client: source === 'claudecode' && !parent && turns % 4 === 0 ? 'Claude Desktop' : '',
    client_archived: false,
  };
  return { ...s, cost_micros: recost(s) };
}

/** A 20,000-message session and an orchestrator with every kind of child. */
function buildFamilies(today: number): Session[] {
  const rng = createRng(4711);
  const priced = (s: Session): Session => ({ ...s, cost_micros: recost(s) });

  const ultraStart = today - 6 * DAY + 9 * HOUR;
  const ultra: Session = {
    ...makeSession(rng, ultraStart),
    id: ULTRA_ID,
    source: 'claudecode',
    native_id: 'mock-ultra',
    model: 'claude-sonnet-4-5',
    title: 'Ultra: port the whole test suite to the new runner',
    cwd: PROJECTS[0].path,
    git_branch: 'main',
    message_count: 20_000,
    user_turns: 840,
    tool_calls: 9120,
    errors: 121,
    tokens_in: 1_610_000,
    tokens_out: 742_000,
    cache_read: 88_000_000,
    cache_write: 3_100_000,
    last_at: ultraStart + 3 * DAY,
    archived: false,
  };
  const ultraKid: Session = { ...makeSession(rng, ultraStart + 2 * HOUR, { parent: ultra }), title: 'Subagent: map the old test helpers' };

  const orchStart = today - DAY + 11 * HOUR;
  const orch: Session = {
    ...makeSession(rng, orchStart),
    id: ORCHESTRATOR_ID,
    source: 'claudecode',
    native_id: 'mock-orchestrator',
    model: 'claude-sonnet-4-5',
    title: 'Orchestrate the cache invalidation rework',
    cwd: PROJECTS[1].path,
    git_branch: 'main',
    message_count: 320,
    user_turns: 14,
    tool_calls: 146,
    last_at: orchStart + 2 * HOUR,
    archived: false,
  };
  const kid = (title: string, patch: Partial<Session> = {}): Session => ({ ...makeSession(rng, orchStart + 10 * 60_000, { parent: orch }), title, ...patch });
  const kids = [
    kid('Subagent: find every cache write path'),
    kid('Subagent: run the integration tests'),
    // A model with no price: the card and its messages say "no price", not "$0.00".
    kid('Subagent: summarise the design notes', { model: 'local-qwen-coder' }),
    kid('Resumed: cache invalidation rework', { relation: 'resume', started_at: orchStart + 3 * HOUR, last_at: orchStart + 4 * HOUR }),
    kid('Fork: try write-through instead', { relation: 'fork', started_at: orchStart + HOUR, last_at: orchStart + 2 * HOUR }),
  ];
  return [ultra, ultraKid, orch, ...kids].map(priced);
}

/**
 * Starts the orchestrator's first two subagents just after an agent tool call
 * in its transcript (so they attach to that call) and the third well away
 * from any (so it is placed by time alone).
 */
function alignOrchestrator(sessions: Session[], vaultBase: number): Session[] {
  const orch = sessions.find((s) => s.id === ORCHESTRATOR_ID);
  if (!orch) return sessions;
  const messages = transcript(orch, vaultBase);
  const callTs = messages
    .filter((m) => m.parts.some((p) => p.kind === 'tool_call' && toolCategory(p.tool_name ?? '') === 'agent'))
    .map((m) => m.ts);
  const quiet = messages.find((m) => m.role === 'user' && m.ts > orch.started_at + 60_000 && callTs.every((t) => Math.abs(t - m.ts) > 120_000));
  const starts = [callTs[0] !== undefined ? callTs[0] + 800 : undefined, callTs[1] !== undefined ? callTs[1] + 800 : undefined, quiet?.ts];
  let n = 0;
  return sessions.map((s) => {
    if (s.parent_id !== orch.id || s.relation !== 'subagent') return s;
    const start = starts[n++];
    if (start === undefined) return s;
    return { ...s, started_at: start, last_at: start + (s.last_at - s.started_at) };
  });
}

function build(now: number): Session[] {
  if (mockScenario() === 'empty') return [];
  const rng = createRng(20261212);
  const out: Session[] = [];
  const today = new Date(now);
  today.setHours(0, 0, 0, 0);

  for (let dayAgo = 119; dayAgo >= 0; dayAgo--) {
    const dayStart = today.getTime() - dayAgo * DAY;
    const weekday = new Date(dayStart).getDay();
    const weekend = weekday === 0 || weekday === 6;
    // A two-week holiday gap and quieter weekends make the heatmap look real.
    const holiday = dayAgo > 70 && dayAgo < 80;
    const ramp = 0.55 + (1 - dayAgo / 120) * 0.75;
    const mean = (weekend ? 0.9 : 3.1) * ramp * (holiday ? 0.1 : 1);
    const n = Math.max(0, Math.round(mean + (rng.next() - 0.5) * 3));
    for (let i = 0; i < n; i++) {
      const hour = rng.weighted(HOUR_WEIGHTS);
      const start = dayStart + hour * HOUR + rng.int(0, HOUR - 1);
      if (start > now - 10 * 60_000) continue;
      const s = makeSession(rng, start);
      out.push(s);
      if (s.source === 'claudecode' && s.tool_calls > 30 && rng.chance(0.45)) {
        const kids = rng.int(1, 2);
        for (let k = 0; k < kids; k++) {
          out.push(makeSession(rng, start + rng.int(60_000, 600_000), { parent: s }));
        }
      }
    }
  }

  // One very long session to exercise virtualisation.
  const marathonStart = today.getTime() - 3 * DAY + 10 * HOUR;
  const base = makeSession(rng, marathonStart);
  const marathon: Session = {
    ...base,
    id: MARATHON_ID,
    source: 'claudecode',
    native_id: 'mock-marathon',
    model: 'claude-opus-4-5',
    title: 'Marathon: migrate the storage engine to segmented logs',
    cwd: PROJECTS[3].path,
    git_branch: 'perf/compaction',
    message_count: 5000,
    user_turns: 212,
    tool_calls: 2281,
    errors: 37,
    tokens_in: 412_000,
    tokens_out: 186_000,
    cache_read: 21_400_000,
    cache_write: 900_000,
    last_at: marathonStart + 9 * HOUR,
    archived: false,
  };
  out.push({ ...marathon, cost_micros: recost(marathon) });

  // Three sessions that are active right now. The first is long, so "what is it doing" needs the tail.
  const liveOffsets = [38 * 60_000, 14 * 60_000, 4 * 60_000];
  liveOffsets.forEach((ago, i) => {
    // The first is always Claude Code, whatever the date and time zone: the prompt panel needs a live one.
    const s = makeSession(rng, now - ago, { live: true, source: i === 0 ? 'claudecode' : undefined });
    const long = i === 0 ? { message_count: 1400, user_turns: 61, tool_calls: 640 } : {};
    out.push({ ...s, ...long, last_at: now - (i + 1) * 9000, archived: false, errors: i === 0 ? 1 : 0 });
  });

  // Built last, with their own generator, so the sessions above keep their values.
  out.push(...buildFamilies(today.getTime()));

  return out.sort((a, b) => b.last_at - a.last_at);
}

export type MockStore = {
  now: number;
  all: () => Session[];
  get: (id: string) => Session | undefined;
  indexOf: (id: string) => number;
  byIndex: (i: number) => Session | undefined;
  update: (id: string, patch: Partial<Session>) => Session | undefined;
  liveIds: () => string[];
  /** First global `seq` minus one for a session's messages. */
  vaultBase: (id: string) => number;
  /** Recompute every session's cost from the current price table. */
  reprice: () => void;
};

function createStore(): MockStore {
  const now = Date.now();
  const built = build(now);
  // Stable creation order keeps vault_seq mappings fixed even when sessions are re-sorted.
  const order = built.map((s) => s.id);
  const vaultBase = (id: string): number => (order.indexOf(id) + 1) * VAULT_STRIDE;
  const sessions = alignOrchestrator(built, vaultBase(ORCHESTRATOR_ID));
  const map = new Map(sessions.map((s) => [s.id, s]));
  return {
    now,
    all: () => [...map.values()].sort((a, b) => b.last_at - a.last_at),
    get: (id) => map.get(id),
    indexOf: (id) => order.indexOf(id),
    byIndex: (i) => {
      const id = order[i];
      return id === undefined ? undefined : map.get(id);
    },
    update: (id, patch) => {
      const cur = map.get(id);
      if (!cur) return undefined;
      const next = { ...cur, ...patch };
      map.set(id, next);
      return next;
    },
    liveIds: () => [...map.values()].filter((s) => Date.now() - s.last_at < 5 * 60_000).map((s) => s.id),
    vaultBase,
    reprice: () => {
      for (const s of [...map.values()]) map.set(s.id, { ...s, cost_micros: recost(s) });
    },
  };
}

let store: MockStore | null = null;

export function getStore(): MockStore {
  store ??= createStore();
  return store;
}

/** Tests call this to get a fresh, unmutated store with no price overrides. */
export function resetStore(): void {
  store = null;
  resetPrices();
}
