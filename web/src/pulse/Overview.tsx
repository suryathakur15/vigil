import { useShowCost } from '../app/prefs';
import { AlertTriangle, ArrowDownRight, ArrowUpRight, CircleCheck, CircleX } from 'lucide-react';
import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { BarList } from '../analytics/BarList';
import { compact, cost, counted, percent, projectName, relativeTime, shortPath } from '../lib/format';
import type { BreakdownRow, Source } from '../lib/types';
import { QueryBoundary, Skeleton, LiveDot } from '../ui/feedback';
import { Card, SourceBadge, Sparkline } from '../ui/surfaces';
import { periodPhrase, topBy, type AttentionItem, type PeriodDays } from './dashboard';
import { HOME_ROWS, SeeAll } from './Panels';
import s from './pulse.module.css';

type QueryLike<V> = { data: V | undefined; error: unknown; isPending: boolean; isError: boolean; refetch: () => unknown };

type TileProps = {
  label: string;
  value: string;
  /** Change against the previous period as a ratio; null when there is no baseline. */
  delta: number | null;
  /** True when a rise is bad (cost, errors). */
  invert?: boolean;
  icon: ReactNode;
  spark?: ReadonlyArray<number>;
  to: string;
  /** What a click shows, for the accessible name. */
  goes: string;
  title?: string;
};

/** One number for the period, its change, its trend, and a click through to the detail. */
export function Tile({ label, value, delta, invert, icon, spark, to, goes, title }: TileProps) {
  const up = (delta ?? 0) >= 0;
  const good = invert ? !up : up;
  const change = delta !== null && Number.isFinite(delta);
  return (
    <Link to={to} className={s.tile} title={title}>
      <span className={s.tileLabel}>
        {icon}
        {label}
      </span>
      <span className={s.tileRow}>
        <span className={`${s.tileValue} num`}>{value}</span>
        {change && (
          <span className={`${s.tileDelta} num`} data-good={good}>
            {up ? <ArrowUpRight size={12} aria-hidden /> : <ArrowDownRight size={12} aria-hidden />}
            <span className="sr-only">{up ? 'up' : 'down'} </span>
            {percent(Math.abs(delta ?? 0))}
          </span>
        )}
      </span>
      {spark && <Sparkline values={spark} />}
      <span className="sr-only">. {goes}</span>
    </Link>
  );
}

type AttentionProps = { items: AttentionItem[]; ready: boolean; days: PeriodDays };

/** "Does anything need me?" Each row goes to the place that fixes it; one calm line when there is nothing. */
export function AttentionCard({ items, ready, days }: AttentionProps) {
  return (
    <Card
      className={s.spanAttention}
      pad={false}
      title={
        <>
          Needs attention
          {items.length > 0 && <span className={`${s.sectionCount} ${s.countWarn} num`}>{items.length}</span>}
        </>
      }
    >
      {items.length === 0 ? (
        ready ? (
          <p className={s.allClear} role="status">
            <CircleCheck size={15} aria-hidden />
            Nothing needs your attention {periodPhrase(days)}.
          </p>
        ) : (
          <div className={s.cardPad} role="status" aria-label="Loading what needs attention">
            <Skeleton height={120} radius={10} />
          </div>
        )
      ) : (
        <ul className={s.attentionList} aria-label="Things that need attention">
          {items.map((item) => (
            <li key={`${item.kind}:${item.title}`}>
              <Link to={item.to} className={s.attentionRow} data-tone={item.tone}>
                <span className={s.attentionIcon}>{item.tone === 'err' ? <CircleX size={15} aria-hidden /> : <AlertTriangle size={15} aria-hidden />}</span>
                <span className={s.attentionText}>
                  <span className={s.attentionTitle}>{item.title}</span>
                  <span className={s.attentionDetail}>{item.detail}</span>
                  <span className={s.attentionAction}>{item.action}</span>
                </span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

const sessionsFor = (path: string, days: PeriodDays): string => `/sessions?project=${encodeURIComponent(path)}&days=${days}`;

/** Where the work happened: projects by messages in the period. A row opens that project's sessions. */
export function ProjectsCard({ days, query }: { days: PeriodDays; query: QueryLike<BreakdownRow[]> }) {
  const showCost = useShowCost();
  return (
    <Card title="Most active projects" subtitle="By messages" actions={<SeeAll to="/projects">All projects</SeeAll>}>
      <QueryBoundary
        query={query}
        compactError
        errorTitle="Could not load projects"
        skeleton={<Skeleton height={170} radius={10} />}
        isEmpty={(d) => d.every((r) => r.messages === 0)}
        empty={<p className={s.quiet}>No activity {periodPhrase(days)}.</p>}
      >
        {(rows) => (
          <BarList
            label="Most active projects"
            rows={topBy(rows.filter((r) => r.key !== ''), (r) => r.messages, HOME_ROWS).map((r) => ({
              key: r.key,
              label: projectName(r.key),
              value: r.messages,
              valueLabel: compact(r.messages),
              // Work can be recorded in a folder a session later left; such a row has no sessions to open.
              detail:
                r.sessions > 0
                  ? `${counted(r.sessions, 'session')}${showCost ? ` · ${cost(r.cost_micros)}` : ''}`
                  : `${showCost ? `${cost(r.cost_micros)} · ` : ''}sessions moved on`,
              title: r.sessions > 0 ? shortPath(r.key) : `${shortPath(r.key)}: the sessions that worked here now end in another folder`,
              to: r.sessions > 0 ? sessionsFor(r.key, days) : undefined,
            }))}
          />
        )}
      </QueryBoundary>
    </Card>
  );
}

const TONE = { ok: 'ok', no_data: 'idle', error: 'err' } as const;
const STATE = { ok: 'reading', no_data: 'nothing yet', error: 'cannot read' } as const;

/** Which tools are being watched and when each last produced a record. */
export function SourcesCard({ query, now }: { query: QueryLike<Source[]>; now: number }) {
  return (
    <Card title="Sources" subtitle="Tools Vigil is watching" actions={<SeeAll to="/settings?tab=sources">All sources</SeeAll>} pad={false}>
      <QueryBoundary
        query={query}
        compactError
        errorTitle="Could not load sources"
        skeleton={
          <div className={s.cardPad}>
            <Skeleton height={170} radius={10} />
          </div>
        }
      >
        {(list) => {
          // Sources with something to say first: broken, then the most recently active.
          const rank = (x: Source): number => (x.status === 'error' ? 2 : x.status === 'ok' ? 1 : 0);
          const sorted = [...list].sort((a, b) => rank(b) - rank(a) || b.last_at - a.last_at);
          const shown = sorted.slice(0, HOME_ROWS);
          return (
            <>
              <ul className={s.sourceList} aria-label="Sources being watched">
                {shown.map((x) => (
                  <li key={x.id}>
                    <Link to="/settings?tab=sources" className={s.sourceRow} title={x.detail}>
                      <SourceBadge source={x.id} size="sm" />
                      <span className={s.sourceState} data-tone={TONE[x.status]}>
                        <LiveDot tone={TONE[x.status]} />
                        {x.status === 'ok' && x.last_at ? relativeTime(x.last_at, now) : STATE[x.status]}
                      </span>
                    </Link>
                  </li>
                ))}
              </ul>
              {sorted.length > shown.length && <p className={s.sourceMore}>and {sorted.length - shown.length} more</p>}
            </>
          );
        }}
      </QueryBoundary>
    </Card>
  );
}
