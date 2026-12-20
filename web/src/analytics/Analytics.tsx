import { Coins, Hash, MessagesSquare, RotateCcw, Workflow } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { usePrefs, useShowCost } from '../app/prefs';
import { compact, cost, counted, delta, exact, modelLabel, projectName } from '../lib/format';
import { useModels, useOverview, useProjects, useSources } from '../lib/queries';
import { RANGE_PRESETS, rangeForDays, rangeLabel } from '../lib/range';
import { sourceIdentity } from '../lib/sources';
import type { Overview, RangeFilters } from '../lib/types';
import { useTabParam } from '../lib/tabParam';
import { Button, Segmented, TabPanel, Tabs } from '../ui/controls';
import { ErrorState, Skeleton } from '../ui/feedback';
import { Select } from '../ui/overlays';
import { Page, PageHeader, SourceBadge, StatCard } from '../ui/surfaces';
import { CacheCard, ModelCard, ProjectCard, SourceCard, ToolsCard } from './BreakdownCards';
import { HeatmapCard, HoursCard } from './Heatmaps';
import { TimeSeriesCard } from './TimeSeriesCard';
import s from './analytics.module.css';

/** One screen of cards per tab, so the page never grows into a long stack. The tab is kept in `?tab=`. */
const TAB_IDS = ['overview', 'breakdown', 'activity'] as const;
const TABS = [
  { value: 'overview', label: 'Overview' },
  { value: 'breakdown', label: 'Projects and tools' },
  { value: 'activity', label: 'Activity' },
] as const;

const RANGE_OPTIONS = RANGE_PRESETS.map((p) => ({ value: String(p.days), label: p.label }));

type Dims = { source: string; model: string; project: string };
const NO_DIMS: Dims = { source: '', model: '', project: '' };

function Stats({ overview, days }: { overview: Overview; days: number }) {
  const { current: c, previous: p } = overview;
  const hint = days > 0 ? `vs previous ${rangeLabel(days).toLowerCase()}` : 'all time';
  const d = (a: number, b: number): number | null => (days > 0 ? delta(a, b) : null);
  const showCost = useShowCost();
  return (
    <>
      <StatCard label="New sessions" title="Sessions started in this period" icon={<Workflow />} value={exact(c.sessions)} delta={d(c.sessions, p.sessions)} hint={hint} />
      <StatCard label="Turns" icon={<MessagesSquare />} value={compact(c.user_turns)} delta={d(c.user_turns, p.user_turns)} hint={counted(c.messages, 'message', undefined, compact)} title={`${exact(c.user_turns)} prompts`} />
      <StatCard
        label="Tokens"
        icon={<Hash />}
        value={compact(c.tokens_in + c.tokens_out)}
        delta={d(c.tokens_in + c.tokens_out, p.tokens_in + p.tokens_out)}
        hint={`${compact(c.tokens_in)} in · ${compact(c.tokens_out)} out`}
        title={`${exact(c.tokens_in)} input, ${exact(c.tokens_out)} output`}
      />
      {showCost && <StatCard label="Estimated cost" icon={<Coins />} value={cost(c.cost_micros)} delta={d(c.cost_micros, p.cost_micros)} invert hint={hint} />}
    </>
  );
}

export default function Analytics() {
  const { prefs, update } = usePrefs();
  const days = prefs.analyticsRangeDays;
  const [dims, setDims] = useState<Dims>(NO_DIMS);
  const [tab, setTab] = useTabParam(TAB_IDS);
  // Links such as /analytics?days=7 (from the home page) set the range once, then the URL is cleaned.
  const [params, setParams] = useSearchParams();
  const linkedDays = params.get('days');
  useEffect(() => {
    if (linkedDays === null) return;
    const n = Number(linkedDays);
    if (RANGE_PRESETS.some((p) => p.days === n)) update({ analyticsRangeDays: n });
    setParams(
      (cur) => {
        const next = new URLSearchParams(cur);
        next.delete('days');
        return next;
      },
      { replace: true },
    );
  }, [linkedDays, update, setParams]);
  const range = useMemo(() => rangeForDays(days), [days]);
  const filters = useMemo<RangeFilters>(
    () => ({ ...range, source: dims.source || undefined, model: dims.model || undefined, project: dims.project || undefined }),
    [range, dims],
  );
  const overview = useOverview(filters);
  const sources = useSources();
  const models = useModels();
  const projects = useProjects();
  const filtered = dims.source !== '' || dims.model !== '' || dims.project !== '';

  const sourceOptions = (sources.data ?? [])
    .filter((x) => x.sessions > 0)
    .map((x) => ({ value: x.id, label: sourceIdentity(x.id).label, icon: <SourceBadge source={x.id} showLabel={false} size="sm" /> }));
  const modelOptions = (models.data ?? []).map((m) => ({ value: m.id, label: modelLabel(m.id) }));
  const projectOptions = (projects.data ?? []).map((p) => ({ value: p.path, label: projectName(p.path) }));

  return (
    <Page width="wide">
      <PageHeader
        title="Analytics"
        subtitle={days > 0 ? `Last ${rangeLabel(days).toLowerCase()}, by last activity` : 'All recorded history'}
        actions={
          <>
            <Select label="Tool" allLabel="All tools" value={dims.source} onChange={(source) => setDims({ ...dims, source })} options={sourceOptions} />
            <Select label="Model" allLabel="All models" value={dims.model} onChange={(model) => setDims({ ...dims, model })} options={modelOptions} />
            <Select label="Project" allLabel="All projects" value={dims.project} onChange={(project) => setDims({ ...dims, project })} options={projectOptions} />
            {filtered && (
              <Button variant="ghost" size="sm" icon={<RotateCcw />} onClick={() => setDims(NO_DIMS)}>
                Clear
              </Button>
            )}
            <Segmented label="Date range" value={String(days)} onChange={(v) => update({ analyticsRangeDays: Number(v) })} options={RANGE_OPTIONS} />
          </>
        }
      />

      {filtered && (
        <p className={s.note} role="note">
          Tool, model and project filters apply to the totals and the time series. The other cards follow the date range only; the API does
          not filter them yet.
        </p>
      )}

      <section className={s.stats} aria-label="Totals">
        {overview.data ? (
          <Stats overview={overview.data} days={days} />
        ) : overview.isError ? (
          <div className={s.statsError}>
            <ErrorState error={overview.error} onRetry={() => void overview.refetch()} title="Could not load the totals" compact />
          </div>
        ) : (
          Array.from({ length: 4 }, (_, i) => <Skeleton key={i} height={118} radius={14} />)
        )}
      </section>

      <div className={s.tabs}>
        <Tabs label="Analytics sections" value={tab} onChange={setTab} tabs={TABS}>
          <TabPanel value="overview" className={s.grid}>
            <TimeSeriesCard filters={filters} />
            <SourceCard range={range} />
            <ModelCard range={range} />
            <CacheCard overview={overview.data} />
          </TabPanel>
          <TabPanel value="breakdown" className={s.grid}>
            <ProjectCard range={range} />
            <ToolsCard range={range} />
          </TabPanel>
          <TabPanel value="activity" className={s.grid}>
            <HeatmapCard range={range} />
            <HoursCard range={range} />
          </TabPanel>
        </Tabs>
      </div>
    </Page>
  );
}
