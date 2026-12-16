import { ArrowDownRight, ArrowUpRight } from 'lucide-react';
import type { CSSProperties, ReactNode } from 'react';
import { percent } from '../lib/format';
import { sourceIdentity } from '../lib/sources';
import { cx } from './controls';
import s from './surfaces.module.css';

type PageProps = { children: ReactNode; width?: 'normal' | 'wide' | 'narrow' };

/** Scrolling page body with the standard padding and max width. */
export function Page({ children, width = 'normal' }: PageProps) {
  return (
    <div className={s.scroll}>
      <div className={cx(s.page, s[width])}>{children}</div>
    </div>
  );
}

type PageHeaderProps = { title: string; subtitle?: ReactNode; actions?: ReactNode };

export function PageHeader({ title, subtitle, actions }: PageHeaderProps) {
  return (
    <header className={s.pageHeader}>
      <div className={s.pageHeading}>
        <h1 className={s.pageTitle}>{title}</h1>
        {subtitle && <p className={s.pageSubtitle}>{subtitle}</p>}
      </div>
      {actions && <div className={s.pageActions}>{actions}</div>}
    </header>
  );
}

type CardProps = {
  children: ReactNode;
  title?: ReactNode;
  subtitle?: ReactNode;
  actions?: ReactNode;
  pad?: boolean;
  className?: string;
  style?: CSSProperties;
  as?: 'section' | 'div' | 'article';
};

export function Card({ children, title, subtitle, actions, pad = true, className, style, as: Tag = 'section' }: CardProps) {
  return (
    <Tag className={cx(s.card, className)} style={style}>
      {(title || actions) && (
        <header className={s.cardHeader}>
          <div className={s.cardHeading}>
            {title && <h2 className={s.cardTitle}>{title}</h2>}
            {subtitle && <p className={s.cardSubtitle}>{subtitle}</p>}
          </div>
          {actions && <div className={s.cardActions}>{actions}</div>}
        </header>
      )}
      <div className={pad ? s.cardBody : undefined}>{children}</div>
    </Tag>
  );
}

type StatProps = {
  label: string;
  value: ReactNode;
  /** Change as a ratio (0.12 = +12%). null hides the delta. */
  delta?: number | null;
  /** True when a rise is bad (cost, errors). */
  invert?: boolean;
  hint?: ReactNode;
  icon?: ReactNode;
  title?: string;
  /** Values over the period, oldest first, drawn as a small trend line under the number. */
  spark?: ReadonlyArray<number>;
};

/** Points of a sparkline in a 100 × 24 box, oldest value on the left. A flat series sits on the baseline. */
export function sparkPoints(values: ReadonlyArray<number>): string {
  const max = Math.max(0, ...values);
  const step = values.length > 1 ? 100 / (values.length - 1) : 0;
  return values.map((v, i) => `${(i * step).toFixed(2)},${(max > 0 ? 22 - (Math.max(0, v) / max) * 20 : 22).toFixed(2)}`).join(' ');
}

/** Decorative trend line. The numbers it draws are stated as text next to it, so it is hidden from assistive tech. */
export function Sparkline({ values }: { values: ReadonlyArray<number> }) {
  if (values.length < 2) return null;
  const points = sparkPoints(values);
  return (
    <svg className={s.spark} viewBox="0 0 100 24" preserveAspectRatio="none" aria-hidden focusable="false">
      <polygon className={s.sparkArea} points={`0,24 ${points} 100,24`} />
      <polyline className={s.sparkLine} points={points} />
    </svg>
  );
}

export function StatCard({ label, value, delta, invert, hint, icon, title, spark }: StatProps) {
  const up = (delta ?? 0) >= 0;
  const good = invert ? !up : up;
  return (
    <div className={s.stat} title={title}>
      <div className={s.statLabel}>
        {icon}
        {label}
      </div>
      <div className={cx(s.statValue, 'num')}>{value}</div>
      <div className={s.statFoot}>
        {delta !== undefined && delta !== null && Number.isFinite(delta) && (
          <span className={cx(s.delta, good ? s.deltaGood : s.deltaBad, 'num')}>
            {up ? <ArrowUpRight size={13} /> : <ArrowDownRight size={13} />}
            {percent(Math.abs(delta))}
          </span>
        )}
        {hint && <span className={s.statHint}>{hint}</span>}
      </div>
      {spark && <Sparkline values={spark} />}
    </div>
  );
}

type MeterProps = { value: number; max?: number; label: string; tone?: 'accent' | 'ok' | 'warn' | 'err'; color?: string };

export function Meter({ value, max = 1, label, tone = 'accent', color }: MeterProps) {
  const ratio = max > 0 ? Math.min(1, Math.max(0, value / max)) : 0;
  return (
    <div className={s.meter} role="meter" aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(ratio * 100)}>
      <div className={cx(s.meterFill, s[`meter_${tone}`])} style={{ transform: `scaleX(${ratio})`, ...(color ? { background: color } : {}) }} />
    </div>
  );
}

type SourceBadgeProps = { source: string; showLabel?: boolean; size?: 'sm' | 'md'; /** Overrides the built-in label, e.g. with the daemon's name. */ label?: string };

/** Source identity: fixed hue, icon and label. Colour is never the only cue. */
export function SourceBadge({ source, showLabel = true, size = 'md', label }: SourceBadgeProps) {
  const known = sourceIdentity(source);
  const id = label ? { ...known, label } : known;
  const Icon = id.icon;
  return (
    <span className={cx(s.source, size === 'sm' && s.sourceSm)} style={{ '--src': id.color } as CSSProperties} title={id.label}>
      <span className={s.sourceIcon}>
        <Icon aria-hidden />
      </span>
      {showLabel ? <span className="truncate">{id.label}</span> : <span className="sr-only">{id.label}</span>}
    </span>
  );
}

type KeyValueProps = { items: ReadonlyArray<readonly [string, ReactNode]> };

export function KeyValues({ items }: KeyValueProps) {
  return (
    <dl className={s.kv}>
      {items.map(([k, v]) => (
        <div key={k} className={s.kvRow}>
          <dt>{k}</dt>
          <dd>{v}</dd>
        </div>
      ))}
    </dl>
  );
}
