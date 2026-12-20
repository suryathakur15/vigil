/**
 * Typed client for the Vigil HTTP API (docs/api.md).
 *
 * - The bearer token is fetched once from GET /bootstrap and reused.
 * - Writes send `X-Vigil-Request: 1`.
 * - Every response is unwrapped from the `{ data, error, meta }` envelope.
 * - Failures throw `ApiError` with a stable `code`.
 */
import * as d from './decode';
import type * as T from './types';

export const API_BASE = '/api/v1';
// `vite --mode mock` (pnpm dev:mock) runs the UI against the in-browser mock; VITE_MOCK=1 does the same in tests.
export const IS_MOCK = import.meta.env.MODE === 'mock' || import.meta.env.VITE_MOCK === '1';

export type ApiErrorCode =
  | 'bad_request'
  | 'unauthorized'
  | 'forbidden'
  | 'not_found'
  | 'conflict'
  | 'session_active'
  | 'internal'
  | 'network'
  | 'invalid_response';

const KNOWN_CODES: readonly ApiErrorCode[] = ['bad_request', 'unauthorized', 'forbidden', 'not_found', 'conflict', 'session_active', 'internal'];

export class ApiError extends Error {
  readonly code: ApiErrorCode;
  readonly status: number;
  constructor(code: ApiErrorCode, message: string, status = 0) {
    super(message);
    this.name = 'ApiError';
    this.code = code;
    this.status = status;
  }
}

export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

let customFetch: FetchLike | null = null;
let tokenPromise: Promise<T.Bootstrap> | null = null;

/** Replace the transport (tests, mock mode). Passing null restores `fetch`. */
export function setTransport(f: FetchLike | null): void {
  customFetch = f;
  tokenPromise = null;
}

async function transport(): Promise<FetchLike> {
  if (customFetch) return customFetch;
  if (IS_MOCK) {
    const { mockFetch } = await import('../mock');
    return mockFetch;
  }
  return (input, init) => fetch(input, init);
}

type Envelope = { data: unknown; nextCursor: string };

function codeForStatus(status: number): ApiErrorCode {
  if (status === 400) return 'bad_request';
  if (status === 401) return 'unauthorized';
  if (status === 403) return 'forbidden';
  if (status === 404) return 'not_found';
  return 'internal';
}

/** Unwrap the response envelope or throw a typed error. Exported for tests. */
export function unwrapEnvelope(body: unknown, status: number): Envelope {
  if (!d.isRecord(body)) {
    throw new ApiError('invalid_response', `Unexpected response (HTTP ${status})`, status);
  }
  if (d.isRecord(body.error)) {
    const raw = d.str(body.error.code);
    const code = KNOWN_CODES.find((c) => c === raw) ?? codeForStatus(status);
    throw new ApiError(code, d.str(body.error.message, 'Request failed'), status);
  }
  if (status >= 400) {
    throw new ApiError(codeForStatus(status), `Request failed (HTTP ${status})`, status);
  }
  if (!('data' in body)) {
    throw new ApiError('invalid_response', 'Response has no data field', status);
  }
  const meta = d.isRecord(body.meta) ? body.meta : {};
  return { data: body.data, nextCursor: d.str(meta.next_cursor) };
}

type Params = Record<string, string | number | boolean | undefined>;

export function buildQuery(params: Params = {}): string {
  const q = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    if (v === undefined || v === '' || v === false) continue;
    q.set(k, v === true ? '1' : String(v));
  }
  const s = q.toString();
  return s ? `?${s}` : '';
}

async function send(path: string, init: RequestInit, signal?: AbortSignal): Promise<Envelope> {
  const f = await transport();
  let res: Response;
  try {
    res = await f(`${API_BASE}${path}`, { ...init, signal: signal ?? null });
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') throw err;
    throw new ApiError('network', 'Cannot reach the Vigil daemon. Is it running?');
  }
  let body: unknown;
  try {
    body = await res.json();
  } catch {
    throw new ApiError('invalid_response', `Response was not JSON (HTTP ${res.status})`, res.status);
  }
  return unwrapEnvelope(body, res.status);
}

function decodeWith<V>(decode: (v: unknown) => V, data: unknown): V {
  try {
    return decode(data);
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'could not decode response';
    throw new ApiError('invalid_response', msg);
  }
}

/** Fetch the token once. A failed attempt is not cached, so a retry works. */
export function getBootstrap(): Promise<T.Bootstrap> {
  if (!tokenPromise) {
    const p = send('/bootstrap', { method: 'GET' }).then((e) => decodeWith(d.bootstrap, e.data));
    tokenPromise = p;
    p.catch(() => {
      if (tokenPromise === p) tokenPromise = null;
    });
  }
  return tokenPromise;
}

type Method = 'GET' | 'POST' | 'PATCH' | 'PUT';

async function request(method: Method, path: string, body?: unknown, signal?: AbortSignal): Promise<Envelope> {
  const { token } = await getBootstrap();
  const headers: Record<string, string> = { Authorization: `Bearer ${token}`, Accept: 'application/json' };
  const init: RequestInit = { method, headers };
  if (method !== 'GET') {
    headers['X-Vigil-Request'] = '1';
    if (body !== undefined) {
      headers['Content-Type'] = 'application/json';
      init.body = JSON.stringify(body);
    }
  }
  try {
    return await send(path, init, signal);
  } catch (err) {
    // A restarted daemon issues a new token. Drop ours so the next call re-bootstraps.
    if (err instanceof ApiError && err.code === 'unauthorized') tokenPromise = null;
    throw err;
  }
}

async function get<V>(path: string, decode: (v: unknown) => V, signal?: AbortSignal): Promise<V> {
  const e = await request('GET', path, undefined, signal);
  return decodeWith(decode, e.data);
}

async function getPage<V>(path: string, item: (v: unknown) => V, signal?: AbortSignal): Promise<T.Page<V>> {
  const e = await request('GET', path, undefined, signal);
  return { items: decodeWith((v) => d.list(v, item, path), e.data), nextCursor: e.nextCursor };
}

const arr =
  <V>(item: (v: unknown) => V, what: string) =>
  (v: unknown): V[] =>
    d.list(v, item, what);

const sid = (id: string) => encodeURIComponent(id);

export const api = {
  health: (s?: AbortSignal) => get('/health', d.health, s),

  sessions: (f: T.SessionFilters & { cursor?: string; limit?: number } = {}, s?: AbortSignal) =>
    getPage(`/sessions${buildQuery(f)}`, d.session, s),

  session: (id: string, s?: AbortSignal) => get(`/sessions/${sid(id)}`, d.sessionDetail, s),

  setArchived: async (id: string, archived: boolean): Promise<T.Session> => {
    const e = await request('PATCH', `/sessions/${sid(id)}`, { archived });
    return decodeWith(d.session, e.data);
  },

  messages: (id: string, p: { after?: number; limit?: number } = {}, s?: AbortSignal) =>
    getPage(`/sessions/${sid(id)}/messages${buildQuery(p)}`, d.message, s),

  /** The last `n` messages (oldest first, at most 500), without paging through the history. */
  tail: (id: string, n: number, s?: AbortSignal) =>
    get(`/sessions/${sid(id)}/messages${buildQuery({ tail: n })}`, arr(d.message, 'messages'), s),

  raw: (vaultSeq: number, s?: AbortSignal) => get(`/raw/${vaultSeq}`, d.rawRecord, s),

  search: (
    p: { q: string; source?: string; project?: string; kind?: string; from?: number; to?: number; limit?: number; sort?: 'newest' },
    s?: AbortSignal,
  ) => get(`/search${buildQuery(p)}`, arr(d.hit, 'hits'), s),

  overview: (f: T.RangeFilters = {}, s?: AbortSignal) => get(`/analytics/overview${buildQuery(f)}`, d.overview, s),

  timeseries: (
    p: T.RangeFilters & { bucket?: 'day' | 'hour'; group?: '' | 'source' | 'model' | 'project'; tz?: string } = {},
    s?: AbortSignal,
  ) => get(`/analytics/timeseries${buildQuery(p)}`, arr(d.timePoint, 'timeseries'), s),

  breakdown: (
    p: { dim: 'source' | 'model' | 'project'; from?: number; to?: number; limit?: number },
    s?: AbortSignal,
  ) => get(`/analytics/breakdown${buildQuery(p)}`, arr(d.breakdownRow, 'breakdown'), s),

  tools: (p: { from?: number; to?: number; limit?: number } = {}, s?: AbortSignal) =>
    get(`/analytics/tools${buildQuery(p)}`, arr(d.toolStat, 'tools'), s),

  heatmap: (p: { from?: number; to?: number; tz?: string } = {}, s?: AbortSignal) =>
    get(`/analytics/heatmap${buildQuery(p)}`, arr(d.heatDay, 'heatmap'), s),

  hours: (p: { from?: number; to?: number; tz?: string } = {}, s?: AbortSignal) =>
    get(`/analytics/hours${buildQuery(p)}`, arr(d.hourCell, 'hours'), s),

  facts: (p: { tz?: string } = {}, s?: AbortSignal) => get(`/facts${buildQuery(p)}`, arr(d.fact, 'facts'), s),

  projects: (s?: AbortSignal) => get('/projects', arr(d.project, 'projects'), s),
  sources: (s?: AbortSignal) => get('/sources', arr(d.source, 'sources'), s),
  models: (s?: AbortSignal) => get('/models', arr(d.modelInfo, 'models'), s),
  vaultStatus: (s?: AbortSignal) => get('/vault/status', d.vaultStatus, s),

  launchTools: (s?: AbortSignal) => get('/launch/tools', arr(d.launchTool, 'launch tools'), s),

  /** Starts an agent in a new tmux session on this machine. Only ever called from an explicit user action. */
  launch: async (body: T.LaunchRequest): Promise<T.LaunchResult> => {
    const e = await request('POST', '/launch', body);
    return decodeWith(d.launchResult, e.data);
  },

  /** Sends a prompt into an existing session. Only ever called from an explicit user action. */
  sendPrompt: async (sessionId: string, body: T.PromptRequest): Promise<T.PromptRun> => {
    const e = await request('POST', `/sessions/${encodeURIComponent(sessionId)}/prompt`, body);
    return decodeWith(d.promptRun, e.data);
  },

  promptRuns: (sessionId: string, s?: AbortSignal) => get(`/sessions/${encodeURIComponent(sessionId)}/prompt-runs`, arr(d.promptRun, 'prompt runs'), s),

  promptRun: (id: string, s?: AbortSignal) => get(`/prompt-runs/${encodeURIComponent(id)}`, d.promptRun, s),

  /** Every run the daemon remembers, newest first, without events. */
  allPromptRuns: (s?: AbortSignal) => get('/prompt-runs', arr(d.promptRun, 'prompt runs'), s),

  answerPromptRun: async (id: string, requestId: string, answer: T.PromptAnswer): Promise<T.PromptRun> => {
    const e = await request('POST', `/prompt-runs/${encodeURIComponent(id)}/approve`, { request_id: requestId, ...answer });
    return decodeWith(d.promptRun, e.data);
  },
  cancelPromptRun: async (id: string): Promise<T.PromptRun> => {
    const e = await request('POST', `/prompt-runs/${encodeURIComponent(id)}/cancel`);
    return decodeWith(d.promptRun, e.data);
  },

  machine: (s?: AbortSignal) => get('/settings/machine', d.machine, s),

  /** Renames this computer (1 to 60 characters, one line). The id never changes. */
  saveUpdates: async (enabled: boolean): Promise<void> => {
    await request('PUT', '/settings/updates', { enabled });
  },
  saveMachine: async (name: string): Promise<T.Machine> => {
    const e = await request('PUT', '/settings/machine', { name });
    return decodeWith(d.machine, e.data);
  },

  prices: (s?: AbortSignal) => get('/settings/prices', d.priceSettings, s),

  /** Replaces every override. The daemon then recomputes all stored costs. */
  savePrices: async (models: T.PriceEntry[]): Promise<T.PriceSettings> => {
    const e = await request('PUT', '/settings/prices', { models });
    return decodeWith(d.priceSettings, e.data);
  },

  verifyVault: async (): Promise<T.VerifyResult> => {
    const e = await request('POST', '/vault/verify');
    return decodeWith(d.verifyResult, e.data);
  },

  snapshotVault: async (): Promise<T.SnapshotResult> => {
    const e = await request('POST', '/vault/snapshot');
    return decodeWith(d.snapshotResult, e.data);
  },
};

export function errorMessage(err: unknown): string {
  if (err instanceof ApiError) return err.message;
  if (err instanceof Error) return err.message;
  return 'Something went wrong';
}
