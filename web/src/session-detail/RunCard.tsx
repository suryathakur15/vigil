import { CircleStop, ImageIcon, ListTree, TriangleAlert } from 'lucide-react';
import { useInspector } from '../app/inspector';
import { duration, modelLabel } from '../lib/format';
import type { PromptEvent, PromptRun } from '../lib/types';
import { useNow } from '../lib/useNow';
import { Badge, Button } from '../ui/controls';
import s from './prompt.module.css';
import { eventLabel, feedTail, isRunning, statusLabel, statusTone } from './promptRun';

function EventRow({ e }: { e: PromptEvent }) {
  return (
    <li className={s.event} data-kind={e.kind} data-error={e.is_error || undefined}>
      <span className={s.eventLabel}>{eventLabel(e)}</span>
      {e.text && <span className={s.eventText}>{e.text}</span>}
    </li>
  );
}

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

type Props = { run: PromptRun; onCancel: () => void; cancelling: boolean };

/** The live view of one prompt run: what was sent, the latest steps, and how it ended. */
export function RunCard({ run, onCancel, cancelling }: Props) {
  const { open } = useInspector();
  const running = isRunning(run);
  const now = useNow(running ? 1000 : 60_000);
  const end = running ? now : run.ended_at;
  const tail = feedTail(run.events);
  const o = run.outcome;
  return (
    <section className={s.card} aria-label="Prompt run" aria-live="polite">
      <div className={s.cardHead}>
        <Badge tone={statusTone(run.status)}>{statusLabel(run.status)}</Badge>
        <span className={`${s.meta} num`}>{duration(Math.max(0, end - run.started_at))}</span>
        {run.model && (
          <span className={`${s.meta} mono`} title="Model for this turn">
            {modelLabel(run.model)}
          </span>
        )}
        {run.effort && <span className={s.meta}>{run.effort} effort</span>}
        {o && (
          <span className={`${s.meta} num`}>
            ${o.cost_usd.toFixed(2)}
            {run.budget_usd > 0 ? ` of $${run.budget_usd.toFixed(2)}` : ''} · {o.turns} {o.turns === 1 ? 'turn' : 'turns'}
          </span>
        )}
        <span className={s.spacer} />
        {run.events.length > tail.length && (
          <Button
            size="sm"
            variant="ghost"
            icon={<ListTree size={14} />}
            onClick={() => open({ key: `prompt:${run.id}`, title: 'Prompt run', subtitle: `${run.event_count} steps`, body: <FullFeed run={run} /> })}
          >
            All {run.event_count} steps
          </Button>
        )}
        {running && (
          <Button size="sm" variant="danger" icon={<CircleStop size={14} />} loading={cancelling} onClick={onCancel}>
            Stop
          </Button>
        )}
      </div>
      <p className={s.input} title={run.prompt}>
        <span className={s.inputLabel}>You</span>
        {run.images > 0 && (
          <span className={s.imageCount}>
            <ImageIcon size={12} aria-hidden /> {run.images} {run.images === 1 ? 'image' : 'images'}
          </span>
        )}{' '}
        {run.prompt}
      </p>
      {tail.length > 0 && (
        <ol className={s.feed}>
          {tail.map((e) => (
            <EventRow key={e.seq} e={e} />
          ))}
        </ol>
      )}
      {o && o.permission_denials > 0 && (
        <p className={s.warn} role="note">
          <TriangleAlert size={14} aria-hidden /> {o.permission_denials} tool {o.permission_denials === 1 ? 'call was' : 'calls were'} refused because they needed approval. Try “Edit files” or “Auto”, or continue in a terminal.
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
