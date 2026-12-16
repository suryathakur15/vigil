import { describe, expect, it } from 'vitest';
import { pickTab } from './tabParam';

describe('pickTab', () => {
  const tabs = ['overview', 'breakdown', 'activity'] as const;
  it('returns the named tab', () => {
    expect(pickTab(tabs, 'activity')).toBe('activity');
  });
  it('falls back to the first tab for a missing or unknown value', () => {
    expect(pickTab(tabs, null)).toBe('overview');
    expect(pickTab(tabs, 'nope')).toBe('overview');
  });
  it('refuses an empty tab set', () => {
    expect(() => pickTab([], 'x')).toThrow();
  });
});
