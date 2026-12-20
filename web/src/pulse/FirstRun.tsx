import { useShowCost } from '../app/prefs';
import { Eye } from 'lucide-react';
import type { Source } from '../lib/types';
import { Badge } from '../ui/controls';
import { QueryBoundary, Skeleton } from '../ui/feedback';
import { SourceBadge } from '../ui/surfaces';
import { SeeAll } from './Panels';
import s from './pulse.module.css';

type QueryLike<V> = { data: V | undefined; error: unknown; isPending: boolean; isError: boolean; refetch: () => unknown };

const STATE = {
  ok: { tone: 'ok', label: 'Reading' },
  no_data: { tone: 'neutral', label: 'Watching, nothing yet' },
  error: { tone: 'err', label: 'Cannot read' },
} as const;

/** A brand-new archive: say what Vigil is, what it is watching, and what to do next. */
export function FirstRun({ sources, backfilling }: { sources: QueryLike<Source[]>; backfilling: boolean }) {
  const showCost = useShowCost();
  return (
    <section className={s.firstRun} aria-labelledby="first-run-heading">
      <div className={s.firstRunIntro}>
        <span className={s.firstRunIcon}>
          <Eye size={20} aria-hidden />
        </span>
        <div>
          <h2 id="first-run-heading" className={s.firstRunTitle}>
            {backfilling ? 'Vigil is reading your history' : 'Your archive is empty, and Vigil is watching'}
          </h2>
          <p className={s.firstRunBody}>
            Vigil keeps a permanent, searchable copy of every session your AI coding tools write to disk. It reads the folders below and nothing else, and it never
            sends anything off this machine. Start a session in any of these tools and it shows up here within a second or two.
          </p>
        </div>
      </div>
      <QueryBoundary query={sources} compactError errorTitle="Could not load the sources" skeleton={<Skeleton height={220} radius={10} />}>
        {(list) => (
          <ul className={s.watchList} aria-label="Folders Vigil is watching">
            {list.map((x) => (
              <li key={x.id} className={s.watchRow}>
                <SourceBadge source={x.id} />
                <span className={`${s.watchPath} mono`} data-error={x.status === 'error' || undefined}>
                  {x.detail || 'No path reported'}
                </span>
                <Badge tone={STATE[x.status].tone}>{STATE[x.status].label}</Badge>
              </li>
            ))}
          </ul>
        )}
      </QueryBoundary>
      <div className={s.firstRunFoot}>
        <span>Once there is history, this page shows what is running, what you did{showCost ? ', what it cost' : ''} and where you left off.</span>
        <SeeAll to="/settings?tab=sources">Sources</SeeAll>
      </div>
    </section>
  );
}
