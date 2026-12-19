/**
 * Flattens API messages into the rows the timeline renders. Tool results are
 * attached to their call by `tool_call_id`, wherever in the session they land.
 */
import type { Message, Part, PromptRun, Session, Usage } from '../lib/types';

type Base = {
  key: string;
  seq: number;
  vaultSeq: number;
  ts: number;
  turn: number;
  /** Token usage of the whole message; set on the message's last row only, so it is shown once. */
  usage?: Usage;
};

/** `pending`: a prompt sent from Vigil that has not reached the transcript yet (see liveTurn.ts). */
export type UserItem = Base & { type: 'user'; text: string; part: Part; pending?: boolean };
export type TextItem = Base & { type: 'text'; text: string; part: Part; model: string; role: Message['role'] };
export type ThinkingItem = Base & { type: 'thinking'; text: string; part: Part };
export type ToolItem = Base & {
  type: 'tool';
  call: Part;
  result: Part | null;
  /** vault_seq of the message that carried the result, for the raw view. */
  resultVaultSeq: number | null;
  durationMs: number | null;
  error: boolean;
};
/** A tool result whose call is not in this session (or not loaded). */
export type OrphanResultItem = Base & { type: 'result'; part: Part; error: boolean };
export type ImageItem = Base & { type: 'image'; part: Part };

/** A subagent session shown inline where it started. Placed by `nestSubagents`. */
export type SubagentItem = Base & {
  type: 'subagent';
  child: Session;
  /** True when it sits under the agent tool call that started it, false when placed by time alone. */
  attached: boolean;
};

/** A prompt run sent from Vigil: a live "working" line while it runs, then a one-line summary of how it ended. */
export type RunItem = Base & { type: 'run'; run: PromptRun };

export type TimelineItem = UserItem | TextItem | ThinkingItem | ToolItem | OrphanResultItem | ImageItem | SubagentItem | RunItem;

type ResultRef = { part: Part; msg: Message };

function indexResults(messages: Message[]): Map<string, ResultRef> {
  const map = new Map<string, ResultRef>();
  for (const msg of messages) {
    for (const part of msg.parts) {
      if (part.kind === 'tool_result' && part.tool_call_id && !map.has(part.tool_call_id)) {
        map.set(part.tool_call_id, { part, msg });
      }
    }
  }
  return map;
}

export function buildTimeline(messages: Message[]): TimelineItem[] {
  const results = indexResults(messages);
  const callIds = new Set<string>();
  for (const m of messages) {
    for (const p of m.parts) if (p.kind === 'tool_call' && p.tool_call_id) callIds.add(p.tool_call_id);
  }

  const out: TimelineItem[] = [];
  let turn = 0;
  for (const m of messages) {
    let countedTurn = false;
    const firstRow = out.length;
    for (const p of m.parts) {
      const base: Base = { key: `${m.seq}:${p.id}`, seq: m.seq, vaultSeq: m.vault_seq, ts: m.ts, turn };
      switch (p.kind) {
        case 'text':
          if (p.text.trim() === '') break;
          if (m.role === 'user') {
            if (!countedTurn) {
              turn += 1;
              countedTurn = true;
            }
            out.push({ ...base, turn, type: 'user', text: p.text, part: p });
          } else {
            out.push({ ...base, type: 'text', text: p.text, part: p, model: m.model, role: m.role });
          }
          break;
        case 'thinking':
          if (p.text.trim() !== '') out.push({ ...base, type: 'thinking', text: p.text, part: p });
          break;
        case 'tool_call': {
          const ref = p.tool_call_id ? results.get(p.tool_call_id) : undefined;
          out.push({
            ...base,
            type: 'tool',
            call: p,
            result: ref?.part ?? null,
            resultVaultSeq: ref?.msg.vault_seq ?? null,
            durationMs: ref && ref.msg.ts >= m.ts ? ref.msg.ts - m.ts : null,
            error: ref?.part.is_error === true || p.is_error === true,
          });
          break;
        }
        case 'tool_result':
          if (!p.tool_call_id || !callIds.has(p.tool_call_id)) {
            out.push({ ...base, type: 'result', part: p, error: p.is_error === true });
          }
          break;
        case 'image':
          out.push({ ...base, type: 'image', part: p });
          break;
      }
    }
    const lastRow = out[out.length - 1];
    if (m.usage && lastRow && out.length > firstRow) out[out.length - 1] = { ...lastRow, usage: m.usage };
  }
  return out;
}

/** Index of the first row at or after message `seq`, or -1 when it is not loaded. */
export function indexOfSeq(items: TimelineItem[], seq: number): number {
  let lo = 0;
  let hi = items.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if ((items[mid]?.seq ?? 0) < seq) lo = mid + 1;
    else hi = mid;
  }
  return lo < items.length ? lo : -1;
}

export function isError(item: TimelineItem): boolean {
  return (item.type === 'tool' || item.type === 'result') && item.error;
}

/** Next index after `from` (or before, when dir is -1) matching `pred`; -1 if none. */
export function findFrom(items: TimelineItem[], from: number, dir: 1 | -1, pred: (i: TimelineItem) => boolean): number {
  for (let i = from + dir; i >= 0 && i < items.length; i += dir) {
    const it = items[i];
    if (it && pred(it)) return i;
  }
  return -1;
}

const USAGE_LINE = 20;

/** Rough row heights so the scrollbar is stable before rows are measured. */
export function estimateHeight(item: TimelineItem): number {
  return baseHeight(item) + (item.usage ? USAGE_LINE : 0);
}

function baseHeight(item: TimelineItem): number {
  switch (item.type) {
    case 'user':
      return 96 + Math.min(240, Math.ceil(item.text.length / 90) * 22);
    case 'text':
      // System text renders collapsed.
      return item.role === 'system' ? 42 : 40 + Math.min(600, Math.ceil(item.text.length / 90) * 23);
    case 'image':
      return 44;
    case 'subagent':
      return 56;
    case 'run':
      return 52;
    default:
      return 42;
  }
}
