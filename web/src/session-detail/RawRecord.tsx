import { useShowCost } from '../app/prefs';
import { useMemo } from 'react';
import { bytes, dateTime, exact } from '../lib/format';
import { useRaw } from '../lib/queries';
import type { Part, Usage } from '../lib/types';
import { CodeBlock } from '../ui/CodeBlock';
import { Badge } from '../ui/controls';
import { QueryBoundary, Skeleton } from '../ui/feedback';
import { KeyValues } from '../ui/surfaces';
import s from './detail.module.css';
import { UsageBreakdown } from './UsageLine';

type Props = { vaultSeq: number; part?: Part; resultVaultSeq?: number | null; usage?: Usage };

function pretty(raw: string): { text: string; lang: string } {
  try {
    return { text: JSON.stringify(JSON.parse(raw) as unknown, null, 2), lang: 'json' };
  } catch {
    // Not every source writes JSON; show the record byte-for-byte.
    return { text: raw, lang: '' };
  }
}

function Record({ vaultSeq, heading }: { vaultSeq: number; heading: string }) {
  const q = useRaw(vaultSeq);
  const shown = useMemo(() => (q.data ? pretty(q.data.raw) : null), [q.data]);
  return (
    <section className={s.rawSection}>
      <h3 className={s.rawHeading}>{heading}</h3>
      <QueryBoundary
        query={q}
        errorTitle="Could not load the raw record"
        compactError
        skeleton={
          <div className={s.rawSkeleton} role="status" aria-label="Loading the raw record">
            <Skeleton height={12} width="60%" />
            <Skeleton height={12} width="85%" />
            <Skeleton height={160} radius={10} />
          </div>
        }
      >
        {(r) => (
          <>
            <KeyValues
              items={[
                ['Vault record', <span className="mono">#{exact(r.seq)}</span>],
                ['Source', r.source],
                ['Observed', dateTime(r.observed_at)],
                ['Size', bytes(r.raw.length)],
                ['Key', <span className="mono">{r.key}</span>],
                ['Vault location', <span className="mono">{r.locator}</span>],
              ]}
            />
            {shown && <CodeBlock code={shown.text} lang={shown.lang} label="Original record" clipLines={60} />}
          </>
        )}
      </QueryBoundary>
    </section>
  );
}

/** Inspector body: the record exactly as the agent tool wrote it. */
export function RawRecord({ vaultSeq, part, resultVaultSeq, usage }: Props) {
  const showCost = useShowCost();
  return (
    <div className={s.raw}>
      {part && (
        <div className={s.rawBadges}>
          <Badge tone="accent">{part.kind.replace('_', ' ')}</Badge>
          {part.tool_name && <Badge mono>{part.tool_name}</Badge>}
          <Badge>{bytes(part.bytes)}</Badge>
          {part.clipped && <Badge tone="warn">clipped in the index</Badge>}
          {part.is_error && <Badge tone="err">error</Badge>}
        </div>
      )}
      {usage && (
        <section className={s.rawSection}>
          <h3 className={s.rawHeading}>{showCost ? 'Tokens and cost for this message' : 'Tokens for this message'}</h3>
          <UsageBreakdown usage={usage} />
          <p className={s.rawNote}>As reported by the tool.{showCost && ' Cost is an estimate from the price table in Settings.'}</p>
        </section>
      )}
      <Record vaultSeq={vaultSeq} heading={resultVaultSeq ? 'Call record' : 'Record'} />
      {resultVaultSeq !== null && resultVaultSeq !== undefined && resultVaultSeq !== vaultSeq && (
        <Record vaultSeq={resultVaultSeq} heading="Result record" />
      )}
    </div>
  );
}
