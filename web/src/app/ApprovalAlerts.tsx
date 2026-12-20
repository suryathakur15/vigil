import { Check, ExternalLink, ShieldQuestion, X } from 'lucide-react';
import { useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { errorMessage } from '../lib/api';
import { projectName } from '../lib/format';
import { useAllPromptRuns, useAnswerPrompt, useSession } from '../lib/queries';
import { summarizeToolCall } from '../lib/toolSummary';
import { Button, IconButton } from '../ui/controls';
import s from './approvals.module.css';
import { chime, notifyPermission, useNewApprovals, useTitleCount, useWaitingApprovals, type Waiting } from './approvals';
import { usePrefs } from './prefs';

const sessionPath = (id: string): string => `/sessions/${encodeURIComponent(id)}`;

/** One line for what the agent wants to do: the command or file, else the tool. */
function target(w: Waiting): string {
  const sum = summarizeToolCall(w.approval.tool, w.approval.input);
  return (sum.input && sum.summary) || w.approval.description || w.approval.tool;
}

/**
 * Runs waiting for approval, on every screen: the count in the tab title, a card per waiting call (except on the
 * session page that already shows it), and, if turned on in Settings, a chime and a desktop notification.
 */
export function ApprovalAlerts() {
  const waiting = useWaitingApprovals();
  const loaded = useAllPromptRuns();
  const { prefs } = usePrefs();
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const [dismissed, setDismissed] = useState<ReadonlySet<string>>(new Set());
  const here = (sessionId: string) => pathname === sessionPath(sessionId);

  useTitleCount(waiting.length);
  useNewApprovals(waiting, loaded.isSuccess || loaded.isError, (w) => {
    const away = document.hidden || !here(w.run.session_id);
    if (!away) return;
    if (prefs.approvalSound) chime();
    if (prefs.approvalNotify && document.hidden && notifyPermission() === 'granted') {
      const n = new Notification(`Approval needed: ${w.approval.tool}`, { body: target(w), tag: w.approval.id });
      n.onclick = () => {
        window.focus();
        void navigate(sessionPath(w.run.session_id));
        n.close();
      };
    }
  });

  const shown = waiting.filter((w) => !here(w.run.session_id) && !dismissed.has(w.approval.id));
  return (
    <section className={s.stack} aria-label="Approvals waiting" aria-live="polite">
      {shown.slice(0, 3).map((w) => (
        <AlertCard key={w.approval.id} w={w} onDismiss={() => setDismissed((cur) => new Set(cur).add(w.approval.id))} />
      ))}
      {shown.length > 3 && <p className={s.more}>{shown.length - 3} more waiting</p>}
    </section>
  );
}

function AlertCard({ w, onDismiss }: { w: Waiting; onDismiss: () => void }) {
  const session = useSession(w.run.session_id);
  const answer = useAnswerPrompt();
  const title = session.data?.session.title || 'Untitled session';
  const cwd = session.data?.session.cwd;
  const project = cwd ? projectName(cwd) : '';
  const reply = (decision: 'allow' | 'deny') => answer.mutate({ runId: w.run.id, requestId: w.approval.id, answer: { decision } });
  return (
    <div className={s.card} role="group" aria-label={`Approval needed: ${w.approval.tool} in ${title}`}>
      <div className={s.head}>
        <ShieldQuestion size={16} aria-hidden className={s.icon} />
        <span className={s.what}>
          Allow <b className="mono">{w.approval.tool}</b>?
        </span>
        <IconButton label="Hide this alert" onClick={onDismiss}>
          <X size={14} />
        </IconButton>
      </div>
      <Link to={sessionPath(w.run.session_id)} className={s.where}>
        {title}
        {project && <span className={s.project}> · {project}</span>}
      </Link>
      <code className={s.target}>{target(w)}</code>
      {answer.isError && <p className={s.error}>Could not answer: {errorMessage(answer.error)}</p>}
      <div className={s.actions}>
        <Button size="sm" variant="primary" icon={<Check size={14} />} loading={answer.isPending && answer.variables?.answer.decision === 'allow'} disabled={answer.isPending} onClick={() => reply('allow')}>
          Allow
        </Button>
        <Button size="sm" variant="ghost" icon={<X size={14} />} disabled={answer.isPending} onClick={() => reply('deny')}>
          Deny
        </Button>
        <Link to={sessionPath(w.run.session_id)} className={s.open}>
          Open <ExternalLink size={12} aria-hidden />
        </Link>
      </div>
    </div>
  );
}
