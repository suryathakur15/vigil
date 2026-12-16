import { describe, expect, it } from 'vitest';
import { DEFAULT_FILTERS, paramsFromView, viewFromParams } from './urlFilters';

describe('Sessions filters in the URL', () => {
  it('reads nothing from a URL without filters, so the last choice applies', () => {
    expect(viewFromParams(new URLSearchParams(''))).toBeNull();
    expect(viewFromParams(new URLSearchParams('m=4'))).toBeNull();
  });

  it('reads a full view, with defaults for what the URL leaves out', () => {
    const v = viewFromParams(new URLSearchParams('project=%2Fwork%2Fapi&errors=1&days=7'));
    expect(v).toEqual({ filters: { ...DEFAULT_FILTERS, project: '/work/api', errors: true, rangeDays: 7 }, q: '' });
  });

  it('ignores values that make no sense', () => {
    const v = viewFromParams(new URLSearchParams('days=13&group=weekly&errors=yes'));
    expect(v?.filters).toEqual(DEFAULT_FILTERS);
  });

  it('writes only what differs from the default and round-trips', () => {
    const view = { filters: { ...DEFAULT_FILTERS, client: 'Claude Desktop', subagents: true, groupBy: 'project' as const, rangeDays: 30 }, q: ' vault ' };
    const p = paramsFromView(view);
    expect(p.toString()).toBe('client=Claude+Desktop&subagents=1&days=30&group=project&q=vault');
    expect(viewFromParams(p)).toEqual({ ...view, q: 'vault' });
    expect(paramsFromView({ filters: DEFAULT_FILTERS, q: '' }).toString()).toBe('');
  });
});
