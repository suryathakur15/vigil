import { describe, expect, it } from 'vitest';
import { matches } from './CommandPalette';

const cmd = (label: string, group = 'Go to', keywords = '') => ({ label, group, keywords });

describe('palette matching', () => {
  it('matches words by their start', () => {
    expect(matches(cmd('Claude Desktop sessions'), 'desk')).toBe(true);
    expect(matches(cmd('Claude Desktop sessions'), 'cla desk')).toBe(true);
    expect(matches(cmd('Theme: dark', 'Appearance'), 'dark')).toBe(true);
    expect(matches(cmd('Analytics'), '')).toBe(true);
  });

  it('never matches letters scattered inside unrelated words', () => {
    expect(matches(cmd('Acme-ai MCP server config'), 'desk')).toBe(false);
    expect(matches(cmd('Sessions'), 'ion')).toBe(false);
    expect(matches(cmd('Analytics'), 'lyt')).toBe(false);
  });
});
