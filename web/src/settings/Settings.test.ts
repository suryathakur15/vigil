import { describe, expect, it } from 'vitest';
import { machineNameError } from './Settings';

describe('machineNameError', () => {
  it('accepts 1 to 60 characters on one line', () => {
    expect(machineNameError('studio-mac')).toBeNull();
    expect(machineNameError('x'.repeat(60))).toBeNull();
    expect(machineNameError('  padded  ')).toBeNull();
  });
  it('rejects an empty, too long or multi-line name', () => {
    expect(machineNameError('   ')).toBe('Enter a name.');
    expect(machineNameError('x'.repeat(61))).toBe('Use 60 characters or fewer.');
    expect(machineNameError('a\nb')).toBe('Use a single line.');
  });
});
