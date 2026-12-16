import { ArrowRight, Sparkle } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { BarList, type BarRow } from '../analytics/BarList';
import { bytes, compact, cost, counted, dateTime, exact, modelLabel, percent, projectName, relativeTime, shortPath } from '../lib/format';
import { DAY_MS } from '../lib/range';
import type { BreakdownRow, Fact, Health, Session, Source, ToolStat, VaultStatus } from '../lib/types';
import { Badge, TabPanel, Tabs } from '../ui/controls';
import { QueryBoundary, Skeleton } from '../ui/feedback';
import { Card, SourceBadge } from '../ui/surfaces';
import { periodPhrase, sourceHealth, topBy, VERIFY_STALE_MS, type PeriodDays } from './dashboard';
import s from './pulse.module.css';

type QueryLike<V> = { data: V | undefined; error: unknown; isPending: boolean; isError: boolean; refetch: () => unknown };

/** Rows in every home-page list: fixed and small, with a link to the full screen instead of a scrollbar. */
export const HOME_ROWS = 5;

export function SeeAll({ to, children }: { to: string; children: string }) {
  return (
    <Link to={to} className={s.cardLink}>
      {children} <ArrowRight size={12} aria-hidden />
    </Link>
  );
}

/** "Where did I leave off?" The latest session of each recent project, one click from open. */
export function ContinueCard({ sessions, now, loading }: { sessions: Session[]; now: number; loading: boolean }) {
  return (
    <Card title="Continue where you left off" subtitle="The latest session in each project" className={s.spanWide} actions={<SeeAll to="/sessions">All sessions</SeeAll>} pad={false}>
      {loading ? (
        <div className={s.cardPad} role="status" aria-label="Loading recent sessions">
          <Skeleton height={196} radius={10} />
        </div>
      ) : sessions.length === 0 ? (
        <p className={s.quiet}>Sessions appear here once an agent tool has run in a project.</p>
      ) : (
        <ul className={s.continueList} aria-label="Latest session in each project">
          {sessions.map((x) => (
            <li key={x.id}>
              <Link to={`/sessions/${encodeURIComponent(x.id)}`} className={s.continueRow}>
                <SourceBadge source={x.source} showLabel={false} size="sm" />
                <span className={s.continueMain}>
                  <span className={`${s.continueTitle} truncate`}>{x.title || 'Untitled session'}</span>
                  <span className={`${s.continueMeta} truncate`}>
                    <span className={s.continueProject} title={shortPath(x.cwd)}>
                      {projectName(x.cwd)}
                    </span>
                    {x.git_branch && <span className="mono">{x.git_branch}</span>}
                    <span className="num">{counted(x.message_count, 'message')}</span>
                    {x.errors > 0 && (
                      <span className={s.continueErr}>
                        {exact(x.errors)} {x.errors === 1 ? 'error' : 'errors'}
                      </span>
                    )}
                  </span>
                </span>
                <time className={`${s.continueWhen} num`} dateTime={new Date(x.last_at).toISOString()} title={dateTime(x.last_at, now)}>
                  {relativeTime(x.last_at, now)}
                </time>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

const SPEND_TABS = [
  { value: 'model', label: 'By model' },
  { value: 'project', label: 'By project' },
] as const;

function spendRows(rows: BreakdownRow[], total: number, name: (key: string) => string, title: (key: string) => string, to: (key: string) => string): BarRow[] {
  return topBy(rows.filter((r) => r.key !== ''), (r) => r.cost_micros, HOME_ROWS).map((r) => ({
    key: r.key,
    label: name(r.key),
    value: r.cost_micros,
    valueLabel: cost(r.cost_micros),
    detail: total > 0 ? percent(r.cost_micros / total) : undefined,
    title: `${title(r.key)}: ${counted(r.sessions, 'session')}`,
    to: to(r.key),
  }));
}

type SpendProps = { days: PeriodDays; total: number | undefined; models: QueryLike<BreakdownRow[]>; projects: QueryLike<BreakdownRow[]> };

/** "What is it costing me and where?" Top models and projects by estimated cost, as tabs. */
export function SpendCard({ days, total, models, projects }: SpendProps) {
  const [tab, setTab] = useState<string>('model');
  const empty = <p className={s.quiet}>No priced usage {periodPhrase(days)}.</p>;
  const list = (rows: BreakdownRow[], label: string, name: (k: string) => string, title: (k: string) => string, to: (k: string) => string) => {
    const bars = spendRows(rows, total ?? 0, name, title, to);
    return bars.length === 0 ? empty : <BarList rows={bars} label={label} />;
  };
  return (
    <Card title="Spend" subtitle={`Estimated cost ${periodPhrase(days)}`} className={s.spanNarrow} actions={<SeeAll to={`/analytics?days=${days}`}>Analytics</SeeAll>}>
      <div className={`${s.spendTotal} num`}>{total === undefined ? '–' : cost(total)}</div>
      <Tabs size="sm" label="Spend breakdown" value={tab} onChange={setTab} tabs={SPEND_TABS}>
        <TabPanel value="model">
          <QueryBoundary query={models} compactError errorTitle="Could not load spend by model" skeleton={<Skeleton height={170} radius={10} />}>
            {(rows) => list(rows, 'Top models by estimated cost', modelLabel, (k) => k, () => `/analytics?days=${days}`)}
          </QueryBoundary>
        </TabPanel>
        <TabPanel value="project">
          <QueryBoundary query={projects} compactError errorTitle="Could not load spend by project" skeleton={<Skeleton height={170} radius={10} />}>
            {(rows) => list(rows, 'Top projects by estimated cost', projectName, shortPath, (k) => `/sessions?project=${encodeURIComponent(k)}&days=${days}`)}
          </QueryBoundary>
        </TabPanel>
      </Tabs>
    </Card>
  );
}

const failRate = (t: ToolStat): number => (t.calls > 0 ? t.errors / t.calls : 0);

export function ToolsCard({ days, query }: { days: PeriodDays; query: QueryLike<ToolStat[]> }) {
  return (
    <Card title="Tools" subtitle="Calls, failed share in red" actions={<SeeAll to={`/analytics?tab=breakdown&days=${days}`}>All tools</SeeAll>}>
      <QueryBoundary
        query={query}
        compactError
        errorTitle="Could not load tool usage"
        skeleton={<Skeleton height={170} radius={10} />}
        isEmpty={(d) => d.every((x) => x.calls === 0)}
        empty={<p className={s.quiet}>No tool calls {periodPhrase(days)}.</p>}
      >
        {(tools) => (
          <BarList
            label="Top tools by number of calls"
            rows={topBy(tools, (t) => t.calls, HOME_ROWS).map((t) => ({
              key: t.name,
              label: (
                <span className={s.toolLabel}>
                  <span className="mono">{t.name}</span>
                  {failRate(t) >= 0.05 && <Badge tone={failRate(t) >= 0.1 ? 'err' : 'warn'}>{percent(failRate(t))} fail</Badge>}
                </span>
              ),
              value: t.calls,
              valueLabel: compact(t.calls),
              detail: t.errors > 0 ? `${exact(t.errors)} failed` : 'none failed',
              errorValue: t.errors,
              title: `${exact(t.calls)} calls, ${exact(t.errors)} failed (${percent(failRate(t), 1)})`,
              to: `/analytics?tab=breakdown&days=${days}`,
            }))}
          />
        )}
      </QueryBoundary>
    </Card>
  );
}

export function HoursCard({ days, byHour, loading }: { days: PeriodDays; byHour: number[] | undefined; loading: boolean }) {
  const hours = byHour ?? [];
  const max = Math.max(1, ...hours);
  const total = hours.reduce((a, b) => a + b, 0);
  const peak = hours.indexOf(Math.max(...hours));
  return (
    <Card title={days === 1 ? 'Today by hour' : 'Activity by hour'} subtitle="Messages per hour of day" actions={<SeeAll to={`/analytics?tab=activity&days=${days}`}>Activity</SeeAll>}>
      {loading || byHour === undefined ? (
        <div role="status" aria-label="Loading activity by hour">
          <Skeleton height={104} radius={10} />
        </div>
      ) : (
        <figure className={s.hours}>
          <div className={s.hourBars} role="img" aria-label={total === 0 ? `No messages ${periodPhrase(days)}` : `${counted(total, 'message')} ${periodPhrase(days)}, busiest at ${String(peak).padStart(2, '0')}:00`}>
            {hours.map((n, h) => (
              <span key={h} className={s.hourBar} data-empty={n === 0} style={{ transform: `scaleY(${Math.max(0.04, n / max)})` }} title={`${String(h).padStart(2, '0')}:00 · ${counted(n, 'message')}`} />
            ))}
          </div>
          <figcaption className={s.hourAxis}>
            <span aria-hidden>00</span>
            <span aria-hidden>06</span>
            <span aria-hidden>12</span>
            <span aria-hidden>18</span>
            <span aria-hidden>24</span>
          </figcaption>
          <p className={s.hourSummary}>{total === 0 ? `No messages ${periodPhrase(days)}.` : `${counted(total, 'message')}, busiest around ${String(peak).padStart(2, '0')}:00.`}</p>
        </figure>
      )}
    </Card>
  );
}

export function FactCard({ query, day }: { query: QueryLike<Fact[]>; day: number }) {
  return (
    <Card title="Fact of the day" actions={<SeeAll to="/facts">All facts</SeeAll>}>
      <QueryBoundary
        query={query}
        compactError
        errorTitle="Could not load facts"
        skeleton={<Skeleton height={70} radius={10} />}
        isEmpty={(f) => f.length === 0}
        empty={<p className={s.quiet}>Facts appear once there is some history to draw on.</p>}
      >
        {(list) => {
          const fact = list[Math.floor(day / DAY_MS) % list.length];
          if (!fact) return null;
          return (
            <div className={s.fact}>
              <span className={s.factIcon}>
                <Sparkle size={16} aria-hidden />
              </span>
              <div>
                <div className={s.factTitle}>{fact.title}</div>
                <div className={`${s.factValue} num`}>{fact.value}</div>
                <p className={s.factDetail}>{fact.detail}</p>
              </div>
            </div>
          );
        }}
      </QueryBoundary>
    </Card>
  );
}

type HealthProps = { health: Health | undefined; vault: VaultStatus | undefined; sources: Source[] | undefined; now: number };

/** "Is my archive healthy?" One line: records, last verification, last snapshot, sources. */
export function ArchiveHealth({ health, vault, sources, now }: HealthProps) {
  const src = sources ? sourceHealth(sources) : undefined;
  const verify = vault?.last_verify;
  const records = vault?.vault.records ?? health?.vault_records;
  return (
    <section className={s.health} aria-label="Archive health">
      <h2 className={s.healthTitle}>Archive</h2>
      <dl className={s.healthList}>
        <div>
          <dt>Records</dt>
          <dd className="num">{records === undefined ? '–' : exact(records)}</dd>
        </div>
        <div>
          <dt>Size</dt>
          <dd className="num">{vault === undefined ? '–' : bytes(vault.vault.sealed_bytes + vault.vault.active_bytes)}</dd>
        </div>
        <div>
          <dt>Last verified</dt>
          <dd data-tone={verify ? (!verify.ok ? 'err' : now - verify.at > VERIFY_STALE_MS ? 'warn' : 'ok') : vault ? 'warn' : undefined}>
            {vault === undefined ? '–' : verify ? `${relativeTime(verify.at, now)}, ${verify.ok ? 'no problems' : 'problems found'}` : 'never'}
          </dd>
        </div>
        <div>
          <dt>Last snapshot</dt>
          <dd>{vault === undefined ? '–' : vault.last_snapshot ? relativeTime(vault.last_snapshot.at, now) : 'none yet'}</dd>
        </div>
        <div>
          <dt>Sources</dt>
          <dd className="num" data-tone={src && src.watching > 0 ? (src.errors.length > 0 ? 'err' : 'ok') : undefined}>
            {src === undefined ? '–' : src.watching === 0 ? 'none with data yet' : `${src.ok} of ${src.watching} reading`}
          </dd>
        </div>
        {health?.machine.name && (
          <div>
            <dt>This computer</dt>
            <dd>{health.machine.name}</dd>
          </div>
        )}
      </dl>
      <SeeAll to="/vault">Vault</SeeAll>
    </section>
  );
}
