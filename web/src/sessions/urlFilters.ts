/**
 * Sessions filters in the address bar, so Back, reload and shared links keep them. A URL with any filter in it
 * describes the whole view (anything it leaves out is the default); a bare /sessions falls back to the last choice.
 */
import { DEFAULT_PREFS, type GroupBy, type SavedSessionFilters } from '../lib/prefs';
import { RANGE_PRESETS } from '../lib/range';

export const DEFAULT_FILTERS: SavedSessionFilters = DEFAULT_PREFS.sessionFilters;

const KEYS = ['source', 'client', 'model', 'project', 'errors', 'subagents', 'days', 'group', 'q'] as const;
const GROUPS: readonly GroupBy[] = ['day', 'project', 'none'];

export type UrlView = { filters: SavedSessionFilters; q: string };

/** The view a URL describes, or null when it names no filter at all. Values that make no sense are ignored. */
export function viewFromParams(params: URLSearchParams): UrlView | null {
  if (!KEYS.some((k) => params.has(k))) return null;
  const days = Number(params.get('days'));
  const group = params.get('group');
  return {
    filters: {
      ...DEFAULT_FILTERS,
      source: params.get('source') ?? '',
      client: params.get('client') ?? '',
      model: params.get('model') ?? '',
      project: params.get('project') ?? '',
      errors: params.get('errors') === '1',
      subagents: params.get('subagents') === '1',
      rangeDays: RANGE_PRESETS.some((p) => p.days === days) ? days : DEFAULT_FILTERS.rangeDays,
      groupBy: GROUPS.find((g) => g === group) ?? DEFAULT_FILTERS.groupBy,
    },
    q: params.get('q') ?? '',
  };
}

/** The URL for a view: only what differs from the default, in a stable order. */
export function paramsFromView({ filters: f, q }: UrlView): URLSearchParams {
  const p = new URLSearchParams();
  if (f.source) p.set('source', f.source);
  if (f.client) p.set('client', f.client);
  if (f.model) p.set('model', f.model);
  if (f.project) p.set('project', f.project);
  if (f.errors) p.set('errors', '1');
  if (f.subagents) p.set('subagents', '1');
  if (f.rangeDays !== DEFAULT_FILTERS.rangeDays) p.set('days', String(f.rangeDays));
  if (f.groupBy !== DEFAULT_FILTERS.groupBy) p.set('group', f.groupBy);
  if (q.trim()) p.set('q', q.trim());
  return p;
}
