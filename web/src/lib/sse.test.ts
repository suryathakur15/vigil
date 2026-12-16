import { streamEvent } from './decode';
import { QueryClient } from '@tanstack/react-query';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { connectStream, invalidateForEvent, streamUrl, type EventSourceLike } from './sse';
import type { StreamEvent } from './types';

class FakeSource implements EventSourceLike {
  readyState = 0;
  onopen: ((ev: Event) => void) | null = null;
  onerror: ((ev: Event) => void) | null = null;
  closed = false;
  private handlers = new Map<string, (ev: MessageEvent) => void>();
  constructor(readonly url: string) {}
  addEventListener(type: string, l: (ev: MessageEvent) => void): void {
    this.handlers.set(type, l);
  }
  close(): void {
    this.closed = true;
    this.readyState = 2;
  }
  emit(type: string, data: string): void {
    this.handlers.get(type)?.(new MessageEvent(type, { data }));
  }
}

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe('connectStream', () => {
  it('puts the token in the URL and decodes events', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const sources: FakeSource[] = [];
    const events: StreamEvent[] = [];
    const states: string[] = [];
    const stop = connectStream({
      getToken: async () => 'a b&c',
      factory: (url) => {
        const s = new FakeSource(url);
        sources.push(s);
        return s;
      },
      onEvent: (e) => events.push(e),
      onState: (s) => states.push(s),
    });
    await vi.runAllTimersAsync();
    const src = sources[0];
    expect(src?.url).toBe('/api/v1/stream?token=a%20b%26c');
    src?.onopen?.(new Event('open'));
    src?.emit('hello', '{"version":"1.0"}');
    src?.emit('sessions', '{"ids":["a:1","b:2"],"new_messages":3}');
    src?.emit('ingest', '{"backfilling":true,"vault_records":10}');
    src?.emit('sessions', 'not json');
    expect(events).toEqual([
      { type: 'hello', version: '1.0' },
      { type: 'sessions', ids: ['a:1', 'b:2'], new_messages: 3 },
      { type: 'ingest', backfilling: true, vault_records: 10 },
    ]);
    stop();
    expect(src?.closed).toBe(true);
    expect(states).toEqual(['connecting', 'open', 'closed']);
    expect(warn).toHaveBeenCalledTimes(1);
    warn.mockRestore();
  });

  it('reconnects with backoff when the source closes for good', async () => {
    const sources: FakeSource[] = [];
    const stop = connectStream({
      getToken: async () => 't',
      factory: (url) => {
        const s = new FakeSource(url);
        sources.push(s);
        return s;
      },
      onEvent: () => undefined,
      baseDelayMs: 100,
      maxDelayMs: 1000,
    });
    await vi.advanceTimersByTimeAsync(0);
    expect(sources).toHaveLength(1);
    const first = sources[0];
    if (!first) throw new Error('no source');
    first.readyState = 2;
    first.onerror?.(new Event('error'));
    await vi.advanceTimersByTimeAsync(99);
    expect(sources).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(2);
    expect(sources).toHaveLength(2);
    stop();
    const second = sources[1];
    if (!second) throw new Error('no source');
    second.readyState = 2;
    second.onerror?.(new Event('error'));
    await vi.advanceTimersByTimeAsync(5000);
    expect(sources).toHaveLength(2);
  });

  it('retries when the token cannot be fetched', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    let n = 0;
    const made: string[] = [];
    const stop = connectStream({
      getToken: async () => {
        if (n++ === 0) throw new Error('daemon down');
        return 't';
      },
      factory: (url) => {
        made.push(url);
        return new FakeSource(url);
      },
      onEvent: () => undefined,
      baseDelayMs: 50,
    });
    await vi.advanceTimersByTimeAsync(60);
    expect(made).toEqual([streamUrl('t')]);
    stop();
    warn.mockRestore();
  });
});

describe('invalidateForEvent', () => {
  it('invalidates lists, the changed sessions and aggregates', () => {
    const qc = new QueryClient();
    const spy = vi.spyOn(qc, 'invalidateQueries');
    invalidateForEvent(qc, { type: 'sessions', ids: ['a:1'], new_messages: 1 });
    const keys = spy.mock.calls.map((c) => JSON.stringify(c[0]?.queryKey));
    expect(keys).toEqual(expect.arrayContaining(['["sessions"]', '["session","a:1"]', '["messages","a:1"]', '["analytics"]', '["projects"]']));
  });

  it('a prices event invalidates every query that shows a cost', () => {
    const qc = new QueryClient();
    const spy = vi.spyOn(qc, 'invalidateQueries');
    invalidateForEvent(qc, { type: 'prices', overrides: 2 });
    const keys = spy.mock.calls.map((c) => JSON.stringify(c[0]?.queryKey));
    expect(keys.sort()).toEqual(['["analytics"]', '["facts"]', '["messages"]', '["models"]', '["projects"]', '["session"]', '["sessions"]', '["settings"]']);
  });

  it('a prices event drops cached costs of screens that are not open, so a stale cost is never shown first', () => {
    const qc = new QueryClient();
    qc.setQueryData(['facts'], [{ id: 'cost', value: '$10.00' }]);
    qc.setQueryData(['vault', 'status'], { ok: true });
    invalidateForEvent(qc, { type: 'prices', overrides: 1 });
    expect(qc.getQueryData(['facts'])).toBeUndefined();
    expect(qc.getQueryData(['vault', 'status'])).toEqual({ ok: true });
  });

  it('decodes the prices event and drops unknown ones', () => {
    expect(streamEvent('prices', { overrides: 3 })).toEqual({ type: 'prices', overrides: 3 });
    expect(streamEvent('mystery', {})).toBeNull();
  });
});
