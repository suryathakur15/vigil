import { ChartNoAxesCombined, FolderGit2, House, Lightbulb, MessagesSquare, Search, SlidersHorizontal, Vault, type LucideIcon } from 'lucide-react';

export type NavItem = { to: string; label: string; icon: LucideIcon; key: string; secondary?: boolean };

/**
 * Primary navigation. `key` is the letter pressed after `g`.
 * Icons are one family (lucide, 24 px grid drawn at 20 px, one stroke weight), each a different silhouette:
 * house, speech bubbles, magnifier, chart, folder, bulb, safe door, sliders. The component gallery (/gallery) is
 * for development and is reachable by its address only.
 */
export const NAV: readonly NavItem[] = [
  { to: '/', label: 'Pulse', icon: House, key: 'p' },
  { to: '/sessions', label: 'Sessions', icon: MessagesSquare, key: 's' },
  { to: '/search', label: 'Search', icon: Search, key: 'f' },
  { to: '/analytics', label: 'Analytics', icon: ChartNoAxesCombined, key: 'a' },
  { to: '/projects', label: 'Projects', icon: FolderGit2, key: 'r' },
  { to: '/facts', label: 'Facts', icon: Lightbulb, key: 't' },
  { to: '/vault', label: 'Vault', icon: Vault, key: 'v' },
  { to: '/settings', label: 'Settings', icon: SlidersHorizontal, key: ',' },
];

export function navItemFor(pathname: string): NavItem | undefined {
  if (pathname === '/') return NAV[0];
  return NAV.find((n) => n.to !== '/' && (pathname === n.to || pathname.startsWith(`${n.to}/`)));
}

const APP = 'Vigil';

/**
 * The browser tab title for a screen, so tabs and history tell screens apart. A session page names itself (its own
 * title), so it gets null here and sets the title on its own.
 */
export function pageTitle(pathname: string): string | null {
  if (/^\/sessions\/[^/]+/.test(pathname)) return null;
  const item = navItemFor(pathname);
  return item && item.to !== '/' ? `${item.label} · ${APP}` : APP;
}

export const SHORTCUTS: ReadonlyArray<{ group: string; items: ReadonlyArray<readonly [string, string]> }> = [
  {
    group: 'Anywhere',
    items: [
      ['⌘K / Ctrl K', 'Open the command palette'],
      ['/', 'Focus the filter or search box'],
      ['?', 'Show this sheet'],
      ['Esc', 'Close a panel or clear focus'],
      ['[', 'Collapse or expand the navigation rail'],
      ['c', 'Start a new session'],
    ],
  },
  {
    group: 'Go to',
    items: NAV.map((n) => [`g ${n.key}`, n.label] as const),
  },
  {
    group: 'Lists',
    items: [
      ['j / ↓', 'Next row'],
      ['k / ↑', 'Previous row'],
      ['Enter', 'Open the selected row'],
      ['x', 'Select the row (Sessions)'],
    ],
  },
  {
    group: 'Session',
    items: [
      ['j / k', 'Next or previous item'],
      ['n / p', 'Next or previous prompt'],
      ['e', 'Jump to the next error'],
      ['Enter', 'Expand or collapse the item'],
      ['i', 'Show the raw record'],
      ['G / End', 'Jump to the latest message'],
      ['Home', 'Jump to the first message'],
    ],
  },
];
