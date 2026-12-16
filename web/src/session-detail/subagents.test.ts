import { describe, expect, it } from 'vitest';
import type { Message, Part, Session } from '../lib/types';
import { buildTimeline, indexOfSeq } from './model';
import { nestSubagents, spawnsSubagent } from './subagents';

let pid = 0;
const part = (p: Partial<Part> & Pick<Part, 'kind'>): Part => ({ id: ++pid, text: '', bytes: 0, ...p });
const msg = (seq: number, role: Message['role'], ts: number, parts: Part[]): Message => ({ seq, id: `m${seq}`, role, model: '', ts, vault_seq: seq, parts });
const task = (id: string): Part => part({ kind: 'tool_call', tool_name: 'Task', tool_call_id: id, tool_input: '{"description":"look around"}' });

const child = (id: string, startedAt: number, relation = 'subagent', spawnCallId = ''): Session => ({
  id, source: 'claudecode', native_id: id, title: id, cwd: '', git_branch: '', model: '', parent_id: 'p', relation, spawn_call_id: spawnCallId,
  started_at: startedAt, last_at: startedAt + 5000, message_count: 4, user_turns: 1, tool_calls: 1, errors: 0,
  tokens_in: 1, tokens_out: 1, cache_read: 0, cache_write: 0, cost_micros: 0, archived: false, client: '', client_archived: false,
});

// seq 10 prompt @1s, seq 11 two parallel Task calls @10s, seq 12 Bash @100s, seq 13 text @200s, seq 14 Task @300s
const items = buildTimeline([
  msg(10, 'user', 1000, [part({ kind: 'text', text: 'go' })]),
  msg(11, 'assistant', 10_000, [task('t1'), task('t2')]),
  msg(12, 'assistant', 100_000, [part({ kind: 'tool_call', tool_name: 'Bash', tool_call_id: 'b1' })]),
  msg(13, 'assistant', 200_000, [part({ kind: 'text', text: 'done' })]),
  msg(14, 'assistant', 300_000, [task('t3')]),
]);
const shape = (rows: ReturnType<typeof nestSubagents>): string[] => rows.map((r) => (r.type === 'subagent' ? `sub:${r.child.id}${r.attached ? '+' : ''}` : r.type));

describe('spawnsSubagent', () => {
  it.each(['Task', 'Agent', 'task_v2', 'spawn_agent', 'delegate_task', 'mcp__tools__spawn_subagent'])('%s starts a subagent', (n) => expect(spawnsSubagent(n)).toBe(true));
  it.each(['TaskCreate', 'TaskUpdate', 'TaskStop', 'ListAgents', 'SendMessage', 'Bash', ''])('%s does not', (n) => expect(spawnsSubagent(n)).toBe(false));
});

describe('nestSubagents', () => {
  it('returns the same rows when there are no subagents, and leaves resumes and forks out', () => {
    expect(nestSubagents(items, [], true)).toBe(items);
    expect(nestSubagents(items, [child('r', 10_500, 'resume'), child('f', 10_500, 'fork')], true)).toBe(items);
  });

  it('attaches each subagent to its own agent tool call, in order, for parallel calls', () => {
    const rows = nestSubagents(items, [child('b', 10_900), child('a', 10_400)], true);
    expect(shape(rows)).toEqual(['user', 'tool', 'sub:a+', 'tool', 'sub:b+', 'tool', 'text', 'tool']);
  });

  it('uses the recorded tool call when the API names it, even when timing points at another call', () => {
    // `x` started right after t1 and t2 but was really started by t3; `y` has no link and takes the first free call.
    const rows = nestSubagents(items, [child('x', 10_400, 'subagent', 't3'), child('y', 10_900)], true);
    expect(shape(rows)).toEqual(['user', 'tool', 'sub:y+', 'tool', 'tool', 'text', 'tool', 'sub:x+']);
  });

  it('falls back to timing when the recorded call is not in the loaded rows', () => {
    const rows = nestSubagents(items, [child('z', 10_400, 'subagent', 'missing')], true);
    expect(shape(rows)).toEqual(['user', 'tool', 'sub:z+', 'tool', 'tool', 'text', 'tool']);
  });

  it('places a subagent by time when no agent call is near, without stealing a distant one', () => {
    const rows = nestSubagents(items, [child('late', 150_000)], true);
    expect(shape(rows)).toEqual(['user', 'tool', 'tool', 'tool', 'sub:late', 'text', 'tool']);
  });

  it('tolerates a child that starts slightly before its call was recorded, and one before everything', () => {
    expect(shape(nestSubagents(items, [child('skew', 299_000)], true))).toEqual(['user', 'tool', 'tool', 'tool', 'text', 'tool', 'sub:skew+']);
    expect(shape(nestSubagents(items, [child('early', 10)], true))[0]).toBe('sub:early');
  });

  it('pairs calls and children first come, first served when a batch starts slowly', () => {
    // Four parallel calls stamped at 0s whose subagents start 10-42s later, then one more call at 56s.
    const batch = buildTimeline([
      msg(1, 'assistant', 0, [task('a1'), task('a2'), task('a3'), task('a4')]),
      msg(2, 'assistant', 56_000, [task('b1'), part({ kind: 'tool_call', tool_name: 'TaskUpdate', tool_call_id: 'u1' })]),
    ]);
    const rows = nestSubagents(batch, [child('k1', 10_000), child('k2', 17_000), child('k3', 26_000), child('k4', 42_000), child('k5', 62_000), child('k6', 70_000)], true);
    expect(shape(rows)).toEqual(['tool', 'sub:k1+', 'tool', 'sub:k2+', 'tool', 'sub:k3+', 'tool', 'sub:k4+', 'tool', 'sub:k5+', 'tool', 'sub:k6']);
  });

  it('holds back a child whose place has not loaded yet', () => {
    const loaded = items.slice(0, 4);
    expect(shape(nestSubagents(loaded, [child('later', 300_500)], false))).not.toContain('sub:later');
    expect(shape(nestSubagents(loaded, [child('later', 300_500)], true))).toContain('sub:later');
  });

  it('keeps rows ordered by seq and keys unique so deep links and the virtualiser still work', () => {
    const rows = nestSubagents(items, [child('a', 10_400), child('late', 150_000), child('early', 10)], true);
    const seqs = rows.map((r) => r.seq);
    expect(seqs).toEqual([...seqs].sort((x, y) => x - y));
    expect(new Set(rows.map((r) => r.key)).size).toBe(rows.length);
    expect(rows[indexOfSeq(rows, 13)]).toMatchObject({ type: 'text', seq: 13 });
  });

  it('shows cards even when the parent has no rows', () => {
    expect(shape(nestSubagents([], [child('only', 5)], true))).toEqual(['sub:only']);
  });

  it('stays fast for a 20,000-message parent with many subagents', () => {
    const big = buildTimeline(Array.from({ length: 20_000 }, (_, i) => msg(i + 1, 'assistant', i * 1000, [i % 50 === 0 ? task(`t${i}`) : part({ kind: 'text', text: 'x' })])));
    const kids = Array.from({ length: 400 }, (_, i) => child(`k${i}`, i * 50_000 + 300));
    const t0 = performance.now();
    const rows = nestSubagents(big, kids, true);
    expect(rows).toHaveLength(20_400);
    expect(rows.filter((r) => r.type === 'subagent' && r.attached)).toHaveLength(400);
    expect(performance.now() - t0).toBeLessThan(1500);
  });
});
