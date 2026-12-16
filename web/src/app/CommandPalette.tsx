import { useDeferredValue, useMemo, useState, type KeyboardEvent, type ReactNode } from 'react';
import { Contrast, CornerDownLeft, MessageSquareText, Monitor, Palette, PanelLeft, Plus, Rows3, Search } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { projectName, relativeTime } from '../lib/format';
import { ACCENTS } from '../lib/prefs';
import { useProjects, useSessionsPage } from '../lib/queries';
import { folderOptions } from '../launch/launchForm';
import { useNewSession } from './launch';
import { Dialog } from '../ui/overlays';
import { SourceBadge } from '../ui/surfaces';
import { NAV } from './nav';
import s from './palette.module.css';
import { usePrefs } from './prefs';

type Command = { id: string; group: string; label: string; hint?: string; icon: ReactNode; keywords?: string; run: () => void };

type Props = { open: boolean; onOpenChange: (open: boolean) => void };

/** Every typed word must start a word of the command ("desk" finds "Claude Desktop", never "Acme-ai MCP"). */
export function matches(c: Pick<Command, 'label' | 'group' | 'keywords'>, q: string): boolean {
  if (q === '') return true;
  const words = `${c.label} ${c.group} ${c.keywords ?? ''}`.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean);
  return q.toLowerCase().split(/\s+/).filter(Boolean).every((term) => words.some((w) => w.startsWith(term)));
}

export function CommandPalette({ open, onOpenChange }: Props) {
  // Unmount the body when closed so the query and selection reset on every open.
  return (
    <Dialog open={open} onOpenChange={onOpenChange} title="Command palette" bare width={640}>
      {open && <PaletteBody close={() => onOpenChange(false)} />}
    </Dialog>
  );
}

function PaletteBody({ close }: { close: () => void }) {
  const navigate = useNavigate();
  const { prefs, update } = usePrefs();
  const [query, setQuery] = useState('');
  const [cursor, setCursor] = useState(0);
  const deferred = useDeferredValue(query.trim());
  const sessions = useSessionsPage(deferred ? { q: deferred } : {}, 8);
  const newSession = useNewSession();
  const projects = useProjects();
  const recentProjects = useMemo(() => folderOptions(projects.data ?? []), [projects.data]);

  const commands = useMemo<Command[]>(() => {
    const go = (to: string) => () => void navigate(to);
    const nav: Command[] = NAV.map((n) => {
      const Icon = n.icon;
      return { id: `nav:${n.to}`, group: 'Go to', label: n.label, hint: `g ${n.key}`, icon: <Icon size={15} />, keywords: 'navigate open', run: go(n.to) };
    });
    const views: Command[] = [
      {
        id: 'view:desktop', group: 'Go to', label: 'Claude Desktop sessions', icon: <Monitor size={15} />, keywords: 'app filter client',
        run: go('/sessions?client=Claude%20Desktop'),
      },
    ];
    const look: Command[] = [
      ...(['dark', 'light', 'system'] as const).map((t) => ({
        id: `theme:${t}`, group: 'Appearance', label: `Theme: ${t}`, icon: <Contrast size={15} />, keywords: 'switch colour color mode',
        hint: prefs.theme === t ? 'current' : undefined, run: () => update({ theme: t }),
      })),
      ...(['comfortable', 'compact'] as const).map((d) => ({
        id: `density:${d}`, group: 'Appearance', label: `Density: ${d}`, icon: <Rows3 size={15} />, keywords: 'spacing rows',
        hint: prefs.density === d ? 'current' : undefined, run: () => update({ density: d }),
      })),
      ...ACCENTS.map((a) => ({
        id: `accent:${a.id}`, group: 'Appearance', label: `Accent: ${a.label}`, keywords: 'colour color',
        icon: <Palette size={15} style={{ color: `oklch(70% 0.18 ${a.hue})` }} />,
        hint: prefs.accent === a.id ? 'current' : undefined, run: () => update({ accent: a.id }),
      })),
      {
        id: 'rail', group: 'Appearance', label: prefs.railCollapsed ? 'Expand the navigation rail' : 'Collapse the navigation rail',
        icon: <PanelLeft size={15} />, hint: '[', run: () => update({ railCollapsed: !prefs.railCollapsed }),
      },
    ];
    const q = query.trim().toLowerCase();
    const start: Command[] = [
      { id: 'new-session', group: 'Start', label: 'New session…', hint: 'c', icon: <Plus size={15} />, keywords: 'launch run start agent create', run: () => newSession.open() },
      ...recentProjects.slice(0, 3).map((p) => ({
        id: `new-session:${p}`, group: 'Start', label: `New session in ${projectName(p)}…`, icon: <Plus size={15} />, keywords: `launch run start ${p}`, run: () => newSession.open(p),
      })),
    ];
    const found: Command[] = (sessions.data?.items ?? []).map((x) => ({
      id: `session:${x.id}`,
      group: 'Sessions',
      label: x.title || 'Untitled session',
      hint: `${projectName(x.cwd)} · ${relativeTime(x.last_at)}`,
      icon: <SourceBadge source={x.source} showLabel={false} size="sm" />,
      run: go(`/sessions/${encodeURIComponent(x.id)}`),
    }));
    const searchAll: Command[] = q
      ? [{ id: 'search', group: 'Search', label: `Search every transcript for “${query.trim()}”`, icon: <Search size={15} />, run: go(`/search?q=${encodeURIComponent(query.trim())}`) }]
      : [];
    return [...nav.filter((c) => matches(c, q)), ...views.filter((c) => matches(c, q)), ...start.filter((c) => matches(c, q)), ...found, ...look.filter((c) => matches(c, q)), ...searchAll];
  }, [navigate, prefs, update, query, sessions.data, newSession, recentProjects]);

  const active = Math.min(cursor, Math.max(0, commands.length - 1));

  const run = (c: Command | undefined): void => {
    if (!c) return;
    c.run();
    close();
  };

  const onKey = (e: KeyboardEvent): void => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setCursor((active + 1) % Math.max(1, commands.length));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setCursor((active - 1 + commands.length) % Math.max(1, commands.length));
    } else if (e.key === 'Enter') {
      e.preventDefault();
      run(commands[active]);
    }
  };

  let lastGroup = '';
  return (
    <div className={s.palette} onKeyDown={onKey}>
      <div className={s.inputRow}>
        <Search size={17} aria-hidden />
        <input
          autoFocus
          className={s.input}
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            setCursor(0);
          }}
          placeholder="Type a command, a screen or a session title…"
          role="combobox"
          aria-expanded
          aria-controls="palette-list"
          aria-activedescendant={commands[active] ? `cmd-${active}` : undefined}
          aria-label="Command"
        />
      </div>
      <div className={s.list} id="palette-list" role="listbox" aria-label="Commands">
        {commands.length === 0 && (
          <div className={s.none}>
            <MessageSquareText size={16} aria-hidden /> Nothing matches “{query}”.
          </div>
        )}
        {commands.map((c, i) => {
          const header = c.group !== lastGroup ? c.group : null;
          lastGroup = c.group;
          return (
            <div key={c.id}>
              {header && <div className={s.group}>{header}</div>}
              <div
                id={`cmd-${i}`}
                role="option"
                aria-selected={i === active}
                className={s.item}
                data-active={i === active}
                onMouseMove={() => i !== active && setCursor(i)}
                onClick={() => run(c)}
                ref={i === active ? (el) => el?.scrollIntoView?.({ block: 'nearest' }) : undefined}
              >
                <span className={s.itemIcon}>{c.icon}</span>
                <span className="truncate">{c.label}</span>
                {c.hint && <span className={s.hint}>{c.hint}</span>}
              </div>
            </div>
          );
        })}
      </div>
      <footer className={s.foot}>
        <span>
          <kbd>↑</kbd>
          <kbd>↓</kbd> move
        </span>
        <span>
          <kbd>
            <CornerDownLeft size={10} />
          </kbd>{' '}
          run
        </span>
        <span>
          <kbd>esc</kbd> close
        </span>
      </footer>
    </div>
  );
}
