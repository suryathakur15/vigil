import { render } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { sparkPoints, StatCard } from './surfaces';

describe('sparkPoints', () => {
  it('spreads values across the box with the peak at the top', () => {
    expect(sparkPoints([0, 5, 10])).toBe('0.00,22.00 50.00,12.00 100.00,2.00');
  });
  it('keeps an all-zero series on the baseline', () => {
    expect(sparkPoints([0, 0])).toBe('0.00,22.00 100.00,22.00');
  });
});

describe('StatCard', () => {
  it('draws a decorative trend line only when given a series', () => {
    const { container, rerender } = render(<StatCard label="Tokens" value="3.4M" spark={[1, 2, 3]} />);
    expect(container.querySelector('svg[aria-hidden="true"] polyline')).not.toBeNull();
    rerender(<StatCard label="Tokens" value="3.4M" />);
    expect(container.querySelector('polyline')).toBeNull();
  });
});
