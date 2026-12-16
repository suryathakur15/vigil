import { useQueryClient } from '@tanstack/react-query';
import { createContext, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { connectStream, invalidateForEvent, type StreamState } from '../lib/sse';
import type { StreamEvent } from '../lib/types';

type Listener = (ev: StreamEvent) => void;

type StreamApi = {
  state: StreamState;
  /** Latest ingest progress, or null before the first `ingest` event. */
  ingest: { backfilling: boolean; vault_records: number } | null;
  subscribe: (l: Listener) => () => void;
};

const Ctx = createContext<StreamApi | null>(null);

const FLUSH_MS = 400;

/**
 * Owns the single SSE connection. `sessions` events are batched for a moment
 * so a burst of activity causes one round of refetches, not dozens.
 */
export function StreamProvider({ children }: { children: ReactNode }) {
  const qc = useQueryClient();
  const [state, setState] = useState<StreamState>('connecting');
  const [ingest, setIngest] = useState<StreamApi['ingest']>(null);
  const listeners = useRef(new Set<Listener>());

  useEffect(() => {
    const pending = new Set<string>();
    let count = 0;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const flush = (): void => {
      timer = null;
      invalidateForEvent(qc, { type: 'sessions', ids: [...pending], new_messages: count });
      pending.clear();
      count = 0;
    };
    const stop = connectStream({
      onState: setState,
      onEvent: (ev) => {
        if (ev.type === 'sessions') {
          ev.ids.forEach((id) => pending.add(id));
          count += ev.new_messages;
          timer ??= setTimeout(flush, FLUSH_MS);
        } else {
          if (ev.type === 'ingest') setIngest({ backfilling: ev.backfilling, vault_records: ev.vault_records });
          invalidateForEvent(qc, ev);
        }
        listeners.current.forEach((l) => l(ev));
      },
    });
    return () => {
      if (timer) clearTimeout(timer);
      stop();
    };
  }, [qc]);

  const value = useMemo<StreamApi>(
    () => ({
      state,
      ingest,
      subscribe: (l) => {
        listeners.current.add(l);
        return () => {
          listeners.current.delete(l);
        };
      },
    }),
    [state, ingest],
  );
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

const OFFLINE: StreamApi = { state: 'closed', ingest: null, subscribe: () => () => undefined };

/** Outside a provider (isolated component tests) the stream reads as closed. */
export function useStream(): StreamApi {
  return useContext(Ctx) ?? OFFLINE;
}

/** Run `fn` for every stream event while the component is mounted. */
export function useStreamEvent(fn: Listener): void {
  const { subscribe } = useStream();
  const ref = useRef(fn);
  useEffect(() => {
    ref.current = fn;
  });
  useEffect(() => subscribe((ev) => ref.current(ev)), [subscribe]);
}
