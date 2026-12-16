import { BarChart3, Table2 } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { exact } from '../lib/format';
import { cx, Segmented } from '../ui/controls';
import { EmptyState, QueryBoundary, Skeleton } from '../ui/feedback';
import { Card } from '../ui/surfaces';
import s from './analytics.module.css';

export type TableData = {
  columns: ReadonlyArray<{ label: string; numeric?: boolean }>;
  rows: ReadonlyArray<ReadonlyArray<ReactNode>>;
};

/** Rows shown before "Show all": the table takes its natural height and never scrolls on its own. */
export const TABLE_PREVIEW_ROWS = 12;

export function DataTable({ data, caption }: { data: TableData; caption: string }) {
  const [all, setAll] = useState(false);
  const over = data.rows.length > TABLE_PREVIEW_ROWS + 2;
  const rows = over && !all ? data.rows.slice(0, TABLE_PREVIEW_ROWS) : data.rows;
  return (
    <div className={s.tableWrap}>
      <table className={s.table}>
        <caption className="sr-only">{caption}</caption>
        <thead>
          <tr>
            {data.columns.map((c) => (
              <th key={c.label} scope="col" className={c.numeric ? s.numCell : undefined}>
                {c.label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row, i) => (
            <tr key={i}>
              {row.map((cell, j) => (
                <td key={j} className={data.columns[j]?.numeric ? cx(s.numCell, 'num') : undefined}>
                  {cell}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
      {over && (
        <div className={s.tableFoot}>
          <span className="num">
            Showing {exact(rows.length)} of {exact(data.rows.length)} rows
          </span>
          <button type="button" className={s.tableMore} onClick={() => setAll((v) => !v)} aria-expanded={all}>
            {all ? 'Show fewer' : `Show all ${exact(data.rows.length)} rows`}
          </button>
        </div>
      )}
    </div>
  );
}

type QueryLike<V> = { data: V | undefined; error: unknown; isPending: boolean; isError: boolean; refetch: () => unknown };

type Props<V> = {
  title: string;
  subtitle?: string;
  span: 4 | 6 | 8 | 12;
  /** Use half width on medium screens even when `span` is 8. */
  half?: boolean;
  query: QueryLike<V>;
  isEmpty: (data: V) => boolean;
  /** One plain sentence that states what the chart shows. Read by screen readers. */
  summary: (data: V) => string;
  chart: (data: V) => ReactNode;
  table: (data: V) => TableData;
  actions?: ReactNode;
  height?: number;
};

const VIEWS = [
  { value: 'chart', label: <BarChart3 aria-label="Chart" />, title: 'Chart' },
  { value: 'table', label: <Table2 aria-label="Table" />, title: 'Table' },
] as const;

/** A chart with its table alternative, text summary and the four data states. */
export function ChartCard<V>({ title, subtitle, span, half, query, isEmpty, summary, chart, table, actions, height = 220 }: Props<V>) {
  const [view, setView] = useState<'chart' | 'table'>('chart');
  return (
    <Card
      title={title}
      subtitle={subtitle}
      className={cx(s[`span${span}`], half && s.half)}
      actions={
        <>
          {actions}
          <Segmented size="sm" label={`${title}: view`} value={view} onChange={setView} options={VIEWS} />
        </>
      }
    >
      <QueryBoundary
        query={query}
        skeleton={<Skeleton height={height} radius={10} />}
        isEmpty={isEmpty}
        empty={
          <EmptyState title="No activity in this range">Pick a longer range or clear the filters.</EmptyState>
        }
        errorTitle={`Could not load ${title.toLowerCase()}`}
        compactError
      >
        {(data) => (
          <>
            <p className={s.summary}>{summary(data)}</p>
            {view === 'chart' ? chart(data) : <DataTable data={table(data)} caption={title} />}
          </>
        )}
      </QueryBoundary>
    </Card>
  );
}
