/** Pure form logic for the price override editor: text rows in, validated `PriceEntry` values out. */
import type { ModelInfo, PriceEntry } from '../lib/types';

export const PRICE_FIELDS = ['input', 'output', 'cache_read', 'cache_write'] as const;
export type PriceField = (typeof PRICE_FIELDS)[number];
export const PRICE_LABELS: Record<PriceField, string> = { input: 'Input', output: 'Output', cache_read: 'Cache read', cache_write: 'Cache write' };

/** Limits enforced by PUT /settings/prices (docs/api.md). */
export const MAX_PRICE = 100_000;
export const MAX_ROWS = 200;

/** One editable row. Numbers stay text while they are being typed. */
export type PriceRow = { key: string; match: string; provider: string } & Record<PriceField, string>;

export type RowErrors = Partial<Record<'match' | PriceField, string>>;

export function rowsFromEntries(entries: PriceEntry[]): PriceRow[] {
  return entries.map((e, i) => ({
    key: `saved:${i}`,
    match: e.match,
    provider: e.provider,
    input: String(e.input),
    output: String(e.output),
    cache_read: String(e.cache_read),
    cache_write: String(e.cache_write),
  }));
}

export function blankRow(key: string, prefill: { match?: string; provider?: string } = {}): PriceRow {
  return { key, match: (prefill.match ?? '').toLowerCase(), provider: prefill.provider ?? '', input: '', output: '', cache_read: '', cache_write: '' };
}

/** A plain decimal between 0 and MAX_PRICE, or null. No signs, exponents or separators. */
export function parsePrice(text: string): number | null {
  const t = text.trim();
  if (!/^(\d+\.?\d*|\.\d+)$/.test(t)) return null;
  const n = Number(t);
  return Number.isFinite(n) && n >= 0 && n <= MAX_PRICE ? n : null;
}

const normalMatch = (match: string): string => match.trim().toLowerCase();

export type Validation = { rows: RowErrors[]; form: string | null; valid: boolean };

export function validateRows(rows: PriceRow[]): Validation {
  const seen = new Set<string>();
  const out = rows.map((row) => {
    const errors: RowErrors = {};
    const match = normalMatch(row.match);
    if (match === '') errors.match = 'Match text is required';
    else if (seen.has(match)) errors.match = `"${match}" is listed twice; only the first would be used`;
    seen.add(match);
    for (const f of PRICE_FIELDS) {
      if (parsePrice(row[f]) === null) errors[f] = `${PRICE_LABELS[f]} must be a number from 0 to ${MAX_PRICE}`;
    }
    return errors;
  });
  const form = rows.length > MAX_ROWS ? `At most ${MAX_ROWS} overrides can be saved` : null;
  return { rows: out, form, valid: form === null && out.every((e) => Object.keys(e).length === 0) };
}

/** Call only after `validateRows` passed; an unparsable price would become 0. */
export function entriesFromRows(rows: PriceRow[]): PriceEntry[] {
  return rows.map((row) => ({
    match: normalMatch(row.match),
    provider: row.provider.trim(),
    input: parsePrice(row.input) ?? 0,
    output: parsePrice(row.output) ?? 0,
    cache_read: parsePrice(row.cache_read) ?? 0,
    cache_write: parsePrice(row.cache_write) ?? 0,
  }));
}

/** Models seen with no price that no row in the editor would cover yet. */
export function unpricedModels(models: ModelInfo[], rows: PriceRow[]): ModelInfo[] {
  const matches = rows.map((r) => normalMatch(r.match)).filter((m) => m !== '');
  return models.filter((m) => !m.priced && !matches.some((x) => m.id.toLowerCase().includes(x)));
}
