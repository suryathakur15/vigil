import { PanelLeftClose, PanelLeftOpen } from 'lucide-react';
import { motion } from 'motion/react';
import { useEffect } from 'react';
import { Link, NavLink, useLocation } from 'react-router-dom';
import { versionLabel } from '../lib/format';
import { LIVE_SCAN, liveSessions } from '../lib/live';
import { useHealth, useSessionsPage } from '../lib/queries';
import { LiveDot } from '../ui/feedback';
import { Tooltip } from '../ui/overlays';
import { NAV, navItemFor, pageTitle } from './nav';
import { UpdateNotice } from './UpdateNotice';
import { usePrefs } from './prefs';
import s from './shell.module.css';

function Logo() {
  return (
    <svg viewBox="0 0 32 32" width="26" height="26" aria-hidden>
      <defs>
        <linearGradient id="vigil-logo" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="var(--accent-strong)" />
          <stop offset="1" stopColor="var(--series-2)" />
        </linearGradient>
      </defs>
      <rect width="32" height="32" rx="9" fill="var(--accent-soft)" />
      <path d="M8.5 10.5l7.5 12.5 7.5-12.5" fill="none" stroke="url(#vigil-logo)" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" />
      <circle cx="16" cy="9.5" r="1.9" fill="var(--accent-strong)" />
    </svg>
  );
}

export function Rail() {
  const { prefs, update } = usePrefs();
  const collapsed = prefs.railCollapsed;
  const { pathname } = useLocation();
  // The rail is on every screen, so it names the browser tab; a session page names itself.
  useEffect(() => {
    const title = pageTitle(pathname);
    if (title !== null) document.title = title;
  }, [pathname]);
  const current = navItemFor(pathname);
  const health = useHealth();
  // Same page and rule as Pulse's Live now, so the badge and the section always show the same number.
  const recent = useSessionsPage({ subagents: true }, LIVE_SCAN);
  const liveCount = recent.data ? liveSessions(recent.data.items).length : 0;

  return (
    <nav className={`${s.rail} glass`} data-collapsed={collapsed} aria-label="Primary">
      <Link to="/" className={s.brand} aria-label="Vigil home" title="Vigil home">
        <Logo />
        <span className={s.wordmark}>Vigil</span>
      </Link>

      <ul className={s.navList}>
        {NAV.map((item) => {
          const Icon = item.icon;
          const active = current?.to === item.to;
          const link = (
            <NavLink to={item.to} className={s.navLink} data-active={active} aria-current={active ? 'page' : undefined}>
              {active && <motion.span layoutId="rail-active" className={s.navActive} transition={{ type: 'spring', stiffness: 520, damping: 40 }} />}
              <Icon className={s.navIcon} strokeWidth={active ? 2.2 : 1.75} aria-hidden />
              <span className={s.navLabel}>{item.label}</span>
              {item.to === '/' && liveCount > 0 && (
                <span className={s.navCount} aria-label={`${liveCount} live sessions`}>
                  {liveCount}
                </span>
              )}
            </NavLink>
          );
          return (
            <li key={item.to} className={item.secondary ? s.navSecondary : undefined}>
              {collapsed ? (
                <Tooltip content={item.label} shortcut={`g ${item.key}`} side="right">
                  {link}
                </Tooltip>
              ) : (
                link
              )}
            </li>
          );
        })}
      </ul>

      <UpdateNotice update={health.data?.update} collapsed={collapsed} />
      <div className={s.railFoot}>
        <div className={s.railStatus} title={health.isError ? 'The daemon is not reachable' : 'The daemon is running'}>
          <LiveDot tone={health.isError ? 'err' : health.data ? 'ok' : 'idle'} />
          <span className={`${s.navLabel} truncate`} title={health.data?.machine.name ? `This computer: ${health.data.machine.name}` : undefined}>
            {health.isError ? 'Offline' : health.data ? `${versionLabel(health.data.version)}${health.data.machine.name ? ` · ${health.data.machine.name}` : ''}` : 'Connecting'}
          </span>
        </div>
        <button
          type="button"
          className={s.railToggle}
          onClick={() => update({ railCollapsed: !collapsed })}
          aria-label={collapsed ? 'Expand navigation' : 'Collapse navigation'}
          aria-expanded={!collapsed}
        >
          {collapsed ? <PanelLeftOpen size={16} /> : <PanelLeftClose size={16} />}
        </button>
      </div>
    </nav>
  );
}
