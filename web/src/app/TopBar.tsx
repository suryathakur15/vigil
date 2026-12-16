import { Command, Moon, PanelRight, Search, Sun, Plus } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { Button, IconButton, Kbd, TextInput } from '../ui/controls';
import { LiveDot } from '../ui/feedback';
import { Tooltip } from '../ui/overlays';
import { useInspector } from './inspector';
import { useNewSession } from './launch';
import { navItemFor } from './nav';
import { usePrefs } from './prefs';
import s from './shell.module.css';
import { useStream } from './stream';

const STREAM_LABEL = {
  open: 'Live: updates arrive as they happen',
  connecting: 'Connecting to the live stream',
  reconnecting: 'Reconnecting to the live stream',
  closed: 'Live updates are off',
} as const;

export function TopBar({ onOpenPalette }: { onOpenPalette: () => void }) {
  const newSession = useNewSession();
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const { update, resolvedTheme } = usePrefs();
  const stream = useStream();
  const inspector = useInspector();
  const [q, setQ] = useState('');
  const item = navItemFor(pathname);
  const onSearchPage = pathname === '/search';
  const isDetail = pathname.startsWith('/sessions/');

  const submit = (e: FormEvent): void => {
    e.preventDefault();
    if (q.trim() === '') return;
    void navigate(`/search?q=${encodeURIComponent(q.trim())}`);
    setQ('');
  };

  return (
    <header className={`${s.topbar} glass`}>
      <div className={s.crumbs}>
        <span className={s.crumbTitle}>{item?.label ?? 'Vigil'}</span>
        {isDetail && <span className={s.crumbSub}>/ Session</span>}
      </div>

      {!onSearchPage && (
        <form onSubmit={submit} className={s.topSearch} role="search">
          <TextInput
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Search every session…"
            aria-label="Search every session"
            icon={<Search />}
            className={s.topSearchInput}
          />
        </form>
      )}

      <div className={s.topActions}>
        <Tooltip content={STREAM_LABEL[stream.state]}>
          <span className={s.streamState} role="status" aria-label={STREAM_LABEL[stream.state]} tabIndex={0}>
            <LiveDot tone={stream.state === 'open' ? 'ok' : stream.state === 'closed' ? 'idle' : 'warn'} pulse={stream.state === 'open'} />
            <span className={s.streamText}>{stream.state === 'open' ? 'Live' : stream.state === 'closed' ? 'Offline' : 'Connecting'}</span>
          </span>
        </Tooltip>
        <Button variant="primary" size="sm" icon={<Plus />} onClick={() => newSession.open()} aria-keyshortcuts="c" title="Start a new session (c)">
          <span className={s.newLabel}>New session</span>
        </Button>
        <button type="button" className={s.paletteButton} onClick={onOpenPalette} title="Open the command palette" aria-keyshortcuts="Meta+K Control+K">
          <Command size={13} aria-hidden />
          <span>Commands</span>
          <Kbd>⌘K</Kbd>
        </button>
        <IconButton
          label={resolvedTheme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'}
          onClick={() => update({ theme: resolvedTheme === 'dark' ? 'light' : 'dark' })}
        >
          {resolvedTheme === 'dark' ? <Sun /> : <Moon />}
        </IconButton>
        {inspector.content && (
          <IconButton label="Close the inspector" active onClick={inspector.close}>
            <PanelRight />
          </IconButton>
        )}
      </div>
    </header>
  );
}
