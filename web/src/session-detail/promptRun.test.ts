import { describe, expect, it } from 'vitest';
import type { PromptEvent, PromptRun } from '../lib/types';
import { feedTail, latestRun, mergeRunUpdate, promptProblem } from './promptRun';

const ev = (seq: number, kind: PromptEvent['kind'] = 'text', text = `e${seq}`): PromptEvent => ({ seq, at: seq, kind, text, tool: '', is_error: false });

const run = (id: string, started_at: number, over: Partial<PromptRun> = {}): PromptRun => ({
  id,
  session_id: 's',
  prompt: 'p',
  permission_mode: 'default',
  model: '',
  effort: '',
  budget_usd: 0,
  images: 0,
  status: 'running',
  started_at,
  ended_at: 0,
  error: '',
  outcome: null,
  events: [],
  event_count: 0,
  dropped_events: 0,
  ...over,
});

describe('mergeRunUpdate', () => {
  it('appends each event once and in order', () => {
    let r = mergeRunUpdate(null, run('a', 1), null);
    r = mergeRunUpdate(r, run('a', 1), ev(1));
    r = mergeRunUpdate(r, run('a', 1), ev(2));
    r = mergeRunUpdate(r, run('a', 1), ev(2)); // delivered twice
    r = mergeRunUpdate(r, run('a', 1), ev(1)); // late duplicate
    expect(r.events.map((e) => e.seq)).toEqual([1, 2]);
  });

  it('takes status and outcome from the update', () => {
    const r = mergeRunUpdate(run('a', 1, { events: [ev(1)] }), run('a', 1, { status: 'succeeded', ended_at: 9 }), null);
    expect(r.status).toBe('succeeded');
    expect(r.events).toHaveLength(1);
  });

  it('replaces the run with a newer one and ignores updates of an older one', () => {
    const shown = run('b', 5, { events: [ev(1)] });
    expect(mergeRunUpdate(shown, run('a', 1), ev(7))).toBe(shown);
    const newer = mergeRunUpdate(shown, run('c', 9), ev(1));
    expect(newer.id).toBe('c');
    expect(newer.events.map((e) => e.seq)).toEqual([1]);
  });
});

describe('feedTail', () => {
  it('collapses thinking and keeps it only when it is the latest step', () => {
    const tail = feedTail([ev(1, 'thinking'), ev(2, 'thinking'), ev(3), ev(4, 'thinking')]);
    expect(tail.map((e) => e.seq)).toEqual([3, 4]);
  });

  it('keeps only the last n', () => {
    expect(feedTail([1, 2, 3, 4, 5, 6, 7].map((n) => ev(n)), 3).map((e) => e.seq)).toEqual([5, 6, 7]);
  });
});

describe('prompt helpers', () => {
  it('finds the latest run', () => {
    expect(latestRun([run('a', 1), run('b', 3), run('c', 2)])?.id).toBe('b');
    expect(latestRun([])).toBeNull();
  });

  it('validates prompts', () => {
    expect(promptProblem('  ')).not.toBeNull();
    expect(promptProblem('x'.repeat(32 * 1024 + 1))).not.toBeNull();
    expect(promptProblem('continue')).toBeNull();
  });
});

describe('composer options', () => {
  it('offers aliases first, then Claude models seen in history, without other vendors or duplicates', async () => {
    const { modelOptions } = await import('./promptRun');
    const opts = modelOptions(['claude-sonnet-5-5', 'gpt-5', 'claude-opus-5-5', 'claude-sonnet-5-5', '<synthetic>']);
    expect(opts.map((o) => o.value)).toEqual(['fable', 'opus', 'sonnet', 'haiku', 'claude-sonnet-5-5', 'claude-opus-5-5']);
  });

  it('parses a spending cap', async () => {
    const { parseBudget } = await import('./promptRun');
    expect(parseBudget('')).toBe(0);
    expect(parseBudget('$2.5')).toBe(2.5);
    expect(parseBudget('0')).toBeNull();
    expect(parseBudget('abc')).toBeNull();
    expect(parseBudget('5000')).toBeNull();
  });
});

describe('composer keys and summary', () => {
  it('summarises only what differs from the session', async () => {
    const { optionsSummary } = await import('./promptRun');
    expect(optionsSummary('', '', 0)).toBe('Session defaults');
    expect(optionsSummary('haiku', 'high', 2.5)).toBe('Haiku · high effort · $2.50 cap');
    expect(optionsSummary('claude-opus-5-5', '', null)).toBe('opus-5-5');
  });

  it('sends on Enter, not on Shift+Enter or while composing', async () => {
    const { isSendKey } = await import('./promptRun');
    expect(isSendKey({ key: 'Enter', shiftKey: false, isComposing: false })).toBe(true);
    expect(isSendKey({ key: 'Enter', shiftKey: true, isComposing: false })).toBe(false);
    expect(isSendKey({ key: 'Enter', shiftKey: false, isComposing: true })).toBe(false);
    expect(isSendKey({ key: 'a', shiftKey: false, isComposing: false })).toBe(false);
  });
});
