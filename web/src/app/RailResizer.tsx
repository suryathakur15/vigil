import { useRef, type KeyboardEvent, type PointerEvent, type RefObject } from 'react';
import { RAIL_DEFAULT, RAIL_MAX, RAIL_MIN } from '../lib/prefs';
import { usePrefs } from './prefs';
import { railFromDrag, railFromKey, type RailSize } from './railResize';
import s from './shell.module.css';

const COLLAPSED_PX = 64;

/**
 * The drag handle on the rail's edge. While dragging, only a CSS variable and
 * one attribute on the shell element change, so React does not re-render per
 * pointer move; the result is saved to preferences when the drag ends.
 */
export function RailResizer({ shell }: { shell: RefObject<HTMLDivElement | null> }) {
  const { prefs, update } = usePrefs();
  const drag = useRef<{ left: number; last: RailSize } | null>(null);
  const current: RailSize = { collapsed: prefs.railCollapsed, width: prefs.railWidth };

  const paint = (size: RailSize): void => {
    const el = shell.current;
    if (!el) return;
    el.style.setProperty('--rail-w', `${size.width}px`);
    el.dataset.rail = size.collapsed ? 'collapsed' : 'open';
  };

  const onPointerDown = (e: PointerEvent<HTMLDivElement>): void => {
    if (e.button !== 0 || !shell.current) return;
    const rail = shell.current.querySelector('nav');
    if (!rail) return;
    e.preventDefault();
    // Capture: the drag keeps going when the pointer leaves the handle or the window.
    e.currentTarget.setPointerCapture(e.pointerId);
    drag.current = { left: rail.getBoundingClientRect().left, last: current };
    shell.current.dataset.resizing = 'true';
  };
  const onPointerMove = (e: PointerEvent<HTMLDivElement>): void => {
    const d = drag.current;
    if (!d) return;
    d.last = railFromDrag(e.clientX - d.left, d.last.width);
    paint(d.last);
  };
  const finish = (e: PointerEvent<HTMLDivElement>): void => {
    const d = drag.current;
    if (!d) return;
    drag.current = null;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId);
    if (shell.current) delete shell.current.dataset.resizing;
    update({ railCollapsed: d.last.collapsed, railWidth: d.last.width });
  };
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>): void => {
    const next = railFromKey(e.key, current);
    if (!next) return;
    e.preventDefault();
    update({ railCollapsed: next.collapsed, railWidth: next.width });
  };

  return (
    <div
      className={s.railResizer}
      role="separator"
      aria-orientation="vertical"
      aria-label="Resize the navigation. Arrow keys resize, Enter collapses or expands, double-click resets."
      aria-valuemin={COLLAPSED_PX}
      aria-valuemax={RAIL_MAX}
      aria-valuenow={current.collapsed ? COLLAPSED_PX : current.width}
      aria-valuetext={current.collapsed ? 'Collapsed to icons' : `${current.width} pixels wide`}
      tabIndex={0}
      title={`Drag to resize (${RAIL_MIN} to ${RAIL_MAX} px). Double-click to reset.`}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={finish}
      onPointerCancel={finish}
      onDoubleClick={() => update({ railCollapsed: false, railWidth: RAIL_DEFAULT })}
      onKeyDown={onKeyDown}
    />
  );
}
