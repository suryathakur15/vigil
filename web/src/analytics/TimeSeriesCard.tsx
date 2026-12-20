import { useShowCost } from '../app/prefs';
import { useMemo, useState } from 'react';
import { compact, cost, dayLabel, modelLabel } from '../lib/format';
import { useTimeseries } from '../lib/queries';
import { seriesColor } from '../lib/sources';
import type { RangeFilters, TimePoint } from '../lib/types';
import { Segmented } from '../ui/controls';
import { ChartCard, type TableData } from './ChartCard';
import { OTHER, stackSeries, type Metric, type Stacked } from './series';
import { UPlotChart } from './UPlotChart';
import s from './analytics.module.css';

const METRICS = [
  { value: 'tokens', label: 'Tokens', title: 'Input and output tokens' },
  { value: 'cost', label: 'Cost', title: 'Estimated cost' },
] as const;

const fmt = (v: number, metric: Metric): string => (metric === 'cost' ? cost(v) : compact(v));
const name = (g: string): string => (g === OTHER ? OTHER : modelLabel(g));

function Chart({ stacked, metric }: { stacked: Stacked; metric: Metric }) {
  const [hover, setHover] = useState<number | null>(null);
  const colors = useMemo(() => stacked.groups.map((_, i) => seriesColor(i)), [stacked.groups]);
  const at = hover !== null && hover < stacked.times.length ? hover : null;
  const t = at === null ? undefined : stacked.times[at];
  return (
    <div>
      <ul className={s.legend} aria-label="Models">
        {stacked.groups.map((g, i) => (
          <li key={g} className={s.legendItem}>
            <span className={s.swatch} style={{ background: colors[i] }} aria-hidden />
            <span className="truncate">{name(g)}</span>
            <span className={`${s.legendValue} num`}>{fmt(at === null ? (stacked.totals[i] ?? 0) : (stacked.values[i]?.[at] ?? 0), metric)}</span>
          </li>
        ))}
      </ul>
      <p className={s.readout} aria-live="off">
        {t === undefined ? 'Totals for the range. Hover a bar for one day.' : dayLabel(t)}
      </p>
      <UPlotChart
        data={stacked}
        colors={colors}
        metric={metric}
        height={260}
        onHover={setHover}
        label={`Stacked bars of ${metric === 'cost' ? 'estimated cost' : 'tokens'} per day by model`}
      />
    </div>
  );
}

function toTable(stacked: Stacked, metric: Metric): TableData {
  return {
    columns: [{ label: 'Day' }, ...stacked.groups.map((g) => ({ label: name(g), numeric: true })), { label: 'Total', numeric: true }],
    rows: stacked.times
      .map((t, i) => {
        const cells = stacked.groups.map((_, g) => stacked.values[g]?.[i] ?? 0);
        return [dayLabel(t), ...cells.map((v) => fmt(v, metric)), fmt(cells.reduce((a, b) => a + b, 0), metric)];
      })
      .reverse(),
  };
}

export function TimeSeriesCard({ filters }: { filters: RangeFilters }) {
  const showCost = useShowCost();
  const [chosen, setMetric] = useState<Metric>('tokens');
  // With costs hidden there is no Cost choice, and a chart left on cost goes back to tokens.
  const metric: Metric = showCost ? chosen : 'tokens';
  const query = useTimeseries(filters, 'model');
  const stacked = useMemo(() => stackSeries(query.data ?? [], metric), [query.data, metric]);
  const total = stacked.totals.reduce((a, b) => a + b, 0);
  const top = stacked.groups[0];

  return (
    <ChartCard<TimePoint[]>
      title={metric === 'cost' ? 'Estimated cost over time' : 'Tokens over time'}
      subtitle={metric === 'cost' ? 'Per day, stacked by model' : 'Input and output tokens per day, stacked by model'}
      span={12}
      height={320}
      query={query}
      isEmpty={(d) => d.length === 0}
      summary={() =>
        `${fmt(total, metric)} ${metric === 'cost' ? 'estimated' : 'tokens'} across ${stacked.times.length} active days` +
        (top ? `; ${name(top)} accounts for the most.` : '.')
      }
      chart={() => <Chart stacked={stacked} metric={metric} />}
      table={() => toTable(stacked, metric)}
      actions={showCost ? <Segmented size="sm" label="Metric" value={metric} onChange={setMetric} options={METRICS} /> : undefined}
    />
  );
}
