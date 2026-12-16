/**
 * Places subagent sessions inside their parent's timeline.
 *
 * When the API names the tool call that started a child (`spawn_call_id`),
 * the card goes under that call. Otherwise the link is made by time. Spawn calls (Task, Agent, ...) and children
 * are paired first come, first served: a child goes under the earliest spawn
 * call not yet taken that was made shortly before it started. A child with no
 * such call goes at the point in the timeline where it started.
 */
import { displayToolName } from '../lib/toolSummary';
import type { Session } from '../lib/types';
import type { SubagentItem, TimelineItem } from './model';

/**
 * How long after a spawn call its subagent may start. The call is stamped when
 * the assistant message began; the subagent starts once the model has finished
 * writing the prompt, which for several parallel calls takes over a minute.
 */
export const ATTACH_BEFORE_MS = 120_000;
/** Allowance for clock skew between the two transcripts. */
export const ATTACH_AFTER_MS = 2_000;

/**
 * True for tools that start a subagent: `Task`, `Agent`, `task_v2`,
 * `spawn_agent`, `delegate_task`. Deliberately narrower than the "agent"
 * display category, which also covers TaskCreate, TaskUpdate, TaskStop and
 * ListAgents: those manage work, they do not start a session.
 */
export function spawnsSubagent(toolName: string): boolean {
  const name = displayToolName(toolName).name.toLowerCase();
  return /^(task|agent)(_v\d+)?$/.test(name) || /spawn|delegate|subagent/.test(name);
}

export function isSubagent(s: Pick<Session, 'relation'>): boolean {
  return s.relation === 'subagent';
}

/** Index of the last row at or before `ts`, or -1 when every row is later. */
function lastRowAtOrBefore(items: TimelineItem[], ts: number): number {
  let lo = 0;
  let hi = items.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if ((items[mid]?.ts ?? 0) <= ts) lo = mid + 1;
    else hi = mid;
  }
  return lo - 1;
}

/**
 * Returns `items` with one `subagent` row per subagent child.
 *
 * `complete` is false while the parent's history is still loading: a child
 * that started after the last loaded row is then left out until its place
 * has loaded, so cards do not jump around.
 */
export function nestSubagents(items: TimelineItem[], children: Session[], complete: boolean): TimelineItem[] {
  const subs = children.filter(isSubagent).sort((a, b) => a.started_at - b.started_at || a.id.localeCompare(b.id));
  if (subs.length === 0) return items;

  const agentCalls: number[] = [];
  items.forEach((it, i) => {
    if (it.type === 'tool' && spawnsSubagent(it.call.tool_name ?? '')) agentCalls.push(i);
  });
  const claimed = new Set<number>();
  /** Cards to insert after row `index`; -1 is the top of the timeline. */
  const after = new Map<number, SubagentItem[]>();
  const lastTs = items[items.length - 1]?.ts ?? 0;

  // Exact links first: some tools record which call started the child.
  const byCallId = new Map<string, number>();
  items.forEach((it, i) => {
    if (it.type === 'tool' && it.call.tool_call_id) byCallId.set(it.call.tool_call_id, i);
  });
  const exact = new Map<string, number>();
  for (const child of subs) {
    const i = child.spawn_call_id ? byCallId.get(child.spawn_call_id) : undefined;
    if (i !== undefined) {
      exact.set(child.id, i);
      claimed.add(i);
    }
  }

  for (const child of subs) {
    // Otherwise by time. Children are in start order and calls in timeline order, so the first free call in the
    // window is this child's.
    const best =
      exact.get(child.id) ??
      agentCalls.find((i) => {
        const gap = child.started_at - (items[i]?.ts ?? 0);
        return !claimed.has(i) && gap >= -ATTACH_AFTER_MS && gap <= ATTACH_BEFORE_MS;
      }) ??
      -1;
    const attached = best >= 0;
    if (attached) claimed.add(best);
    else if (!complete && child.started_at > lastTs) continue;
    const at = attached ? best : lastRowAtOrBefore(items, child.started_at);
    // Rows stay ordered by `seq` (deep links search on it), so a card borrows its neighbour's.
    const anchor = items[at] ?? items[0];
    const card: SubagentItem = {
      type: 'subagent',
      key: `sub:${child.id}`,
      seq: anchor?.seq ?? 0,
      vaultSeq: anchor?.vaultSeq ?? 0,
      ts: child.started_at,
      turn: anchor?.turn ?? 0,
      child,
      attached,
    };
    after.set(at, [...(after.get(at) ?? []), card]);
  }

  const out: TimelineItem[] = [...(after.get(-1) ?? [])];
  items.forEach((it, i) => {
    out.push(it);
    const cards = after.get(i);
    if (cards) out.push(...cards);
  });
  return out;
}
