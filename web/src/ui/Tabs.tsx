import { createContext, use, useId, useRef, type HTMLAttributes, type KeyboardEvent, type ReactNode } from 'react';
import s from './controls.module.css';

export type TabDef = { value: string; label: ReactNode };

type TabsContext = { value: string; baseId: string };

const Ctx = createContext<TabsContext | null>(null);

const tabId = (baseId: string, value: string): string => `${baseId}-tab-${value}`;
const panelId = (baseId: string, value: string): string => `${baseId}-panel-${value}`;

/** Index the arrow keys, Home and End move to, or null when the key is not a tab key. */
export function nextTabIndex(key: string, current: number, count: number): number | null {
  if (count <= 0) return null;
  switch (key) {
    case 'ArrowRight':
      return (current + 1) % count;
    case 'ArrowLeft':
      return (current - 1 + count) % count;
    case 'Home':
      return 0;
    case 'End':
      return count - 1;
    default:
      return null;
  }
}

type TabsProps = {
  value: string;
  onChange: (v: string) => void;
  tabs: ReadonlyArray<TabDef>;
  /** Accessible name of the tab list. */
  label: string;
  size?: 'sm' | 'md';
  children: ReactNode;
};

/**
 * Tabs with the WAI-ARIA pattern: one tab stop (roving tabindex), arrow keys,
 * Home and End move and activate. Panels are `TabPanel` children.
 */
export function Tabs({ value, onChange, tabs, label, size = 'md', children }: TabsProps) {
  const baseId = useId();
  const listRef = useRef<HTMLDivElement>(null);

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>): void => {
    // Start from the focused tab, not from `value`: with fast key repeat the next key can arrive before the parent has re-rendered.
    const focused = e.target instanceof HTMLElement ? e.target.id : '';
    const at = tabs.findIndex((t) => tabId(baseId, t.value) === focused);
    const current = at >= 0 ? at : tabs.findIndex((t) => t.value === value);
    const next = nextTabIndex(e.key, current, tabs.length);
    const target = next === null ? undefined : tabs[next];
    if (!target) return;
    e.preventDefault();
    onChange(target.value);
    listRef.current?.querySelector<HTMLElement>(`[id="${tabId(baseId, target.value)}"]`)?.focus();
  };

  return (
    <Ctx value={{ value, baseId }}>
      <div ref={listRef} role="tablist" aria-label={label} aria-orientation="horizontal" className={`${s.tabList} ${size === 'sm' ? s.tabListSm : ''}`} onKeyDown={onKeyDown}>
        {tabs.map((t) => {
          const selected = t.value === value;
          return (
            <button
              key={t.value}
              type="button"
              role="tab"
              id={tabId(baseId, t.value)}
              aria-selected={selected}
              aria-controls={selected ? panelId(baseId, t.value) : undefined}
              tabIndex={selected ? 0 : -1}
              data-state={selected ? 'active' : 'inactive'}
              className={s.tab}
              onClick={() => onChange(t.value)}
            >
              {t.label}
            </button>
          );
        })}
      </div>
      {children}
    </Ctx>
  );
}

type TabPanelProps = Omit<HTMLAttributes<HTMLDivElement>, 'role' | 'id' | 'hidden'> & {
  value: string;
  /** Keep the panel mounted (hidden) while another tab is shown, so unsaved state in it survives. */
  keepMounted?: boolean;
};

export function TabPanel({ value, keepMounted, children, ...rest }: TabPanelProps) {
  const ctx = use(Ctx);
  if (!ctx) throw new Error('TabPanel must be rendered inside Tabs');
  const active = ctx.value === value;
  if (!active && !keepMounted) return null;
  return (
    <div {...rest} role="tabpanel" id={panelId(ctx.baseId, value)} aria-labelledby={tabId(ctx.baseId, value)} hidden={!active}>
      {children}
    </div>
  );
}
