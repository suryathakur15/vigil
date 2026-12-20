import { Pin, PinOff, X } from 'lucide-react';
import { Suspense, useEffect, useRef, useState, useSyncExternalStore, type CSSProperties } from 'react';
import { Outlet, useLocation } from 'react-router-dom';
import { compact } from '../lib/format';
import { useHealth } from '../lib/queries';
import { IconButton, Kbd } from '../ui/controls';
import { ErrorState, SkeletonRows } from '../ui/feedback';
import { Dialog, Sheet } from '../ui/overlays';
import { CommandPalette } from './CommandPalette';
import { useInspector } from './inspector';
import { NewSessionProvider, useNewSession } from './launch';
import { RailResizer } from './RailResizer';
import { SHORTCUTS } from './nav';
import { usePrefs } from './prefs';
import { Rail } from './Rail';
import s from './shell.module.css';
import { useStream } from './stream';
import { TopBar } from './TopBar';
import { useGlobalHotkeys } from './useGlobalHotkeys';
import { ApprovalAlerts } from './ApprovalAlerts';

const NARROW = '(max-width: 900px)';

function useNarrow(): boolean {
  return useSyncExternalStore(
    (cb) => {
      if (typeof window.matchMedia !== 'function') return () => undefined;
      const mq = window.matchMedia(NARROW);
      mq.addEventListener('change', cb);
      return () => mq.removeEventListener('change', cb);
    },
    () => typeof window.matchMedia === 'function' && window.matchMedia(NARROW).matches,
  );
}

function ShortcutSheet({ open, onOpenChange }: { open: boolean; onOpenChange: (v: boolean) => void }) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange} title="Keyboard shortcuts" description="Every action is reachable from the keyboard." width={720}>
      <div className={s.shortcuts}>
        {SHORTCUTS.map((g) => (
          <section key={g.group}>
            <h3 className={s.shortcutGroup}>{g.group}</h3>
            <dl className={s.shortcutList}>
              {g.items.map(([keys, what]) => (
                <div key={keys} className={s.shortcutRow}>
                  <dt>{what}</dt>
                  <dd>
                    {keys.split(' / ').map((alt, i) => (
                      <span key={alt} className={s.keys}>
                        {i > 0 && <span className={s.or}>or</span>}
                        {alt.split(' ').map((k) => (
                          <Kbd key={k}>{k}</Kbd>
                        ))}
                      </span>
                    ))}
                  </dd>
                </div>
              ))}
            </dl>
          </section>
        ))}
      </div>
    </Dialog>
  );
}

/** First run: the daemon is still reading history. Counters climb as `ingest` events arrive. */
function BackfillBanner() {
  const health = useHealth();
  const { ingest } = useStream();
  const backfilling = ingest ? ingest.backfilling : (health.data?.ingest.backfilling ?? false);
  if (!backfilling) return null;
  const records = ingest?.vault_records ?? health.data?.vault_records ?? 0;
  return (
    <div className={s.backfill} role="status" aria-live="polite">
      <span className={s.backfillBar} aria-hidden />
      <strong>Reading your history…</strong>
      <span className="num">{compact(records)} records archived so far.</span>
      <span className={s.backfillHint}>You can browse while this finishes.</span>
    </div>
  );
}

function InspectorPanel({ narrow }: { narrow: boolean }) {
  const { content, close, pinned, setPinned } = useInspector();
  if (narrow) {
    return (
      <Sheet open={content !== null} onOpenChange={(v) => !v && close()} title={content?.title ?? 'Inspector'}>
        {content?.body}
      </Sheet>
    );
  }
  if (!content) return null;
  return (
    <aside className={`${s.inspector} glass`} aria-label="Inspector">
      <header className={s.inspectorHeader}>
        <div className={s.inspectorHeading}>
          <h2 className="truncate">{content.title}</h2>
          {content.subtitle && <p className="truncate">{content.subtitle}</p>}
        </div>
        <IconButton label={pinned ? 'Unpin the inspector' : 'Keep the inspector open'} active={pinned} onClick={() => setPinned(!pinned)}>
          {pinned ? <PinOff /> : <Pin />}
        </IconButton>
        <IconButton label="Close the inspector" shortcut="Esc" onClick={close}>
          <X />
        </IconButton>
      </header>
      <div className={s.inspectorBody} key={content.key}>
        {content.body}
      </div>
    </aside>
  );
}

export function Shell() {
  return (
    <NewSessionProvider>
      <ShellFrame />
    </NewSessionProvider>
  );
}

function ShellFrame() {
  const { prefs, update } = usePrefs();
  const newSession = useNewSession();
  const shellRef = useRef<HTMLDivElement>(null);
  const inspector = useInspector();
  const { pathname } = useLocation();
  const narrow = useNarrow();
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [helpOpen, setHelpOpen] = useState(false);
  // A session page is a chat: its own header has back, new session and actions, so the top bar gives its room to the
  // transcript. Search and commands stay on ⌘K.
  const chat = /^\/sessions\/[^/]+$/.test(pathname);

  useGlobalHotkeys({
    openPalette: () => setPaletteOpen((v) => !v),
    openHelp: () => setHelpOpen(true),
    toggleRail: () => update({ railCollapsed: !prefs.railCollapsed }),
    closeInspector: inspector.close,
    newSession: () => newSession.open(),
  });

  // An unpinned inspector belongs to the screen that opened it.
  const { close, pinned } = inspector;
  useEffect(() => {
    if (!pinned) close();
    // Only a route change should trigger this, not pin/unpin.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pathname, close]);

  return (
    <div
      ref={shellRef}
      className={s.shell}
      data-rail={prefs.railCollapsed ? 'collapsed' : 'open'}
      data-inspector={inspector.content && !narrow ? 'open' : 'closed'}
      style={{ '--rail-w': `${prefs.railWidth}px` } as CSSProperties}
    >
      <div className={s.aurora} aria-hidden>
        <span className={s.auroraA} />
        <span className={s.auroraB} />
      </div>
      <a href="#main" className={s.skip}>
        Skip to content
      </a>
      <Rail />
      {!narrow && <RailResizer shell={shellRef} />}
      <div className={s.center}>
        {!chat && <TopBar onOpenPalette={() => setPaletteOpen(true)} />}
        <BackfillBanner />
        <main id="main" className={s.main} tabIndex={-1}>
          <Suspense fallback={<div className={s.fallback}><SkeletonRows rows={10} /></div>}>
            <Outlet />
          </Suspense>
        </main>
      </div>
      <InspectorPanel narrow={narrow} />
      <ApprovalAlerts />
      <CommandPalette open={paletteOpen} onOpenChange={setPaletteOpen} />
      <ShortcutSheet open={helpOpen} onOpenChange={setHelpOpen} />
    </div>
  );
}

export function RouteError({ error }: { error: unknown }) {
  return <ErrorState error={error} title="This screen failed to load" onRetry={() => window.location.reload()} />;
}
