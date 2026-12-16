import type uPlot from 'uplot';
import { describe, expect, it } from 'vitest';
import { buildOptions, X_LABEL_HALF } from './UPlotChart';

const fakeU = { paths: { bars: () => () => null } } as unknown as typeof uPlot;

describe('chart options', () => {
  it('leaves room on the right for half of the last date label, so "12/15" is not cut to "12/1"', () => {
    const opts = buildOptions(fakeU, { data: { times: [0, 1], groups: ['a'], values: [[1, 2]], totals: [1, 2] }, colors: [], metric: 'tokens', height: 200, onHover: () => undefined, label: 'x' }, 600);
    const right = opts.padding?.[1];
    expect(typeof right === 'number' ? right : 0).toBeGreaterThanOrEqual(X_LABEL_HALF);
    // "12/15" in 11 px Inter is about 30 px wide; half of it must fit.
    expect(X_LABEL_HALF).toBeGreaterThanOrEqual(16);
  });
});
