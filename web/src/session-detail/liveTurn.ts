/**
 * Merges a prompt run sent from Vigil into the timeline, so it reads like a prompt typed in the terminal.
 *
 * The run resumes the same Claude Code session, so everything it does (the prompt, tool calls, the answer) is written
 * to the session's transcript and arrives through the normal archive path, fully rendered. The run adds only what the
 * transcript cannot show yet:
 *
 * - the prompt, at once, until the transcript has it (a `pending` user row);
 * - one live row at the end while the agent works: what it is doing now, elapsed time, and Stop;
 * - afterwards, a one-line summary anchored to that turn: status, time, cost, and any refused tool calls.
 */
import { oneLine, summarizeToolCall } from '../lib/toolSummary';
import type { PromptEvent, PromptRun } from '../lib/types';
import type { RunItem, TimelineItem, UserItem } from './model';

/** How far before the run's start a transcript message may be stamped and still count as its prompt (clock skew). */
const PROMPT_SLACK_MS = 2 * 60_000;
/** Messages written this long after the run ended still belong to its turn (the archive may stamp them late). */
const END_SLACK_MS = 3_000;

const norm = (text: string): string => text.replace(/\s+/g, ' ').trim();

/** Index of the run's prompt in the transcript, or -1 while it has not arrived. Searches from the end. */
export function promptIndex(items: readonly TimelineItem[], run: PromptRun): number {
  const want = norm(run.prompt);
  for (let i = items.length - 1; i >= 0; i--) {
    const it = items[i];
    if (!it) continue;
    if (it.ts < run.started_at - PROMPT_SLACK_MS) return -1;
    if (it.type === 'user' && !it.pending && norm(it.text) === want) return i;
  }
  return -1;
}

/**
 * The timeline with the run merged in. A running turn sits at the very end, below anything the agent has written so
 * far. A finished one is anchored after the last message of its turn, so it stays put if work continues elsewhere.
 */
export function mergeRun(items: TimelineItem[], run: PromptRun | null): TimelineItem[] {
  if (!run) return items;
  const landed = promptIndex(items, run);
  const running = run.status === 'running';

  // Where the run's rows go: the end while running; after its turn's last message once finished.
  let at = items.length;
  if (!running && run.ended_at > 0) {
    const cutoff = run.ended_at + END_SLACK_MS;
    while (at > 0 && (items[at - 1]?.ts ?? 0) > cutoff && at - 1 > landed) at--;
  }
  const anchor = items[at - 1];
  const seq = anchor?.seq ?? 0;
  const turn = anchor?.turn ?? 0;

  const extra: TimelineItem[] = [];
  if (landed < 0) {
    const pending: UserItem = {
      type: 'user',
      key: `pending:${run.id}`,
      seq,
      vaultSeq: 0,
      ts: run.started_at,
      turn: turn + 1,
      text: run.prompt,
      part: { id: 0, kind: 'text', text: run.prompt, bytes: run.prompt.length },
      pending: true,
    };
    extra.push(pending);
  }
  const row: RunItem = { type: 'run', key: `run:${run.id}`, seq, vaultSeq: 0, ts: running ? run.started_at : run.ended_at, turn, run };
  extra.push(row);
  return [...items.slice(0, at), ...extra, ...items.slice(at)];
}

const capital = (s: string): string => (s ? s.charAt(0).toUpperCase() + s.slice(1) : s);

/** What the agent is doing right now, in a few words, from the latest step of the run. */
export function activity(events: readonly PromptEvent[]): string {
  for (let i = events.length - 1; i >= 0; i--) {
    const e = events[i];
    if (!e) continue;
    switch (e.kind) {
      case 'tool_call': {
        const sum = summarizeToolCall(e.tool, e.text);
        // A clipped input is not JSON any more; then only the tool's name is shown, never raw JSON.
        return sum.input && sum.summary ? `${capital(sum.verb)} ${oneLine(sum.summary, 90)}` : `Using ${e.tool || 'a tool'}`;
      }
      case 'tool_result':
        continue; // the call before it says more
      case 'text':
        return 'Writing';
      case 'thinking':
        return 'Thinking';
      case 'result':
      case 'error':
        return 'Finishing';
      case 'status':
        return 'Starting';
    }
  }
  return 'Starting';
}

/** "Bash ×3, Write": which tools were refused, most refused first. */
export function deniedSummary(tools: readonly string[]): string {
  const counts = new Map<string, number>();
  for (const t of tools) counts.set(t || 'a tool', (counts.get(t || 'a tool') ?? 0) + 1);
  return [...counts.entries()]
    .sort((a, b) => b[1] - a[1])
    .map(([t, n]) => (n > 1 ? `${t} ×${n}` : t))
    .join(', ');
}

/** The mode a run used, as the composer names it. */
export function modeLabel(mode: string): string {
  switch (mode) {
    case 'plan':
      return 'Plan';
    case 'acceptEdits':
      return 'Edit files';
    case 'auto':
      return 'Auto';
    case 'bypassPermissions':
      return 'Full access';
    default:
      return 'Ask';
  }
}

const HIDDEN_KEY = 'vigil.hiddenRuns';
const HIDDEN_MAX = 200;

/** Finished runs whose summary line the user hid. Kept in this browser; the turns stay in the transcript. */
export function hiddenRuns(): Set<string> {
  try {
    const v: unknown = JSON.parse(localStorage.getItem(HIDDEN_KEY) ?? '[]');
    return new Set(Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []);
  } catch {
    return new Set();
  }
}

export function saveHiddenRuns(ids: ReadonlySet<string>): void {
  try {
    localStorage.setItem(HIDDEN_KEY, JSON.stringify([...ids].slice(-HIDDEN_MAX)));
  } catch {
    // Storage full or blocked: hiding still works until the page reloads.
  }
}
