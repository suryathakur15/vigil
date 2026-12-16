import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { TooltipProvider } from '../ui/overlays';
import { UsageBreakdown, UsageLine, usageCost } from './UsageLine';

const priced = { in: 12_300, out: 450, cache_read: 88_000, cache_write: 0, cost_micros: 3400 };
const unpriced = { ...priced, cost_micros: 0 };

describe('per-message usage', () => {
  it('shows tokens and a fine-grained estimated cost', () => {
    render(<TooltipProvider><UsageLine usage={priced} /></TooltipProvider>);
    const line = screen.getByLabelText(/Tokens for this message: 12,300 in, 450 out/);
    expect(line).toHaveTextContent('12.3K in');
    expect(line).toHaveTextContent('450 out');
    expect(line).toHaveTextContent('88K cached');
    expect(line).toHaveTextContent('$0.0034');
  });

  it('says "no price" instead of $0.00 when the model is not priced', () => {
    render(<TooltipProvider><UsageLine usage={unpriced} /></TooltipProvider>);
    expect(screen.getByText('no price')).toBeInTheDocument();
    expect(screen.queryByText('$0.00')).toBeNull();
    expect(usageCost({ in: 0, out: 0, cache_read: 0, cache_write: 0, cost_micros: 0 })).toBe('$0.00');
  });

  it('breaks every counter down', () => {
    render(<UsageBreakdown usage={unpriced} />);
    expect(screen.getByText('88,000')).toBeInTheDocument();
    expect(screen.getByText('no price for this model')).toBeInTheDocument();
  });
});
