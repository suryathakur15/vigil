import { describe, expect, it } from 'vitest';
import type { Message, Part } from '../lib/types';
import { buildTimeline, estimateHeight, findFrom, indexOfSeq, isError } from './model';

let pid = 0;
const part = (p: Partial<Part> & Pick<Part, 'kind'>): Part => ({ id: ++pid, text: '', bytes: 0, ...p });
const msg = (seq: number, role: Message['role'], parts: Part[], ts = seq * 1000): Message => ({
  seq, id: `m${seq}`, role, model: role === 'assistant' ? 'model-x' : '', ts, vault_seq: 1000 + seq, parts,
});

const messages: Message[] = [
  msg(1, 'user', [part({ kind: 'text', text: 'fix it' })]),
  msg(2, 'assistant', [
    part({ kind: 'thinking', text: 'hmm' }),
    part({ kind: 'text', text: '   ' }),
    part({ kind: 'tool_call', tool_name: 'Bash', tool_call_id: 'c1', tool_input: '{"command":"ls"}' }),
    part({ kind: 'tool_call', tool_name: 'Read', tool_call_id: 'c2', tool_input: '{"file_path":"/x"}' }),
  ]),
  msg(3, 'tool', [
    part({ kind: 'tool_result', tool_call_id: 'c2', text: 'nope', is_error: true }),
    part({ kind: 'tool_result', tool_call_id: 'c1', text: 'a b' }),
    part({ kind: 'tool_result', tool_call_id: 'ghost', text: 'orphan' }),
  ], 9000),
  msg(4, 'assistant', [part({ kind: 'text', text: 'done' }), part({ kind: 'tool_call', tool_name: 'Edit', tool_call_id: 'c3' })]),
  msg(5, 'user', [part({ kind: 'text', text: 'thanks' }), part({ kind: 'image' })]),
];

describe('buildTimeline', () => {
  const items = buildTimeline(messages);

  it('emits rows in order and skips blank text and matched results', () => {
    expect(items.map((i) => i.type)).toEqual(['user', 'thinking', 'tool', 'tool', 'result', 'text', 'tool', 'user', 'image']);
  });

  it('links each result to its call by tool_call_id, regardless of order', () => {
    const [bash, read, , edit] = items.filter((i) => i.type === 'tool' || i.type === 'result');
    expect(bash).toMatchObject({ type: 'tool', error: false, durationMs: 7000, resultVaultSeq: 1003 });
    expect(bash?.type === 'tool' && bash.result?.text).toBe('a b');
    expect(read).toMatchObject({ type: 'tool', error: true });
    expect(edit).toMatchObject({ type: 'tool', result: null, durationMs: null, error: false });
  });

  it('keeps unmatched results as their own row', () => {
    const orphan = items.find((i) => i.type === 'result');
    expect(orphan).toMatchObject({ seq: 3, error: false });
  });

  it('numbers turns by user prompt', () => {
    expect(items.filter((i) => i.type === 'user').map((i) => i.turn)).toEqual([1, 2]);
    expect(items.find((i) => i.type === 'thinking')?.turn).toBe(1);
  });

  it('gives every row a unique key', () => {
    expect(new Set(items.map((i) => i.key)).size).toBe(items.length);
  });

  it('handles an empty session', () => expect(buildTimeline([])).toEqual([]));

  it('puts message usage on the last row of that message only', () => {
    const usage = { in: 100, out: 20, cache_read: 0, cache_write: 0, cost_micros: 5 };
    const rows = buildTimeline([
      { ...msg(1, 'assistant', [part({ kind: 'thinking', text: 'hmm' }), part({ kind: 'text', text: 'ok' })]), usage },
      { ...msg(2, 'assistant', [part({ kind: 'text', text: '  ' })]), usage },
      msg(3, 'assistant', [part({ kind: 'text', text: 'no usage reported' })]),
    ]);
    expect(rows.map((r) => r.usage)).toEqual([undefined, usage, undefined]);
    expect(estimateHeight(rows[1]!)).toBeGreaterThan(estimateHeight({ ...rows[1]!, usage: undefined }));
  });
});

describe('navigation helpers', () => {
  const items = buildTimeline(messages);
  it('indexOfSeq finds the first row of a message', () => {
    expect(indexOfSeq(items, 1)).toBe(0);
    expect(indexOfSeq(items, 4)).toBe(5);
    expect(indexOfSeq(items, 99)).toBe(-1);
  });
  it('findFrom walks in both directions', () => {
    expect(findFrom(items, 0, 1, (i) => i.type === 'user')).toBe(7);
    expect(findFrom(items, 7, -1, (i) => i.type === 'user')).toBe(0);
    expect(findFrom(items, -1, 1, isError)).toBe(3);
    expect(findFrom(items, 3, 1, isError)).toBe(-1);
  });
});
