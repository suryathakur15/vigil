import { useEffect, useRef, useState } from 'react';

/** True when the event target is a place where the user types text. */
export function isTyping(e: KeyboardEvent): boolean {
  const t = e.target;
  if (!(t instanceof HTMLElement)) return false;
  return t.isContentEditable || t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT';
}

/** True when a dialog, menu or listbox owns the keyboard. */
export function overlayOpen(): boolean {
  return document.querySelector('[role="dialog"], [role="listbox"], [role="menu"]') !== null;
}

export type KeyMap = Record<string, (e: KeyboardEvent) => void>;

/**
 * Single-key shortcuts for the current view. Keys are `KeyboardEvent.key`
 * values ("j", "Enter", "G"). Ignored while typing, with modifiers held, or
 * while an overlay is open.
 */
export function useKeys(map: KeyMap, enabled = true): void {
  const ref = useRef(map);
  useEffect(() => {
    ref.current = map;
  });
  useEffect(() => {
    if (!enabled) return;
    const onKey = (e: KeyboardEvent): void => {
      if (e.metaKey || e.ctrlKey || e.altKey || isTyping(e) || overlayOpen()) return;
      const fn = ref.current[e.key];
      if (fn) {
        e.preventDefault();
        fn(e);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [enabled]);
}

type ListNav = { active: number; setActive: (i: number) => void };

/** j/k/arrow movement and Enter over a list of `count` rows. */
export function useListNav(count: number, onOpen: (index: number) => void, extra: KeyMap = {}): ListNav {
  const [raw, setActive] = useState(-1);
  const active = count === 0 ? -1 : Math.min(raw, count - 1);
  const move = (d: number): void => setActive(Math.max(0, Math.min(count - 1, (active < 0 ? (d > 0 ? -1 : count) : active) + d)));
  useKeys(
    {
      j: () => move(1),
      k: () => move(-1),
      ArrowDown: () => move(1),
      ArrowUp: () => move(-1),
      Enter: () => {
        if (active >= 0) onOpen(active);
      },
      ...extra,
    },
    count > 0,
  );
  return { active, setActive };
}

/** Focus the page's filter input (marked with data-filter-input). */
export function focusFilter(): boolean {
  const el = document.querySelector<HTMLInputElement>('[data-filter-input]');
  if (!el) return false;
  el.focus();
  el.select();
  return true;
}
