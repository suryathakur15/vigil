import { useEffect, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import { focusFilter, isTyping, overlayOpen } from '../lib/hotkeys';
import { NAV } from './nav';

type Handlers = { openPalette: () => void; openHelp: () => void; toggleRail: () => void; closeInspector: () => void; newSession: () => void };

const CHORD_MS = 1200;

/** App-wide shortcuts: Cmd/Ctrl+K, `/`, `?`, `[`, Esc and the `g` + letter chords. */
export function useGlobalHotkeys(h: Handlers): void {
  const navigate = useNavigate();
  const ref = useRef(h);
  useEffect(() => {
    ref.current = h;
  });

  useEffect(() => {
    let chordAt = 0;
    const onKey = (e: KeyboardEvent): void => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        ref.current.openPalette();
        return;
      }
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.key === 'Escape') {
        if (isTyping(e) && e.target instanceof HTMLElement) e.target.blur();
        else if (!overlayOpen()) ref.current.closeInspector();
        return;
      }
      if (isTyping(e) || overlayOpen()) return;

      if (chordAt && Date.now() - chordAt < CHORD_MS) {
        chordAt = 0;
        const item = NAV.find((n) => n.key === e.key);
        if (item) {
          e.preventDefault();
          void navigate(item.to);
        }
        return;
      }
      if (e.key === 'g') {
        chordAt = Date.now();
      } else if (e.key === '/') {
        e.preventDefault();
        if (!focusFilter()) void navigate('/search');
      } else if (e.key === '?') {
        e.preventDefault();
        ref.current.openHelp();
      } else if (e.key === '[') {
        ref.current.toggleRail();
      } else if (e.key === 'c') {
        // `n` is "next prompt" in a session timeline, so creating a session is `c`.
        e.preventDefault();
        ref.current.newSession();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [navigate]);
}
