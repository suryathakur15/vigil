import { describe, expect, it } from 'vitest';
import type { Session } from '../lib/types';
import { buildRows, displayOrder } from './rows';

const now = new Date(2026, 11, 12, 12).getTime();
const base: Session = {
  id: '', source: 'codex', native_id: '', title: '', cwd: '/p/a', git_branch: '', model: '', parent_id: '', relation: '', spawn_call_id: '',
  started_at: 0, last_at: 0, message_count: 0, user_turns: 0, tool_calls: 0, errors: 0, tokens_in: 0, tokens_out: 0,
  cache_read: 0, cache_write: 0, cost_micros: 0, archived: false, client: '', client_archived: false,
};
const sessions: Session[] = [
  { ...base, id: '1', cwd: '/p/a', last_at: now - 1000 },
  { ...base, id: '2', cwd: '/p/b', last_at: now - 2000 },
  { ...base, id: '3', cwd: '/p/a', last_at: now - 86_400_000 },
];

describe('buildRows', () => {
  it('groups by day with headings and counts', () => {
    const rows = buildRows(sessions, 'day', now);
    expect(rows.map((r) => (r.type === 'group' ? `${r.label}(${r.count})` : r.session.id))).toEqual(['Today(2)', '1', '2', 'Yesterday(1)', '3']);
  });
  it('groups by project and keeps display indexes contiguous', () => {
    const rows = buildRows(sessions, 'project', now);
    expect(rows.map((r) => (r.type === 'group' ? r.label : `${r.session.id}@${r.index}`))).toEqual(['a', '1@0', '3@1', 'b', '2@2']);
    expect(displayOrder(rows).map((x) => x.id)).toEqual(['1', '3', '2']);
  });
  it('returns a flat list without grouping', () => {
    expect(buildRows(sessions, 'none', now).every((r) => r.type === 'session')).toBe(true);
    expect(buildRows([], 'day', now)).toEqual([]);
  });
});
