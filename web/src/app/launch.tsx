import { useQueryClient } from '@tanstack/react-query';
import { createContext, use, useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import { NewSessionDialog } from '../launch/NewSessionDialog';
import { launchToolsQuery } from '../lib/queries';

type NewSessionApi = {
  /** Open the New session dialog, optionally with a folder preselected. It never starts anything by itself. */
  open: (cwd?: string) => void;
};

const Ctx = createContext<NewSessionApi | null>(null);

export function NewSessionProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<{ open: boolean; cwd: string; n: number }>({ open: false, cwd: '', n: 0 });
  const open = useCallback((cwd?: string) => setState((cur) => ({ open: true, cwd: cwd ?? '', n: cur.n + 1 })), []);
  const api = useMemo(() => ({ open }), [open]);
  const qc = useQueryClient();
  // Look the tools up in the background now, so the first opening shows the form at once instead of a placeholder.
  useEffect(() => {
    qc.prefetchQuery(launchToolsQuery).catch((err: unknown) => console.warn('vigil: could not prefetch the tool list', err));
  }, [qc]);
  return (
    <Ctx value={api}>
      {children}
      {/* A new key per opening: the form always starts clean, and never carries a previous prompt over. */}
      <NewSessionDialog key={state.n} open={state.open} onOpenChange={(v) => setState((cur) => ({ ...cur, open: v }))} presetCwd={state.cwd} />
    </Ctx>
  );
}

export function useNewSession(): NewSessionApi {
  const api = use(Ctx);
  if (!api) throw new Error('useNewSession must be used inside NewSessionProvider');
  return api;
}
