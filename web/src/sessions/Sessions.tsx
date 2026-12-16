import { Archive, ListTree, X } from 'lucide-react';
import { useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { usePrefs } from '../app/prefs';
import { counted, exact } from '../lib/format';
import { useListNav } from '../lib/hotkeys';
import type { SavedSessionFilters } from '../lib/prefs';
import { useArchive, useSessionsInfinite } from '../lib/queries';
import { rangeForDays } from '../lib/range';
import type { Session, SessionFilters } from '../lib/types';
import { Button } from '../ui/controls';
import { EmptyState, ErrorState, LiveIndicator, SkeletonRows } from '../ui/feedback';
import { Filters, isFiltered } from './Filters';
import { buildRows, displayOrder } from './rows';
import s from './sessions.module.css';
import { SessionsTable } from './SessionsTable';
import { paramsFromView, viewFromParams } from './urlFilters';

function toApiFilters(f: SavedSessionFilters, q: string): SessionFilters {
  return {
    source: f.source || undefined,
    client: f.client || undefined,
    model: f.model || undefined,
    project: f.project || undefined,
    q: q || undefined,
    errors: f.errors || undefined,
    subagents: f.subagents || undefined,
    ...rangeForDays(f.rangeDays),
  };
}

export default function Sessions() {
  const navigate = useNavigate();
  const { prefs, update } = usePrefs();
  const [params, setParams] = useSearchParams();
  // The URL is the source of truth: Back, reload and shared links keep the view. A bare /sessions shows the last
  // choice, which is then written into the URL so it can be shared as well.
  const urlView = useMemo(() => viewFromParams(params), [params]);
  const filters = urlView?.filters ?? prefs.sessionFilters;
  const query = urlView?.q ?? '';
  const deferredQuery = useDeferredValue(query.trim());
  const [selected, setSelected] = useState<ReadonlySet<string>>(() => new Set());
  const [transitionId, setTransitionId] = useState<string | null>(null);
  const archive = useArchive();

  // Saved together with the URL, so clearing every filter (an empty URL) does not bring the old choice back.
  const setView = useCallback(
    (next: SavedSessionFilters, q: string) => {
      update({ sessionFilters: next });
      setParams(paramsFromView({ filters: next, q }), { replace: true });
    },
    [setParams, update],
  );
  const setFilters = useCallback((patch: Partial<SavedSessionFilters>) => setView({ ...filters, ...patch }, query), [filters, query, setView]);
  const setQuery = useCallback((q: string) => setView(filters, q), [filters, setView]);

  // Remember the latest filters for the next bare visit; put remembered filters into a bare URL. This runs only when
  // the URL changes: a URL update lands a render after the preferences update, and reacting to the preferences in
  // between would put the old filters back.
  const savedRef = useRef(prefs.sessionFilters);
  useEffect(() => {
    savedRef.current = prefs.sessionFilters;
  });
  useEffect(() => {
    const saved = savedRef.current;
    if (urlView === null) {
      const remembered = paramsFromView({ filters: saved, q: '' });
      if (remembered.size > 0) setParams(remembered, { replace: true });
    } else if (JSON.stringify(urlView.filters) !== JSON.stringify(saved)) {
      update({ sessionFilters: urlView.filters });
    }
  }, [urlView, update, setParams]);

  const apiFilters = useMemo(() => toApiFilters(filters, deferredQuery), [filters, deferredQuery]);
  const list = useSessionsInfinite(apiFilters);
  const sessions = useMemo(() => list.data?.pages.flatMap((p) => p.items) ?? [], [list.data]);
  const rows = useMemo(() => buildRows(sessions, filters.groupBy), [sessions, filters.groupBy]);
  const ordered = useMemo(() => displayOrder(rows), [rows]);

  const open = useCallback(
    (x: Session) => {
      // Tag the clicked title so the browser morphs it into the detail header.
      flushSync(() => setTransitionId(x.id));
      void navigate(`/sessions/${encodeURIComponent(x.id)}`);
    },
    [navigate],
  );

  const toggleSelect = useCallback((id: string) => {
    setSelected((cur) => {
      const next = new Set(cur);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }, []);

  const nav = useListNav(
    ordered.length,
    (i) => {
      const x = ordered[i];
      if (x) open(x);
    },
    {
      x: () => {
        const cur = ordered[nav.active];
        if (cur) toggleSelect(cur.id);
      },
    },
  );

  const { fetchNextPage } = list;
  const loadMore = useCallback(() => void fetchNextPage(), [fetchNextPage]);
  const filtered = isFiltered(filters, query);

  return (
    <div className={s.screen}>
      <div className={s.toolbar}>
        <Filters filters={filters} onChange={setFilters} query={query} onQuery={setQuery} />
      </div>

      <section className={s.panel} aria-label="Session list">
        <div className={s.panelHead}>
          <span className="num">
            {list.data ? (list.hasNextPage ? `${exact(sessions.length)}+ sessions` : counted(sessions.length, 'session')) : 'Sessions'}
          </span>
          <LiveIndicator />
          {selected.size > 0 && (
            <div className={s.selection} role="status">
              <span className="num">{selected.size} selected</span>
              <Button
                size="sm"
                variant="secondary"
                icon={<Archive />}
                loading={archive.isPending}
                onClick={() => archive.mutate({ ids: [...selected], archived: true }, { onSuccess: () => setSelected(new Set()) })}
              >
                Archive
              </Button>
              <Button size="sm" variant="ghost" icon={<X />} onClick={() => setSelected(new Set())}>
                Clear
              </Button>
              {archive.isError && <span className={s.selectionError}>Archiving failed. Try again.</span>}
            </div>
          )}
        </div>

        {list.isPending ? (
          <SkeletonRows rows={14} label="Loading sessions" />
        ) : list.isError && sessions.length === 0 ? (
          <ErrorState error={list.error} title="Could not load sessions" onRetry={() => void list.refetch()} />
        ) : sessions.length === 0 ? (
          <EmptyState
            icon={<ListTree size={18} />}
            title={filtered ? 'No sessions match these filters' : 'No sessions yet'}
            action={
              filtered ? (
                <Button
                  size="sm"
                  onClick={() => {
                    setView({ ...filters, source: '', client: '', model: '', project: '', errors: false, subagents: false, rangeDays: 0 }, '');
                  }}
                >
                  Clear filters
                </Button>
              ) : undefined
            }
          >
            {filtered
              ? 'Loosen a filter or widen the date range.'
              : 'Vigil archives a session as soon as one of your agent tools writes it. Start one and it appears here.'}
          </EmptyState>
        ) : (
          <SessionsTable
            key={prefs.density}
            rows={rows}
            active={nav.active}
            selected={selected}
            transitionId={transitionId}
            hasMore={list.hasNextPage}
            loadingMore={list.isFetchingNextPage}
            onLoadMore={loadMore}
            onOpen={open}
            onToggleSelect={toggleSelect}
          />
        )}
      </section>
    </div>
  );
}
