import { dayHeading, dayKey, projectName } from '../lib/format';
import type { GroupBy } from '../lib/prefs';
import type { Session } from '../lib/types';

export type Row =
  | { type: 'group'; key: string; label: string; count: number }
  | { type: 'session'; key: string; session: Session; index: number };

/**
 * Interleave group headers with sessions. The input is already ordered by
 * last activity; grouping by project keeps that order inside each project and
 * orders projects by their most recent session.
 */
export function buildRows(sessions: Session[], groupBy: GroupBy, now: number = Date.now()): Row[] {
  const asRow = (session: Session, index: number): Row => ({ type: 'session', key: session.id, session, index });
  if (groupBy === 'none') return sessions.map(asRow);

  const groups = new Map<string, { label: string; items: Session[] }>();
  for (const x of sessions) {
    const key = groupBy === 'day' ? dayKey(x.last_at) : x.cwd;
    const label = groupBy === 'day' ? dayHeading(x.last_at, now) : projectName(x.cwd);
    const g = groups.get(key);
    if (g) g.items.push(x);
    else groups.set(key, { label, items: [x] });
  }

  const out: Row[] = [];
  let index = 0;
  for (const [key, g] of groups) {
    out.push({ type: 'group', key: `group:${key}`, label: g.label, count: g.items.length });
    for (const x of g.items) out.push(asRow(x, index++));
  }
  return out;
}

/** Sessions in the order they are displayed (matches `index` on session rows). */
export function displayOrder(rows: Row[]): Session[] {
  const out: Session[] = [];
  for (const r of rows) if (r.type === 'session') out.push(r.session);
  return out;
}
