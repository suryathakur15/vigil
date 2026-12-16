import { beforeEach, describe, expect, it } from 'vitest';
import { api, setTransport } from '../lib/api';
import { splitSnippet } from '../lib/snippet';
import { mockFetch } from './index';
import { MARATHON_ID, ORCHESTRATOR_ID, ULTRA_ID, resetStore } from './sessions';
import { clearTranscripts } from './transcript';

beforeEach(() => {
  resetStore();
  clearTranscripts();
  setTransport(mockFetch);
});

describe('mock API', () => {
  it('rejects requests without the token or the write header', async () => {
    const noAuth = await mockFetch('/api/v1/health');
    expect(noAuth.status).toBe(401);
    const noHeader = await mockFetch('/api/v1/vault/verify', { method: 'POST', headers: { Authorization: 'Bearer mock-token-not-a-secret' } });
    expect(noHeader.status).toBe(403);
  });

  it('serves about 300 varied sessions over about 120 days, deterministically', async () => {
    const all = [];
    let cursor: string | undefined;
    do {
      const page = await api.sessions({ subagents: true, archived: true, cursor, limit: 500 });
      all.push(...page.items);
      cursor = page.nextCursor || undefined;
    } while (cursor);
    expect(all.length).toBeGreaterThan(250);
    expect(all.length).toBeLessThan(420);
    expect(new Set(all.map((x) => x.source)).size).toBeGreaterThanOrEqual(5);
    expect(new Set(all.map((x) => x.model)).size).toBeGreaterThanOrEqual(6);
    expect(new Set(all.map((x) => x.cwd)).size).toBeGreaterThanOrEqual(6);
    const span = Math.max(...all.map((x) => x.last_at)) - Math.min(...all.map((x) => x.started_at));
    expect(span / 86_400_000).toBeGreaterThan(100);
    expect(all.some((x) => x.relation === 'subagent' && x.parent_id !== '')).toBe(true);
    for (let i = 1; i < all.length; i++) expect(all[i - 1]!.last_at).toBeGreaterThanOrEqual(all[i]!.last_at);

    resetStore();
    const again = await api.sessions({ limit: 5 });
    expect(again.items.map((x) => x.title)).toEqual(all.filter((x) => !x.archived && x.relation !== 'subagent').slice(0, 5).map((x) => x.title));
  });

  it('filters sessions', async () => {
    const codex = await api.sessions({ source: 'codex', limit: 50 });
    expect(codex.items.length).toBeGreaterThan(0);
    expect(codex.items.every((x) => x.source === 'codex')).toBe(true);
    const errs = await api.sessions({ errors: true, limit: 50 });
    expect(errs.items.every((x) => x.errors > 0)).toBe(true);
    await expect(api.session('nope:1')).rejects.toMatchObject({ code: 'not_found' });
  });

  it('pages a 5,000-message transcript by `after` with linked tool results', async () => {
    const first = await api.messages(MARATHON_ID, { limit: 200 });
    expect(first.items).toHaveLength(200);
    // seq is a global ordering key, as in the real daemon: it does not start at 1.
    const base = (first.items[0]?.seq ?? 0) - 1;
    expect(base).toBeGreaterThan(1000);
    expect(first.nextCursor).toBe(String(base + 200));
    const last = await api.messages(MARATHON_ID, { after: base + 4900, limit: 200 });
    expect(last.items).toHaveLength(100);
    expect(last.nextCursor).toBe('');

    const parts = first.items.flatMap((m) => m.parts);
    const calls = parts.filter((p) => p.kind === 'tool_call');
    const results = new Set(parts.filter((p) => p.kind === 'tool_result').map((p) => p.tool_call_id));
    expect(calls.length).toBeGreaterThan(20);
    expect(calls.filter((c) => results.has(c.tool_call_id)).length).toBeGreaterThan(calls.length - 3);
    expect(parts.some((p) => p.kind === 'thinking')).toBe(true);
    expect(parts.some((p) => p.is_error)).toBe(true);
    expect(calls.some((c) => (c.tool_input ?? '').includes('old_string'))).toBe(true);
  });

  it('returns the raw record for a message', async () => {
    const page = await api.messages(MARATHON_ID, { limit: 3 });
    const m = page.items[1];
    const raw = await api.raw(m!.vault_seq);
    expect(raw.seq).toBe(m!.vault_seq);
    expect(JSON.parse(raw.raw)).toMatchObject({ uuid: m!.id });
    await expect(api.raw(1)).rejects.toMatchObject({ code: 'not_found' });
  });

  it('marks search matches and requires q', async () => {
    const hits = await api.search({ q: 'backoff' });
    expect(hits.length).toBeGreaterThan(0);
    expect(splitSnippet(hits[0]!.snippet).some((s) => s.match && /backoff/i.test(s.text))).toBe(true);
    await expect(api.search({ q: '' })).rejects.toMatchObject({ code: 'bad_request' });
  });

  it('serves consistent aggregates', async () => {
    const [overview, series, breakdown, projects, sources, facts, vault, tools, heat, hours, models] = await Promise.all([
      api.overview({}), api.timeseries({ group: 'model' }), api.breakdown({ dim: 'source' }), api.projects(), api.sources(),
      api.facts(), api.vaultStatus(), api.tools(), api.heatmap(), api.hours(), api.models(),
    ]);
    expect(overview.current.sessions).toBeGreaterThan(250);
    expect(series.reduce((n, p) => n + p.sessions, 0)).toBe(overview.current.sessions);
    expect(breakdown.reduce((n, r) => n + r.cost_micros, 0)).toBe(overview.current.cost_micros);
    expect(projects.length).toBeGreaterThanOrEqual(6);
    expect(sources.map((s) => s.status)).toEqual(expect.arrayContaining(['ok', 'no_data', 'error']));
    expect(facts.length).toBeGreaterThanOrEqual(6);
    expect(vault.last_verify?.ok).toBe(true);
    expect(tools[0]!.calls).toBeGreaterThan(tools[tools.length - 1]!.calls);
    expect(heat.length).toBeGreaterThan(60);
    expect(hours.every((h) => h.weekday >= 0 && h.weekday <= 6 && h.hour >= 0 && h.hour <= 23)).toBe(true);
    expect(models.some((m) => !m.priced)).toBe(true);
  });

  it('serves the tail of a long session and rejects tail with after', async () => {
    const all = await api.messages(MARATHON_ID, { after: (await api.messages(MARATHON_ID, { limit: 1 })).items[0]!.seq + 4898, limit: 200 });
    const tail = await api.tail(MARATHON_ID, 20);
    expect(tail).toHaveLength(20);
    expect(tail.map((m) => m.seq)).toEqual(all.items.slice(-20).map((m) => m.seq));
    expect((await api.tail(ULTRA_ID, 5)).length).toBe(5);
    const both = await mockFetch(`/api/v1/sessions/${encodeURIComponent(MARATHON_ID)}/messages?tail=5&after=1`, { headers: { Authorization: 'Bearer mock-token-not-a-secret' } });
    expect(both.status).toBe(400);
  });

  it('reports usage on most assistant messages only', async () => {
    const { items } = await api.messages(MARATHON_ID, { limit: 200 });
    const assistant = items.filter((m) => m.role === 'assistant');
    expect(assistant.some((m) => m.usage && m.usage.cost_micros > 0 && m.usage.in > 0)).toBe(true);
    expect(assistant.some((m) => !m.usage)).toBe(true);
    expect(items.filter((m) => m.role !== 'assistant').every((m) => !m.usage)).toBe(true);
  });

  it('gives the orchestrator subagent, resume and fork children, two started by an agent call', async () => {
    const { session, children } = await api.session(ORCHESTRATOR_ID);
    expect(children.map((c) => c.relation).sort()).toEqual(['fork', 'resume', 'subagent', 'subagent', 'subagent']);
    const { items } = await api.messages(ORCHESTRATOR_ID, { limit: 500 });
    const agentTs = items.filter((m) => m.parts.some((p) => p.tool_name === 'Task')).map((m) => m.ts);
    const subs = children.filter((c) => c.relation === 'subagent');
    expect(subs.filter((c) => agentTs.some((t) => c.started_at - t === 800)).length).toBe(Math.min(2, agentTs.length));
    expect(subs.every((c) => c.started_at >= session.started_at)).toBe(true);
    // One subagent ran on a model with no price.
    expect(subs.some((c) => c.cost_micros === 0 && c.tokens_in > 0)).toBe(true);
    expect((await api.session(ULTRA_ID)).session.message_count).toBe(20_000);
  });

  it('saves price overrides, recomputes every cost and validates input', async () => {
    const before = await api.prices();
    expect(before).toMatchObject({ editable: true, overrides: [] });
    expect(before.path).toContain('prices.json');
    expect(before.bundled.length).toBeGreaterThan(5);
    expect((await api.models()).find((m) => m.id === 'local-qwen-coder')?.priced).toBe(false);
    const sub = (await api.session(ORCHESTRATOR_ID)).children.find((c) => c.model === 'local-qwen-coder')!;
    expect(sub.cost_micros).toBe(0);
    const sessionBefore = (await api.session(MARATHON_ID)).session.cost_micros;
    const msgBefore = (await api.messages(MARATHON_ID, { limit: 50 })).items.find((m) => m.usage)!;

    const saved = await api.savePrices([
      { match: 'Local-Qwen', provider: 'local', input: 2, output: 4, cache_read: 0, cache_write: 0 },
      { match: 'claude-opus', provider: 'anthropic', input: 30, output: 150, cache_read: 3, cache_write: 37.5 },
    ]);
    expect(saved.overrides.map((o) => o.match)).toEqual(['local-qwen', 'claude-opus']);
    expect((await api.models()).find((m) => m.id === 'local-qwen-coder')?.priced).toBe(true);
    expect((await api.session(sub.id)).session.cost_micros).toBeGreaterThan(0);
    expect((await api.session(MARATHON_ID)).session.cost_micros).toBe(sessionBefore * 2);
    const msgAfter = (await api.messages(MARATHON_ID, { limit: 50 })).items.find((m) => m.seq === msgBefore.seq)!;
    expect(msgAfter.usage!.cost_micros).toBe(msgBefore.usage!.cost_micros * 2);
    expect(msgAfter.usage!.in).toBe(msgBefore.usage!.in);

    await expect(api.savePrices([{ match: '', provider: '', input: 1, output: 1, cache_read: 0, cache_write: 0 }])).rejects.toMatchObject({ code: 'bad_request', message: 'models[0].match must not be empty' });
    await expect(api.savePrices([{ match: 'x', provider: '', input: 100_001, output: 1, cache_read: 0, cache_write: 0 }])).rejects.toMatchObject({ code: 'bad_request' });
    expect((await api.prices()).overrides).toHaveLength(2);
    expect((await api.savePrices([])).overrides).toEqual([]);
    expect((await api.session(MARATHON_ID)).session.cost_micros).toBe(sessionBefore);
  });

  it('archives through PATCH and runs vault actions', async () => {
    const { items } = await api.sessions({ limit: 1 });
    const updated = await api.setArchived(items[0]!.id, true);
    expect(updated.archived).toBe(true);
    expect((await api.sessions({ limit: 1 })).items[0]?.id).not.toBe(items[0]!.id);
    expect((await api.verifyVault()).ok).toBe(true);
    expect((await api.snapshotVault()).path).toContain('snapshots');
  });
});
