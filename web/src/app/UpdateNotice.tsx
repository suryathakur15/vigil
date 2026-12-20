import { ArrowUpCircle, X } from 'lucide-react';
import { useState } from 'react';
import type { UpdateStatus } from '../lib/types';
import { CopyButton } from '../ui/CodeBlock';
import { Tooltip } from '../ui/overlays';
import s from './shell.module.css';

/** The command that updates a global install; the background service picks it up when it restarts. */
export const UPDATE_COMMAND = 'npm i -g vigil-dashboard@latest';
const DISMISSED_KEY = 'vigil.updateDismissed';

function dismissedVersion(): string {
  try {
    return localStorage.getItem(DISMISSED_KEY) ?? '';
  } catch {
    return '';
  }
}

/**
 * Says when a newer Vigil is published on npm, with the command to update. Dismissing hides it until the next
 * release. The daemon does the checking (see internal/update); development builds never show it.
 */
export function UpdateNotice({ update, collapsed }: { update: UpdateStatus | null | undefined; collapsed: boolean }) {
  const [dismissed, setDismissed] = useState(dismissedVersion);
  if (!update?.available || !update.latest || dismissed === update.latest) return null;
  const notes = `https://github.com/suryathakur15/vigil/releases/tag/v${update.latest}`;

  if (collapsed) {
    return (
      <Tooltip content={`Vigil ${update.latest} is available: ${UPDATE_COMMAND}`} side="right">
        <a className={s.updateDot} href={notes} target="_blank" rel="noreferrer" aria-label={`Vigil ${update.latest} is available`}>
          <ArrowUpCircle size={16} aria-hidden />
        </a>
      </Tooltip>
    );
  }
  return (
    <aside className={s.update} aria-label="Update available">
      <div className={s.updateHead}>
        <ArrowUpCircle size={15} aria-hidden />
        <span>
          Vigil <b>{update.latest}</b> is available
        </span>
        <button
          type="button"
          className={s.updateClose}
          aria-label="Dismiss until the next release"
          title="Dismiss until the next release"
          onClick={() => {
            try {
              localStorage.setItem(DISMISSED_KEY, update.latest);
            } catch {
              // Storage blocked: hidden until the page reloads.
            }
            setDismissed(update.latest);
          }}
        >
          <X size={13} />
        </button>
      </div>
      <div className={s.updateCmd}>
        <code>{UPDATE_COMMAND}</code>
        <CopyButton text={UPDATE_COMMAND} label="Copy update command" />
      </div>
      <p className={s.updateMeta}>
        You have {update.current}.{' '}
        <a href={notes} target="_blank" rel="noreferrer">
          What&apos;s new
        </a>
      </p>
    </aside>
  );
}
