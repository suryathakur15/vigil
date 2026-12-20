/**
 * In-browser mock of the Vigil API. `mockFetch` has the shape of `fetch` and
 * returns real `Response` objects carrying the documented envelope, so the
 * production client code path (auth header, unwrap, decode) is exercised.
 */
import type { Hit, Message, Session } from '../lib/types';
import * as an from './analytics';
import { MOCK_HOME, MOCK_TOKEN, MOCK_VERSION, mockModels } from './catalog';
import { MOCK_PRICES_PATH, bundledPrices, getOverrides, parsePriceBody, priceFor, setOverrides } from './prices';
import { VAULT_STRIDE, getStore } from './sessions';
import { allRuns, runRoutes, sendPrompt, sessionRuns } from './prompts';
import { broadcast } from './stream';
import { clearTranscripts, rawFor, transcript } from './transcript';
const DELAY_MS = import.meta.env.MODE === 'test' ? 0 : 140;

type Reply = { status: number; data: unknown; error?: { code: string; message: string }; next?: string };

const ok = (data: unknown, next = ''): Reply => ({ status: 200, data, next });
const fail = (status: number, code: string, message: string): Reply => ({ status, data: null, error: { code, message } });

const numParam = (q: URLSearchParams, k: string): number | undefined => {
  const v = q.get(k);
  if (v === null || v === '') return undefined;
  const n = Number(v);
  return Number.isFinite(n) ? n : undefined;
};

const limitOf = (q: URLSearchParams, dflt: number): number => Math.min(500, Math.max(1, numParam(q, 'limit') ?? dflt));

function filterOf(q: URLSearchParams): an.Filter {
  return {
    from: numParam(q, 'from'),
    to: numParam(q, 'to'),
    source: q.get('source') ?? undefined,
    model: q.get('model') ?? undefined,
    project: q.get('project') ?? undefined,
  };
}

function messagesOf(s: Session): Message[] {
  return transcript(s, getStore().vaultBase(s.id));
}

/** This computer, as the daemon reports it. Renamed through PUT /settings/machine. */
const MOCK_MACHINE_ID = 'mock-3f9a2c71d04e';
let machineName = 'dev-laptop';

let updatesOn = false;
const updateStatus = () =>
  updatesOn ? { enabled: true, current: '1.0.2', latest: '1.0.3', available: true, checked_at: Date.now() - 60_000 } : { enabled: false, current: '1.0.2', latest: '', available: false, checked_at: 0 };

/** Tests call this to turn the update check back off. */
export function resetUpdates(): void {
  updatesOn = false;
}

/** Tests call this to forget a rename. */
export function resetMachine(): void {
  machineName = 'dev-laptop';
  resetUpdates();
}

function machine(method: string, body: unknown): Reply {
  if (method === 'GET') return ok({ id: MOCK_MACHINE_ID, name: machineName });
  if (method !== 'PUT') return fail(404, 'not_found', `no mock for ${method} /settings/machine`);
  const name = typeof body === 'object' && body !== null && 'name' in body && typeof body.name === 'string' ? body.name.trim() : '';
  if (name.length < 1 || name.length > 60 || /[\r\n]/.test(name)) return fail(400, 'bad_request', 'name must be 1 to 60 characters on one line');
  machineName = name;
  return ok({ id: MOCK_MACHINE_ID, name: machineName });
}

/** Tools the mock daemon can "start". One is not installed, one takes no first prompt. */
const LAUNCH_TOOLS = [
  { id: 'claudecode', name: 'Claude Code', prompt: true, available: true },
  { id: 'codex', name: 'Codex', prompt: true, available: true },
  { id: 'cursor', name: 'Cursor', prompt: false, available: true },
  { id: 'gemini', name: 'Gemini CLI', prompt: true, available: false },
];
let launched = 0;

/** Nothing is started: the reply only has the shape of the daemon's. A folder under /missing is the error path. */
function launch(method: string, body: unknown): Reply {
  if (method !== 'POST') return fail(404, 'not_found', `no mock for ${method} /launch`);
  const b = typeof body === 'object' && body !== null ? (body as Record<string, unknown>) : {};
  const tool = LAUNCH_TOOLS.find((t) => t.id === b.tool);
  const cwd = typeof b.cwd === 'string' ? b.cwd : '';
  if (!tool) return fail(400, 'bad_request', 'unknown tool');
  if (!tool.available) return fail(400, 'bad_request', `${tool.name} is not installed`);
  if (!cwd.startsWith('/')) return fail(400, 'bad_request', 'cwd must be an absolute path');
  if (cwd.startsWith('/missing')) return fail(400, 'bad_request', `folder does not exist: ${cwd}`);
  launched += 1;
  const session = `vigil-${tool.id}-${launched}`;
  const window = b.open_terminal === true;
  return ok({
    tmux_session: session,
    attach_command: `tmux attach -t ${session}`,
    terminal_opened: window && !cwd.includes('no-terminal'),
    terminal_error: window && cwd.includes('no-terminal') ? 'Terminal is not allowed to be controlled' : '',
  });
}

const priceSettings = (): unknown => ({ path: MOCK_PRICES_PATH, editable: true, overrides: getOverrides(), bundled: bundledPrices() });

function prices(method: string, body: unknown): Reply {
  if (method === 'GET') return ok(priceSettings());
  if (method !== 'PUT') return fail(404, 'not_found', `no mock for ${method} /settings/prices`);
  const parsed = parsePriceBody(body);
  if ('error' in parsed) return fail(400, 'bad_request', parsed.error);
  setOverrides(parsed.entries);
  // Costs are derived from prices everywhere, as in the daemon: sessions, then per-message usage.
  getStore().reprice();
  clearTranscripts();
  broadcast('prices', { overrides: parsed.entries.length });
  return ok(priceSettings());
}

function listSessions(q: URLSearchParams): Reply {
  const needle = (q.get('q') ?? '').toLowerCase();
  const rows = an.select(getStore().all(), filterOf(q)).filter(
    (s) =>
      (q.get('archived') === '1' || !s.archived) &&
      (q.get('subagents') === '1' || s.relation !== 'subagent') &&
      (q.get('errors') !== '1' || s.errors > 0) &&
      (!q.get('client') || (q.get('client') === 'none' ? s.client === '' : s.client === q.get('client'))) &&
      (needle === '' || s.title.toLowerCase().includes(needle)),
  );
  const offset = Number(q.get('cursor') ?? '0') || 0;
  const limit = limitOf(q, 100);
  const page = rows.slice(offset, offset + limit);
  return ok(page, offset + limit < rows.length ? String(offset + limit) : '');
}

function snippetFor(text: string, terms: string[]): string | null {
  const lower = text.toLowerCase();
  const at = terms.map((t) => lower.indexOf(t)).filter((i) => i >= 0);
  if (at.length === 0) return null;
  const first = Math.min(...at);
  const start = Math.max(0, first - 60);
  const slice = text.slice(start, first + 140);
  const pattern = new RegExp(terms.map((t) => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|'), 'gi');
  const marked = slice.replace(pattern, (m) => `\u0001${m}\u0002`);
  return `${start > 0 ? '…' : ''}${marked.replace(/\s+/g, ' ')}${first + 140 < text.length ? '…' : ''}`;
}

function search(q: URLSearchParams): Reply {
  const query = (q.get('q') ?? '').trim();
  if (query === '') return fail(400, 'bad_request', 'q is required');
  const terms = query.toLowerCase().replace(/"/g, '').split(/\s+/).filter(Boolean);
  const limit = limitOf(q, 50);
  const kind = q.get('kind') ?? '';
  const hits: Hit[] = [];
  const pool = an.select(getStore().all(), filterOf(q)).filter((s) => s.message_count < 400).slice(0, 60);
  for (const s of pool) {
    let perSession = 0;
    for (const m of messagesOf(s)) {
      for (const p of m.parts) {
        if (kind && p.kind !== kind) continue;
        const snippet = snippetFor(p.text, terms);
        if (!snippet) continue;
        hits.push({
          session_id: s.id, title: s.title, source: s.source, cwd: s.cwd,
          message_seq: m.seq, part_id: p.id, kind: p.kind, role: m.role, ts: m.ts, snippet,
        });
        perSession += 1;
        if (perSession >= 2 || hits.length >= limit) break;
      }
      if (perSession >= 2 || hits.length >= limit) break;
    }
    if (hits.length >= limit) break;
  }
  return ok(q.get('sort') === 'newest' ? [...hits].sort((a, b) => b.ts - a.ts) : hits);
}

function vaultStatus(): unknown {
  const all = getStore().all();
  const messages = all.reduce((n, s) => n + s.message_count, 0);
  return {
    dir: `${MOCK_HOME}/.vigil`,
    vault: all.length === 0
      ? { records: 0, sealed_segments: 0, sealed_bytes: 0, plain_bytes: 0, active_bytes: 0 }
      : { records: messages + 412, sealed_segments: 37, sealed_bytes: 148_300_000, plain_bytes: 1_240_500_000, active_bytes: 6_400_000 },
    index: { sessions: all.length, messages, parts: Math.round(messages * 1.7), bytes: 212_000_000 },
    // Nine days old: the home page flags a verification older than a week. A new archive has never been verified.
    last_verify: all.length === 0 ? null : { at: getStore().now - 9 * 86_400_000, ok: true, problems: [] },
    last_snapshot: all.length === 0 ? null : { at: getStore().now - 5 * 3_600_000, path: `${MOCK_HOME}/.vigil/snapshots/index-latest.db.zst` },
  };
}

function sessionRoutes(method: string, rest: string[], q: URLSearchParams, body: unknown): Reply {
  const id = decodeURIComponent(rest[0] ?? '');
  const store = getStore();
  const s = store.get(id);
  if (!s) return fail(404, 'not_found', 'session not found');
  if (rest[1] === 'messages') {
    const all = messagesOf(s);
    const tail = numParam(q, 'tail');
    if (tail !== undefined) {
      if (q.has('after')) return fail(400, 'bad_request', 'tail and after cannot be combined');
      return ok(all.slice(-Math.min(500, Math.max(1, tail))));
    }
    const after = numParam(q, 'after') ?? 0;
    const limit = limitOf(q, 200);
    // `seq` is global across sessions, as in the real daemon: filter, do not index.
    const start = all.findIndex((m) => m.seq > after);
    const page = start < 0 ? [] : all.slice(start, start + limit);
    const last = page[page.length - 1];
    const more = last !== undefined && last.seq < (all[all.length - 1]?.seq ?? 0);
    return ok(page, more && last ? String(last.seq) : '');
  }
  if (rest[1] === 'prompt' && method === 'POST') return sendPrompt(s, body, Date.now() - s.last_at < 2 * 60_000);
  if (rest[1] === 'prompt-runs') return sessionRuns(s.id);
  if (method === 'PATCH') {
    const archived = typeof body === 'object' && body !== null && 'archived' in body && body.archived === true;
    return ok(store.update(id, { archived }));
  }
  const children = store.all().filter((c) => c.parent_id === id).sort((a, b) => a.started_at - b.started_at);
  return ok({ session: s, children });
}

function raw(seqText: string): Reply {
  const seq = Number(seqText);
  const s = getStore().byIndex(Math.floor(seq / VAULT_STRIDE) - 1);
  const m = s ? messagesOf(s)[(seq % VAULT_STRIDE) - 1] : undefined;
  if (!s || !m) return fail(404, 'not_found', 'record not found');
  return ok({
    seq, source: s.source, locator: `${MOCK_HOME}/.${s.source}/sessions/${s.native_id}.jsonl`,
    key: `${s.native_id}#${m.id}`, observed_at: m.ts + 400, raw: rawFor(s, m),
  });
}

function route(method: string, path: string, q: URLSearchParams, body: unknown): Reply {
  const store = getStore();
  const all = store.all();
  const seg = path.split('/').filter(Boolean);
  const f = filterOf(q);
  switch (seg[0]) {
    case 'health':
      return ok({
        ok: true, version: MOCK_VERSION, vault_records: all.length === 0 ? 0 : all.reduce((n, s) => n + s.message_count, 0) + 412,
        sessions: all.length, messages: all.reduce((n, s) => n + s.message_count, 0),
        ingest: { backfilling: false, last_batch_at: Date.now() - 4000 },
        machine: { id: MOCK_MACHINE_ID, name: machineName },
        // Off by default like the real daemon; once on, the mock always has a newer release out.
        update: updateStatus(),
      });
    case 'sessions':
      return seg.length === 1 ? listSessions(q) : sessionRoutes(method, seg.slice(1), q, body);
    case 'raw':
      return raw(seg[1] ?? '');
    case 'search':
      return search(q);
    case 'analytics':
      if (seg[1] === 'overview') return ok(an.overview(all, f));
      if (seg[1] === 'timeseries') return ok(an.timeseries(all, f, q.get('bucket') ?? 'day', q.get('group') ?? ''));
      if (seg[1] === 'breakdown') return ok(an.breakdown(all, f, q.get('dim') ?? 'source', limitOf(q, 50)));
      if (seg[1] === 'tools') return ok(an.tools(all, f, limitOf(q, 30)));
      if (seg[1] === 'heatmap') return ok(an.heatmap(all, f));
      if (seg[1] === 'hours') return ok(an.hours(all, f));
      break;
    case 'facts':
      return ok(an.facts(all));
    case 'projects':
      return ok(an.projects(all));
    case 'sources':
      return ok(an.sources(all));
    case 'models':
      // Models are "seen in history": a brand-new archive has seen none.
      return ok(all.length === 0 ? [] : mockModels().map((m) => ({ ...m, priced: priceFor(m.id) !== null })));
    case 'prompt-runs':
      if (seg.length === 1 && method === 'GET') return allRuns();
      return runRoutes(method, seg.slice(1), body);
    case 'launch':
      return seg[1] === 'tools' ? ok(LAUNCH_TOOLS) : launch(method, body);
    case 'settings':
      if (seg[1] === 'prices') return prices(method, body);
      if (seg[1] === 'machine') return machine(method, body);
      if (seg[1] === 'updates') {
        if (method === 'PUT') {
          const b = typeof body === 'object' && body !== null ? (body as Record<string, unknown>) : {};
          if (typeof b.enabled !== 'boolean') return fail(400, 'bad_request', 'body must be {"enabled": true|false}');
          updatesOn = b.enabled;
        }
        return ok(updateStatus());
      }
      break;
    case 'vault':
      if (seg[1] === 'status') return ok(vaultStatus());
      if (seg[1] === 'verify' && method === 'POST') return ok({ at: Date.now(), ok: true, segments: 37, records: all.length * 40, problems: [] });
      if (seg[1] === 'snapshot' && method === 'POST') return ok({ at: Date.now(), path: `${MOCK_HOME}/.vigil/snapshots/index-latest.db.zst` });
      break;
  }
  return fail(404, 'not_found', `no mock for ${method} ${path}`);
}

function respond(r: Reply): Response {
  const body = { data: r.data, error: r.error ?? null, meta: { next_cursor: r.next ?? '' } };
  return new Response(JSON.stringify(body), { status: r.status, headers: { 'Content-Type': 'application/json' } });
}

function header(init: RequestInit | undefined, name: string): string {
  return new Headers(init?.headers).get(name) ?? '';
}

export async function mockFetch(input: string, init?: RequestInit): Promise<Response> {
  if (DELAY_MS > 0) await new Promise((r) => setTimeout(r, DELAY_MS + Math.random() * 120));
  if (init?.signal?.aborted) throw new DOMException('Aborted', 'AbortError');
  const url = new URL(input, 'http://127.0.0.1');
  const path = url.pathname.replace(/^\/api\/v1/, '');
  const method = (init?.method ?? 'GET').toUpperCase();
  if (path === '/bootstrap') return respond(ok({ token: MOCK_TOKEN, version: MOCK_VERSION }));
  if (header(init, 'Authorization') !== `Bearer ${MOCK_TOKEN}`) return respond(fail(401, 'unauthorized', 'missing or invalid token'));
  if (method !== 'GET' && header(init, 'X-Vigil-Request') !== '1') return respond(fail(403, 'forbidden', 'missing X-Vigil-Request header'));
  let body: unknown;
  if (typeof init?.body === 'string') {
    try {
      body = JSON.parse(init.body);
    } catch {
      return respond(fail(400, 'bad_request', 'body is not valid JSON'));
    }
  }
  return respond(route(method, path, url.searchParams, body));
}
