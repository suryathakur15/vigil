import { useId, useMemo } from 'react';
import { compact, counted, exact } from '../lib/format';
import type { HeatDay } from '../lib/types';
import s from './vault.module.css';

const W = 600;
const H = 140;

type Point = { day: string; total: number };

/** Running total of messages per active day. */
export function cumulativeMessages(days: HeatDay[]): Point[] {
  let total = 0;
  return [...days]
    .sort((a, b) => a.day.localeCompare(b.day))
    .map((d) => {
      total += d.messages;
      return { day: d.day, total };
    });
}

/**
 * Hand-drawn area chart of messages archived over time. This is the count of
 * indexed messages by day of activity, not bytes on disk: the API has no
 * storage history.
 */
export function GrowthChart({ days }: { days: HeatDay[] }) {
  // useId output can contain characters that are awkward inside url(#…).
  const gradient = `growth${useId().replace(/[^a-zA-Z0-9]/g, '')}`;
  const points = useMemo(() => cumulativeMessages(days), [days]);
  const first = points[0];
  const last = points[points.length - 1];
  if (!first || !last) return null;

  const t0 = new Date(`${first.day}T00:00:00`).getTime();
  const t1 = new Date(`${last.day}T00:00:00`).getTime();
  const span = Math.max(1, t1 - t0);
  const max = Math.max(1, last.total);
  const xy = points.map((p) => {
    const x = ((new Date(`${p.day}T00:00:00`).getTime() - t0) / span) * W;
    const y = H - (p.total / max) * (H - 8) - 2;
    return `${x.toFixed(1)},${y.toFixed(1)}`;
  });
  const line = `M${xy.join(' L')}`;
  const area = `${line} L${W},${H} L0,${H} Z`;

  return (
    <figure className={s.growth}>
      <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" className={s.growthSvg} role="img" aria-labelledby={`${gradient}-t`}>
        <title id={`${gradient}-t`}>
          {`Messages archived grew from ${exact(first.total)} on ${first.day} to ${exact(last.total)} on ${last.day}.`}
        </title>
        <defs>
          <linearGradient id={gradient} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor="var(--accent)" stopOpacity="0.35" />
            <stop offset="1" stopColor="var(--accent)" stopOpacity="0" />
          </linearGradient>
        </defs>
        <path d={area} fill={`url(#${gradient})`} />
        <path d={line} fill="none" stroke="var(--accent-strong)" strokeWidth="2" vectorEffect="non-scaling-stroke" strokeLinejoin="round" />
      </svg>
      <figcaption className={s.growthAxis}>
        <span>{first.day}</span>
        <span className="num">{counted(last.total, 'message', undefined, compact)}</span>
        <span>{last.day}</span>
      </figcaption>
    </figure>
  );
}
