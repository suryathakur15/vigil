import { ArrowRight, FolderGit2, PanelRight, Plus } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { useInspector } from '../app/inspector';
import { useNewSession } from '../app/launch';
import { useShowCost } from '../app/prefs';
import { compact, cost, dateTime, exact, projectName, relativeTime, shortPath } from '../lib/format';
import { useListNav } from '../lib/hotkeys';
import { useProjects } from '../lib/queries';
import type { Project } from '../lib/types';
import { Button, IconButton } from '../ui/controls';
import { EmptyState, QueryBoundary, SkeletonRows } from '../ui/feedback';
import { Card, KeyValues, Meter, Page, PageHeader, SourceBadge } from '../ui/surfaces';
import s from './projects.module.css';

const sessionsLink = (p: Project): string => `/sessions?project=${encodeURIComponent(p.path)}`;
const sourceIds = (p: Project): string[] => p.sources.split(',').map((x) => x.trim()).filter(Boolean);

function Summary({ project, share, onOpen }: { project: Project; share: number; onOpen: () => void }) {
  const showCost = useShowCost();
  const perSession = project.sessions > 0 ? project.cost_micros / project.sessions : 0;
  return (
    <div className={s.summary}>
      <p className={`${s.path} mono`}>{project.path || 'Sessions with no working directory'}</p>
      {showCost && (
        <div>
          <div className={s.shareHead}>
            <span>Share of all spend</span>
            <span className="num">{(share * 100).toFixed(1)}%</span>
          </div>
          <Meter value={share} label="Share of all spend" />
        </div>
      )}
      <KeyValues
        items={[
          ['Sessions', exact(project.sessions)],
          ['Messages', exact(project.messages)],
          ['Tokens', exact(project.tokens)],
          ...(showCost
            ? ([
                ['Estimated spend', cost(project.cost_micros)],
                ['Average per session', cost(perSession)],
              ] as const)
            : []),
          ['Last active', dateTime(project.last_at)],
        ]}
      />
      <div>
        <h3 className={s.subhead}>Tools used</h3>
        <ul className={s.sourceList}>
          {sourceIds(project).map((id) => (
            <li key={id}>
              <SourceBadge source={id} />
            </li>
          ))}
        </ul>
      </div>
      <Button variant="primary" icon={<ArrowRight />} onClick={onOpen}>
        Open sessions
      </Button>
    </div>
  );
}

function Table({ projects }: { projects: Project[] }) {
  const navigate = useNavigate();
  const inspector = useInspector();
  const open = (p: Project): void => void navigate(sessionsLink(p));
  const nav = useListNav(projects.length, (i) => {
    const p = projects[i];
    if (p) open(p);
  });
  const newSession = useNewSession();
  const showCost = useShowCost();
  const totalCost = projects.reduce((n, p) => n + p.cost_micros, 0);
  const maxCost = projects.reduce((n, p) => Math.max(n, p.cost_micros), 0);

  const inspect = (p: Project): void =>
    inspector.open({
      key: `project:${p.path}`,
      title: projectName(p.path),
      subtitle: 'Project summary',
      body: <Summary project={p} share={totalCost > 0 ? p.cost_micros / totalCost : 0} onOpen={() => open(p)} />,
    });

  return (
    <div className={s.table} role="table" aria-label="Projects" aria-rowcount={projects.length + 1}>
      <div className={`${s.row} ${s.head}`} role="row">
        <span role="columnheader">Project</span>
        <span role="columnheader">Tools</span>
        <span role="columnheader" className={s.right}>Sessions</span>
        <span role="columnheader" className={s.right}>Messages</span>
        <span role="columnheader" className={s.right}>Tokens</span>
        <span role="columnheader" hidden={!showCost || undefined}>
          Spend
        </span>
        <span role="columnheader" className={s.right}>Last active</span>
        <span role="columnheader" className="sr-only">Actions</span>
      </div>
      {projects.map((p, i) => (
        <div
          key={p.path}
          role="row"
          className={s.row}
          data-active={nav.active === i || undefined}
          onClick={() => open(p)}
          onMouseEnter={() => nav.setActive(i)}
          ref={nav.active === i ? (el) => el?.scrollIntoView?.({ block: 'nearest' }) : undefined}
        >
          <span role="cell" className={s.name}>
            <a
              href={sessionsLink(p)}
              className={s.title}
              onClick={(e) => {
                e.preventDefault();
                e.stopPropagation();
                open(p);
              }}
            >
              {projectName(p.path)}
            </a>
            <span className={`${s.sub} mono truncate`}>{shortPath(p.path)}</span>
          </span>
          <span role="cell" className={s.sources}>
            {sourceIds(p).map((id) => (
              <SourceBadge key={id} source={id} showLabel={false} size="sm" />
            ))}
          </span>
          <span role="cell" className={`${s.right} num`}>{exact(p.sessions)}</span>
          <span role="cell" className={`${s.right} num`}>{compact(p.messages)}</span>
          <span role="cell" className={`${s.right} num`} title={exact(p.tokens)}>{compact(p.tokens)}</span>
          <span role="cell" className={s.spend} hidden={!showCost || undefined}>
            <span className="num">{cost(p.cost_micros)}</span>
            <Meter value={p.cost_micros} max={maxCost} label={`Spend relative to the largest project`} />
          </span>
          <span role="cell" className={`${s.right} ${s.muted} num`} title={dateTime(p.last_at)}>{relativeTime(p.last_at)}</span>
          <span role="cell" className={s.actions}>
            {p.path !== '' && (
              <IconButton
                label={`New session in ${projectName(p.path)}`}
                onClick={(e) => {
                  e.stopPropagation();
                  newSession.open(p.path);
                }}
              >
                <Plus />
              </IconButton>
            )}
            <IconButton
              label={`Summary of ${projectName(p.path)}`}
              onClick={(e) => {
                e.stopPropagation();
                inspect(p);
              }}
            >
              <PanelRight />
            </IconButton>
          </span>
        </div>
      ))}
    </div>
  );
}

export default function Projects() {
  const query = useProjects();
  const count = query.data?.length;
  return (
    <Page>
      <PageHeader
        title="Projects"
        subtitle={count === undefined ? 'Working directories your agents ran in' : `${exact(count)} working directories your agents ran in`}
      />
      <Card pad={false}>
        <QueryBoundary
          query={query}
          skeleton={<SkeletonRows rows={8} label="Loading projects" />}
          isEmpty={(d) => d.length === 0}
          empty={
            <EmptyState icon={<FolderGit2 size={18} />} title="No projects yet">
              A project appears here after an agent session runs in its directory.
            </EmptyState>
          }
          errorTitle="Could not load projects"
        >
          {(data) => <Table projects={data} />}
        </QueryBoundary>
      </Card>
    </Page>
  );
}
