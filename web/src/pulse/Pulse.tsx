import { Coins, Hash, MessagesSquare, Plus, TriangleAlert, Wrench, Zap } from 'lucide-react';
import { useMemo } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useNewSession } from '../app/launch';
import { useShowCost } from '../app/prefs';
import { useStream } from '../app/stream';
import { compact, cost, dayLabel, delta, exact } from '../lib/format';
import { LIVE_SCAN, liveSessions } from '../lib/live';
import { useBreakdown, useFacts, useHealth, useHours, useModels, useOverview, useSessionsPage, useSources, useTimeseries, useTools, useVaultStatus } from '../lib/queries';
import { rangeForDays, startOfDay } from '../lib/range';
import type { Overview, TimePoint, Totals } from '../lib/types';
import { useNow } from '../lib/useNow';
import { Button, Segmented } from '../ui/controls';
import { ErrorState, QueryBoundary, Skeleton } from '../ui/feedback';
import { Page, PageHeader } from '../ui/surfaces';
import { continueList, deriveAttention, hourTotals, PERIODS, pickPeriod, previousLabel, sparkSeries, type PeriodDays } from './dashboard';
import { FirstRun } from './FirstRun';
import { LiveStrip } from './LiveStrip';
import { AttentionCard, ProjectsCard, SourcesCard, Tile } from './Overview';
import { ArchiveHealth, ContinueCard, FactCard, HOME_ROWS, HoursCard, SpendCard, ToolsCard } from './Panels';
import s from './pulse.module.css';

const tokensOf = (t: Totals): number => t.tokens_in + t.tokens_out;
const PERIOD_OPTIONS = PERIODS.map((p) => ({ value: String(p.days), label: p.label }));
/** Enough recent sessions to find the live ones and the latest session of each recent project. */
const RECENT = LIVE_SCAN;
/** The page of sessions with errors that is counted; a full page is shown as "50+". */
const ERROR_PAGE = 50;

type StatsProps = { overview: Overview; points: TimePoint[] | undefined; range: { from?: number; to?: number }; days: PeriodDays };

/** Six numbers for the period. Each tile is a link to the screen that breaks its number down. */
function PeriodTiles({ overview, points, range, days }: StatsProps) {
  const { current: c, previous: p } = overview;
  const spark = (pick: (x: TimePoint) => number): number[] | undefined => (points ? sparkSeries(points, range, days, pick) : undefined);
  const analytics = `/analytics?days=${days}`;
  const showCost = useShowCost();
  return (
    <>
      <Tile label="New sessions" icon={<Hash />} value={exact(c.sessions)} title="Sessions started in this period. The Sessions list also shows older sessions that were active in it." delta={delta(c.sessions, p.sessions)} spark={spark((x) => x.sessions)} to={`/sessions?days=${days}`} goes="Open these sessions" />
      <Tile label="Turns" icon={<MessagesSquare />} value={compact(c.user_turns)} title={`${exact(c.user_turns)} prompts, ${exact(c.messages)} messages`} delta={delta(c.user_turns, p.user_turns)} spark={spark((x) => x.user_turns)} to={analytics} goes="Open Analytics" />
      <Tile
        label="Tokens"
        icon={<Zap />}
        value={compact(tokensOf(c))}
        title={`${exact(c.tokens_in)} in · ${exact(c.tokens_out)} out · ${exact(c.cache_read)} cache read`}
        delta={delta(tokensOf(c), tokensOf(p))}
        spark={spark(tokensOf)}
        to={analytics}
        goes="Open Analytics"
      />
      {showCost && <Tile label="Est. cost" icon={<Coins />} value={cost(c.cost_micros)} invert delta={delta(c.cost_micros, p.cost_micros)} spark={spark((x) => x.cost_micros)} to={analytics} goes="Open Analytics" />}
      <Tile label="Tool calls" icon={<Wrench />} value={compact(c.tool_calls)} title={`${exact(c.tool_calls)} tool calls`} delta={delta(c.tool_calls, p.tool_calls)} spark={spark((x) => x.tool_calls)} to={`/analytics?tab=breakdown&days=${days}`} goes="Open tool usage" />
      <Tile label="Errors" icon={<TriangleAlert />} value={exact(c.errors)} invert delta={delta(c.errors, p.errors)} spark={spark((x) => x.errors)} to={`/sessions?errors=1&days=${days}`} goes="Open sessions with errors" />
    </>
  );
}

/**
 * Home. Top to bottom it answers: what is running and does anything need me,
 * what did I do and how does it compare, what is it costing and where, where
 * did I leave off, and is the archive healthy.
 */
export default function Pulse() {
  const showCost = useShowCost();
  const now = useNow(1000);
  const day = startOfDay(now);
  const [params, setParams] = useSearchParams();
  const days = pickPeriod(params.get('period'));
  const range = useMemo(() => rangeForDays(days, day), [days, day]);
  const setDays = (v: string): void => setParams(v === '1' ? {} : { period: v }, { replace: true });

  const health = useHealth();
  const newSession = useNewSession();
  const { ingest } = useStream();
  const recent = useSessionsPage({ subagents: true }, RECENT);
  const overview = useOverview(range);
  const series = useTimeseries(range, '', days === 1 ? 'hour' : 'day');
  const hours = useHours(range);
  const errored = useSessionsPage(useMemo(() => ({ errors: true, ...range }), [range]), ERROR_PAGE);
  const models = useModels();
  const byModel = useBreakdown('model', range, 50);
  const byProject = useBreakdown('project', range, 50);
  const tools = useTools(range);
  const sources = useSources();
  const vault = useVaultStatus();
  const facts = useFacts(showCost);

  const sessions = useMemo(() => recent.data?.items ?? [], [recent.data]);
  const live = liveSessions(sessions, now);
  const resume = useMemo(() => continueList(sessions, HOME_ROWS), [sessions]);
  const attention = deriveAttention({
    now,
    days,
    errorSessions: errored.data ? { count: errored.data.items.length, more: errored.data.nextCursor !== '' } : undefined,
    toolErrors: overview.data?.current.errors,
    models: models.data,
    modelUsage: byModel.data,
    sources: sources.data,
    vault: vault.data,
  });
  const attentionReady = [errored, models, byModel, sources, vault].every((q) => q.data !== undefined);
  // Today is drawn from the hourly series; longer periods from the hour-of-day aggregate.
  const byHour = days === 1 ? (series.data ? sparkSeries(series.data, range, 1, (p) => p.messages) : undefined) : hours.data ? hourTotals(hours.data) : undefined;

  const backfilling = ingest ? ingest.backfilling : (health.data?.ingest.backfilling ?? false);
  const firstRun = health.data?.sessions === 0 && recent.data !== undefined && sessions.length === 0;

  if (firstRun) {
    return (
      <Page>
        <PageHeader
          title="Pulse"
          subtitle={`${dayLabel(now)} · nothing archived yet`}
          actions={
            <Button variant="primary" icon={<Plus />} onClick={() => newSession.open()}>
              New session
            </Button>
          }
        />
        <FirstRun sources={sources} backfilling={backfilling} />
        <ArchiveHealth health={health.data} vault={vault.data} sources={sources.data} now={now} />
      </Page>
    );
  }

  return (
    <Page>
      <div className={s.home}>
      <PageHeader
        title="Pulse"
        subtitle={`${dayLabel(now)}${health.data?.machine.name ? ` · ${health.data.machine.name}` : ''} · what is running, what you did${showCost ? ' and what it cost' : ''}`}
        actions={
          <>
            <Button icon={<Plus />} onClick={() => newSession.open()}>
              New session
            </Button>
            <Segmented label="Period" value={String(days)} onChange={setDays} options={PERIOD_OPTIONS} />
          </>
        }
      />

      <section aria-labelledby="live-heading" className={s.section}>
        <h2 id="live-heading" className={s.sectionTitle}>
          Live now
          {live.length > 0 && <span className={`${s.sectionCount} num`}>{live.length}</span>}
          <Link to="/sessions" className={`${s.cardLink} ${s.sectionLink}`}>
            All sessions
          </Link>
        </h2>
        {recent.isPending ? (
          <div className={s.liveGrid} role="status" aria-label="Loading live sessions">
            {[0, 1, 2].map((i) => (
              <Skeleton key={i} height={148} radius={14} />
            ))}
          </div>
        ) : recent.isError && sessions.length === 0 ? (
          <ErrorState error={recent.error} title="Could not load live sessions" onRetry={() => void recent.refetch()} compact />
        ) : (
          <LiveStrip sessions={live} last={resume[0]} now={now} />
        )}
      </section>

      <section className={s.section} aria-label="Period totals">
        <h2 className={s.sectionTitle}>
          {PERIODS.find((x) => x.days === days)?.label}
          <span className={s.sectionHint}>{previousLabel(days)}</span>
        </h2>
        <div className={s.tiles}>
          <QueryBoundary
            query={overview}
            errorTitle="Could not load the totals"
            compactError
            skeleton={
              <div className={s.statsLoading} role="status" aria-label="Loading the totals">
                {[0, 1, 2, 3, 4, 5].map((i) => (
                  <Skeleton key={i} height={92} radius={14} />
                ))}
              </div>
            }
          >
            {(o) => <PeriodTiles overview={o} points={series.data} range={range} days={days} />}
          </QueryBoundary>
        </div>
      </section>

      <div className={s.board}>
        <ContinueCard sessions={resume} now={now} loading={recent.isPending} />
        {showCost && <SpendCard days={days} total={overview.data?.current.cost_micros} models={byModel} projects={byProject} />}
        <AttentionCard items={attention} ready={attentionReady} days={days} />
        <ToolsCard days={days} query={tools} />
        <HoursCard days={days} byHour={byHour} loading={days === 1 ? series.isPending : hours.isPending} />
        <ProjectsCard days={days} query={byProject} />
        <SourcesCard query={sources} now={now} />
      </div>

      <div className={s.foot}>
        <FactCard query={facts} day={day} />
        <ArchiveHealth health={health.data} vault={vault.data} sources={sources.data} now={now} />
      </div>
      </div>
    </Page>
  );
}
