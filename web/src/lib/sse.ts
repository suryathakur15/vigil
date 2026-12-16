/**
 * Live updates over Server-Sent Events.
 *
 * EventSource cannot set headers, so the token travels as `?token=`.
 * The browser reconnects on transient drops; when the source closes for good
 * (for example a 401 after a daemon restart) we re-bootstrap and reconnect
 * ourselves with capped exponential backoff.
 */
import type { QueryClient } from '@tanstack/react-query';
import { API_BASE, IS_MOCK, getBootstrap } from './api';
import { streamEvent } from './decode';
import type { StreamEvent } from './types';

export type StreamState = 'connecting' | 'open' | 'reconnecting' | 'closed';

export interface EventSourceLike {
  readyState: number;
  onopen: ((ev: Event) => void) | null;
  onerror: ((ev: Event) => void) | null;
  addEventListener(type: string, listener: (ev: MessageEvent) => void): void;
  close(): void;
}

export type EventSourceFactory = (url: string) => EventSourceLike | Promise<EventSourceLike>;

export type StreamOptions = {
  onEvent: (ev: StreamEvent) => void;
  onState?: (state: StreamState) => void;
  factory?: EventSourceFactory;
  /** Injected for tests. */
  getToken?: () => Promise<string>;
  baseDelayMs?: number;
  maxDelayMs?: number;
};

const EVENT_TYPES = ['hello', 'sessions', 'prices', 'ingest', 'prompt_run'] as const;
const CLOSED = 2;

const defaultFactory: EventSourceFactory = async (url) => {
  if (IS_MOCK) {
    const { MockEventSource } = await import('../mock/stream');
    return new MockEventSource(url);
  }
  return new EventSource(url);
};

export function streamUrl(token: string): string {
  return `${API_BASE}/stream?token=${encodeURIComponent(token)}`;
}

/** Open the stream. Returns a function that closes it and stops reconnecting. */
export function connectStream(opts: StreamOptions): () => void {
  const factory = opts.factory ?? defaultFactory;
  const getToken = opts.getToken ?? (() => getBootstrap().then((b) => b.token));
  const base = opts.baseDelayMs ?? 1000;
  const max = opts.maxDelayMs ?? 15_000;

  let source: EventSourceLike | null = null;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let attempt = 0;
  let stopped = false;

  const setState = (s: StreamState): void => opts.onState?.(s);

  const scheduleReconnect = (): void => {
    if (stopped || timer) return;
    setState('reconnecting');
    const delay = Math.min(max, base * 2 ** attempt);
    attempt += 1;
    timer = setTimeout(() => {
      timer = null;
      void open();
    }, delay);
  };

  const handle = (type: string, ev: MessageEvent): void => {
    let payload: unknown;
    try {
      payload = JSON.parse(String(ev.data));
    } catch (err) {
      console.warn(`vigil: ignoring malformed "${type}" stream event`, err);
      return;
    }
    const decoded = streamEvent(type, payload);
    if (decoded) opts.onEvent(decoded);
  };

  async function open(): Promise<void> {
    if (stopped) return;
    try {
      const token = await getToken();
      if (stopped) return;
      const es = await factory(streamUrl(token));
      if (stopped) {
        es.close();
        return;
      }
      source = es;
      es.onopen = () => {
        attempt = 0;
        setState('open');
      };
      es.onerror = () => {
        // readyState CONNECTING means the browser is retrying by itself.
        if (es.readyState === CLOSED) {
          es.close();
          if (source === es) source = null;
          scheduleReconnect();
        } else {
          setState('reconnecting');
        }
      };
      for (const type of EVENT_TYPES) es.addEventListener(type, (ev) => handle(type, ev));
    } catch (err) {
      console.warn('vigil: live stream unavailable, will retry', err);
      scheduleReconnect();
    }
  }

  setState('connecting');
  void open();

  return () => {
    stopped = true;
    if (timer) clearTimeout(timer);
    timer = null;
    source?.close();
    source = null;
    setState('closed');
  };
}

/** Every query area whose data includes an estimated cost (or whether a model is priced). */
export const COST_AREAS = ['sessions', 'session', 'messages', 'analytics', 'projects', 'facts', 'models', 'settings'] as const;

/**
 * Prices changed and the daemon recomputed stored costs: refetch everything that shows one.
 * Cached data of screens that are not open is dropped instead of being marked stale: a stale entry is painted
 * first when its screen opens, which showed the old cost for a moment after a price change.
 */
export function invalidateCosts(qc: QueryClient): Promise<void> {
  for (const area of COST_AREAS) qc.removeQueries({ queryKey: [area], type: 'inactive' });
  return Promise.all(COST_AREAS.map((area) => qc.invalidateQueries({ queryKey: [area] }))).then(() => undefined);
}

/**
 * Query keys are shaped `[area, ...]`. A `sessions` event invalidates the
 * session lists, the changed sessions' details and messages, and aggregates.
 * A `prices` event invalidates everything that shows a cost.
 */
export function invalidateForEvent(qc: QueryClient, ev: StreamEvent): void {
  if (ev.type === 'sessions') {
    void qc.invalidateQueries({ queryKey: ['sessions'] });
    for (const id of ev.ids) {
      void qc.invalidateQueries({ queryKey: ['session', id] });
      // Mark the transcript stale without refetching every page of a long
      // session; the open session view appends the new tail itself.
      void qc.invalidateQueries({ queryKey: ['messages', id], refetchType: 'none' });
    }
    void qc.invalidateQueries({ queryKey: ['analytics'] });
    void qc.invalidateQueries({ queryKey: ['projects'] });
    void qc.invalidateQueries({ queryKey: ['health'] });
  } else if (ev.type === 'prices') {
    void invalidateCosts(qc);
  } else if (ev.type === 'ingest') {
    void qc.invalidateQueries({ queryKey: ['health'] });
    if (!ev.backfilling) void qc.invalidateQueries({ queryKey: ['vault'] });
  }
}
