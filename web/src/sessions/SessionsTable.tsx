import { useShowCost } from '../app/prefs';
import { useVirtualizer } from '@tanstack/react-virtual';
import { AlertTriangle, Bot, Check, Monitor } from 'lucide-react';
import { memo, useEffect, useRef, type CSSProperties } from 'react';
import { compact, cost, dateTime, duration, exact, modelLabel, projectName, relativeTime, shortPath } from '../lib/format';
import { isLive } from '../lib/queries';
import type { Session } from '../lib/types';
import { LiveDot } from '../ui/feedback';
import { SourceBadge } from '../ui/surfaces';
import type { Row } from './rows';
import s from './sessions.module.css';

type Props = {
  rows: Row[];
  active: number;
  selected: ReadonlySet<string>;
  /** Session whose title should take part in the shared-element transition. */
  transitionId: string | null;
  hasMore: boolean;
  loadingMore: boolean;
  onLoadMore: () => void;
  onOpen: (session: Session) => void;
  onToggleSelect: (id: string) => void;
};

function Status({ x }: { x: Session }) {
  if (isLive(x)) return <LiveDot tone="ok" pulse label="Live" />;
  if (x.errors > 0) return <LiveDot tone="err" label={`${x.errors} errors`} />;
  return <LiveDot tone="idle" label="Idle" />;
}

type RowProps = {
  x: Session;
  active: boolean;
  selected: boolean;
  transition: boolean;
  onOpen: (x: Session) => void;
  onToggleSelect: (id: string) => void;
};

const SessionRow = memo(function SessionRow({ x, active, selected, transition, onOpen, onToggleSelect }: RowProps) {
  const title = x.title || 'Untitled session';
  const showCost = useShowCost();
  return (
    <div
      className={s.row}
      role="row"
      data-active={active}
      data-selected={selected}
      aria-selected={selected}
      onClick={() => onOpen(x)}
    >
      <span role="cell" className={s.cellStatus}>
        <button
          type="button"
          className={s.check}
          role="checkbox"
          aria-checked={selected}
          aria-label={`Select ${title}`}
          onClick={(e) => {
            e.stopPropagation();
            onToggleSelect(x.id);
          }}
        >
          {selected ? <Check size={12} /> : <Status x={x} />}
        </button>
      </span>
      <span role="cell" className={s.cellSource}>
        <SourceBadge source={x.source} size="sm" />
      </span>
      <span role="cell" className={s.cellTitle}>
        <a
          href={`/sessions/${encodeURIComponent(x.id)}`}
          className={s.title}
          data-untitled={x.title === ''}
          style={transition ? ({ viewTransitionName: 'session-title' } as CSSProperties) : undefined}
          onClick={(e) => {
            // Let the browser handle modified clicks (new tab); otherwise route in-app.
            if (e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) {
              e.stopPropagation();
              return;
            }
            e.preventDefault();
          }}
        >
          {title}
        </a>
        {x.client === 'Claude Desktop' && (
          <span className={s.tag} title={x.client_archived ? 'Run from Claude Desktop · archived there' : 'Run from Claude Desktop'}>
            <Monitor size={11} aria-hidden /> <span className={s.tagText}>Desktop</span>
          </span>
        )}
        {x.relation === 'subagent' && (
          <span className={s.tag} title="Subagent session">
            <Bot size={11} aria-hidden /> <span className={s.tagText}>subagent</span>
          </span>
        )}
        {x.errors > 0 && (
          <span className={s.errTag} title={`${x.errors} tool errors`}>
            <AlertTriangle size={11} aria-hidden /> {x.errors}
          </span>
        )}
      </span>
      <span role="cell" className={`${s.cellMuted} truncate`} title={shortPath(x.cwd)}>
        {projectName(x.cwd)}
      </span>
      <span role="cell" className={`${s.cellMuted} mono truncate`} title={x.model}>
        {modelLabel(x.model)}
      </span>
      <span role="cell" className={`${s.cellNum} num`}>
        {exact(x.user_turns)}
      </span>
      <span role="cell" className={`${s.cellNum} num`} title={`${exact(x.tokens_in)} in · ${exact(x.tokens_out)} out · ${exact(x.cache_read)} cache read`}>
        {compact(x.tokens_in + x.tokens_out)}
      </span>
      <span role="cell" className={`${s.cellNum} num`} hidden={!showCost || undefined}>
        {cost(x.cost_micros)}
      </span>
      <span role="cell" className={`${s.cellNum} ${s.cellMuted} num`} title={dateTime(x.started_at)}>
        {relativeTime(x.last_at)}
      </span>
      <span role="cell" className={`${s.cellNum} ${s.cellMuted} num`}>
        {duration(x.last_at - x.started_at)}
      </span>
    </div>
  );
});

export function SessionsTable(p: Props) {
  const showCost = useShowCost();
  const scrollRef = useRef<HTMLDivElement>(null);
  const { rows, active, hasMore, loadingMore, onLoadMore } = p;

  const virt = useVirtualizer({
    count: rows.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: (i) => (rows[i]?.type === 'group' ? 38 : rowHeight()),
    getItemKey: (i) => rows[i]?.key ?? i,
    overscan: 12,
  });

  const items = virt.getVirtualItems();
  const lastIndex = items[items.length - 1]?.index ?? 0;
  useEffect(() => {
    if (hasMore && !loadingMore && lastIndex >= rows.length - 20) onLoadMore();
  }, [hasMore, loadingMore, lastIndex, rows.length, onLoadMore]);

  // Keep the keyboard cursor in view.
  useEffect(() => {
    if (active < 0) return;
    const flat = rows.findIndex((r) => r.type === 'session' && r.index === active);
    if (flat >= 0) virt.scrollToIndex(flat, { align: 'auto' });
  }, [active, rows, virt]);

  return (
    <div className={s.table} role="table" aria-label="Sessions" aria-rowcount={rows.length}>
      <div className={s.head} role="row">
        <span role="columnheader" aria-label="Status" />
        <span role="columnheader">Tool</span>
        <span role="columnheader">Title</span>
        <span role="columnheader">Project</span>
        <span role="columnheader">Model</span>
        <span role="columnheader" className={s.cellNum}>Turns</span>
        <span role="columnheader" className={s.cellNum}>Tokens</span>
        <span role="columnheader" className={s.cellNum} hidden={!showCost || undefined}>
          Cost
        </span>
        <span role="columnheader" className={s.cellNum}>Active</span>
        <span role="columnheader" className={s.cellNum}>Duration</span>
      </div>
      <div ref={scrollRef} className={s.scroll} role="rowgroup">
        <div style={{ height: virt.getTotalSize(), position: 'relative' }}>
          {items.map((v) => {
            const row = rows[v.index];
            if (!row) return null;
            return (
              <div key={v.key} className={s.virtual} style={{ height: v.size, transform: `translateY(${v.start}px)` }}>
                {row.type === 'group' ? (
                  <div className={s.group} role="row">
                    <span role="cell">{row.label}</span>
                    <span className={`${s.groupCount} num`}>{row.count}</span>
                  </div>
                ) : (
                  <SessionRow
                    x={row.session}
                    active={row.index === active}
                    selected={p.selected.has(row.session.id)}
                    transition={p.transitionId === row.session.id}
                    onOpen={p.onOpen}
                    onToggleSelect={p.onToggleSelect}
                  />
                )}
              </div>
            );
          })}
        </div>
        {loadingMore && <div className={s.more} role="status">Loading more sessions…</div>}
      </div>
    </div>
  );
}

/** Row height follows the density token. */
function rowHeight(): number {
  const v = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--row-h'));
  return Number.isFinite(v) && v > 0 ? v : 44;
}
