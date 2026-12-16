import { CornerDownLeft, Search as SearchIcon, SearchX } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { dateTime, projectName } from '../lib/format';
import { useListNav } from '../lib/hotkeys';
import { useProjects, useSearch, type SearchParams } from '../lib/queries';
import { sourceIdentity } from '../lib/sources';
import type { Hit } from '../lib/types';
import { Badge, Chip, Kbd, Segmented } from '../ui/controls';
import { EmptyState, ErrorState, SkeletonRows } from '../ui/feedback';
import { SourceBadge } from '../ui/surfaces';
import { parseQuery, resolveProject, TOKEN } from './query';
import s from './search.module.css';
import { Snippet } from './Snippet';

const KIND_LABEL: Record<string, string> = {
  text: 'message',
  thinking: 'thinking',
  tool_call: 'tool call',
  tool_result: 'tool output',
  image: 'image',
};

const EXAMPLES = ['tool:codex retry', 'kind:result "checksum mismatch"', 'project:orbit-api backoff', 'after:2026-11-01 migration'];

function useDebounced<V>(value: V, ms: number): V {
  const [v, setV] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setV(value), ms);
    return () => clearTimeout(t);
  }, [value, ms]);
  return v;
}

function hitHref(h: Hit): string {
  return `/sessions/${encodeURIComponent(h.session_id)}?m=${h.message_seq}`;
}

export default function Search() {
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const [input, setInput] = useState(() => params.get('q') ?? '');
  const inputRef = useRef<HTMLInputElement>(null);
  const debounced = useDebounced(input, 180);
  const projects = useProjects();

  // Best match first by default; "newest" lists the latest messages first. Kept in the URL with the query.
  const sort = params.get('sort') === 'newest' ? 'newest' : 'relevance';
  const urlFor = (q: string, order: string): Record<string, string> => ({ ...(q ? { q } : {}), ...(order === 'newest' ? { sort: order } : {}) });

  // Keep the URL shareable without adding a history entry per keystroke.
  useEffect(() => {
    const current = params.get('q') ?? '';
    if (current !== debounced) setParams(urlFor(debounced, sort), { replace: true });
  }, [debounced, params, setParams, sort]);

  const parsed = useMemo(() => parseQuery(debounced), [debounced]);
  const projectPath = useMemo(
    () => (parsed.project ? resolveProject(parsed.project, (projects.data ?? []).map((p) => p.path)) : undefined),
    [parsed.project, projects.data],
  );
  const searchParams: SearchParams = {
    q: parsed.text,
    source: parsed.source,
    project: projectPath,
    kind: parsed.kind,
    from: parsed.from,
    to: parsed.to,
    ...(sort === 'newest' ? { sort: 'newest' as const } : {}),
  };
  const result = useSearch(searchParams);
  const hits = parsed.text ? (result.data ?? []) : [];

  const nav = useListNav(hits.length, (i) => {
    const h = hits[i];
    if (h) void navigate(hitHref(h));
  });

  const removeToken = (prefix: string): void => {
    setInput((cur) =>
      (cur.match(TOKEN) ?? [])
        .filter((t) => !t.toLowerCase().startsWith(prefix))
        .join(' '),
    );
    inputRef.current?.focus();
  };

  const stale = input !== debounced || result.isFetching;

  return (
    <div className={s.screen}>
      <div className={s.hero}>
        <div className={`${s.box} glass`}>
          <SearchIcon size={18} aria-hidden />
          <input
            ref={inputRef}
            data-filter-input
            autoFocus
            className={s.input}
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'ArrowDown' || (e.key === 'Enter' && hits.length > 0)) {
                e.preventDefault();
                e.currentTarget.blur();
                nav.setActive(0);
              }
            }}
            placeholder="Search prompts, replies, thinking and tool output…"
            aria-label="Search every session"
            spellCheck={false}
          />
          {stale && parsed.text !== '' && <span className={s.busy} aria-hidden />}
          <Kbd>/</Kbd>
        </div>
        {(parsed.source || parsed.project || parsed.kind || parsed.from || parsed.to || parsed.ignored.length > 0) && (
          <div className={s.chips} aria-label="Active filters">
            {parsed.source && (
              <Chip selected onRemove={() => removeToken(input.toLowerCase().includes('source:') ? 'source:' : 'tool:')}>
                Tool: {sourceIdentity(parsed.source).label}
              </Chip>
            )}
            {parsed.project && (
              <Chip selected={projectPath !== undefined} onRemove={() => removeToken('project:')} title={projectPath ?? 'No project with that name'}>
                Project: {projectPath ? projectName(projectPath) : `${parsed.project} (not found)`}
              </Chip>
            )}
            {parsed.kind && <Chip selected onRemove={() => removeToken('kind:')}>Kind: {KIND_LABEL[parsed.kind] ?? parsed.kind}</Chip>}
            {parsed.from !== undefined && <Chip selected onRemove={() => removeToken('after:')}>After {dateTime(parsed.from)}</Chip>}
            {parsed.to !== undefined && <Chip selected onRemove={() => removeToken('before:')}>Before {dateTime(parsed.to)}</Chip>}
            {parsed.ignored.map((g) => (
              <Chip key={g.token} title={g.reason}>
                {g.token}: {g.reason}
              </Chip>
            ))}
          </div>
        )}
      </div>

      <section className={s.results} aria-label="Results" aria-busy={result.isFetching}>
        {parsed.text === '' ? (
          <EmptyState icon={<SearchIcon size={18} />} title="Search everything your agents have said and done">
            Results appear as you type. Narrow them with filters:
            <span className={s.examples}>
              {EXAMPLES.map((ex) => (
                <button key={ex} type="button" className={s.example} onClick={() => setInput(ex)}>
                  {ex}
                </button>
              ))}
            </span>
          </EmptyState>
        ) : result.isPending ? (
          <SkeletonRows rows={8} label="Searching" />
        ) : result.isError ? (
          <ErrorState error={result.error} title="Search failed" onRetry={() => void result.refetch()} />
        ) : hits.length === 0 ? (
          <EmptyState icon={<SearchX size={18} />} title={`Nothing matches “${parsed.text}”`}>
            Check the spelling, remove a filter, or try fewer words. Search matches whole words.
          </EmptyState>
        ) : (
          <>
            <div className={s.count} role="status">
              <span className="num">
                {hits.length}
                {hits.length >= 50 ? '+' : ''} {hits.length === 1 ? 'match' : 'matches'}
              </span>
              <Segmented
                size="sm"
                label="Order"
                value={sort}
                onChange={(v) => setParams(urlFor(debounced, v), { replace: true })}
                options={[
                  { value: 'relevance', label: 'Best match' },
                  { value: 'newest', label: 'Newest' },
                ]}
              />
              <span className={s.hint}>
                <Kbd>j</Kbd>
                <Kbd>k</Kbd> move <Kbd><CornerDownLeft size={10} /></Kbd> open at the match
              </span>
            </div>
            <ol className={s.list}>
              {hits.map((h, i) => (
                <li key={`${h.session_id}:${h.message_seq}:${h.part_id}`}>
                  <a
                    href={hitHref(h)}
                    className={s.hit}
                    data-active={i === nav.active}
                    ref={i === nav.active ? (el) => el?.scrollIntoView?.({ block: 'nearest' }) : undefined}
                    onClick={(e) => {
                      if (e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return;
                      e.preventDefault();
                      void navigate(hitHref(h));
                    }}
                  >
                    <div className={s.hitHead}>
                      <SourceBadge source={h.source} showLabel={false} size="sm" />
                      <span className={`${s.hitTitle} truncate`}>{h.title || 'Untitled session'}</span>
                      <Badge>{KIND_LABEL[h.kind] ?? h.kind}</Badge>
                      <span className={`${s.hitMeta} truncate`}>{projectName(h.cwd)}</span>
                      <time className={`${s.hitMeta} num`} dateTime={new Date(h.ts).toISOString()}>
                        {dateTime(h.ts)}
                      </time>
                    </div>
                    <Snippet text={h.snippet} className={s.snippet} />
                  </a>
                </li>
              ))}
            </ol>
          </>
        )}
      </section>
    </div>
  );
}
