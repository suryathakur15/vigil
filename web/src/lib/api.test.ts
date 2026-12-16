import { afterEach, describe, expect, it, vi } from 'vitest';
import { api, ApiError, buildQuery, getBootstrap, setTransport, unwrapEnvelope, type FetchLike } from './api';

const envelope = (data: unknown, next = ''): string => JSON.stringify({ data, error: null, meta: { next_cursor: next } });
const json = (body: string, status = 200): Response => new Response(body, { status });

type Call = { url: string; init: RequestInit | undefined };

function fakeServer(handler: (url: string, init?: RequestInit) => Response | Promise<Response>): { calls: Call[]; fetch: FetchLike } {
  const calls: Call[] = [];
  return {
    calls,
    fetch: async (url, init) => {
      calls.push({ url, init });
      if (url.endsWith('/bootstrap')) return json(envelope({ token: 'tok-1', version: '9.9.9' }));
      return handler(url, init);
    },
  };
}

const header = (c: Call | undefined, name: string): string | null => new Headers(c?.init?.headers).get(name);

afterEach(() => setTransport(null));

describe('unwrapEnvelope', () => {
  it('returns data and the cursor', () => {
    expect(unwrapEnvelope({ data: [1], error: null, meta: { next_cursor: 'abc' } }, 200)).toEqual({ data: [1], nextCursor: 'abc' });
    expect(unwrapEnvelope({ data: null, error: null }, 200)).toEqual({ data: null, nextCursor: '' });
  });
  it('throws a typed error from the error field', () => {
    try {
      unwrapEnvelope({ data: null, error: { code: 'not_found', message: 'session not found' } }, 404);
      expect.unreachable();
    } catch (e) {
      expect(e).toBeInstanceOf(ApiError);
      expect(e).toMatchObject({ code: 'not_found', message: 'session not found', status: 404 });
    }
  });
  it('maps unknown codes and bare HTTP failures by status', () => {
    expect(() => unwrapEnvelope({ data: null, error: { code: 'weird', message: 'x' } }, 403)).toThrow(expect.objectContaining({ code: 'forbidden' }));
    expect(() => unwrapEnvelope({ data: 1, error: null }, 500)).toThrow(expect.objectContaining({ code: 'internal' }));
  });
  it('rejects bodies that are not an envelope', () => {
    expect(() => unwrapEnvelope('nope', 200)).toThrow(expect.objectContaining({ code: 'invalid_response' }));
    expect(() => unwrapEnvelope({ error: null }, 200)).toThrow(expect.objectContaining({ code: 'invalid_response' }));
  });
});

describe('buildQuery', () => {
  it('drops empty values and encodes booleans as 1', () => {
    expect(buildQuery({ a: 'x y', b: undefined, c: '', d: false, e: true, f: 0 })).toBe('?a=x+y&e=1&f=0');
    expect(buildQuery({})).toBe('');
  });
});

describe('client', () => {
  it('bootstraps once and sends the bearer token', async () => {
    const s = fakeServer(() => json(envelope([])));
    setTransport(s.fetch);
    await api.projects();
    await api.models();
    expect(s.calls.filter((c) => c.url.endsWith('/bootstrap'))).toHaveLength(1);
    expect(header(s.calls[0], 'Authorization')).toBeNull();
    expect(header(s.calls[1], 'Authorization')).toBe('Bearer tok-1');
    expect(header(s.calls[1], 'X-Vigil-Request')).toBeNull();
    expect((await getBootstrap()).version).toBe('9.9.9');
  });

  it('sends X-Vigil-Request and a JSON body on writes', async () => {
    const s = fakeServer(() => json(envelope({ id: 'a:1', archived: true })));
    setTransport(s.fetch);
    const out = await api.setArchived('a:1/x', true);
    const call = s.calls[1];
    expect(call?.url).toBe('/api/v1/sessions/a%3A1%2Fx');
    expect(call?.init?.method).toBe('PATCH');
    expect(header(call, 'X-Vigil-Request')).toBe('1');
    expect(call?.init?.body).toBe('{"archived":true}');
    expect(out.archived).toBe(true);
    await api.verifyVault().catch(() => undefined);
    expect(header(s.calls[2], 'X-Vigil-Request')).toBe('1');
  });

  it('returns pages with the next cursor and passes filters', async () => {
    const s = fakeServer(() => json(envelope([{ id: 'codex:1', source: 'codex' }], '100')));
    setTransport(s.fetch);
    const page = await api.sessions({ source: 'codex', errors: true, limit: 50 });
    expect(s.calls[1]?.url).toBe('/api/v1/sessions?source=codex&errors=1&limit=50');
    expect(page.nextCursor).toBe('100');
    expect(page.items[0]).toMatchObject({ id: 'codex:1', title: '', tokens_in: 0, archived: false, client: '', client_archived: false });
  });

  it('passes the app filter and decodes the app a session was run from', async () => {
    const row = { id: 'claudecode:1', source: 'claudecode', client: 'Claude Desktop', client_archived: true };
    const s = fakeServer(() => json(envelope([row], '')));
    setTransport(s.fetch);
    const page = await api.sessions({ client: 'Claude Desktop' });
    expect(s.calls[1]?.url).toBe('/api/v1/sessions?client=Claude+Desktop');
    expect(page.items[0]).toMatchObject({ client: 'Claude Desktop', client_archived: true, archived: false });
  });

  it('throws ApiError with the server code', async () => {
    setTransport(fakeServer(() => json(JSON.stringify({ data: null, error: { code: 'not_found', message: 'session not found' }, meta: {} }), 404)).fetch);
    await expect(api.session('nope')).rejects.toMatchObject({ name: 'ApiError', code: 'not_found', status: 404 });
  });

  it('reports network failures and non-JSON bodies', async () => {
    setTransport(async () => {
      throw new TypeError('Failed to fetch');
    });
    await expect(api.health()).rejects.toMatchObject({ code: 'network' });
    setTransport(fakeServer(() => new Response('<html>502</html>', { status: 502 })).fetch);
    await expect(api.health()).rejects.toMatchObject({ code: 'invalid_response', status: 502 });
  });

  it('rejects payloads of the wrong shape', async () => {
    setTransport(fakeServer(() => json(envelope({ not: 'an array' }))).fetch);
    await expect(api.projects()).rejects.toMatchObject({ code: 'invalid_response' });
    setTransport(fakeServer(() => json(envelope([{ title: 'no id' }]))).fetch);
    await expect(api.sessions()).rejects.toMatchObject({ code: 'invalid_response' });
  });

  it('re-bootstraps after an unauthorized response', async () => {
    let n = 0;
    const s = fakeServer(() => (n++ === 0 ? json(JSON.stringify({ data: null, error: { code: 'unauthorized', message: 'bad token' } }), 401) : json(envelope([]))));
    setTransport(s.fetch);
    await expect(api.projects()).rejects.toMatchObject({ code: 'unauthorized' });
    await api.projects();
    expect(s.calls.filter((c) => c.url.endsWith('/bootstrap'))).toHaveLength(2);
  });

  it('does not cache a failed bootstrap', async () => {
    const f = vi.fn<FetchLike>().mockRejectedValueOnce(new TypeError('down')).mockResolvedValue(json(envelope({ token: 't', version: 'v' })));
    setTransport(f);
    await expect(getBootstrap()).rejects.toMatchObject({ code: 'network' });
    await expect(getBootstrap()).resolves.toMatchObject({ token: 't' });
  });
});

describe('tail, usage and prices', () => {
  const usage = { in: 10, out: 5, cache_read: 100, cache_write: 0, cost_micros: 42 };
  const message = { seq: 7, id: 'm', role: 'assistant', model: 'x', ts: 1, vault_seq: 7, parts: [] };
  const settings = { path: '/home/u/.vigil/prices.json', editable: true, overrides: [], bundled: [{ match: 'x', provider: 'p', input: 1, output: 2, cache_read: 0.1, cache_write: 0 }] };

  it('asks for the tail and decodes optional usage', async () => {
    const srv = fakeServer(() => json(envelope([{ ...message, usage }, message, { ...message, usage: 'bad' }])));
    setTransport(srv.fetch);
    const out = await api.tail('a:1', 20);
    expect(srv.calls[1]?.url).toBe('/api/v1/sessions/a%3A1/messages?tail=20');
    expect(out[0]?.usage).toEqual(usage);
    expect(out[1]).not.toHaveProperty('usage');
    expect(out[2]).not.toHaveProperty('usage');
  });

  it('reads prices and saves them with PUT and the write header', async () => {
    const srv = fakeServer(() => json(envelope(settings)));
    setTransport(srv.fetch);
    expect((await api.prices()).bundled[0]).toMatchObject({ match: 'x', output: 2 });
    const entry = { match: 'local', provider: '', input: 1, output: 1, cache_read: 0, cache_write: 0 };
    await api.savePrices([entry]);
    const put = srv.calls[2];
    expect(put?.init?.method).toBe('PUT');
    expect(header(put, 'X-Vigil-Request')).toBe('1');
    expect(JSON.parse(String(put?.init?.body))).toEqual({ models: [entry] });
  });

  it('surfaces the server message for a rejected save', async () => {
    const srv = fakeServer(() => json(JSON.stringify({ data: null, error: { code: 'bad_request', message: 'models[0].input must be between 0 and 100000' }, meta: {} }), 400));
    setTransport(srv.fetch);
    await expect(api.savePrices([])).rejects.toMatchObject({ code: 'bad_request', message: 'models[0].input must be between 0 and 100000' });
  });
});
