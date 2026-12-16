import { useCallback } from 'react';
import { useSearchParams } from 'react-router-dom';

/** The tab named by a query value, or the first tab when the value is missing or unknown. */
export function pickTab<V extends string>(values: ReadonlyArray<V>, raw: string | null): V {
  const found = values.find((v) => v === raw);
  const first = values[0];
  if (found !== undefined) return found;
  if (first === undefined) throw new Error('pickTab: no tabs given');
  return first;
}

/**
 * The active tab, kept in the URL (`?tab=`) so it survives a reload and can be
 * linked to. The first tab is the default and is left out of the URL.
 */
export function useTabParam<V extends string>(values: ReadonlyArray<V>, param = 'tab'): [V, (v: string) => void] {
  const [params, setParams] = useSearchParams();
  const value = pickTab(values, params.get(param));
  const set = useCallback(
    (v: string) => {
      setParams(
        (cur) => {
          const next = new URLSearchParams(cur);
          if (v === values[0]) next.delete(param);
          else next.set(param, v);
          return next;
        },
        { replace: true },
      );
    },
    [setParams, values, param],
  );
  return [value, set];
}
