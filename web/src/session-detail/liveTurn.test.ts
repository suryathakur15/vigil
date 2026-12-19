import { describe, expect, it } from 'vitest';
import type { PromptEvent, PromptRun } from '../lib/types';
import { activity, deniedSummary, mergeRun, modeLabel, promptIndex } from './liveTurn';
import type { TimelineItem } from './model';

const T0 = 1_800_000_000_000;

function run(patch: Partial<PromptRun> = {}): PromptRun {
  return {
    id: 'r1', session_id: 's', prompt: 'check the login flow', permission_mode: 'auto', model: '', effort: '', budget_usd: 0, images: 0,
    status: 'running', started_at: T0, ended_at: 0, error: '', outcome: null, events: [], event_count: 0, dropped_events: 0, approvals: [], ...patch,
  };
}

const user = (seq: number, ts: number, text: string): TimelineItem => ({
  type: 'user', key: `u${seq}`, seq, vaultSeq: seq, ts, turn: seq, text, part: { id: seq, kind: 'text', text, bytes: text.length },
});
const said = (seq: number, ts: number, text: string): TimelineItem => ({
  type: 'text', key: `t${seq}`, seq, vaultSeq: seq, ts, turn: 1, text, model: 'm', role: 'assistant', part: { id: seq, kind: 'text', text, bytes: text.length },
});
const ev = (kind: PromptEvent['kind'], tool = '', text = ''): PromptEvent => ({ seq: 1, at: T0, kind, tool, text, is_error: false });

const shape = (items: TimelineItem[]): string[] => items.map((i) => (i.type === 'user' && i.pending ? 'pending' : i.type === 'run' ? 'run' : i.key));

describe('mergeRun', () => {
  const history = [user(1, T0 - 600_000, 'earlier'), said(2, T0 - 590_000, 'done before')];

  it('shows the prompt at once and the live line at the end until the transcript has it', () => {
    expect(shape(mergeRun(history, run()))).toEqual(['u1', 't2', 'pending', 'run']);
  });

  it('drops the pending prompt once the real one arrives, keeping the live line below the newest message', () => {
    const items = [...history, user(3, T0 + 900, 'check the  login flow '), said(4, T0 + 5_000, 'looking')];
    expect(shape(mergeRun(items, run()))).toEqual(['u1', 't2', 'u3', 't4', 'run']);
    expect(promptIndex(items, run())).toBe(2);
  });

  it('anchors a finished run after its turn, even when work continues later in a terminal', () => {
    const items = [...history, user(3, T0 + 900, 'check the login flow'), said(4, T0 + 60_000, 'all good'), user(5, T0 + 600_000, 'next thing')];
    const done = run({ status: 'succeeded', ended_at: T0 + 61_000 });
    expect(shape(mergeRun(items, done))).toEqual(['u1', 't2', 'u3', 't4', 'run', 'u5']);
  });

  it('does not match an older message with the same words', () => {
    const items = [user(1, T0 - 3_600_000, 'check the login flow')];
    expect(promptIndex(items, run())).toBe(-1);
    expect(shape(mergeRun(items, run()))).toEqual(['u1', 'pending', 'run']);
  });

  it('leaves the timeline alone without a run', () => {
    expect(mergeRun(history, null)).toBe(history);
  });
});

describe('activity', () => {
  it('describes the latest tool call in words, not JSON', () => {
    expect(activity([ev('tool_call', 'Bash', '{"command":"grep -rn token src"}'), ev('tool_result')])).toBe('Running grep -rn token src');
  });
  it('falls back to the tool name when the input was clipped', () => {
    expect(activity([ev('tool_call', 'Read', '{"file_path":"/very/long/pa…')])).toBe('Using Read');
  });
  it('names thinking, writing and the start', () => {
    expect(activity([ev('thinking')])).toBe('Thinking');
    expect(activity([ev('text', '', 'Here is what I found')])).toBe('Writing');
    expect(activity([])).toBe('Starting');
  });
});

describe('deniedSummary and modeLabel', () => {
  it('counts refused tools, most refused first', () => {
    expect(deniedSummary(['Write', 'Bash', 'Bash', 'Bash'])).toBe('Bash ×3, Write');
  });
  it('names modes as the composer does', () => {
    expect(['plan', 'default', 'acceptEdits', 'auto', 'bypassPermissions'].map(modeLabel)).toEqual(['Plan', 'Ask', 'Edit files', 'Auto', 'Full access']);
  });
});
