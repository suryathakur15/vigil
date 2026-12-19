import { useCallback, useEffect, useState } from 'react';
import { useStreamEvent } from '../app/stream';
import { usePromptRunDetail, usePromptRuns } from '../lib/queries';
import type { PromptRun } from '../lib/types';
import { latestRun, mergeRunUpdate } from './promptRun';

/**
 * The newest prompt run of a session, kept live. On open it loads the run Vigil remembers (with its events, so a
 * reload mid-run loses nothing), then folds in `prompt_run` stream updates as they arrive.
 */
export function usePromptRun(sessionId: string, enabled: boolean): { run: PromptRun | null; adopt: (r: PromptRun) => void } {
  const [run, setRun] = useState<PromptRun | null>(null);
  const runs = usePromptRuns(sessionId, enabled);
  const newestId = runs.data ? (latestRun(runs.data)?.id ?? null) : null;
  const detail = usePromptRunDetail(enabled ? newestId : null);

  // A different session starts empty.
  const [shownFor, setShownFor] = useState(sessionId);
  if (shownFor !== sessionId) {
    setShownFor(sessionId);
    setRun(null);
  }

  useEffect(() => {
    const loaded = detail.data;
    if (!loaded || loaded.session_id !== sessionId) return;
    setRun((cur) => {
      if (cur && cur.id === loaded.id && cur.events.length >= loaded.events.length) return cur;
      if (cur && cur.id !== loaded.id && cur.started_at > loaded.started_at) return cur;
      return loaded;
    });
  }, [detail.data, sessionId]);

  useStreamEvent((ev) => {
    if (!enabled || ev.type !== 'prompt_run' || ev.run.session_id !== sessionId) return;
    setRun((cur) => mergeRunUpdate(cur, ev.run, ev.event));
  });

  const adopt = useCallback((r: PromptRun) => setRun((cur) => mergeRunUpdate(cur, r, null)), []);
  return { run, adopt };
}
