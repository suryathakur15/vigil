import { afterEach, describe, expect, it, vi } from 'vitest';
import { diffLines, diffStats } from './diff';
import { DEFAULT_PREFS, loadPrefs, sanitizePrefs, savePrefs } from './prefs';
import { rangeForDays } from './range';
import { sourceIdentity } from './sources';

describe('diffLines', () => {
  it('marks added, removed and unchanged lines with numbers', () => {
    const lines = diffLines('a\nb\nc', 'a\nB\nc\nd');
    expect(lines.map((l) => `${l.type}:${l.text}`)).toEqual(['same:a', 'del:b', 'add:B', 'same:c', 'add:d']);
    expect(lines[0]).toMatchObject({ oldNo: 1, newNo: 1 });
    expect(diffStats(lines)).toEqual({ added: 2, removed: 1 });
  });
  it('handles empty sides', () => {
    expect(diffLines('', 'x\ny').map((l) => l.type)).toEqual(['add', 'add']);
    expect(diffLines('x', '').map((l) => l.type)).toEqual(['del']);
    expect(diffLines('', '')).toEqual([]);
  });
});

describe('prefs', () => {
  afterEach(() => vi.restoreAllMocks());
  it('round-trips through localStorage', () => {
    const next = { ...DEFAULT_PREFS, theme: 'light' as const, accent: 'teal' as const, railCollapsed: true };
    expect(savePrefs(next)).toBe(true);
    expect(loadPrefs()).toEqual(next);
  });
  it('repairs invalid stored values', () => {
    const p = sanitizePrefs({ theme: 'neon', density: 'compact', accent: 7, sessionFilters: { groupBy: 'x', rangeDays: -3, source: 'codex' } });
    expect(p.theme).toBe('dark');
    expect(p.density).toBe('compact');
    expect(p.accent).toBe('indigo');
    expect(p.sessionFilters).toMatchObject({ groupBy: 'day', rangeDays: 0, source: 'codex' });
    expect(sanitizePrefs('garbage')).toEqual(DEFAULT_PREFS);
  });
  it('keeps appearance and cost choices, and repairs unknown ones', () => {
    expect(DEFAULT_PREFS).toMatchObject({ showCost: true, backdrop: 'aurora', buttonStyle: 'solid', corners: 'rounded', textSize: 'default' });
    expect(sanitizePrefs({ showCost: false, backdrop: 'plain', buttonStyle: 'outline', corners: 'sharp', textSize: 'large' })).toMatchObject({
      showCost: false,
      backdrop: 'plain',
      buttonStyle: 'outline',
      corners: 'sharp',
      textSize: 'large',
    });
    expect(sanitizePrefs({ showCost: 'no', backdrop: 'lava', buttonStyle: 3, corners: null, textSize: 'huge' })).toMatchObject({
      showCost: true,
      backdrop: 'aurora',
      buttonStyle: 'solid',
      corners: 'rounded',
      textSize: 'default',
    });
  });
  it('keeps Auto but never restores Full access after a reload', () => {
    expect(sanitizePrefs({ promptMode: 'auto' }).promptMode).toBe('auto');
    expect(sanitizePrefs({ promptMode: 'bypassPermissions' }).promptMode).toBe(DEFAULT_PREFS.promptMode);
  });
  it('falls back to defaults when storage throws or holds bad JSON', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    window.localStorage.setItem('vigil.prefs.v1', '{not json');
    expect(loadPrefs()).toEqual(DEFAULT_PREFS);
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('quota', 'QuotaExceededError');
    });
    expect(savePrefs(DEFAULT_PREFS)).toBe(false);
    expect(warn).toHaveBeenCalled();
  });
});

describe('rangeForDays', () => {
  it('ends at the next local midnight and spans whole days', () => {
    const now = new Date(2026, 11, 12, 15, 30).getTime();
    const r = rangeForDays(7, now);
    expect(r.to).toBe(new Date(2026, 11, 13).getTime());
    expect(r.from).toBe(new Date(2026, 11, 6).getTime());
    expect(rangeForDays(0, now)).toEqual({});
  });
});

describe('sourceIdentity', () => {
  it('knows the built-in sources and falls back for others', () => {
    expect(sourceIdentity('claudecode').label).toBe('Claude Code');
    expect(sourceIdentity('my_new-tool')).toMatchObject({ label: 'My New Tool', color: 'var(--src-generic)' });
    expect(sourceIdentity('').label).toBe('Unknown');
  });
});
