import { useShowCost } from '../app/prefs';
import { compact, costFine, costOrNoPrice, exact } from '../lib/format';
import type { Usage } from '../lib/types';
import { Tooltip } from '../ui/overlays';
import s from './detail.module.css';

export function usageTokens(u: Usage): number {
  return u.in + u.out + u.cache_read + u.cache_write;
}

/** No price for the model is not the same as free: say so instead of "$0.00". */
export function usageCost(u: Usage): string {
  return u.cost_micros <= 0 ? costOrNoPrice(0, usageTokens(u)) : costFine(u.cost_micros);
}

/** Every counter the tool reported for one message. Used in the tooltip and the inspector. */
export function UsageBreakdown({ usage: u }: { usage: Usage }) {
  const showCost = useShowCost();
  const unpriced = u.cost_micros <= 0 && usageTokens(u) > 0;
  return (
    <dl className={s.usageGrid}>
      <dt>Input</dt>
      <dd>{exact(u.in)}</dd>
      <dt>Output</dt>
      <dd>{exact(u.out)}</dd>
      <dt>Cache read</dt>
      <dd>{exact(u.cache_read)}</dd>
      <dt>Cache write</dt>
      <dd>{exact(u.cache_write)}</dd>
      {showCost && (
        <>
          <dt>Est. cost</dt>
          <dd>{unpriced ? 'no price for this model' : usageCost(u)}</dd>
        </>
      )}
    </dl>
  );
}

/** Compact, secondary line under a message: tokens in and out, and the estimated cost (unless costs are hidden). */
export function UsageLine({ usage: u }: { usage: Usage }) {
  const showCost = useShowCost();
  const price = usageCost(u);
  return (
    <Tooltip side="top" content={<UsageBreakdown usage={u} />}>
      <span
        className={`${s.usage} num`}
        tabIndex={0}
        aria-label={`Tokens for this message: ${exact(u.in)} in, ${exact(u.out)} out.${showCost ? ` Estimated cost: ${price}.` : ''}`}
      >
        <span>{compact(u.in)} in</span>
        <span>{compact(u.out)} out</span>
        {u.cache_read > 0 && <span>{compact(u.cache_read)} cached</span>}
        {showCost && <span data-noprice={price === 'no price' || undefined}>{price}</span>}
      </span>
    </Tooltip>
  );
}
