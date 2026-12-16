/** Fake EventSource: greets, then makes the live mock sessions grow every few seconds. */
import type { EventSourceLike } from '../lib/sse';
import { MOCK_VERSION } from './catalog';
import { getStore, recost } from './sessions';

type Listener = (ev: MessageEvent) => void;

const TICK_MS = 3500;
const IS_TEST = import.meta.env.MODE === 'test';

const openSources = new Set<MockEventSource>();

/** Send an event to every open mock stream, as the daemon does after a write. */
export function broadcast(type: string, data: unknown): void {
  openSources.forEach((src) => src.dispatch(type, data));
}

export class MockEventSource implements EventSourceLike {
  readyState = 0;
  onopen: ((ev: Event) => void) | null = null;
  onerror: ((ev: Event) => void) | null = null;
  readonly url: string;
  private listeners = new Map<string, Listener[]>();
  private timers: Array<ReturnType<typeof setTimeout>> = [];
  private tick = 0;

  constructor(url: string) {
    this.url = url;
    openSources.add(this);
    this.timers.push(
      setTimeout(() => {
        if (this.readyState === 2) return;
        this.readyState = 1;
        this.onopen?.(new Event('open'));
        this.emit('hello', { version: MOCK_VERSION });
        if (!IS_TEST) this.timers.push(setInterval(() => this.grow(), TICK_MS));
      }, 30),
    );
  }

  addEventListener(type: string, listener: Listener): void {
    this.listeners.set(type, [...(this.listeners.get(type) ?? []), listener]);
  }

  close(): void {
    this.readyState = 2;
    openSources.delete(this);
    this.timers.forEach((t) => clearTimeout(t));
    this.timers = [];
  }

  dispatch(type: string, data: unknown): void {
    if (this.readyState === 1) this.emit(type, data);
  }

  private emit(type: string, data: unknown): void {
    const ev = new MessageEvent(type, { data: JSON.stringify(data) });
    for (const l of this.listeners.get(type) ?? []) l(ev);
  }

  private grow(): void {
    const store = getStore();
    const live = store.liveIds();
    if (live.length === 0) return;
    this.tick += 1;
    const id = live[this.tick % live.length];
    const s = id ? store.get(id) : undefined;
    if (!s) return;
    const added = 1 + (this.tick % 3);
    const grown = {
      ...s,
      last_at: Date.now(),
      message_count: s.message_count + added,
      tool_calls: s.tool_calls + (added > 1 ? 1 : 0),
      tokens_in: s.tokens_in + 310 * added,
      tokens_out: s.tokens_out + 140 * added,
      cache_read: s.cache_read + 9000 * added,
    };
    store.update(s.id, { ...grown, cost_micros: recost(grown) });
    this.emit('sessions', { ids: [s.id], new_messages: added });
  }
}
