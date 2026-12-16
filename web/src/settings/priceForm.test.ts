import { describe, expect, it } from 'vitest';
import { blankRow, entriesFromRows, parsePrice, rowsFromEntries, unpricedModels, validateRows, type PriceRow } from './priceForm';

const row = (patch: Partial<PriceRow> = {}): PriceRow => ({ key: 'k', match: 'opus', provider: 'anthropic', input: '15', output: '75', cache_read: '1.5', cache_write: '18.75', ...patch });

describe('parsePrice', () => {
  it.each([['0', 0], ['3', 3], [' 1.25 ', 1.25], ['.5', 0.5], ['100000', 100_000]])('accepts %s', (text, n) => expect(parsePrice(text)).toBe(n));
  it.each(['', ' ', '-1', '100000.01', '1e3', '1,5', 'abc', '$3', 'NaN', 'Infinity'])('rejects %j', (text) => expect(parsePrice(text)).toBeNull());
});

describe('validateRows', () => {
  it('passes good rows and an empty list', () => {
    expect(validateRows([row()]).valid).toBe(true);
    expect(validateRows([]).valid).toBe(true);
  });
  it('requires match text and numbers from 0 to 100000', () => {
    const v = validateRows([row({ match: '  ', input: '', output: '-2', cache_read: '100001' })]);
    expect(v.valid).toBe(false);
    expect(Object.keys(v.rows[0]!).sort()).toEqual(['cache_read', 'input', 'match', 'output']);
    expect(v.rows[0]!.output).toMatch(/0 to 100000/);
  });
  it('flags a repeated match, ignoring case and spaces', () => {
    const v = validateRows([row(), row({ key: 'k2', match: ' OPUS ' })]);
    expect(v.rows[0]).toEqual({});
    expect(v.rows[1]!.match).toMatch(/listed twice/);
  });
  it('refuses more than 200 rows', () => {
    const v = validateRows(Array.from({ length: 201 }, (_, i) => row({ key: String(i), match: `m${i}` })));
    expect(v.form).toMatch(/At most 200/);
    expect(v.valid).toBe(false);
  });
});

describe('rows and entries', () => {
  it('round-trips and normalises the match to lower case', () => {
    const entry = { match: 'gpt-5', provider: 'openai', input: 1.25, output: 10, cache_read: 0.125, cache_write: 0 };
    expect(entriesFromRows(rowsFromEntries([entry]))).toEqual([entry]);
    expect(entriesFromRows([row({ match: ' Claude-Opus ', provider: ' anthropic ' })])[0]).toMatchObject({ match: 'claude-opus', provider: 'anthropic', cache_write: 18.75 });
  });
  it('pre-fills a row for a model and leaves prices for the user', () => {
    expect(blankRow('n', { match: 'Local-Qwen', provider: 'local' })).toMatchObject({ match: 'local-qwen', provider: 'local', input: '' });
  });
  it('lists unpriced models that no row covers yet', () => {
    const models = [{ id: 'a-1', provider: 'x', priced: true }, { id: 'Local-Qwen-Coder', provider: 'local', priced: false }, { id: 'other', provider: '', priced: false }];
    expect(unpricedModels(models, []).map((m) => m.id)).toEqual(['Local-Qwen-Coder', 'other']);
    expect(unpricedModels(models, [row({ match: 'qwen' }), row({ match: '' })]).map((m) => m.id)).toEqual(['other']);
  });
});
