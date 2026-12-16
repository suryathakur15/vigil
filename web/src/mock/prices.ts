/** Mock price table: bundled prices from the catalogue plus overrides saved through PUT /settings/prices. */
import type { PriceEntry } from '../lib/types';
import { MOCK_HOME, MODELS } from './catalog';

export const MOCK_PRICES_PATH = `${MOCK_HOME}/.vigil/prices.json`;
const MAX_ENTRIES = 200;
const MAX_PRICE = 100_000;

let overrides: PriceEntry[] = [];

/** One entry per catalogue model that has a price. Local models have none. */
export function bundledPrices(): PriceEntry[] {
  const seen = new Map<string, PriceEntry>();
  for (const m of MODELS) {
    if (m.provider === 'local' || seen.has(m.id)) continue;
    const [input = 0, output = 0, cache_read = 0, cache_write = 0] = m.price;
    seen.set(m.id, { match: m.id, provider: m.provider, input, output, cache_read, cache_write });
  }
  return [...seen.values()];
}

export const getOverrides = (): PriceEntry[] => overrides;

export function setOverrides(next: PriceEntry[]): void {
  overrides = next;
}

export function resetPrices(): void {
  overrides = [];
}

/** First match wins, overrides before bundled, as in the daemon. */
export function priceFor(model: string): PriceEntry | null {
  const id = model.toLowerCase();
  return [...overrides, ...bundledPrices()].find((p) => p.match !== '' && id.includes(p.match)) ?? null;
}

export type TokenCounts = { in: number; out: number; cache_read: number; cache_write: number };

/** Dollars per million tokens times tokens is exactly micro-dollars. */
export function costMicros(model: string, t: TokenCounts): number {
  const p = priceFor(model);
  if (!p) return 0;
  return Math.round(t.in * p.input + t.out * p.output + t.cache_read * p.cache_read + t.cache_write * p.cache_write);
}

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** Mirrors the daemon's checks so the UI's error path can be exercised. */
export function parsePriceBody(body: unknown): { entries: PriceEntry[] } | { error: string } {
  if (!isRecord(body) || !Array.isArray(body.models)) return { error: 'models must be an array' };
  if (body.models.length > MAX_ENTRIES) return { error: `at most ${MAX_ENTRIES} price entries are allowed` };
  const entries: PriceEntry[] = [];
  for (const [i, raw] of body.models.entries()) {
    if (!isRecord(raw)) return { error: `models[${i}] must be an object` };
    const match = typeof raw.match === 'string' ? raw.match.trim().toLowerCase() : '';
    if (match === '') return { error: `models[${i}].match must not be empty` };
    const entry: PriceEntry = { match, provider: typeof raw.provider === 'string' ? raw.provider : '', input: 0, output: 0, cache_read: 0, cache_write: 0 };
    for (const field of ['input', 'output', 'cache_read', 'cache_write'] as const) {
      const n = raw[field];
      if (typeof n !== 'number' || !Number.isFinite(n) || n < 0 || n > MAX_PRICE) {
        return { error: `models[${i}].${field} must be between 0 and ${MAX_PRICE}` };
      }
      entry[field] = n;
    }
    entries.push(entry);
  }
  return { entries };
}
