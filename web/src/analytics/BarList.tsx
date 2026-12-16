import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import s from './analytics.module.css';

export type BarRow = {
  key: string;
  label: ReactNode;
  value: number;
  valueLabel: string;
  /** Secondary text on the right, for example a share or a count. */
  detail?: string;
  color?: string;
  /** Portion of `value` drawn in the error colour (tool failures). */
  errorValue?: number;
  title?: string;
  /** Where the row goes on click. Rows without it are plain text. */
  to?: string;
};

/** Horizontal bars, largest first. Each row states its value as text. */
export function BarList({ rows, label }: { rows: BarRow[]; label: string }) {
  const max = rows.reduce((m, r) => Math.max(m, r.value), 0);
  return (
    <ol className={s.bars} aria-label={label}>
      {rows.map((r) => {
        const ratio = max > 0 ? r.value / max : 0;
        const errRatio = r.value > 0 && r.errorValue ? r.errorValue / r.value : 0;
        const body = (
          <>
            <div className={s.barHead}>
              <span className={s.barLabel}>{r.label}</span>
              {r.detail && <span className={s.barDetail}>{r.detail}</span>}
              <span className={`${s.barValue} num`}>{r.valueLabel}</span>
            </div>
            <div className={s.barTrack} aria-hidden>
              <div className={s.barFill} style={{ transform: `scaleX(${Math.max(ratio, 0.004)})`, background: r.color }}>
                {errRatio > 0 && <div className={s.barErr} style={{ transform: `scaleX(${Math.min(1, errRatio)})` }} />}
              </div>
            </div>
          </>
        );
        return (
          <li key={r.key} className={s.barRow} title={r.title}>
            {r.to ? (
              <Link to={r.to} className={s.barLink}>
                {body}
              </Link>
            ) : (
              body
            )}
          </li>
        );
      })}
    </ol>
  );
}
