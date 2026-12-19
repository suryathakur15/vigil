import { CircleStop, ImageIcon, ListTree, TriangleAlert } from 'lucide-react';
import { createContext, useContext } from 'react';
import { useInspector } from '../app/inspector';
import { duration, modelLabel } from '../lib/format';
import type { PromptEvent, PromptRun } from '../lib/types';
import { useNow } from '../lib/useNow';
import { Badge, Button } from '../ui/controls';
import { activity, deniedSummary, modeLabel } from './liveTurn';
import s from './prompt.module.css';
import { eventLabel, isRunning, statusLabel, statusTone } from './promptRun';

/** Stop for the run on screen. Provided by the session page, so the timeline row needs no extra props. */
export type RunControls = { onStop: (runId: string) => void; stopping: boolean };
export const RunControlsContext = createContext<RunControls>({ onStop: () => undefined, stopping: false });

function EventRow({ e }: { e: PromptEvent }) {
  return (
    <li className={s.event} data-kind={e.kind} data-error={e.is_error || undefined}>
      <span className={s.eventLabel}>{eventLabel(e)}</span>
      {e.text && <span className={s.eventText}>{e.text}</span>}
    </li>
  );
}

/** Every step of the run, for the inspector. The transcript shows the same turn fully rendered. */
function FullFeed({ run }: { run: PromptRun }) {
  return (
    <div className={s.full}>
      <p className={s.fullPrompt}>{run.prompt}</p>
      {run.dropped_events > 0 && <p className={s.note}>The first {run.dropped_events} steps are only in the transcript.</p>}
      <ol className={s.feed}>
        {run.events.map((e) => (
          <EventRow key={e.seq} e={e} />
        ))}
      </ol>
    </div>
  );
}

/**
 * The run's own line in the timeline. While the agent works: what it is doing now, how long it has taken, and Stop.
 * The agent's messages themselves arrive above it through the transcript. Afterwards: how the turn ended.
 */
export function RunRow({ run }: { run: PromptRun }) {
  const { open } = useInspector();
  const { onStop, stopping } = useContext(RunControlsContext);
  const running = isRunning(run);
  const now = useNow(running ? 1000 : 60_000);
  const took = duration(Math.max(0, (running ? now : run.ended_at) - run.started_at));
  const o = run.outcome;
  const denied = o?.permission_denials ?? 0;
  const steps =
    run.event_count > 0 ? (
      <Button
        size="sm"
        variant="ghost"
        icon={<ListTree size={14} />}
        onClick={(e) => {
          e.stopPropagation();
          open({ key: `prompt:${run.id}`, title: 'Prompt run', subtitle: `${run.event_count} steps`, body: <FullFeed run={run} /> });
        }}
      >
        {run.event_count} steps
      </Button>
    ) : null;

  return (
    <section className={s.run} data-status={run.status} aria-label="Prompt run" aria-live="polite">
      <div className={s.runHead}>
        {running ? (
          <>
            <span className={s.pulse} aria-hidden />
            <span className={s.activity}>{activity(run.events)}</span>
          </>
        ) : (
          <Badge tone={statusTone(run.status)}>{statusLabel(run.status)}</Badge>
        )}
        <span className={`${s.meta} num`}>{took}</span>
        {o && (
          <span className={`${s.meta} num`}>
            ${o.cost_usd.toFixed(2)}
            {run.budget_usd > 0 ? ` of $${run.budget_usd.toFixed(2)}` : ''} · {o.turns} {o.turns === 1 ? 'turn' : 'turns'}
          </span>
        )}
        <span className={s.meta}>{modeLabel(run.permission_mode)}</span>
        {run.model && (
          <span className={`${s.meta} mono`} title="Model for this turn">
            {modelLabel(run.model)}
          </span>
        )}
        {run.images > 0 && (
          <span className={s.meta}>
            <ImageIcon size={12} aria-hidden /> {run.images} {run.images === 1 ? 'image' : 'images'}
          </span>
        )}
        <span className={s.spacer} />
        {steps}
        {running && (
          <Button
            size="sm"
            variant="danger"
            icon={<CircleStop size={14} />}
            loading={stopping}
            onClick={(e) => {
              e.stopPropagation();
              onStop(run.id);
            }}
          >
            Stop
          </Button>
        )}
      </div>
      {denied > 0 && (
        <p className={s.warn} role="note">
          <TriangleAlert size={14} aria-hidden />
          <span>
            {denied === 1 ? 'One tool call needed' : `${denied} tool calls needed`} approval and {denied === 1 ? 'was' : 'were'} refused
            {o && o.denied_tools.length > 0 ? `: ${deniedSummary(o.denied_tools)}` : ''}. Send it again with <b>Auto</b> or{' '}
            <b>Edit files</b>, or continue in a terminal.
          </span>
        </p>
      )}
      {run.error && run.status !== 'succeeded' && run.status !== 'cancelled' && (
        <p className={s.warn} role="alert">
          <TriangleAlert size={14} aria-hidden /> {run.error}
        </p>
      )}
    </section>
  );
}
