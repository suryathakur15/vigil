import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { accentHue, loadPrefs, savePrefs, type Prefs } from '../lib/prefs';

type PrefsApi = {
  prefs: Prefs;
  update: (patch: Partial<Prefs>) => void;
  /** Theme after resolving "system". */
  resolvedTheme: 'dark' | 'light';
};

const Ctx = createContext<PrefsApi | null>(null);

function systemPrefersLight(): boolean {
  return typeof window.matchMedia === 'function' && window.matchMedia('(prefers-color-scheme: light)').matches;
}

export function PrefsProvider({ children }: { children: ReactNode }) {
  const [prefs, setPrefs] = useState<Prefs>(loadPrefs);
  const [systemLight, setSystemLight] = useState(systemPrefersLight);

  useEffect(() => {
    if (typeof window.matchMedia !== 'function') return;
    const mq = window.matchMedia('(prefers-color-scheme: light)');
    const onChange = (e: MediaQueryListEvent): void => setSystemLight(e.matches);
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);

  const resolvedTheme = prefs.theme === 'system' ? (systemLight ? 'light' : 'dark') : prefs.theme;

  // Preferences are applied as attributes on <html>; all styling follows from tokens.
  useEffect(() => {
    const root = document.documentElement;
    root.dataset.theme = resolvedTheme;
    root.dataset.density = prefs.density;
    root.dataset.motion = prefs.reduceMotion ? 'reduce' : 'full';
    root.dataset.cost = prefs.showCost ? 'shown' : 'hidden';
    root.dataset.backdrop = prefs.backdrop;
    root.dataset.buttons = prefs.buttonStyle;
    root.dataset.corners = prefs.corners;
    root.dataset.text = prefs.textSize;
    root.style.setProperty('--accent-h', String(accentHue(prefs.accent)));
  }, [resolvedTheme, prefs.density, prefs.reduceMotion, prefs.accent, prefs.showCost, prefs.backdrop, prefs.buttonStyle, prefs.corners, prefs.textSize]);

  const update = useCallback((patch: Partial<Prefs>) => {
    setPrefs((cur) => {
      const next = { ...cur, ...patch };
      savePrefs(next);
      return next;
    });
  }, []);

  const value = useMemo(() => ({ prefs, update, resolvedTheme }), [prefs, update, resolvedTheme]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

/**
 * Whether costs are shown. When false, a cost view is left out entirely (not shown as $0). Works outside the
 * provider too (isolated component tests), where costs are shown.
 */
export function useShowCost(): boolean {
  return useContext(Ctx)?.prefs.showCost ?? true;
}

export function usePrefs(): PrefsApi {
  const v = useContext(Ctx);
  if (!v) throw new Error('usePrefs must be used inside PrefsProvider');
  return v;
}
