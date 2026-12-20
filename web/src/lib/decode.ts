/**
 * Boundary decoders. Everything that arrives from the network is `unknown`
 * until one of these functions has narrowed it. Decoders are tolerant of
 * missing optional fields (they default) but strict about shape.
 */
import type * as T from './types';

export class DecodeError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'DecodeError';
  }
}

export type Rec = Record<string, unknown>;

export function isRecord(v: unknown): v is Rec {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

export function rec(v: unknown, what: string): Rec {
  if (!isRecord(v)) throw new DecodeError(`${what}: expected an object`);
  return v;
}

export const str = (v: unknown, fallback = ''): string => (typeof v === 'string' ? v : fallback);
export const num = (v: unknown, fallback = 0): number =>
  typeof v === 'number' && Number.isFinite(v) ? v : fallback;
export const bool = (v: unknown): boolean => v === true;

export function list<V>(v: unknown, item: (x: unknown) => V, what: string): V[] {
  if (v === null || v === undefined) return [];
  if (!Array.isArray(v)) throw new DecodeError(`${what}: expected an array`);
  return v.map(item);
}

const strings = (v: unknown): string[] => list(v, (x) => str(x), 'strings');

export function session(v: unknown): T.Session {
  const r = rec(v, 'session');
  if (typeof r.id !== 'string') throw new DecodeError('session: missing id');
  return {
    id: r.id,
    source: str(r.source, 'unknown'),
    native_id: str(r.native_id),
    title: str(r.title),
    cwd: str(r.cwd),
    git_branch: str(r.git_branch),
    model: str(r.model),
    parent_id: str(r.parent_id),
    relation: str(r.relation),
    spawn_call_id: str(r.spawn_call_id),
    started_at: num(r.started_at),
    last_at: num(r.last_at),
    message_count: num(r.message_count),
    user_turns: num(r.user_turns),
    tool_calls: num(r.tool_calls),
    errors: num(r.errors),
    tokens_in: num(r.tokens_in),
    tokens_out: num(r.tokens_out),
    cache_read: num(r.cache_read),
    cache_write: num(r.cache_write),
    cost_micros: num(r.cost_micros),
    archived: bool(r.archived),
    client: str(r.client),
    client_archived: bool(r.client_archived),
  };
}

const PART_KINDS: readonly T.PartKind[] = ['text', 'thinking', 'tool_call', 'tool_result', 'image'];
const ROLES: readonly T.Role[] = ['user', 'assistant', 'system', 'tool'];

function oneOf<V extends string>(v: unknown, allowed: readonly V[], fallback: V): V {
  return allowed.find((a) => a === v) ?? fallback;
}

export function part(v: unknown): T.Part {
  const r = rec(v, 'part');
  const out: T.Part = {
    id: num(r.id),
    kind: oneOf(r.kind, PART_KINDS, 'text'),
    text: str(r.text),
    bytes: num(r.bytes),
  };
  if (typeof r.tool_name === 'string') out.tool_name = r.tool_name;
  if (typeof r.tool_call_id === 'string') out.tool_call_id = r.tool_call_id;
  if (typeof r.tool_input === 'string') out.tool_input = r.tool_input;
  if (r.is_error === true) out.is_error = true;
  if (r.clipped === true) out.clipped = true;
  return out;
}

export function usage(v: unknown): T.Usage {
  const r = rec(v, 'usage');
  return {
    in: num(r.in),
    out: num(r.out),
    cache_read: num(r.cache_read),
    cache_write: num(r.cache_write),
    cost_micros: num(r.cost_micros),
  };
}

export function message(v: unknown): T.Message {
  const r = rec(v, 'message');
  const out: T.Message = {
    seq: num(r.seq),
    id: str(r.id),
    role: oneOf(r.role, ROLES, 'system'),
    model: str(r.model),
    ts: num(r.ts),
    vault_seq: num(r.vault_seq),
    parts: list(r.parts, part, 'message.parts'),
  };
  if (isRecord(r.usage)) out.usage = usage(r.usage);
  return out;
}

export function priceEntry(v: unknown): T.PriceEntry {
  const r = rec(v, 'price entry');
  return {
    match: str(r.match),
    provider: str(r.provider),
    input: num(r.input),
    output: num(r.output),
    cache_read: num(r.cache_read),
    cache_write: num(r.cache_write),
  };
}

export function priceSettings(v: unknown): T.PriceSettings {
  const r = rec(v, 'price settings');
  return {
    path: str(r.path),
    editable: bool(r.editable),
    overrides: list(r.overrides, priceEntry, 'prices.overrides'),
    bundled: list(r.bundled, priceEntry, 'prices.bundled'),
  };
}

export function totals(v: unknown): T.Totals {
  const r = rec(v, 'totals');
  return {
    sessions: num(r.sessions),
    messages: num(r.messages),
    user_turns: num(r.user_turns),
    tool_calls: num(r.tool_calls),
    errors: num(r.errors),
    tokens_in: num(r.tokens_in),
    tokens_out: num(r.tokens_out),
    cache_read: num(r.cache_read),
    cache_write: num(r.cache_write),
    cost_micros: num(r.cost_micros),
  };
}

export function bootstrap(v: unknown): T.Bootstrap {
  const r = rec(v, 'bootstrap');
  if (typeof r.token !== 'string' || r.token === '') throw new DecodeError('bootstrap: missing token');
  return { token: r.token, version: str(r.version) };
}

export function launchTool(v: unknown): T.LaunchTool {
  const r = rec(v, 'launch tool');
  return { id: str(r.id), name: str(r.name), prompt: bool(r.prompt), available: bool(r.available) };
}

export function launchResult(v: unknown): T.LaunchResult {
  const r = rec(v, 'launch result');
  return { tmux_session: str(r.tmux_session), attach_command: str(r.attach_command), terminal_opened: bool(r.terminal_opened), terminal_error: str(r.terminal_error) };
}

/** Lenient: an older daemon has no machine, which decodes as an empty one. */
export function machine(v: unknown): T.Machine {
  const r = isRecord(v) ? v : {};
  return { id: str(r.id), name: str(r.name) };
}

export function health(v: unknown): T.Health {
  const r = rec(v, 'health');
  const ingest = isRecord(r.ingest) ? r.ingest : {};
  return {
    ok: bool(r.ok),
    version: str(r.version),
    vault_records: num(r.vault_records),
    sessions: num(r.sessions),
    messages: num(r.messages),
    ingest: { backfilling: bool(ingest.backfilling), last_batch_at: num(ingest.last_batch_at) },
    machine: machine(r.machine),
    update: isRecord(r.update)
      ? { enabled: bool(r.update.enabled), current: str(r.update.current), latest: str(r.update.latest), available: bool(r.update.available), checked_at: num(r.update.checked_at) }
      : null,
  };
}

export function sessionDetail(v: unknown): T.SessionDetail {
  const r = rec(v, 'session detail');
  return { session: session(r.session), children: list(r.children, session, 'children') };
}

export function rawRecord(v: unknown): T.RawRecord {
  const r = rec(v, 'raw record');
  return {
    seq: num(r.seq),
    source: str(r.source),
    locator: str(r.locator),
    key: str(r.key),
    observed_at: num(r.observed_at),
    raw: str(r.raw),
  };
}

export function hit(v: unknown): T.Hit {
  const r = rec(v, 'hit');
  return {
    session_id: str(r.session_id),
    title: str(r.title),
    source: str(r.source, 'unknown'),
    cwd: str(r.cwd),
    message_seq: num(r.message_seq),
    part_id: num(r.part_id),
    kind: str(r.kind),
    role: str(r.role),
    ts: num(r.ts),
    snippet: str(r.snippet),
  };
}

export function overview(v: unknown): T.Overview {
  const r = rec(v, 'overview');
  return { current: totals(r.current), previous: totals(r.previous) };
}

export function timePoint(v: unknown): T.TimePoint {
  const r = rec(v, 'time point');
  return { t: num(r.t), group: str(r.group), ...totals(r) };
}

export function breakdownRow(v: unknown): T.BreakdownRow {
  const r = rec(v, 'breakdown row');
  return { key: str(r.key), ...totals(r) };
}

export function toolStat(v: unknown): T.ToolStat {
  const r = rec(v, 'tool stat');
  return { name: str(r.name), calls: num(r.calls), errors: num(r.errors) };
}

export function heatDay(v: unknown): T.HeatDay {
  const r = rec(v, 'heat day');
  return { day: str(r.day), messages: num(r.messages), tokens: num(r.tokens), cost_micros: num(r.cost_micros) };
}

export function hourCell(v: unknown): T.HourCell {
  const r = rec(v, 'hour cell');
  return { weekday: num(r.weekday), hour: num(r.hour), messages: num(r.messages) };
}

export function fact(v: unknown): T.Fact {
  const r = rec(v, 'fact');
  return { id: str(r.id), title: str(r.title), value: str(r.value), detail: str(r.detail), session_id: str(r.session_id) };
}

export function project(v: unknown): T.Project {
  const r = rec(v, 'project');
  return {
    path: str(r.path),
    sessions: num(r.sessions),
    messages: num(r.messages),
    tokens: num(r.tokens),
    cost_micros: num(r.cost_micros),
    last_at: num(r.last_at),
    sources: str(r.sources),
  };
}

const SOURCE_STATUS: readonly T.SourceStatus[] = ['ok', 'no_data', 'error'];

export function source(v: unknown): T.Source {
  const r = rec(v, 'source');
  return {
    id: str(r.id),
    name: str(r.name),
    provider: str(r.provider),
    status: oneOf(r.status, SOURCE_STATUS, 'no_data'),
    detail: str(r.detail),
    verified: bool(r.verified),
    sessions: num(r.sessions),
    messages: num(r.messages),
    last_at: num(r.last_at),
    kind: r.kind === 'metadata' ? 'metadata' : 'transcripts',
  };
}

export function modelInfo(v: unknown): T.ModelInfo {
  const r = rec(v, 'model');
  return { id: str(r.id), provider: str(r.provider), priced: bool(r.priced) };
}

export function vaultStatus(v: unknown): T.VaultStatus {
  const r = rec(v, 'vault status');
  const vault = rec(r.vault, 'vault status.vault');
  const index = rec(r.index, 'vault status.index');
  const lv = isRecord(r.last_verify) ? r.last_verify : null;
  const ls = isRecord(r.last_snapshot) ? r.last_snapshot : null;
  return {
    dir: str(r.dir),
    vault: {
      records: num(vault.records),
      sealed_segments: num(vault.sealed_segments),
      sealed_bytes: num(vault.sealed_bytes),
      plain_bytes: num(vault.plain_bytes),
      active_bytes: num(vault.active_bytes),
    },
    index: {
      sessions: num(index.sessions),
      messages: num(index.messages),
      parts: num(index.parts),
      bytes: num(index.bytes),
    },
    last_verify: lv ? { at: num(lv.at), ok: bool(lv.ok), problems: strings(lv.problems) } : null,
    last_snapshot: ls ? { at: num(ls.at), path: str(ls.path) } : null,
  };
}

export function verifyResult(v: unknown): T.VerifyResult {
  const r = rec(v, 'verify result');
  return {
    at: num(r.at),
    ok: bool(r.ok),
    segments: num(r.segments),
    records: num(r.records),
    problems: strings(r.problems),
  };
}

export function snapshotResult(v: unknown): T.SnapshotResult {
  const r = rec(v, 'snapshot result');
  return { at: num(r.at), path: str(r.path) };
}

export function streamEvent(type: string, v: unknown): T.StreamEvent | null {
  if (!isRecord(v)) return null;
  if (type === 'hello') return { type, version: str(v.version) };
  if (type === 'sessions') return { type, ids: strings(v.ids), new_messages: num(v.new_messages) };
  if (type === 'prices') return { type, overrides: num(v.overrides) };
  if (type === 'ingest') return { type, backfilling: bool(v.backfilling), vault_records: num(v.vault_records) };
  if (type === 'prompt_run') return { type, run: promptRun(v.run), event: isRecord(v.event) ? promptEvent(v.event) : null };
  return null;
}

const EVENT_KINDS: readonly T.PromptEventKind[] = ['status', 'text', 'thinking', 'tool_call', 'tool_result', 'result', 'error'];
const RUN_STATUSES: readonly T.PromptRunStatus[] = ['running', 'succeeded', 'failed', 'cancelled', 'timed_out'];

export function promptEvent(v: unknown): T.PromptEvent {
  const r = rec(v, 'prompt event');
  const kind = EVENT_KINDS.find((k) => k === r.kind) ?? 'status';
  return { seq: num(r.seq), at: num(r.at), kind, text: str(r.text), tool: str(r.tool), is_error: bool(r.is_error) };
}

export function promptRun(v: unknown): T.PromptRun {
  const r = rec(v, 'prompt run');
  // An unknown status is shown as failed rather than as a run that never ends.
  const status = RUN_STATUSES.find((x) => x === r.status) ?? 'failed';
  const o = isRecord(r.outcome) ? r.outcome : null;
  return {
    id: str(r.id),
    session_id: str(r.session_id),
    prompt: str(r.prompt),
    permission_mode: str(r.permission_mode),
    model: str(r.model),
    effort: str(r.effort),
    budget_usd: num(r.budget_usd),
    images: num(r.images),
    status,
    started_at: num(r.started_at),
    ended_at: num(r.ended_at),
    error: str(r.error),
    outcome: o
      ? { text: str(o.text), is_error: bool(o.is_error), cost_usd: num(o.cost_usd), turns: num(o.turns), permission_denials: num(o.permission_denials), denied_tools: Array.isArray(o.denied_tools) ? strings(o.denied_tools) : [], duration_ms: num(o.duration_ms), stop_reason: str(o.stop_reason) }
      : null,
    events: list(r.events, promptEvent, 'prompt events'),
    event_count: num(r.event_count),
    dropped_events: num(r.dropped_events),
    approvals: list(r.approvals, approval, 'approvals'),
  };
}

function approval(v: unknown): T.PromptApproval {
  const a = rec(v, 'approval');
  return {
    id: str(a.id),
    tool: str(a.tool),
    input: str(a.input),
    description: str(a.description),
    blocked_path: str(a.blocked_path),
    rules: Array.isArray(a.rules) ? strings(a.rules) : [],
    at: num(a.at),
  };
}
