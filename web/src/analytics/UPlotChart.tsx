import 'uplot/dist/uPlot.min.css';
import { useEffect, useRef, useState } from 'react';
import type uPlot from 'uplot';
import { compact, cost } from '../lib/format';
import { usePrefs } from '../app/prefs';
import { cumulative, type Metric, type Stacked } from './series';
import s from './analytics.module.css';

/** Resolve "var(--token)" to its computed colour so canvas can paint it. */
export function resolveColor(value: string, root: Element = document.documentElement): string {
  const name = /^var\((--[\w-]+)\)$/.exec(value.trim())?.[1];
  if (!name) return value;
  return getComputedStyle(root).getPropertyValue(name).trim() || value;
}

type Props = {
  data: Stacked;
  colors: string[];
  metric: Metric;
  height: number;
  onHover: (index: number | null) => void;
  label: string;
};

export const X_LABEL_HALF = 22;

export function buildOptions(U: typeof uPlot, p: Props, width: number): uPlot.Options {
  const text = resolveColor('var(--text-3)');
  const grid = resolveColor('var(--stroke)');
  const font = '11px "Inter Variable", system-ui, sans-serif';
  const fmt = (v: number): string => (p.metric === 'cost' ? cost(v) : compact(v));
  const bars = U.paths.bars?.({ size: [0.72, 28], radius: 0.18 });
  const n = p.data.groups.length;
  // Tallest running total first, so each lower band paints over the one above it.
  const series: uPlot.Series[] = Array.from({ length: n }, (_, i) => {
    const g = n - 1 - i;
    const color = resolveColor(p.colors[g] ?? 'var(--series-7)');
    return { label: p.data.groups[g] ?? '', stroke: color, fill: color, width: 0, paths: bars, points: { show: false } };
  });
  return {
    width,
    height: p.height,
    // The last x label is centred on the right edge; room for half a date ("12/15") keeps it whole.
    padding: [8, X_LABEL_HALF, 0, 0],
    legend: { show: false },
    cursor: { y: false, points: { show: false }, drag: { x: false, y: false } },
    scales: { x: { time: true }, y: { range: (_u, _min, max) => [0, max > 0 ? max * 1.08 : 1] } },
    axes: [
      { stroke: text, font, grid: { show: false }, ticks: { show: false }, gap: 6 },
      { stroke: text, font, size: 52, grid: { stroke: grid, width: 1 }, ticks: { show: false }, values: (_u, vals) => vals.map(fmt) },
    ],
    series: [{}, ...series],
    hooks: { setCursor: [(u) => p.onHover(typeof u.cursor.idx === 'number' ? u.cursor.idx : null)] },
  };
}

/** Stacked bar time series drawn by uPlot. The library is loaded on demand. */
export function UPlotChart(props: Props) {
  const host = useRef<HTMLDivElement>(null);
  const { resolvedTheme, prefs } = usePrefs();
  const [failed, setFailed] = useState(false);
  const latest = useRef(props);
  useEffect(() => {
    latest.current = props;
  });
  const { data, colors, metric, height } = props;

  useEffect(() => {
    const el = host.current;
    if (!el) return;
    let plot: uPlot | null = null;
    let observer: ResizeObserver | null = null;
    let live = true;

    import('uplot').then(
      ({ default: U }) => {
        if (!live) return;
        try {
          const stacked = cumulative(data.values);
          const rows = stacked.slice().reverse();
          const xs = data.times.map((t) => Math.round(t / 1000));
          const p = { ...latest.current, data, colors, metric, height, onHover: (i: number | null) => latest.current.onHover(i) };
          plot = new U(buildOptions(U, p, Math.max(el.clientWidth, 240)), [xs, ...rows], el);
          setFailed(false);
          observer = new ResizeObserver(() => {
            if (plot && el.clientWidth > 0) plot.setSize({ width: el.clientWidth, height });
          });
          observer.observe(el);
        } catch (err) {
          console.warn('vigil: the chart could not be drawn', err);
          setFailed(true);
        }
      },
      (err: unknown) => {
        console.warn('vigil: the chart library failed to load', err);
        if (live) setFailed(true);
      },
    );

    return () => {
      live = false;
      observer?.disconnect();
      plot?.destroy();
    };
    // Theme, accent and density change the resolved colours, so the plot is rebuilt.
  }, [data, colors, metric, height, resolvedTheme, prefs.accent, prefs.density]);

  return (
    <div className={s.plotWrap} style={{ minHeight: height }}>
      <div ref={host} className={s.plot} role="img" aria-label={props.label} onMouseLeave={() => props.onHover(null)} />
      {failed && <p className={s.plotFailed}>The chart could not be drawn here. The table view has the same numbers.</p>}
    </div>
  );
}
