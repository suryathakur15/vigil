import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from 'react';

export type InspectorContent = { key: string; title: string; subtitle?: string; body: ReactNode };

type InspectorApi = {
  content: InspectorContent | null;
  pinned: boolean;
  open: (c: InspectorContent) => void;
  close: () => void;
  setPinned: (v: boolean) => void;
};

const Ctx = createContext<InspectorApi | null>(null);

export function InspectorProvider({ children }: { children: ReactNode }) {
  const [content, setContent] = useState<InspectorContent | null>(null);
  const [pinned, setPinned] = useState(false);
  const open = useCallback((c: InspectorContent) => setContent(c), []);
  const close = useCallback(() => setContent(null), []);
  const value = useMemo(() => ({ content, pinned, open, close, setPinned }), [content, pinned, open, close]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

const NOOP: InspectorApi = {
  content: null,
  pinned: false,
  open: () => undefined,
  close: () => undefined,
  setPinned: () => undefined,
};

export function useInspector(): InspectorApi {
  return useContext(Ctx) ?? NOOP;
}
