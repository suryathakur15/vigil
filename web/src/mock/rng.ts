/** Small deterministic PRNG (mulberry32) so mock data is identical on every load. */
export type Rng = {
  next: () => number;
  int: (min: number, max: number) => number;
  pick: <V>(items: readonly V[]) => V;
  chance: (p: number) => boolean;
  weighted: <V>(items: ReadonlyArray<readonly [V, number]>) => V;
};

export function hashString(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

export function createRng(seed: number): Rng {
  let a = seed >>> 0;
  const next = (): number => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const int = (min: number, max: number): number => Math.floor(next() * (max - min + 1)) + min;
  const pick = <V>(items: readonly V[]): V => {
    const v = items[Math.floor(next() * items.length)];
    if (v === undefined) throw new Error('mock rng: pick from an empty list');
    return v;
  };
  const weighted = <V>(items: ReadonlyArray<readonly [V, number]>): V => {
    const total = items.reduce((s, [, w]) => s + w, 0);
    let r = next() * total;
    for (const [v, w] of items) {
      r -= w;
      if (r <= 0) return v;
    }
    const last = items[items.length - 1];
    if (!last) throw new Error('mock rng: weighted pick from an empty list');
    return last[0];
  };
  return { next, int, pick, chance: (p) => next() < p, weighted };
}
