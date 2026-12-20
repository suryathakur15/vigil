/**
 * Mock prompt runs. Nothing is run: a short scripted turn is played back through the mock stream, with the same
 * shapes the daemon sends. Like Claude Code, the run also writes the turn into the session's transcript (the prompt
 * first, then the agent's messages), and the mock announces them with a `sessions` event, as the daemon's ingest does.
 * A prompt containing "fail" ends in an error, one containing "slow" takes forty times as long, and a live session
 * needs `force`.
 */
import type { Message, Part, Session } from '../lib/types';
import { getStore } from './sessions';
import { broadcast } from './stream';
import { appendMessages } from './transcript';
import { ruleProblem } from '../lib/rules';

type Reply = { status: number; data: unknown; error?: { code: string; message: string } };
type MockEvent = { seq: number; at: number; kind: string; text: string; tool: string; is_error: boolean };
type MockRun = {
  id: string;
  session_id: string;
  prompt: string;
  permission_mode: string;
  model: string;
  effort: string;
  budget_usd: number;
  images: number;
  status: string;
  started_at: number;
  ended_at: number;
  error: string;
  outcome: unknown;
  events: MockEvent[];
  event_count: number;
  dropped_events: number;
  approvals: Array<{ id: string; tool: string; input: string; description: string; blocked_path: string; rules: string[]; at: number }>;
  /** Tools the user denied, for the outcome. */
  denied: string[];
};

const STEP_MS = import.meta.env.MODE === 'test' ? 5 : 700;
const MODES = ['plan', 'default', 'acceptEdits', 'auto', 'bypassPermissions'];

let runs: MockRun[] = [];
let counter = 0;
let timers: Array<ReturnType<typeof setTimeout>> = [];

export function resetPrompts(): void {
  timers.forEach((t) => clearTimeout(t));
  timers = [];
  runs = [];
  queues.clear();
  counter = 0;
}

const ok = (data: unknown): Reply => ({ status: 200, data });
const fail = (status: number, code: string, message: string): Reply => ({ status, data: null, error: { code, message } });
const summary = (r: MockRun): MockRun => ({ ...r, events: [] });

function publish(r: MockRun, event: MockEvent | null): void {
  broadcast('prompt_run', { run: summary(r), event });
}

type NewPart = Omit<Part, 'id'>;
const textPart = (kind: Part['kind'], text: string, extra: Partial<NewPart> = {}): NewPart => ({ kind, text, bytes: text.length, ...extra });

/** Writes messages into the session's transcript and tells the page, the way ingest does. */
function write(sessionId: string, msgs: Array<{ role: Message['role']; parts: NewPart[] }>): void {
  const store = getStore();
  const s = store.get(sessionId);
  if (!s) return;
  const now = Date.now();
  appendMessages(s, store.vaultBase(s.id), msgs.map((m) => ({ role: m.role, model: m.role === 'assistant' ? s.model : '', ts: now, parts: m.parts as Part[] })));
  store.update(s.id, { message_count: s.message_count + msgs.length, last_at: now });
  broadcast('sessions', { ids: [s.id], new_messages: msgs.length });
}

type Step = Omit<MockEvent, 'seq' | 'at'> & { call?: string; ask?: boolean };

/** Steps still to play per run; a run waiting on an approval resumes from here once it is answered. */
const queues = new Map<string, { steps: Step[]; pace: number; failing: boolean }>();

function play(r: MockRun, failing: boolean, slow: boolean): void {
  const pace = slow ? STEP_MS * 40 : STEP_MS;
  // The prompt reaches the transcript a moment after it is sent, as with the real file watcher.
  timers.push(setTimeout(() => write(r.session_id, [{ role: 'user', parts: [textPart('text', r.prompt)] }]), pace / 2));
  const steps: Step[] = [
    { kind: 'status', text: 'session resumed · claude-sonnet-5', tool: '', is_error: false },
    { kind: 'thinking', text: '', tool: '', is_error: false },
    { kind: 'tool_call', text: '{"file_path":"src/app.ts"}', tool: 'Read', is_error: false, call: 'read' },
    { kind: 'tool_result', text: 'export function app() {}', tool: 'Read', is_error: false, call: 'read' },
  ];
  // In "Ask" mode the agent wants to run the tests, which needs the user's approval, as in Claude Code.
  if (r.permission_mode === 'default') steps.push({ kind: 'tool_call', text: '{"command":"pnpm test","description":"Run the test suite"}', tool: 'Bash', is_error: false, call: 'test', ask: true });
  steps.push(
    failing
      ? { kind: 'error', text: 'API error: overloaded', tool: '', is_error: true }
      : { kind: 'result', text: 'Looked at src/app.ts: nothing to change.', tool: '', is_error: false },
  );
  queues.set(r.id, { steps, pace, failing });
  schedule(r);
}

function schedule(r: MockRun): void {
  const q = queues.get(r.id);
  timers.push(setTimeout(() => step(r), q?.pace ?? STEP_MS));
}

function emit(r: MockRun, ev: Omit<MockEvent, 'seq' | 'at'>): MockEvent {
  r.event_count += 1;
  const e: MockEvent = { ...ev, seq: r.event_count, at: Date.now() };
  r.events = [...r.events, e];
  return e;
}

function step(r: MockRun): void {
  const q = queues.get(r.id);
  if (!q || r.status !== 'running') return;
  const next = q.steps.shift();
  if (!next) return;
  if (next.ask && r.approvals.length === 0 && !next.text.includes('"answered"')) {
    // Ask first: the run waits here until POST /prompt-runs/{id}/approve.
    q.steps.unshift({ ...next, text: next.text.replace('{', '{"answered":true,') });
    r.approvals = [{ id: `${r.id}-ask-${r.event_count + 1}`, tool: next.tool, input: '{"command":"pnpm test","description":"Run the test suite"}', description: 'Run the test suite', blocked_path: '', rules: ['Bash(pnpm test)'], at: Date.now() }];
    publish(r, emit(r, { kind: 'status', text: `waiting for approval: ${next.tool}`, tool: next.tool, is_error: false }));
    return;
  }
  const { call, ask: _ask, ...ev } = next;
  void _ask;
  const e = emit(r, { ...ev, text: ev.text.replace('"answered":true,', '') });
  const id = `${r.id}-${call ?? ''}`;
  if (e.kind === 'tool_call') {
    write(r.session_id, [{ role: 'assistant', parts: [textPart('tool_call', '', { tool_name: e.tool, tool_call_id: id, tool_input: e.text })] }]);
  } else if (e.kind === 'tool_result') {
    write(r.session_id, [{ role: 'tool', parts: [textPart('tool_result', e.text, { tool_name: e.tool, tool_call_id: id })] }]);
  } else if (e.kind === 'result') {
    write(r.session_id, [{ role: 'assistant', parts: [textPart('text', e.text)] }]);
  }
  if (e.kind === 'result' || e.kind === 'error') {
    r.status = q.failing ? 'failed' : 'succeeded';
    r.ended_at = Date.now();
    r.error = q.failing ? 'Claude Code reported an error' : '';
    r.outcome = { text: e.text, is_error: q.failing, cost_usd: 0.04, turns: 2, permission_denials: r.denied.length, denied_tools: r.denied, duration_ms: 3200, stop_reason: 'end_turn' };
    queues.delete(r.id);
  }
  publish(r, e);
  if (r.status === 'running') schedule(r);
}

/** The user's answer to a waiting tool call. */
function answer(r: MockRun, body: unknown): Reply {
  const b = typeof body === 'object' && body !== null ? (body as Record<string, unknown>) : {};
  const decision = b.decision;
  if (decision !== 'allow' && decision !== 'allow_always' && decision !== 'deny') return fail(400, 'bad_request', 'decision must be one of allow, allow_always, deny');
  const a = r.approvals.find((x) => x.id === b.request_id);
  if (!a || r.status !== 'running') return fail(409, 'conflict', 'that request is no longer waiting for an answer');
  const rule = typeof b.rule === 'string' ? b.rule.trim() : '';
  const problem = decision === 'allow_always' && rule !== '' ? ruleProblem(rule, a.tool) : null;
  if (problem) return fail(400, 'bad_request', problem);
  if (b.scope !== undefined && b.scope !== 'project' && b.scope !== 'user') return fail(400, 'bad_request', 'scope must be project or user');
  r.approvals = r.approvals.filter((x) => x !== a);
  const q = queues.get(r.id);
  const saved = decision === 'allow_always' && rule !== '' ? ` (saved ${rule})` : '';
  publish(r, emit(r, { kind: 'status', text: `${decision === 'deny' ? 'denied' : decision === 'allow' ? 'allowed' : 'always allowed'}: ${a.tool}${saved}`, tool: a.tool, is_error: decision === 'deny' }));
  if (q && decision === 'deny') {
    q.steps.shift(); // the tool call does not happen
    r.denied = [...r.denied, a.tool];
  } else if (q) {
    q.steps.splice(1, 0, { kind: 'tool_result', text: 'Test Files  38 passed (38)', tool: 'Bash', is_error: false, call: 'test' });
  }
  schedule(r);
  return ok(r);
}

export function sendPrompt(s: Session, body: unknown, live: boolean): Reply {
  const b = typeof body === 'object' && body !== null ? (body as Record<string, unknown>) : {};
  const prompt = typeof b.prompt === 'string' ? b.prompt.trim() : '';
  const mode = typeof b.permission_mode === 'string' && b.permission_mode !== '' ? b.permission_mode : 'default';
  if (s.source !== 'claudecode') return fail(400, 'bad_request', 'sending prompts is supported for Claude Code sessions only');
  if (prompt === '') return fail(400, 'bad_request', 'the prompt is empty');
  if (!MODES.includes(mode)) return fail(400, 'bad_request', `permission mode must be one of ${MODES.join(', ')}`);
  if (runs.some((r) => r.session_id === s.id && r.status === 'running')) return fail(409, 'conflict', 'a prompt is already running in this session');
  if (live && b.force !== true) return fail(409, 'session_active', 'this session was active 12s ago and may still be open elsewhere');
  counter += 1;
  const r: MockRun = {
    id: `run-${counter}`, session_id: s.id, prompt, permission_mode: mode,
    model: typeof b.model === 'string' ? b.model : '', effort: typeof b.effort === 'string' ? b.effort : '',
    budget_usd: typeof b.budget_usd === 'number' ? b.budget_usd : 0, images: Array.isArray(b.images) ? b.images.length : 0, status: 'running', started_at: Date.now(), ended_at: 0,
    error: '', outcome: null, events: [], event_count: 0, dropped_events: 0, approvals: [], denied: [],
  };
  runs = [...runs, r];
  publish(r, null);
  play(r, prompt.includes('fail'), prompt.includes('slow'));
  return ok(summary(r));
}

export function allRuns(): Reply {
  return ok(runs.map(summary).reverse());
}

export function sessionRuns(sessionId: string): Reply {
  return ok(runs.filter((r) => r.session_id === sessionId).map(summary).reverse());
}

export function runRoutes(method: string, rest: string[], body?: unknown): Reply {
  const r = runs.find((x) => x.id === decodeURIComponent(rest[0] ?? ''));
  if (!r) return fail(404, 'not_found', 'no such prompt run');
  if (rest[1] === 'cancel' && method === 'POST') {
    if (r.status === 'running') {
      r.status = 'cancelled';
      r.ended_at = Date.now();
      r.error = 'cancelled';
      r.approvals = [];
      queues.delete(r.id);
      publish(r, null);
    }
    return ok(r);
  }
  if (rest[1] === 'approve' && method === 'POST') return answer(r, body);
  if (rest.length === 1 && method === 'GET') return ok(r);
  return fail(404, 'not_found', `no mock for ${method} /prompt-runs/${rest.join('/')}`);
}
