import type { PromptEvent, PromptRun, PromptRunStatus } from '../lib/types';

/** Longest prompt the daemon accepts, in bytes. */
export const MAX_PROMPT_BYTES = 32 * 1024;

/** Events shown in the run card; the full list opens in the inspector, so the page never scrolls inside itself. */
export const FEED_TAIL = 5;

export function promptBytes(text: string): number {
  return new TextEncoder().encode(text.trim()).length;
}

/** Why a prompt cannot be sent, or null when it can. */
export function promptProblem(text: string): string | null {
  if (text.trim() === '') return 'Write a prompt first.';
  if (promptBytes(text) > MAX_PROMPT_BYTES) return 'The prompt is longer than 32 KB.';
  return null;
}

export function isRunning(run: PromptRun | null): boolean {
  return run?.status === 'running';
}

/**
 * Folds one live update into the run on screen. Updates for an older run are ignored, a newer run replaces the
 * one shown, and events are appended once each, in order, however often an update is delivered.
 */
export function mergeRunUpdate(current: PromptRun | null, run: PromptRun, event: PromptEvent | null): PromptRun {
  const base = current && current.id === run.id ? current : null;
  if (current && !base && run.started_at < current.started_at) return current;
  const events = base ? base.events : [];
  const last = events.at(-1)?.seq ?? 0;
  const next = event && event.seq > last ? [...events, event] : events;
  return { ...run, events: next };
}

/** The newest run of a session, from the list the daemon remembers. */
export function latestRun(runs: PromptRun[]): PromptRun | null {
  return runs.reduce<PromptRun | null>((best, r) => (best === null || r.started_at > best.started_at ? r : best), null);
}

/**
 * The tail of the feed: consecutive "thinking" steps collapse into one, and a thinking step is only kept when it is
 * the latest thing that happened (once the agent says something, that it thought first is noise).
 */
export function feedTail(events: PromptEvent[], n = FEED_TAIL): PromptEvent[] {
  const out: PromptEvent[] = [];
  for (const e of events) {
    const prev = out[out.length - 1];
    if (prev?.kind === 'thinking') out.pop();
    out.push(e);
  }
  return out.slice(-n);
}

const STATUS_LABEL: Record<PromptRunStatus, string> = {
  running: 'Running',
  succeeded: 'Done',
  failed: 'Failed',
  cancelled: 'Cancelled',
  timed_out: 'Timed out',
};

export function statusLabel(status: PromptRunStatus): string {
  return STATUS_LABEL[status];
}

export function statusTone(status: PromptRunStatus): 'accent' | 'ok' | 'err' | 'neutral' {
  if (status === 'running') return 'accent';
  if (status === 'succeeded') return 'ok';
  if (status === 'cancelled') return 'neutral';
  return 'err';
}

export function eventLabel(e: PromptEvent): string {
  switch (e.kind) {
    case 'thinking':
      return 'Thinking…';
    case 'tool_call':
      return e.tool || 'Tool call';
    case 'tool_result':
      return e.is_error ? 'Tool error' : 'Tool result';
    case 'result':
      return 'Answer';
    case 'error':
      return 'Error';
    case 'status':
      return 'Status';
    case 'text':
      return 'Assistant';
  }
}

export const EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max'] as const;

const ALIASES: ReadonlyArray<{ value: string; label: string }> = [
  { value: 'fable', label: 'Fable (latest)' },
  { value: 'opus', label: 'Opus (latest)' },
  { value: 'sonnet', label: 'Sonnet (latest)' },
  { value: 'haiku', label: 'Haiku (latest)' },
];

/** Same rule as the daemon: aliases, or a full Claude model name. */
const FULL_MODEL = /^claude-[a-z0-9][a-z0-9.-]{0,63}(\[1m\])?$/;

/** Model choices: the latest of each family, then every Claude model seen in history, newest names first. */
export function modelOptions(seen: readonly string[]): Array<{ value: string; label: string }> {
  const full = [...new Set(seen.filter((m) => FULL_MODEL.test(m)))].sort().reverse();
  return [...ALIASES, ...full.map((m) => ({ value: m, label: m }))];
}

/** A spending cap typed by the user: '' means none; otherwise dollars between 0.01 and 1000. */
export function parseBudget(text: string): number | null {
  const t = text.trim().replace(/^\$/, '');
  if (t === '') return 0;
  const n = Number(t);
  return Number.isFinite(n) && n >= 0.01 && n <= 1000 ? Math.round(n * 100) / 100 : null;
}

/** One-line summary of the run options for the options button: only what differs from the session's own setup. */
export function optionsSummary(model: string, effort: string, budget: number | null): string {
  const parts: string[] = [];
  const alias = ALIASES.find((a) => a.value === model);
  if (model) parts.push(alias ? alias.label.replace(' (latest)', '') : model.replace(/^claude-/, ''));
  if (effort) parts.push(`${effort} effort`);
  if (budget) parts.push(`$${budget.toFixed(2)} cap`);
  return parts.length > 0 ? parts.join(' · ') : 'Session defaults';
}

/** Enter sends; Shift+Enter is a new line; nothing is sent while an input method is composing text. */
export function isSendKey(e: { key: string; shiftKey: boolean; isComposing: boolean }): boolean {
  return e.key === 'Enter' && !e.shiftKey && !e.isComposing;
}
