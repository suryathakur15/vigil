/**
 * Mock-mode switch. `?mock=empty` shows a brand-new archive (no sessions, no
 * sources with data) so the first-run screens can be looked at; anything else
 * is the full synthetic history. The choice is kept for the browser tab, so it
 * survives in-app navigation, and `?mock=full` clears it.
 */
export type MockScenario = 'full' | 'empty';

const KEY = 'vigil.mock.scenario';
let forced: MockScenario | null = null;

/** Tests set the scenario directly; `null` goes back to reading the URL. */
export function setMockScenario(s: MockScenario | null): void {
  forced = s;
}

export function mockScenario(): MockScenario {
  if (forced) return forced;
  if (typeof window === 'undefined') return 'full';
  try {
    const asked = new URLSearchParams(window.location.search).get('mock');
    if (asked === 'empty' || asked === 'full') window.sessionStorage.setItem(KEY, asked);
    return window.sessionStorage.getItem(KEY) === 'empty' ? 'empty' : 'full';
  } catch (err) {
    // Storage can be blocked; the mock then falls back to the full history.
    console.warn('vigil mock: could not read the scenario', err);
    return 'full';
  }
}
