/**
 * Mock prompt runs. Nothing is run: a short scripted turn is played back through the mock stream, with the same
 * shapes the daemon sends. A prompt containing "fail" ends in an error; a live session needs `force`.
 */
import type { Session } from '../lib/types';
import { broadcast } from './stream';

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
  counter = 0;
}

const ok = (data: unknown): Reply => ({ status: 200, data });
const fail = (status: number, code: string, message: string): Reply => ({ status, data: null, error: { code, message } });
const summary = (r: MockRun): MockRun => ({ ...r, events: [] });

function publish(r: MockRun, event: MockEvent | null): void {
  broadcast('prompt_run', { run: summary(r), event });
}

function play(r: MockRun, failing: boolean): void {
  const script: Array<Omit<MockEvent, 'seq' | 'at'>> = [
    { kind: 'status', text: 'session resumed · claude-sonnet-5', tool: '', is_error: false },
    { kind: 'thinking', text: '', tool: '', is_error: false },
    { kind: 'tool_call', text: '{"file_path":"src/app.ts"}', tool: 'Read', is_error: false },
    { kind: 'tool_result', text: 'export function app() {}', tool: '', is_error: false },
    failing
      ? { kind: 'error', text: 'API error: overloaded', tool: '', is_error: true }
      : { kind: 'result', text: 'Looked at src/app.ts: nothing to change.', tool: '', is_error: false },
  ];
  script.forEach((step, i) => {
    timers.push(
      setTimeout(() => {
        if (r.status !== 'running') return;
        r.event_count += 1;
        const e: MockEvent = { ...step, seq: r.event_count, at: Date.now() };
        r.events = [...r.events, e];
        if (i === script.length - 1) {
          r.status = failing ? 'failed' : 'succeeded';
          r.ended_at = Date.now();
          r.error = failing ? 'Claude Code reported an error' : '';
          r.outcome = { text: step.text, is_error: failing, cost_usd: 0.04, turns: 2, permission_denials: 0, duration_ms: 3200, stop_reason: 'end_turn' };
        }
        publish(r, e);
      }, STEP_MS * (i + 1)),
    );
  });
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
    error: '', outcome: null, events: [], event_count: 0, dropped_events: 0,
  };
  runs = [...runs, r];
  publish(r, null);
  play(r, prompt.includes('fail'));
  return ok(summary(r));
}

export function sessionRuns(sessionId: string): Reply {
  return ok(runs.filter((r) => r.session_id === sessionId).map(summary).reverse());
}

export function runRoutes(method: string, rest: string[]): Reply {
  const r = runs.find((x) => x.id === decodeURIComponent(rest[0] ?? ''));
  if (!r) return fail(404, 'not_found', 'no such prompt run');
  if (rest[1] === 'cancel' && method === 'POST') {
    if (r.status === 'running') {
      r.status = 'cancelled';
      r.ended_at = Date.now();
      r.error = 'cancelled';
      publish(r, null);
    }
    return ok(r);
  }
  if (rest.length === 1 && method === 'GET') return ok(r);
  return fail(404, 'not_found', `no mock for ${method} /prompt-runs/${rest.join('/')}`);
}
