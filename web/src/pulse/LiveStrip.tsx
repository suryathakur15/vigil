import { useShowCost } from '../app/prefs';
import { Radio } from 'lucide-react';
import type { CSSProperties } from 'react';
import { Link } from 'react-router-dom';
import { compact, cost, duration, modelLabel, projectName, relativeTime } from '../lib/format';
import { sourceIdentity } from '../lib/sources';
import type { Session } from '../lib/types';
import { LiveDot } from '../ui/feedback';
import { SourceBadge } from '../ui/surfaces';
import { useActivity } from './activity';
import s from './pulse.module.css';

function LiveCard({ x, now }: { x: Session; now: number }) {
  const showCost = useShowCost();
  const activity = useActivity(x, true);
  const id = sourceIdentity(x.source);
  return (
    <Link
      to={`/sessions/${encodeURIComponent(x.id)}`}
      className={s.liveCard}
      style={{ '--src': id.color } as CSSProperties}
      aria-label={`${x.title || 'Untitled session'}, live`}
    >
      <span className={s.liveGlow} aria-hidden />
      <div className={s.liveTop}>
        <SourceBadge source={x.source} size="sm" />
        <span className={s.liveElapsed}>
          <LiveDot tone={activity?.tone === 'error' ? 'err' : 'ok'} pulse />
          <span className="num">{duration(now - x.started_at)}</span>
        </span>
      </div>
      <div className={`${s.liveTitle} truncate`}>{x.title || 'Untitled session'}</div>
      <div className={s.liveActivity} data-tone={activity?.tone ?? 'working'}>
        {activity ? (
          <>
            <span>{activity.label}</span>
            {activity.detail && <code className="truncate">{activity.detail}</code>}
          </>
        ) : (
          <span>active</span>
        )}
      </div>
      <div className={s.liveFoot}>
        <span className="truncate">{projectName(x.cwd)}</span>
        <span className="mono truncate">{modelLabel(x.model)}</span>
        <span className={`${s.liveNums} num`}>
          {compact(x.tokens_in + x.tokens_out)} tok{showCost && ` · ${cost(x.cost_micros)}`}
        </span>
      </div>
    </Link>
  );
}

type StripProps = { sessions: Session[]; /** Most recent session, shown when nothing is live. */ last?: Session; now: number };

export function LiveStrip({ sessions, last, now }: StripProps) {
  if (sessions.length === 0) {
    // Nothing live: one calm line that still says where things stand, instead of a large empty box.
    return (
      <div className={s.liveEmpty}>
        <span className={s.liveEmptyIcon}>
          <Radio size={16} aria-hidden />
        </span>
        <div className={s.liveEmptyText}>
          <p className={s.liveEmptyTitle}>Nothing is running right now</p>
          <p className={s.liveEmptyBody}>
            {last ? (
              <>
                Last activity {relativeTime(last.last_at, now)} in <strong>{projectName(last.cwd)}</strong>:{' '}
                <Link to={`/sessions/${encodeURIComponent(last.id)}`} className={s.liveEmptyLink}>
                  {last.title || 'Untitled session'}
                </Link>
              </>
            ) : (
              'Start a session in any agent tool and it shows up here within a second or two.'
            )}
          </p>
        </div>
      </div>
    );
  }
  return (
    <div className={s.liveGrid}>
      {sessions.map((x) => (
        <LiveCard key={x.id} x={x} now={now} />
      ))}
    </div>
  );
}
