import { TriangleAlert } from 'lucide-react';
import { useState } from 'react';
import { ApiError, errorMessage } from '../lib/api';
import { useSendPrompt } from '../lib/queries';
import type { PromptRun } from '../lib/types';
import { Button } from '../ui/controls';
import s from './prompt.module.css';
import { PromptComposer, type SendBody } from './PromptComposer';
import { isRunning } from './promptRun';

type Props = {
  sessionId: string;
  enabled: boolean;
  /** The session's newest run (owned by the page, which also shows it in the timeline). */
  run: PromptRun | null;
  adopt: (r: PromptRun) => void;
  /** Called once a prompt was accepted; the page scrolls to the end to follow it. */
  onSent: () => void;
};

/**
 * Sends a prompt into this session. The run itself is shown in the timeline, where the turn also lands through the
 * normal archive path, so a prompt sent here reads exactly like one typed in a terminal.
 */
export function PromptPanel({ sessionId, enabled, run, adopt, onSent }: Props) {
  const send = useSendPrompt(sessionId);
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
          onSent();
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
