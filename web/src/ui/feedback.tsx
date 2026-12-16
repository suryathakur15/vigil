import { AlertTriangle, Copy, RefreshCw } from 'lucide-react';
import type { CSSProperties, ReactNode } from 'react';
import { ApiError, errorMessage } from '../lib/api';
import { Button } from './controls';
import s from './feedback.module.css';

type SkeletonProps = { width?: number | string; height?: number | string; radius?: number; style?: CSSProperties };

export function Skeleton({ width = '100%', height = 14, radius = 6, style }: SkeletonProps) {
  return <span className={s.skeleton} style={{ width, height, borderRadius: radius, ...style }} aria-hidden />;
}

/** Rows shaped like a table while it loads. */
export function SkeletonRows({ rows = 8, label = 'Loading' }: { rows?: number; label?: string }) {
  return (
    <div role="status" aria-label={label} className={s.rows}>
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} className={s.row}>
          <Skeleton width={18} height={18} radius={9} />
          <Skeleton width={`${34 + ((i * 17) % 30)}%`} />
          <Skeleton width={90} style={{ marginLeft: 'auto' }} />
          <Skeleton width={56} />
        </div>
      ))}
    </div>
  );
}

type EmptyProps = { icon?: ReactNode; title: string; children?: ReactNode; action?: ReactNode };

/** Says why there is nothing here and what to do about it. */
export function EmptyState({ icon, title, children, action }: EmptyProps) {
  return (
    <div className={s.state}>
      {icon && <div className={s.stateIcon}>{icon}</div>}
      <h3 className={s.stateTitle}>{title}</h3>
      {children && <p className={s.stateBody}>{children}</p>}
      {action && <div className={s.stateActions}>{action}</div>}
    </div>
  );
}

type ErrorProps = { error: unknown; onRetry?: () => void; title?: string; compact?: boolean };

function copyDetails(error: unknown): void {
  const details =
    error instanceof ApiError
      ? `${error.code} (HTTP ${error.status}): ${error.message}`
      : error instanceof Error
        ? `${error.name}: ${error.message}`
        : String(error);
  navigator.clipboard.writeText(details).catch((err: unknown) => {
    console.warn('vigil: could not copy error details', err);
  });
}

/** Plain message, retry, copy details. */
export function ErrorState({ error, onRetry, title = 'Could not load this', compact }: ErrorProps) {
  return (
    <div className={`${s.state} ${compact ? s.compact : ''}`} role="alert">
      <div className={`${s.stateIcon} ${s.errIcon}`}>
        <AlertTriangle size={18} />
      </div>
      <h3 className={s.stateTitle}>{title}</h3>
      <p className={s.stateBody}>{errorMessage(error)}</p>
      <div className={s.stateActions}>
        {onRetry && (
          <Button variant="secondary" size="sm" icon={<RefreshCw />} onClick={onRetry}>
            Retry
          </Button>
        )}
        <Button variant="ghost" size="sm" icon={<Copy />} onClick={() => copyDetails(error)}>
          Copy details
        </Button>
      </div>
    </div>
  );
}

type LiveDotProps = { tone?: 'ok' | 'warn' | 'err' | 'idle' | 'accent'; pulse?: boolean; label?: string };

export function LiveDot({ tone = 'ok', pulse, label }: LiveDotProps) {
  return (
    <span className={`${s.dot} ${s[`dot_${tone}`]} ${pulse ? s.pulse : ''}`} role={label ? 'img' : undefined} aria-label={label} />
  );
}

export function LiveIndicator({ paused }: { paused?: boolean }) {
  return (
    <span className={s.live}>
      <LiveDot tone={paused ? 'idle' : 'ok'} pulse={!paused} />
      {paused ? 'Paused' : 'Live'}
    </span>
  );
}

type QueryLike<V> = { data: V | undefined; error: unknown; isPending: boolean; isError: boolean; refetch: () => unknown };

type BoundaryProps<V> = {
  query: QueryLike<V>;
  skeleton: ReactNode;
  isEmpty?: (data: V) => boolean;
  empty?: ReactNode;
  errorTitle?: string;
  compactError?: boolean;
  children: (data: V) => ReactNode;
};

/** The four states every data view needs: loading, error, empty and content. */
export function QueryBoundary<V>({ query, skeleton, isEmpty, empty, errorTitle, compactError, children }: BoundaryProps<V>) {
  if (query.data === undefined) {
    if (query.isError) {
      return <ErrorState error={query.error} onRetry={() => void query.refetch()} title={errorTitle} compact={compactError} />;
    }
    return <>{skeleton}</>;
  }
  if (isEmpty?.(query.data) && empty) return <>{empty}</>;
  return <>{children(query.data)}</>;
}
