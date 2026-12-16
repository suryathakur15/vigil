import { describe, expect, it } from 'vitest';
import { liveSessions } from './live';
import type { Session } from './types';

const NOW = 1_800_000_000_000;
const base: Session = {
  id: '', source: 'claudecode', native_id: '', title: '', cwd: '/w', git_branch: '', model: '', parent_id: '', relation: '',
  spawn_call_id: '', started_at: NOW - 3_600_000, last_at: NOW, message_count: 1, user_turns: 1, tool_calls: 0, errors: 0,
  tokens_in: 0, tokens_out: 0, cache_read: 0, cache_write: 0, cost_micros: 0, archived: false, client: '', client_archived: false,
};
const s = (id: string, agoMs: number, patch: Partial<Session> = {}): Session => ({ ...base, id, last_at: NOW - agoMs, ...patch });

describe('liveSessions', () => {
  it('lists top-level live sessions only, newest first', () => {
    const got = liveSessions([s('a', 50_000), s('b', 1_000), s('old', 3_600_000), s('a/agent-1', 500, { relation: 'subagent', parent_id: 'a' })], NOW);
    expect(got.map((x) => x.id)).toEqual(['a', 'b']);
  });

  it('counts a quiet parent as live while its subagent works, and never lists the subagent', () => {
    const got = liveSessions([s('p', 3_600_000), s('p/agent-1', 2_000, { relation: 'subagent', parent_id: 'p' })], NOW);
    expect(got.map((x) => x.id)).toEqual(['p']);
  });

  it('drops a live subagent whose parent is not in the page', () => {
    expect(liveSessions([s('x/agent-1', 1_000, { relation: 'subagent', parent_id: 'x' })], NOW)).toEqual([]);
  });
});
