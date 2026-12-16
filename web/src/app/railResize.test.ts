import { describe, expect, it } from 'vitest';
import { clampRailWidth, RAIL_DEFAULT, RAIL_MAX, RAIL_MIN } from '../lib/prefs';
import { RAIL_KEY_STEP, RAIL_SNAP, railFromDrag, railFromKey } from './railResize';

describe('rail resize', () => {
  it('clamps the width to the allowed range', () => {
    expect(clampRailWidth(100)).toBe(RAIL_MIN);
    expect(clampRailWidth(999)).toBe(RAIL_MAX);
    expect(clampRailWidth(Number.NaN)).toBe(RAIL_DEFAULT);
  });
  it('follows the pointer, stops at the limits and snaps to icons below the threshold', () => {
    expect(railFromDrag(260, 220)).toEqual({ collapsed: false, width: 260 });
    expect(railFromDrag(500, 220)).toEqual({ collapsed: false, width: RAIL_MAX });
    expect(railFromDrag(RAIL_SNAP + 5, 220)).toEqual({ collapsed: false, width: RAIL_MIN });
    expect(railFromDrag(RAIL_SNAP - 1, 250)).toEqual({ collapsed: true, width: 250 });
  });
  it('resizes, collapses and expands from the keyboard', () => {
    const open = { collapsed: false, width: 220 };
    expect(railFromKey('ArrowRight', open)).toEqual({ collapsed: false, width: 220 + RAIL_KEY_STEP });
    expect(railFromKey('ArrowLeft', open)).toEqual({ collapsed: false, width: 220 - RAIL_KEY_STEP });
    expect(railFromKey('ArrowLeft', { collapsed: false, width: RAIL_MIN })).toEqual({ collapsed: true, width: RAIL_MIN });
    expect(railFromKey('ArrowRight', { collapsed: true, width: 240 })).toEqual({ collapsed: false, width: 240 });
    expect(railFromKey('Home', open)?.width).toBe(RAIL_MIN);
    expect(railFromKey('End', open)?.width).toBe(RAIL_MAX);
    expect(railFromKey('Enter', open)).toEqual({ collapsed: true, width: 220 });
    expect(railFromKey(' ', { collapsed: true, width: 220 })).toEqual({ collapsed: false, width: 220 });
    expect(railFromKey('a', open)).toBeNull();
  });
});
