import { describe, expect, it } from 'vitest';
import { NAV, pageTitle, SHORTCUTS } from './nav';

describe('navigation', () => {
  it('does not offer the developer component gallery to users', () => {
    expect(NAV.some((n) => n.to === '/gallery')).toBe(false);
    expect(SHORTCUTS.flatMap((g) => g.items).some(([, label]) => label === 'Gallery')).toBe(false);
  });
});

describe('pageTitle', () => {
  it('names each screen in the browser tab', () => {
    expect(pageTitle('/')).toBe('Vigil');
    expect(pageTitle('/sessions')).toBe('Sessions · Vigil');
    expect(pageTitle('/analytics')).toBe('Analytics · Vigil');
    expect(pageTitle('/settings')).toBe('Settings · Vigil');
    expect(pageTitle('/nowhere')).toBe('Vigil');
  });

  it('leaves a session page to name itself', () => {
    expect(pageTitle('/sessions/claudecode%3Aabc')).toBeNull();
  });
});
