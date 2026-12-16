import { TriangleAlert } from 'lucide-react';
import { useState } from 'react';
import { ApiError, errorMessage } from '../lib/api';
import { useCancelPrompt, useSendPrompt } from '../lib/queries';
import { Button } from '../ui/controls';
import s from './prompt.module.css';
import { PromptComposer, type SendBody } from './PromptComposer';
import { isRunning } from './promptRun';
import { RunCard } from './RunCard';
import { usePromptRun } from './usePromptRun';

type Props = { sessionId: string; enabled: boolean };

/**
 * Sends a prompt into this session and follows the agent live. The turn also lands in the transcript above, through
 * the normal archive path, so the input and the output stay in history after the run card is gone.
 */
export function PromptPanel({ sessionId, enabled }: Props) {
  const { run, adopt } = usePromptRun(sessionId, enabled);
  const send = useSendPrompt(sessionId);
  const cancel = useCancelPrompt();
  const [pendingActive, setPendingActive] = useState<{ body: SendBody; message: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [accepted, setAccepted] = useState(0);

  if (!enabled) return null;
  const running = isRunning(run);

  const sendNow = (body: SendBody, force: boolean): void => {
    setError(null);
    send.mutate(
      { ...body, force },
      {
        onSuccess: (r) => {
          adopt(r);
          setPendingActive(null);
          setAccepted((n) => n + 1);
        },
        onError: (err: unknown) => {
          if (err instanceof ApiError && err.code === 'session_active') setPendingActive({ body, message: err.message });
          else setError(errorMessage(err));
        },
      },
    );
  };

  return (
    <div className={s.panel}>
      {run && (
        <RunCard
          run={run}
          cancelling={cancel.isPending}
          onCancel={() => cancel.mutate(run.id, { onSuccess: (r) => adopt(r), onError: (err: unknown) => setError(errorMessage(err)) })}
        />
      )}
      <PromptComposer disabled={running} sending={send.isPending} onSend={(body) => sendNow(body, false)} clearSignal={accepted} />
      {pendingActive && (
        <div className={s.confirm} role="alert">
          <span>
            <TriangleAlert size={14} aria-hidden /> {pendingActive.message}. Sending now may clash with that window.
          </span>
          <span className={s.confirmActions}>
            <Button size="sm" variant="ghost" onClick={() => setPendingActive(null)}>
              Cancel
            </Button>
            <Button size="sm" variant="secondary" onClick={() => sendNow(pendingActive.body, true)}>
              Send anyway
            </Button>
          </span>
        </div>
      )}
      {error && (
        <p className={s.warn} role="alert">
          <TriangleAlert size={14} aria-hidden /> {error}
        </p>
      )}
    </div>
  );
}
