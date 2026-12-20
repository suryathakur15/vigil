import { useShowCost } from '../app/prefs';
import { compact, cost, counted, exact, modelLabel, percent, projectName, shortPath } from '../lib/format';
import { useBreakdown, useTools } from '../lib/queries';
import { seriesColor, sourceIdentity } from '../lib/sources';
import type { BreakdownRow, Overview, ToolStat } from '../lib/types';
import { Badge } from '../ui/controls';
import { Meter, KeyValues, SourceBadge, Card } from '../ui/surfaces';
import { BarList, type BarRow } from './BarList';
import { ChartCard, type TableData } from './ChartCard';
import s from './analytics.module.css';

type Range = { from?: number; to?: number };

const allTokens = (r: BreakdownRow): number => r.tokens_in + r.tokens_out + r.cache_read + r.cache_write;

function breakdownTable(first: string, rows: BreakdownRow[], name: (key: string) => string, showCost: boolean): TableData {
  return {
    columns: [{ label: first }, { label: 'Sessions', numeric: true }, { label: 'Tokens', numeric: true }, ...(showCost ? [{ label: 'Cost', numeric: true }] : [])],
    rows: rows.map((r) => [name(r.key), exact(r.sessions), compact(allTokens(r)), ...(showCost ? [cost(r.cost_micros)] : [])]),
  };
}

function shareSummary(rows: BreakdownRow[], name: (key: string) => string, what: string): string {
  const total = rows.reduce((n, r) => n + allTokens(r), 0);
  const top = rows[0];
  if (!top || total === 0) return `No ${what} recorded.`;
  return `${name(top.key)} leads with ${percent(allTokens(top) / total)} of all tokens across ${rows.length} ${what}.`;
}

/** Share of tokens by agent tool, as one segmented bar plus a legend. */
function SourceSplit({ rows }: { rows: BreakdownRow[] }) {
  const showCost = useShowCost();
  const total = rows.reduce((n, r) => n + allTokens(r), 0);
  return (
    <div>
      <div className={s.split} role="img" aria-label="Share of tokens by tool. The list below states each share.">
        {rows.map((r) => (
          <span
            key={r.key}
            className={s.splitPart}
            style={{ flexGrow: Math.max(allTokens(r), total * 0.004), background: sourceIdentity(r.key).color }}
            title={`${sourceIdentity(r.key).label}: ${percent(total ? allTokens(r) / total : 0, 1)}`}
          />
        ))}
      </div>
      <ul className={s.splitList}>
        {rows.map((r) => (
          <li key={r.key} className={s.splitRow} data-nocost={!showCost || undefined}>
            <SourceBadge source={r.key} size="sm" />
            <span className={s.barDetail}>{counted(r.sessions, 'session')}</span>
            <span className={`${s.barValue} num`}>{percent(total ? allTokens(r) / total : 0)}</span>
            {showCost && <span className={`${s.splitCost} num`}>{cost(r.cost_micros)}</span>}
          </li>
        ))}
      </ul>
    </div>
  );
}

export function SourceCard({ range }: { range: Range }) {
  const query = useBreakdown('source', range);
  const name = (k: string): string => sourceIdentity(k).label;
  const showCost = useShowCost();
  return (
    <ChartCard<BreakdownRow[]>
      title="Tool split"
      subtitle="Share of all tokens, cache included"
      span={4}
      query={query}
      isEmpty={(d) => d.length === 0}
      summary={(d) => shareSummary(d, name, 'tools')}
      chart={(d) => <SourceSplit rows={d} />}
      table={(d) => breakdownTable('Tool', d, name, showCost)}
    />
  );
}

export function ModelCard({ range }: { range: Range }) {
  const query = useBreakdown('model', range);
  const showCost = useShowCost();
  const rows = (d: BreakdownRow[]): BarRow[] =>
    d.map((r, i) => ({
      key: r.key,
      label: <span className="mono">{modelLabel(r.key)}</span>,
      value: allTokens(r),
      valueLabel: compact(allTokens(r)),
      detail: showCost ? cost(r.cost_micros) : undefined,
      color: seriesColor(i),
      title: counted(r.sessions, 'session'),
    }));
  return (
    <ChartCard<BreakdownRow[]>
      title="Model leaderboard"
      subtitle="By total tokens"
      span={4}
      query={query}
      isEmpty={(d) => d.length === 0}
      summary={(d) => shareSummary(d, modelLabel, 'models')}
      chart={(d) => <BarList rows={rows(d)} label="Models by total tokens" />}
      table={(d) => breakdownTable('Model', d, modelLabel, showCost)}
    />
  );
}

export function ProjectCard({ range }: { range: Range }) {
  const query = useBreakdown('project', range, 8);
  // With costs hidden the leaderboard ranks by tokens instead, so it stays useful without showing money.
  const showCost = useShowCost();
  const rows = (d: BreakdownRow[]): BarRow[] =>
    [...d].sort((a, b) => (showCost ? b.cost_micros - a.cost_micros : allTokens(b) - allTokens(a))).map((r) => ({
      key: r.key,
      label: projectName(r.key),
      value: showCost ? r.cost_micros : allTokens(r),
      valueLabel: showCost ? cost(r.cost_micros) : compact(allTokens(r)),
      detail: counted(r.sessions, 'session'),
      title: shortPath(r.key),
    }));
  return (
    <ChartCard<BreakdownRow[]>
      title="Project leaderboard"
      subtitle={showCost ? 'By estimated cost' : 'By total tokens'}
      span={4}
      query={query}
      isEmpty={(d) => d.length === 0}
      summary={(d) => shareSummary(d, projectName, 'projects')}
      chart={(d) => <BarList rows={rows(d)} label={showCost ? 'Projects by estimated cost' : 'Projects by total tokens'} />}
      table={(d) => breakdownTable('Project', d, shortPath, showCost)}
    />
  );
}

const failRate = (t: ToolStat): number => (t.calls > 0 ? t.errors / t.calls : 0);

export function ToolsCard({ range }: { range: Range }) {
  const query = useTools(range);
  const rows = (d: ToolStat[]): BarRow[] =>
    d.slice(0, 10).map((t) => ({
      key: t.name,
      label: (
        <span className={s.toolLabel}>
          <span className="mono">{t.name}</span>
          {failRate(t) >= 0.05 && <Badge tone={failRate(t) >= 0.1 ? 'err' : 'warn'}>{percent(failRate(t))} fail</Badge>}
        </span>
      ),
      value: t.calls,
      valueLabel: compact(t.calls),
      detail: t.errors > 0 ? `${exact(t.errors)} failed` : undefined,
      errorValue: t.errors,
      title: `${exact(t.calls)} calls, ${exact(t.errors)} failed (${percent(failRate(t), 1)})`,
    }));
  return (
    <ChartCard<ToolStat[]>
      title="Tool usage"
      subtitle="Calls, with the failed share in red"
      span={8}
      half
      query={query}
      isEmpty={(d) => d.length === 0}
      summary={(d) => {
        const calls = d.reduce((n, t) => n + t.calls, 0);
        const errors = d.reduce((n, t) => n + t.errors, 0);
        const worst = [...d].filter((t) => t.calls >= 5).sort((a, b) => failRate(b) - failRate(a))[0];
        return `${exact(calls)} tool calls, ${percent(calls ? errors / calls : 0, 1)} failed.` + (worst && worst.errors > 0 ? ` ${worst.name} fails most often.` : '');
      }}
      chart={(d) => <BarList rows={rows(d)} label="Tools by number of calls" />}
      table={(d) => ({
        columns: [{ label: 'Tool' }, { label: 'Calls', numeric: true }, { label: 'Failed', numeric: true }, { label: 'Failure rate', numeric: true }],
        rows: d.map((t) => [t.name, exact(t.calls), exact(t.errors), percent(failRate(t), 1)]),
      })}
    />
  );
}

/** Cache hit rate = cache_read / (cache_read + tokens_in). */
export function CacheCard({ overview }: { overview: Overview | undefined }) {
  const t = overview?.current;
  const denom = t ? t.cache_read + t.tokens_in : 0;
  const rate = t && denom > 0 ? t.cache_read / denom : 0;
  return (
    <Card title="Cache hit rate" subtitle="Input served from the prompt cache" className={s.span4}>
      <div className={s.cache}>
        <div className={`${s.cacheValue} num`}>{t ? percent(rate) : '–'}</div>
        <Meter value={rate} label="Cache hit rate" tone="ok" />
        <KeyValues
          items={[
            ['Read from cache', t ? compact(t.cache_read) : '–'],
            ['Written to cache', t ? compact(t.cache_write) : '–'],
            ['Fresh input', t ? compact(t.tokens_in) : '–'],
            ['Output', t ? compact(t.tokens_out) : '–'],
          ]}
        />
      </div>
    </Card>
  );
}
