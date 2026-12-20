import { useShowCost } from '../app/prefs';
import {
  BookOpenText,
  CalendarHeart,
  DatabaseZap,
  Flame,
  Heart,
  Moon,
  Receipt,
  Sparkle,
  Timer,
  type LucideIcon,
} from 'lucide-react';
import type { CSSProperties } from 'react';
import { Link } from 'react-router-dom';
import { useFacts } from '../lib/queries';
import { sourceIdentity, KNOWN_SOURCE_IDS } from '../lib/sources';
import type { Fact } from '../lib/types';
import { EmptyState, QueryBoundary, Skeleton } from '../ui/feedback';
import { CopyButton } from '../ui/CodeBlock';
import { Page, PageHeader } from '../ui/surfaces';
import s from './facts.module.css';

/** Icon and hue per known fact id. Unknown ids get a neutral card, so new facts from the daemon still render. */
const LOOK: Record<string, { icon: LucideIcon; hue: number }> = {
  first_session: { icon: Sparkle, hue: 275 },
  streak: { icon: Flame, hue: 45 },
  busiest_day: { icon: CalendarHeart, hue: 345 },
  tokens: { icon: DatabaseZap, hue: 235 },
  words: { icon: BookOpenText, hue: 190 },
  cache: { icon: DatabaseZap, hue: 150 },
  cost: { icon: Receipt, hue: 80 },
  night: { icon: Moon, hue: 285 },
  top_tool: { icon: Heart, hue: 15 },
  top_model: { icon: Heart, hue: 305 },
  top_project: { icon: Heart, hue: 135 },
  longest: { icon: Timer, hue: 235 },
  most_turns: { icon: Timer, hue: 195 },
  priciest: { icon: Receipt, hue: 60 },
  errors: { icon: Flame, hue: 22 },
};

const FALLBACK_HUES = [275, 195, 70, 345, 135, 235] as const;

/** Facts may name a tool by its source id; show the friendly label when they do. */
function displayValue(f: Fact): string {
  return KNOWN_SOURCE_IDS.includes(f.value) ? sourceIdentity(f.value).label : f.value;
}

function FactCard({ fact, index }: { fact: Fact; index: number }) {
  const look = LOOK[fact.id];
  const Icon = look?.icon ?? Sparkle;
  const hue = look?.hue ?? FALLBACK_HUES[index % FALLBACK_HUES.length] ?? 275;
  const value = displayValue(fact);
  return (
    <article className={s.card} style={{ '--hue': hue, '--i': index } as CSSProperties}>
      <div className={s.glow} aria-hidden />
      <header className={s.head}>
        <span className={s.icon}>
          <Icon size={18} aria-hidden />
        </span>
        <h2 className={s.title}>{fact.title}</h2>
        <span className={s.copy}>
          <CopyButton text={`${fact.title}: ${value}. ${fact.detail}`} label={`Copy “${fact.title}”`} />
        </span>
      </header>
      <p className={`${s.value} num`}>{value}</p>
      {fact.session_id ? (
        <Link className={s.detail} to={`/sessions/${encodeURIComponent(fact.session_id)}`} title="Open this session">
          {fact.detail}
        </Link>
      ) : (
        <p className={s.detail}>{fact.detail}</p>
      )}
    </article>
  );
}

export default function Facts() {
  const query = useFacts(useShowCost());
  return (
    <Page>
      <PageHeader title="Facts" subtitle="Small truths from your own history. Every number comes from the archive on this machine." />
      <QueryBoundary
        query={query}
        skeleton={
          <div className={s.grid} role="status" aria-label="Loading facts">
            {Array.from({ length: 8 }, (_, i) => (
              <Skeleton key={i} height={168} radius={14} />
            ))}
          </div>
        }
        isEmpty={(d) => d.length === 0}
        empty={
          <EmptyState icon={<Sparkle size={18} />} title="No facts yet">
            Facts appear once a few sessions have been archived.
          </EmptyState>
        }
        errorTitle="Could not load facts"
      >
        {(facts) => (
          <div className={s.grid}>
            {facts.map((f, i) => (
              <FactCard key={f.id} fact={f} index={i} />
            ))}
          </div>
        )}
      </QueryBoundary>
    </Page>
  );
}
