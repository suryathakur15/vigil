import { useShowCost } from '../app/prefs';
import { Archive, ArchiveRestore, ArrowLeft, Bot, ChevronsDownUp, ChevronsUpDown, CornerLeftUp, FolderGit2, GitBranch, GitFork, History, Plus } from 'lucide-react';
import type { CSSProperties } from 'react';
import { Link } from 'react-router-dom';
import { compact, costOrNoPrice, dateTime, duration, exact, modelLabel, percent, projectName, shortPath } from '../lib/format';
import { useNewSession } from '../app/launch';
import { isLive, useArchive } from '../lib/queries';
import { useActivity } from '../pulse/activity';
import type { Session } from '../lib/types';
import { Badge, IconButton } from '../ui/controls';
import { LiveIndicator } from '../ui/feedback';
import { Tooltip } from '../ui/overlays';
import { Meter, SourceBadge } from '../ui/surfaces';
import s from './detail.module.css';
import { isSubagent } from './subagents';

const RELATION_ICON = { subagent: Bot, resume: History, fork: GitFork } as const;

function relationIcon(relation: string) {
  return relation === 'subagent' || relation === 'resume' || relation === 'fork' ? RELATION_ICON[relation] : GitFork;
}

function Stat({ label, value, title, tone }: { label: string; value: string; title?: string; tone?: 'err' }) {
  return (
    <div className={s.stat} title={title}>
      <dt>{label}</dt>
      <dd className="num" data-tone={tone}>
        {value}
      </dd>
    </div>
  );
}

type Props = {
  session: Session;
  childSessions: Session[];
  loaded: number;
  loading: boolean;
  /** Shows only the title row, leaving the room to the transcript and the composer. */
  collapsed: boolean;
  onToggleCompact: () => void;
};

export function Header({ session: x, childSessions, loaded, loading, collapsed, onToggleCompact }: Props) {
  const showCost = useShowCost();
  const archive = useArchive();
  const newSession = useNewSession();
  const live = isLive(x);
  const cacheBase = x.cache_read + x.tokens_in;
  const cacheRatio = cacheBase > 0 ? x.cache_read / cacheBase : 0;
  const title = x.title || 'Untitled session';
  const activity = useActivity(x, live);
  // Subagents are shown inline in the timeline, where they started.
  const linked = childSessions.filter((c) => !isSubagent(c));
  const inline = childSessions.length - linked.length;

  return (
    <header className={`${s.header} glass`} data-compact={collapsed || undefined}>
      <div className={s.headTop}>
        <Tooltip content="Back to sessions">
          <Link to="/sessions" className={s.back} aria-label="Back to sessions">
            <ArrowLeft size={16} />
          </Link>
        </Tooltip>
        <div className={s.headTitleWrap}>
          <h1 className={s.headTitle} style={{ viewTransitionName: 'session-title' } as CSSProperties} title={title}>
            {title}
          </h1>
          <div className={s.headMeta}>
            <SourceBadge source={x.source} size="sm" />
            {x.client && <Badge title={`Started from ${x.client}`}>{x.client === 'Claude Desktop' ? 'Desktop' : x.client}</Badge>}
            <Badge mono title={x.model}>
              {modelLabel(x.model)}
            </Badge>
            {x.cwd && (
              <Link to={`/sessions?project=${encodeURIComponent(x.cwd)}`} className={s.metaLink} title={shortPath(x.cwd)}>
                <FolderGit2 size={13} aria-hidden />
                {projectName(x.cwd)}
              </Link>
            )}
            {x.git_branch && (
              <span className={s.metaItem} title="Git branch">
                <GitBranch size={13} aria-hidden />
                <span className="mono truncate">{x.git_branch}</span>
              </span>
            )}
            <span className={s.metaItem}>{dateTime(x.started_at)}</span>
            <span className={s.metaItem}>{duration(x.last_at - x.started_at)}</span>
            {x.archived && <Badge tone="warn">archived</Badge>}
            {live && <LiveIndicator />}
            {live && activity && (
              <span className={s.headActivity} data-tone={activity.tone} aria-label="Current activity">
                {activity.label}
                {activity.detail && <code className="truncate">{activity.detail}</code>}
              </span>
            )}
          </div>
        </div>
        <div className={s.headActions}>
          <IconButton label={collapsed ? 'Show session details' : 'Hide session details'} onClick={onToggleCompact} aria-expanded={!collapsed}>
            {collapsed ? <ChevronsUpDown /> : <ChevronsDownUp />}
          </IconButton>
          {x.cwd !== '' && (
            <IconButton label="New session in this folder" onClick={() => newSession.open(x.cwd)}>
              <Plus />
            </IconButton>
          )}
          <IconButton
            label={x.archived ? 'Restore from the archive' : 'Archive (hides the session; nothing is deleted)'}
            onClick={() => archive.mutate({ ids: [x.id], archived: !x.archived })}
            disabled={archive.isPending}
          >
            {x.archived ? <ArchiveRestore /> : <Archive />}
          </IconButton>
        </div>
      </div>

      <div className={s.collapsible} data-open={!collapsed || undefined} inert={collapsed || undefined}>
        <div className={s.collapsibleInner}>
      <dl className={s.stats}>
        <Stat label="Messages" value={exact(x.message_count)} title={loading ? `Loaded ${exact(loaded)} so far` : undefined} />
        <Stat label="Turns" value={exact(x.user_turns)} />
        <Stat label="Tool calls" value={exact(x.tool_calls)} />
        <Stat label="Errors" value={exact(x.errors)} tone={x.errors > 0 ? 'err' : undefined} />
        <Stat label="Input" value={compact(x.tokens_in)} title={`${exact(x.tokens_in)} input tokens`} />
        <Stat label="Output" value={compact(x.tokens_out)} title={`${exact(x.tokens_out)} output tokens`} />
        <Stat label="Cache read" value={compact(x.cache_read)} title={`${exact(x.cache_read)} tokens read from cache, ${exact(x.cache_write)} written`} />
        {showCost && <Stat label="Est. cost" value={costOrNoPrice(x.cost_micros, x.tokens_in + x.tokens_out + x.cache_read + x.cache_write)} title="Estimated from the price table in Settings" />}
        <div className={s.cacheMeter} title="Share of input served from the prompt cache">
          <dt>
            Cache hit <span className="num">{percent(cacheRatio)}</span>
          </dt>
          <dd>
            <Meter value={cacheRatio} label="Cache hit rate" tone="ok" />
          </dd>
        </div>
      </dl>

      {archive.isError && <p className={s.headError}>Could not update the archive flag. Try again.</p>}

      {(x.parent_id || childSessions.length > 0) && (
        <nav className={s.family} aria-label="Related sessions">
          {x.parent_id && (
            <Link to={`/sessions/${encodeURIComponent(x.parent_id)}`} className={s.familyLink}>
              <CornerLeftUp size={13} aria-hidden />
              Parent session
              {x.relation && <span className={s.familyKind}>{x.relation} of</span>}
            </Link>
          )}
          {linked.map((c) => {
            const Icon = relationIcon(c.relation);
            return (
              <Link key={c.id} to={`/sessions/${encodeURIComponent(c.id)}`} className={s.familyLink} title={c.title}>
                <Icon size={13} aria-hidden />
                <span className="truncate">{c.title || c.relation || 'Related session'}</span>
                <span className={`${s.familyKind} num`}>
                  {c.relation || 'related'} · {exact(c.message_count)} msgs
                </span>
              </Link>
            );
          })}
          {inline > 0 && (
            <span className={s.familyNote}>
              <Bot size={13} aria-hidden />
              <span className="num">
                {exact(inline)} {inline === 1 ? 'subagent' : 'subagents'} inline in the timeline
              </span>
            </span>
          )}
        </nav>
      )}
        </div>
      </div>
    </header>
  );
}
