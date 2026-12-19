/**
 * Deterministic transcript generator. The sequence is prefix-stable: asking
 * for more messages later (a live session grew) never changes earlier ones.
 */
import type { Message, Part, Session, Usage } from '../lib/types';
import * as c from './content';
import { costMicros } from './prices';
import { createRng, hashString, type Rng } from './rng';

type ToolSpec = { name: string; input: Record<string, unknown>; output: string; error: boolean; clipped?: boolean };

const CODEX_NAMES: Record<string, string> = { Bash: 'shell', Read: 'read_file', Edit: 'apply_patch' };

function toolSpec(rng: Rng, source: string): ToolSpec {
  const file = rng.pick(c.FILES);
  const kind = rng.weighted([
    ['Bash', 27], ['Read', 24], ['Edit', 18], ['Grep', 11], ['Write', 5], ['Glob', 4], ['TodoWrite', 4], ['Task', 3],
  ] as const);
  const name = source === 'codex' ? (CODEX_NAMES[kind] ?? kind) : kind;
  switch (kind) {
    case 'Bash': {
      const command = rng.pick(c.COMMANDS);
      const roll = rng.next();
      if (roll < 0.1) return { name, input: { command, description: 'Run the checks' }, output: c.TEST_FAIL, error: true };
      if (roll < 0.2) {
        const lines = rng.int(180, 420);
        return { name, input: { command }, output: c.longOutput(lines), error: false, clipped: lines > 400 };
      }
      return { name, input: { command, description: 'Run the checks' }, output: c.TEST_OK, error: false };
    }
    case 'Read':
      return rng.chance(0.04)
        ? { name, input: { file_path: `/Users/dev/code/${file}` }, output: 'File does not exist.', error: true }
        : { name, input: { file_path: `/Users/dev/code/${file}` }, output: c.FILE_BODY, error: false };
    case 'Edit':
      return {
        name,
        input: { file_path: '/Users/dev/code/src/queue/retry.ts', old_string: c.EDIT_OLD, new_string: c.EDIT_NEW },
        output: rng.chance(0.06) ? 'String to replace not found in file.' : 'The file has been updated.',
        error: false,
      };
    case 'Write':
      return {
        name,
        input: { file_path: `/Users/dev/code/${file}`, content: c.FILE_BODY.split('\n').slice(0, 9).join('\n') },
        output: 'File created successfully.',
        error: false,
      };
    case 'Grep':
      return { name, input: { pattern: 'withRetry\\(', path: 'src', output_mode: 'content' }, output: c.GREP_OUT, error: false };
    case 'Glob':
      return { name, input: { pattern: 'src/**/*.test.ts' }, output: c.FILES.filter((f) => f.includes('test')).join('\n'), error: false };
    case 'TodoWrite':
      return { name, input: { todos: c.TODOS }, output: 'Todos have been updated.', error: false };
    default:
      return {
        name,
        input: { description: 'Find every caller of withRetry', subagent_type: 'explore', prompt: 'List call sites and their options.' },
        output: 'Found 4 call sites across 3 files. None pass maxDelayMs.',
        error: false,
      };
  }
}

type Gen = { rng: Rng; messages: Message[]; partId: number; ts: number; vaultBase: number; callNo: number; sid: string; caches: boolean };

/**
 * Token usage for an assistant message. Derived from a hash, not the shared
 * generator, so adding it did not change any existing transcript. Every ninth
 * assistant message has none, like tools that report usage per turn.
 */
function usageFor(g: Gen, n: number, model: string): Usage | undefined {
  if (n % 9 === 4) return undefined;
  const h = hashString(`${g.sid}#${n}`);
  const counts = {
    in: 180 + (h % 2400),
    out: 40 + ((h >>> 8) % 900),
    cache_read: g.caches ? 6000 + ((h >>> 4) % 18_000) : 0,
    cache_write: g.caches && n % 7 === 0 ? 1200 + ((h >>> 12) % 4000) : 0,
  };
  return { ...counts, cost_micros: costMicros(model, counts) };
}

function push(g: Gen, role: Message['role'], model: string, parts: Array<Omit<Part, 'id' | 'bytes'>>): void {
  const n = g.messages.length + 1;
  // Global ordering key, not a per-session counter.
  const seq = g.vaultBase + n;
  g.ts += g.rng.int(900, 22_000);
  const usage = role === 'assistant' ? usageFor(g, n, model) : undefined;
  g.messages.push({
    ...(usage ? { usage } : {}),
    seq,
    id: `msg_${n.toString(36).padStart(5, '0')}`,
    role,
    model: role === 'assistant' ? model : '',
    ts: g.ts,
    vault_seq: seq,
    parts: parts.map((p) => {
      g.partId += 1;
      const bytes = p.clipped ? p.text.length * 6 : p.text.length;
      return { ...p, id: g.partId, bytes };
    }),
  });
}

function step(g: Gen, s: Session): void {
  const { rng } = g;
  const parts: Array<Omit<Part, 'id' | 'bytes'>> = [];
  if (rng.chance(0.45)) parts.push({ kind: 'thinking', text: rng.pick(c.THINKING) });
  if (rng.chance(0.3)) parts.push({ kind: 'text', text: 'Let me check that.' });
  const specs = Array.from({ length: rng.chance(0.2) ? 2 : 1 }, () => toolSpec(rng, s.source));
  const ids = specs.map(() => {
    g.callNo += 1;
    return `call_${g.callNo.toString(36).padStart(4, '0')}`;
  });
  specs.forEach((spec, i) => {
    parts.push({ kind: 'tool_call', text: '', tool_name: spec.name, tool_call_id: ids[i], tool_input: JSON.stringify(spec.input) });
  });
  push(g, 'assistant', s.model, parts);
  push(
    g,
    'tool',
    s.model,
    specs.map((spec, i) => ({
      kind: 'tool_result' as const,
      text: spec.output,
      tool_name: spec.name,
      tool_call_id: ids[i],
      ...(spec.error ? { is_error: true } : {}),
      ...(spec.clipped ? { clipped: true } : {}),
    })),
  );
}

function generate(s: Session, count: number, vaultBase: number): Message[] {
  const rng = createRng(hashString(s.id));
  const g: Gen = { rng, messages: [], partId: 0, ts: s.started_at, vaultBase, callNo: 0, sid: s.id, caches: s.cache_read > 0 };
  while (g.messages.length < count) {
    push(g, 'user', s.model, [{ kind: 'text', text: rng.pick(c.USER_PROMPTS) }]);
    const steps = rng.int(1, 7);
    for (let i = 0; i < steps && g.messages.length < count - 1; i++) step(g, s);
    const tail: Array<Omit<Part, 'id' | 'bytes'>> = [];
    if (rng.chance(0.25)) tail.push({ kind: 'thinking', text: rng.pick(c.THINKING) });
    tail.push({ kind: 'text', text: rng.pick(c.ASSISTANT_TEXT) });
    push(g, 'assistant', s.model, tail);
  }
  return g.messages.slice(0, count);
}

const cache = new Map<string, Message[]>();

/** Messages written after the generated history, as a mock prompt run writes them (see `appendMessages`). */
const appended = new Map<string, Message[]>();

export function transcript(s: Session, vaultBase: number): Message[] {
  const hit = cache.get(s.id);
  if (hit && hit.length === s.message_count) return hit;
  const extra = appended.get(s.id) ?? [];
  const made = [...generate(s, Math.max(0, s.message_count - extra.length), vaultBase), ...extra];
  cache.set(s.id, made);
  return made;
}

/**
 * Appends messages to a session's transcript, like Claude Code writing to the session file during a run. Returns
 * them with their seq, vault_seq and part ids filled in; the caller bumps the session's `message_count`.
 */
export function appendMessages(s: Session, vaultBase: number, msgs: Array<Omit<Message, 'seq' | 'vault_seq' | 'id'>>): Message[] {
  const current = transcript(s, vaultBase);
  const extra = appended.get(s.id) ?? [];
  let partId = current.reduce((n, m) => Math.max(n, ...m.parts.map((p) => p.id)), 0);
  const added = msgs.map((m, i) => {
    const n = current.length + i + 1;
    const seq = vaultBase + n;
    return { ...m, seq, vault_seq: seq, id: `msg_${n.toString(36).padStart(5, '0')}`, parts: m.parts.map((p) => ({ ...p, id: ++partId })) };
  });
  appended.set(s.id, [...extra, ...added]);
  cache.set(s.id, [...current, ...added]);
  return added;
}

export function clearTranscripts(): void {
  cache.clear();
  appended.clear();
}

/** A plausible native record for GET /raw/{vault_seq}. */
export function rawFor(s: Session, m: Message): string {
  return JSON.stringify({
    type: m.role,
    uuid: m.id,
    sessionId: s.native_id,
    cwd: s.cwd,
    gitBranch: s.git_branch,
    timestamp: new Date(m.ts).toISOString(),
    message: {
      role: m.role === 'tool' ? 'user' : m.role,
      model: m.model || undefined,
      content: m.parts.map((p) => {
        if (p.kind === 'tool_call') return { type: 'tool_use', id: p.tool_call_id, name: p.tool_name, input: JSON.parse(p.tool_input ?? '{}') as unknown };
        if (p.kind === 'tool_result') return { type: 'tool_result', tool_use_id: p.tool_call_id, is_error: p.is_error === true, content: p.text };
        return { type: p.kind, text: p.text };
      }),
    },
  });
}
