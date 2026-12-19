import { ArrowDown, MessagesSquare } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useParams, useSearchParams } from 'react-router-dom';
import { useInspector } from '../app/inspector';
import { usePrefs } from '../app/prefs';
import { useStreamEvent } from '../app/stream';
import { exact } from '../lib/format';
import { errorMessage } from '../lib/api';
import { flattenMessages, hasMoreHistory, isLive, useAnswerPrompt, useCancelPrompt, useMessages, useSession } from '../lib/queries';
import { Button } from '../ui/controls';
import { EmptyState, ErrorState, Skeleton } from '../ui/feedback';
import s from './detail.module.css';
import { Header } from './Header';
import { hiddenRuns, mergeRun, saveHiddenRuns } from './liveTurn';
import { PromptPanel } from './PromptPanel';
import { buildTimeline, type TimelineItem } from './model';
import { RawRecord } from './RawRecord';
import { RunControlsContext, type RunControls } from './RunRow';
import { sessionPath } from './SubagentCard';
import { isSubagent, nestSubagents } from './subagents';
import { Timeline, type TimelineHandle } from './Timeline';
import { usePromptRun } from './usePromptRun';

function TimelineSkeleton() {
  return (
    <div className={s.skeleton} role="status" aria-label="Loading the transcript">
      {[72, 140, 38, 38, 190, 38, 96].map((h, i) => (
        <Skeleton key={i} height={h} radius={12} />
      ))}
    </div>
  );
}

export default function SessionDetail() {
  const { id = '' } = useParams();
  const [params] = useSearchParams();
  const { resolvedTheme, prefs, update } = usePrefs();
  // Auto: the header shrinks once the reader scrolls into the transcript and grows back at the top.
  const [scrolled, setScrolled] = useState(false);
  const compact = prefs.sessionHeader === 'compact' || (prefs.sessionHeader === 'auto' && scrolled);
  const toggleHeader = useCallback(() => update({ sessionHeader: compact ? 'expanded' : 'compact' }), [compact, update]);
  const inspector = useInspector();
  const detail = useSession(id);
  const msgs = useMessages(id);
  // The browser tab names the session; the rail names every other screen.
  const tabTitle = detail.data?.session.title;
  useEffect(() => {
    document.title = `${tabTitle || 'Untitled session'} · Vigil`;
  }, [tabTitle]);
  const timelineRef = useRef<TimelineHandle>(null);

  const targetSeq = useMemo(() => {
    const n = Number(params.get('m'));
    return params.get('m') !== null && Number.isInteger(n) && n > 0 ? n : null;
  }, [params]);

  const messages = useMemo(() => flattenMessages(msgs.data), [msgs.data]);
  const moreHistory = hasMoreHistory(msgs.data);
  const children = detail.data?.children;
  // Prompts can be sent from here only into Claude Code sessions (not subagents).
  const canPrompt = detail.data ? detail.data.session.source === 'claudecode' && !isSubagent(detail.data.session) : false;
  const { run, adopt } = usePromptRun(id, canPrompt);
  const cancel = useCancelPrompt();
  const answer = useAnswerPrompt();
  const [hidden, setHidden] = useState<ReadonlySet<string>>(hiddenRuns);
  const [runError, setRunError] = useState<string | null>(null);
  const runControls = useMemo<RunControls>(
    () => ({
      stopping: cancel.isPending,
      onStop: (runId) =>
        cancel.mutate(runId, { onSuccess: (r) => adopt(r), onError: (err: unknown) => setRunError(`Could not stop the run: ${errorMessage(err)}`) }),
      answering: answer.isPending ? (answer.variables?.requestId ?? null) : null,
      onAnswer: (runId, requestId, decision) => {
        setRunError(null);
        answer.mutate(
          { runId, requestId, decision },
          { onSuccess: (r) => adopt(r), onError: (err: unknown) => setRunError(`Could not answer: ${errorMessage(err)}`) },
        );
      },
      onHide: (runId) =>
        setHidden((cur) => {
          const next = new Set(cur).add(runId);
          saveHiddenRuns(next);
          return next;
        }),
    }),
    [cancel, answer, adopt],
  );
  // Subagents sit inline where they started; resumes and forks stay in the header. A run sent from Vigil is merged
  // in where it belongs, so it reads like a prompt typed in the terminal.
  const items = useMemo(
    () => mergeRun(nestSubagents(buildTimeline(messages), children ?? [], !moreHistory), run && !(run.status !== 'running' && hidden.has(run.id)) ? run : null),
    [messages, children, moreHistory, run, hidden],
  );

  // Walk the history page by page; the first page is on screen immediately.
  // A failed page stops the walk; the user retries from the banner below.
  const { fetchNextPage, isFetchingNextPage, isFetching, isError: pageFailed } = msgs;
  useEffect(() => {
    if (moreHistory && !isFetchingNextPage && !isFetching && !pageFailed) void fetchNextPage();
  }, [moreHistory, isFetchingNextPage, isFetching, pageFailed, fetchNextPage, messages.length]);

  // Rows that arrive after the history finished loading are "fresh" and slide in.
  const [freshFrom, setFreshFrom] = useState<{ id: string; at: number } | null>(null);
  if (!moreHistory && msgs.data && freshFrom?.id !== id) setFreshFrom({ id, at: items.length });
  const [unseen, setUnseen] = useState(0);

  useStreamEvent((ev) => {
    if (ev.type !== 'sessions' || !ev.ids.includes(id) || moreHistory) return;
    const stick = timelineRef.current?.isAtEnd() ?? false;
    void fetchNextPage().then(() => {
      if (stick) requestAnimationFrame(() => timelineRef.current?.scrollToEnd());
      else setUnseen((n) => n + ev.new_messages);
    });
  });

  const { open } = inspector;
  const onRaw = useCallback(
    (item: TimelineItem) => {
      if (item.type === 'subagent' || item.type === 'run') return;
      const part = item.type === 'tool' ? item.call : item.part;
      open({
        key: `raw:${item.key}`,
        title: 'Raw record',
        subtitle: `Message #${item.seq}`,
        body: <RawRecord vaultSeq={item.vaultSeq} part={part} resultVaultSeq={item.type === 'tool' ? item.resultVaultSeq : null} usage={item.usage} />,
      });
    },
    [open],
  );

  const onCopyLink = useCallback(
    (item: TimelineItem) => {
      const url = `${window.location.origin}${sessionPath(id, item.seq)}`;
      navigator.clipboard.writeText(url).catch((err: unknown) => console.warn('vigil: could not copy the link', err));
    },
    [id],
  );

  if (detail.isError && !detail.data) {
    return <ErrorState error={detail.error} title="Could not open this session" onRetry={() => void detail.refetch()} />;
  }

  const session = detail.data?.session;
  const live = session ? isLive(session) : false;

  return (
    <RunControlsContext.Provider value={runControls}>
      <div className={s.screen}>
        {session ? (
          <Header
            session={session}
            childSessions={detail.data?.children ?? []}
            loaded={messages.length}
            loading={moreHistory}
            collapsed={compact}
            onToggleCompact={toggleHeader}
          />
        ) : (
          <div className={`${s.header} glass`} role="status" aria-label="Loading the session">
            <Skeleton width="46%" height={22} />
            <Skeleton width="62%" height={14} style={{ marginTop: 10 }} />
            <Skeleton width="100%" height={36} style={{ marginTop: 14 }} radius={10} />
          </div>
        )}

        <section className={s.body} aria-label="Transcript">
          <div className={s.transcript}>
          {msgs.isPending ? (
            <TimelineSkeleton />
          ) : msgs.isError && messages.length === 0 ? (
            <ErrorState error={msgs.error} title="Could not load the transcript" onRetry={() => void msgs.refetch()} />
          ) : items.length === 0 ? (
            <EmptyState icon={<MessagesSquare size={18} />} title="This session has no messages yet">
              The agent tool created the session but has not written anything. New messages appear here as they arrive.
            </EmptyState>
          ) : (
            <Timeline
              key={id}
              ref={timelineRef}
              items={items}
              targetSeq={targetSeq}
              complete={!moreHistory}
              freshFrom={freshFrom?.id === id ? freshFrom.at : Number.MAX_SAFE_INTEGER}
              live={live}
              theme={resolvedTheme}
              onRaw={onRaw}
              onCopyLink={onCopyLink}
              onScrolled={setScrolled}
            />
          )}

          {moreHistory && session && (
            <div className={s.progress} role="status" aria-live="polite">
              <span className={s.progressBar} style={{ transform: `scaleX(${Math.min(1, messages.length / Math.max(1, session.message_count))})` }} />
              <span className="num">
                Loading messages: {exact(messages.length)} of {exact(session.message_count)}
              </span>
            </div>
          )}
          {msgs.isError && messages.length > 0 && (
            <div className={s.progress} role="alert">
              Could not load the rest of the transcript.
              <Button size="sm" variant="ghost" onClick={() => void fetchNextPage()}>
                Retry
              </Button>
            </div>
          )}
          {unseen > 0 && (
            <button
              type="button"
              className={`${s.newPill} glass-strong`}
              onClick={() => {
                setUnseen(0);
                timelineRef.current?.scrollToEnd();
              }}
            >
              <ArrowDown size={14} aria-hidden />
              {exact(unseen)} new {unseen === 1 ? 'message' : 'messages'}
            </button>
          )}
          </div>
          {/* The composer is part of the transcript card: same surface, same column, so input and output read as one. */}
          {runError && (
            <div className={s.progress} role="alert">
              {runError}
            </div>
          )}
          {session && (
            <PromptPanel
              sessionId={session.id}
              enabled={canPrompt}
              run={run}
              adopt={adopt}
              onSent={() => {
                setRunError(null);
                setUnseen(0);
                requestAnimationFrame(() => timelineRef.current?.scrollToEnd());
              }}
            />
          )}
        </section>
      </div>
    </RunControlsContext.Provider>
  );
}
