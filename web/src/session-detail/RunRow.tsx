import { useShowCost } from '../app/prefs';
import { Check, CheckCheck, CircleStop, ImageIcon, ListTree, ShieldQuestion, TriangleAlert, X } from 'lucide-react';
import { createContext, useContext, useState } from 'react';
import { useInspector } from '../app/inspector';
import { duration, modelLabel } from '../lib/format';
import { summarizeToolCall } from '../lib/toolSummary';
import type { PromptApproval, PromptDecision, PromptEvent, PromptRun } from '../lib/types';
import { useNow } from '../lib/useNow';
import { Badge, Button } from '../ui/controls';
import { activity, deniedSummary, modeLabel } from './liveTurn';
import s from './prompt.module.css';
import { eventLabel, isRunning, statusLabel, statusTone } from './promptRun';

/** Stop and approvals for the run on screen. Provided by the session page, so the timeline row needs no extra props. */
export type RunControls = {
  onStop: (runId: string) => void;
  stopping: boolean;
  onAnswer: (runId: string, requestId: string, decision: PromptDecision) => void;
  /** The request being answered right now, if any. */
  answering: string | null;
  /** Hides a finished run's line; the turn itself stays in the transcript. */
  onHide: (runId: string) => void;
};
export const RunControlsContext = createContext<RunControls>({
  onStop: () => undefined,
  stopping: false,
  onAnswer: () => undefined,
  answering: null,
  onHide: () => undefined,
});

function prettyInput(input: string): string {
  try {
    return JSON.stringify(JSON.parse(input), null, 2);
  } catch {
    return input;
  }
}

/**
 * A tool call the agent is waiting on, put to the user as Claude Code does in a terminal. "Always allow" saves Claude
 * Code's suggested rule in the project's settings, so neither Vigil nor the terminal asks again.
 */
function ApprovalCard({ run, a, more }: { run: PromptRun; a: PromptApproval; more: number }) {
  const { onAnswer, answering } = useContext(RunControlsContext);
  const [full, setFull] = useState(false);
  const sum = summarizeToolCall(a.tool, a.input);
  const target = sum.input && sum.summary ? sum.summary : '';
  const busy = answering === a.id;
  const answer = (decision: PromptDecision) => (e: React.MouseEvent) => {
    e.stopPropagation();
    onAnswer(run.id, a.id, decision);
  };
  return (
    <div className={s.approval} role="group" aria-label={`Approval needed: ${a.tool}`}>
      <div className={s.approvalHead}>
        <ShieldQuestion size={16} aria-hidden />
        <span>
          Allow <b className="mono">{a.tool}</b>?
        </span>
        {more > 0 && <span className={s.meta}>{more} more waiting</span>}
      </div>
      {a.description && <p className={s.approvalWhy}>{a.description}</p>}
      {target && <code className={s.approvalTarget}>{target}</code>}
      {a.blocked_path && a.blocked_path !== target && <p className={s.meta}>Path: <span className="mono">{a.blocked_path}</span></p>}
      {full ? (
        <pre className={s.approvalInput}>{prettyInput(a.input)}</pre>
      ) : (
        a.input &&
        a.input !== '{}' && (
          <button
            type="button"
            className={s.linkButton}
            onClick={(e) => {
              e.stopPropagation();
              setFull(true);
            }}
          >
            Show full input
          </button>
        )
      )}
      <div className={s.approvalActions}>
        <Button size="sm" variant="primary" icon={<Check size={14} />} loading={busy} disabled={answering !== null} onClick={answer('allow')}>
          Allow
        </Button>
        {a.rules.length > 0 && (
          <Button size="sm" icon={<CheckCheck size={14} />} disabled={answering !== null} onClick={answer('allow_always')} title="Saved in this project's .claude/settings.local.json; Claude Code will not ask again">
            Always allow <span className="mono">{a.rules.join(', ')}</span>
          </Button>
        )}
        <Button size="sm" variant="ghost" icon={<X size={14} />} disabled={answering !== null} onClick={answer('deny')}>
          Deny
        </Button>
      </div>
    </div>
  );
}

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
  const { onStop, stopping, onHide } = useContext(RunControlsContext);
  const showCost = useShowCost();
  const running = isRunning(run);
  const now = useNow(running ? 1000 : 60_000);
  const took = duration(Math.max(0, (running ? now : run.ended_at) - run.started_at));
  const o = run.outcome;
  const denied = o?.permission_denials ?? 0;
  const asking = running ? run.approvals[0] : undefined;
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
    <section className={s.run} data-status={run.status} data-asking={asking ? true : undefined} aria-label="Prompt run" aria-live="polite">
      <div className={s.runHead}>
        {running ? (
          <>
            <span className={s.pulse} aria-hidden />
            <span className={s.activity}>{asking ? 'Waiting for your approval' : activity(run.events)}</span>
          </>
        ) : (
          <Badge tone={statusTone(run.status)}>{statusLabel(run.status)}</Badge>
        )}
        <span className={`${s.meta} num`}>{took}</span>
        {o && (
          <span className={`${s.meta} num`}>
            {showCost && `$${o.cost_usd.toFixed(2)}${run.budget_usd > 0 ? ` of $${run.budget_usd.toFixed(2)}` : ''} · `}
            {o.turns} {o.turns === 1 ? 'turn' : 'turns'}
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
        {!running && (
          <Button
            size="sm"
            variant="ghost"
            icon={<X size={14} />}
            aria-label="Hide this run summary"
            title="Hide this summary (the turn stays in the transcript)"
            onClick={(e) => {
              e.stopPropagation();
              onHide(run.id);
            }}
          />
        )}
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
      {asking && <ApprovalCard run={run} a={asking} more={run.approvals.length - 1} />}
      {denied > 0 && (
        <p className={s.warn} role="note">
          <TriangleAlert size={14} aria-hidden />
          <span>
            {denied === 1 ? 'One tool call was' : `${denied} tool calls were`} refused
            {o && o.denied_tools.length > 0 ? `: ${deniedSummary(o.denied_tools)}` : ''}.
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
