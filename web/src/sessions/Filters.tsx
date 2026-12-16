import { AlertTriangle, Bot, Search, X } from 'lucide-react';
import { modelLabel, projectName } from '../lib/format';
import type { GroupBy, SavedSessionFilters } from '../lib/prefs';
import { useModels, useProjects, useSources } from '../lib/queries';
import { RANGE_PRESETS } from '../lib/range';
import { sourceIdentity } from '../lib/sources';
import { Button, Chip, Segmented, TextInput } from '../ui/controls';
import { Select } from '../ui/overlays';
import s from './sessions.module.css';

type Props = {
  filters: SavedSessionFilters;
  onChange: (patch: Partial<SavedSessionFilters>) => void;
  query: string;
  onQuery: (q: string) => void;
};

const GROUPS: ReadonlyArray<{ value: GroupBy; label: string }> = [
  { value: 'day', label: 'Day' },
  { value: 'project', label: 'Project' },
  { value: 'none', label: 'None' },
];

/** Apps that keep their own record of the sessions they run. "none" is every session run any other way. */
const CLIENTS: ReadonlyArray<{ value: string; label: string }> = [
  { value: 'Claude Desktop', label: 'Claude Desktop' },
  { value: 'none', label: 'Terminal and other' },
];

export function isFiltered(f: SavedSessionFilters, query: string): boolean {
  return f.source !== '' || f.client !== '' || f.model !== '' || f.project !== '' || f.errors || f.subagents || f.rangeDays !== 0 || query !== '';
}

export function Filters({ filters: f, onChange, query, onQuery }: Props) {
  const sources = useSources();
  const models = useModels();
  const projects = useProjects();

  const sourceOptions = (sources.data ?? [])
    // Metadata sources (Claude Desktop) own no sessions; the app filter covers them.
    .filter((x) => x.kind !== 'metadata' && (x.sessions > 0 || x.id === f.source))
    .map((x) => {
      const id = sourceIdentity(x.id);
      const Icon = id.icon;
      return { value: x.id, label: id.label, icon: <Icon size={13} style={{ color: id.color }} aria-hidden /> };
    });
  const modelOptions = (models.data ?? []).map((m) => ({ value: m.id, label: modelLabel(m.id) }));
  const projectOptions = (projects.data ?? []).map((p) => ({ value: p.path, label: projectName(p.path) }));
  // A saved filter may point at something the lists no longer contain; keep it selectable.
  if (f.project && !projectOptions.some((o) => o.value === f.project)) projectOptions.push({ value: f.project, label: projectName(f.project) });
  if (f.model && !modelOptions.some((o) => o.value === f.model)) modelOptions.push({ value: f.model, label: modelLabel(f.model) });

  return (
    <div className={s.filters} role="search" aria-label="Session filters">
      <TextInput
        data-filter-input
        value={query}
        onChange={(e) => onQuery(e.target.value)}
        placeholder="Filter by title"
        aria-label="Filter by title"
        icon={<Search />}
        className={s.filterInput}
        trailing={
          query !== '' ? (
            <button type="button" className={s.clearInput} onClick={() => onQuery('')} aria-label="Clear the title filter">
              <X size={13} />
            </button>
          ) : undefined
        }
      />
      <Select label="Tool" allLabel="All tools" value={f.source} onChange={(source) => onChange({ source })} options={sourceOptions} />
      <Select label="App" allLabel="All apps" value={f.client} onChange={(client) => onChange({ client })} options={CLIENTS} />
      <Select label="Model" allLabel="All models" value={f.model} onChange={(model) => onChange({ model })} options={modelOptions} />
      <Select label="Project" allLabel="All projects" value={f.project} onChange={(project) => onChange({ project })} options={projectOptions} />
      <Select
        label="Date range"
        value={String(f.rangeDays)}
        onChange={(v) => onChange({ rangeDays: Number(v) || 0 })}
        options={RANGE_PRESETS.map((p) => ({ value: String(p.days), label: p.label }))}
      />
      <Chip selected={f.errors} onClick={() => onChange({ errors: !f.errors })} icon={<AlertTriangle />}>
        Has errors
      </Chip>
      <Chip selected={f.subagents} onClick={() => onChange({ subagents: !f.subagents })} icon={<Bot />}>
        Subagents
      </Chip>
      {isFiltered(f, query) && (
        <Button
          variant="ghost"
          size="sm"
          onClick={() => {
            onQuery('');
            onChange({ source: '', client: '', model: '', project: '', errors: false, subagents: false, rangeDays: 0 });
          }}
        >
          Clear
        </Button>
      )}
      <div className={s.groupBy}>
        <span className={s.groupLabel}>Group</span>
        <Segmented label="Group by" size="sm" value={f.groupBy} onChange={(groupBy) => onChange({ groupBy })} options={GROUPS} />
      </div>
    </div>
  );
}
