import { useShowCost } from '../app/prefs';
import { ArrowUpRight, Bot, ChevronRight } from 'lucide-react';
import { memo, useCallback, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { compact, costOrNoPrice, duration, exact } from '../lib/format';
import { flattenMessages, isLive, useNestedMessages, useSession } from '../lib/queries';
import type { Session } from '../lib/types';
import { Button } from '../ui/controls';
import { ErrorState, Skeleton } from '../ui/feedback';
import s from './detail.module.css';
import { buildTimeline, type SubagentItem, type TimelineItem } from './model';
import { nestSubagents } from './subagents';
import { TimelineRow, type RowActions } from './TimelineRow';

/** Subagents of subagents nest this deep; beyond it they are reached from the child's own page. */
export const MAX_NEST_DEPTH = 3;

/** Rows of the child shown when its card opens, added per "Show more", and the most a card ever shows inline. */
export const SUB_PREVIEW_ROWS = 8;
export const SUB_MORE_ROWS = 20;
export const SUB_MAX_ROWS = 128;

export type SubWindow = { shown: number; canShowMore: boolean; needsFetch: boolean; capped: boolean };

/**
 * What an open card shows. The card has no scrollbar of its own: it shows the
 * first `limit` rows and grows on request, up to a cap; the rest is read in
 * the child's own (virtualised) page.
 */
export function subWindow(loaded: number, limit: number, moreOnServer: boolean): SubWindow {
  const cap = Math.min(limit, SUB_MAX_ROWS);
  const shown = Math.min(loaded, cap);
  const capped = shown >= SUB_MAX_ROWS && (loaded > shown || moreOnServer);
  return {
    shown,
    capped,
    canShowMore: !capped && (loaded > shown || moreOnServer),
    // The next step would run past what is loaded.
    needsFetch: moreOnServer && loaded < cap + SUB_MORE_ROWS,
  };
}

export function sessionPath(id: string, seq?: number): string {
  return `/sessions/${encodeURIComponent(id)}${seq === undefined ? '' : `?m=${seq}`}`;
}

type TranscriptProps = { child: Session; depth: number; onRaw: (item: TimelineItem) => void };

/** The child's own timeline. Mounted only while the card is open, so nothing is fetched before that. */
function SubagentTranscript({ child, depth, onRaw }: TranscriptProps) {
  const msgs = useNestedMessages(child.id, true);
  // Only needed to find subagents of this subagent; without it the transcript still shows.
  const detail = useSession(depth < MAX_NEST_DEPTH ? child.id : '');
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(() => new Set());
  const [limit, setLimit] = useState(SUB_PREVIEW_ROWS);
  const messages = useMemo(() => flattenMessages(msgs.data), [msgs.data]);
  const more = msgs.hasNextPage;
  const grandchildren = detail.data?.children;
  const items = useMemo(() => nestSubagents(buildTimeline(messages), grandchildren ?? [], !more), [messages, grandchildren, more]);

  const onToggle = useCallback((key: string) => {
    setExpanded((cur) => {
      const next = new Set(cur);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  }, []);
  const actions = useMemo<RowActions>(
    () => ({
      onToggle,
      onRaw,
      onCopyLink: (item) => {
        const url = `${window.location.origin}${sessionPath(child.id, item.seq)}`;
        navigator.clipboard.writeText(url).catch((err: unknown) => console.warn('vigil: could not copy the link', err));
      },
      onSelect: () => undefined,
    }),
    [onToggle, onRaw, child.id],
  );

  if (msgs.isPending) {
    return (
      <div className={s.subState} role="status" aria-label="Loading the subagent transcript">
        <Skeleton height={34} radius={10} />
        <Skeleton height={34} radius={10} />
        <Skeleton height={60} radius={10} />
      </div>
    );
  }
  if (msgs.isError && messages.length === 0) {
    return (
      <div className={s.subState}>
        <ErrorState error={msgs.error} title="Could not load the subagent transcript" onRetry={() => void msgs.refetch()} compact />
      </div>
    );
  }
  const live = isLive(child);
  const win = subWindow(items.length, limit, more);
  const showMore = (): void => {
    setLimit((l) => l + SUB_MORE_ROWS);
    if (win.needsFetch && !msgs.isFetchingNextPage) void msgs.fetchNextPage();
  };
  return (
    <>
      {/* No scrollbar of its own: the parent timeline re-measures this row as the card grows. */}
      <div className={s.subBody} role="group" aria-label="Subagent transcript">
        {items.length === 0 && <p className={s.toolEmpty}>This subagent has no messages yet.</p>}
        {items.slice(0, win.shown).map((item, index) => (
          <TimelineRow
            key={item.key}
            item={item}
            index={index}
            open={expanded.has(item.key)}
            active={false}
            highlighted={false}
            fresh={false}
            live={live}
            actions={actions}
            depth={depth}
          />
        ))}
        {msgs.isError && <p className={s.subError} role="alert">Could not load more of this transcript.</p>}
      </div>
      <div className={s.subFoot}>
        <span className="num">
          {win.capped
            ? `Showing the first ${exact(win.shown)} rows of ${exact(child.message_count)} messages. Open the full session for the rest.`
            : `Showing ${exact(win.shown)} ${win.shown === 1 ? 'row' : 'rows'} · ${exact(Math.max(child.message_count, messages.length))} messages in this subagent`}
        </span>
        <span className={s.subFootActions}>
          {(win.canShowMore || msgs.isError) && (
            <Button size="sm" loading={msgs.isFetchingNextPage} onClick={msgs.isError ? () => void msgs.fetchNextPage() : showMore}>
              {msgs.isError ? 'Retry' : 'Show more'}
            </Button>
          )}
          <Link to={sessionPath(child.id)} className={s.subFootLink}>
            Open full session <ArrowUpRight size={13} aria-hidden />
          </Link>
        </span>
      </div>
    </>
  );
}

type Props = { item: SubagentItem; open: boolean; onToggle: () => void; onRaw: (item: TimelineItem) => void; depth: number };

/** A subagent session, collapsed to one line in its parent's timeline; expands to its own transcript. */
export const SubagentCard = memo(function SubagentCard({ item, open, onToggle, onRaw, depth }: Props) {
  const c = item.child;
  const title = c.title || 'Untitled subagent';
  const tokenCount = c.tokens_in + c.tokens_out;
  const price = costOrNoPrice(c.cost_micros, tokenCount + c.cache_read + c.cache_write);
  const showCost = useShowCost();
  return (
    <div className={s.sub} data-open={open} data-error={c.errors > 0}>
      <div className={s.subHead}>
        <button type="button" className={s.subToggle} onClick={onToggle} aria-expanded={open} aria-label={`Subagent: ${title}`}>
          <ChevronRight className={s.chev} size={14} aria-hidden />
          <span className={s.toolIcon} data-cat="agent">
            <Bot size={14} aria-hidden />
          </span>
          <span className={s.subKind}>Subagent</span>
          <span className={`${s.subTitle} truncate`} title={title}>
            {title}
          </span>
          <span className={`${s.subMeta} num`}>
            <span>{exact(c.message_count)} msgs</span>
            <span>{duration(Math.max(0, c.last_at - c.started_at))}</span>
            <span>{compact(tokenCount)} tok</span>
            {showCost && <span data-noprice={price === 'no price' || undefined}>{price}</span>}
            {isLive(c) && <span className={s.subLive}>live</span>}
          </span>
        </button>
        <Link to={sessionPath(c.id)} className={s.rowAction} aria-label={`Open the full session: ${title}`} title="Open full session">
          <ArrowUpRight size={14} />
        </Link>
      </div>
      {open && <SubagentTranscript child={c} depth={depth + 1} onRaw={onRaw} />}
    </div>
  );
});
