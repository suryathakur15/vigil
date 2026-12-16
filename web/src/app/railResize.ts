/** Pure rules for resizing the navigation rail by drag or keyboard. */
import { clampRailWidth, RAIL_MAX, RAIL_MIN } from '../lib/prefs';

/** Dragging the edge left of this collapses the rail to icons; dragging back out expands it again. */
export const RAIL_SNAP = 140;
export const RAIL_KEY_STEP = 16;

export type RailSize = { collapsed: boolean; width: number };

/** Where the rail ends up when its right edge is dragged to `x` px from the rail's left edge. */
export function railFromDrag(x: number, previousWidth: number): RailSize {
  if (x < RAIL_SNAP) return { collapsed: true, width: clampRailWidth(previousWidth) };
  return { collapsed: false, width: clampRailWidth(x) };
}

/** The rail after a key on the resize handle, or null when the key does nothing. */
export function railFromKey(key: string, cur: RailSize): RailSize | null {
  switch (key) {
    case 'ArrowLeft':
      return cur.collapsed ? cur : cur.width <= RAIL_MIN ? { ...cur, collapsed: true } : { collapsed: false, width: clampRailWidth(cur.width - RAIL_KEY_STEP) };
    case 'ArrowRight':
      return cur.collapsed ? { ...cur, collapsed: false } : { collapsed: false, width: clampRailWidth(cur.width + RAIL_KEY_STEP) };
    case 'Home':
      return { collapsed: false, width: RAIL_MIN };
    case 'End':
      return { collapsed: false, width: RAIL_MAX };
    case 'Enter':
    case ' ':
      return { ...cur, collapsed: !cur.collapsed };
    default:
      return null;
  }
}
