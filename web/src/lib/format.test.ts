import { describe, expect, it } from 'vitest';
import * as f from './format';

describe('compact', () => {
  it.each([
    [0, '0'], [950, '950'], [999, '999'], [1000, '1K'], [1234, '1.2K'], [12_345, '12.3K'], [123_456, '123K'],
    [999_950, '1M'], [3_400_000, '3.4M'], [2_000_000_000, '2B'], [-1500, '-1.5K'],
  ])('%d → %s', (n, out) => expect(f.compact(n)).toBe(out));
  it('handles non-finite input', () => expect(f.compact(Number.NaN)).toBe('–'));
  it('tokens uses the same scale', () => expect(f.tokens(45_600)).toBe('45.6K'));
});

describe('exact', () => {
  it('adds thousands separators', () => {
    expect(f.exact(1234567)).toBe('1,234,567');
    expect(f.exact(12)).toBe('12');
    expect(f.exact(-1000)).toBe('-1,000');
  });
});

describe('cost', () => {
  it.each([
    [0, '$0.00'], [-5, '$0.00'], [4000, '<$0.01'], [10_000, '$0.01'], [1_230_000, '$1.23'], [999_990_000, '$999.99'],
    [1_234_560_000, '$1,235'], [45_000_000_000, '$45K'],
  ])('%d micros → %s', (n, out) => expect(f.cost(n)).toBe(out));
});

describe('duration', () => {
  it.each([
    [850, '850ms'], [42_000, '42s'], [185_000, '3m 05s'], [8_040_000, '2h 14m'], [273_600_000, '3d 4h'], [-1, '–'],
  ])('%d ms → %s', (n, out) => expect(f.duration(n)).toBe(out));
});

describe('relativeTime', () => {
  const now = 1_800_000_000_000;
  const ago = (ms: number): string => f.relativeTime(now - ms, now);
  it('covers each unit', () => {
    expect(ago(5_000)).toBe('just now');
    expect(ago(5 * 60_000)).toBe('5m ago');
    expect(ago(3 * 3_600_000)).toBe('3h ago');
    expect(ago(26 * 3_600_000)).toBe('yesterday');
    expect(ago(4 * 86_400_000)).toBe('4d ago');
    expect(ago(21 * 86_400_000)).toBe('3w ago');
    expect(ago(150 * 86_400_000)).toBe('5mo ago');
    expect(ago(800 * 86_400_000)).toBe('2y ago');
  });
  it('treats the future and missing values safely', () => {
    expect(f.relativeTime(now + 5000, now)).toBe('just now');
    expect(f.relativeTime(0, now)).toBe('–');
  });
});

describe('bytes', () => {
  it.each([[512, '512 B'], [1536, '1.5 KB'], [3_355_443, '3.2 MB'], [1_073_741_824, '1 GB'], [-1, '–']])(
    '%d → %s',
    (n, out) => expect(f.bytes(n)).toBe(out),
  );
});

describe('projectName and shortPath', () => {
  it('takes the last path segment', () => {
    expect(f.projectName('/Users/dev/code/orbit-api')).toBe('orbit-api');
    expect(f.projectName('/Users/dev/code/orbit-api/')).toBe('orbit-api');
    expect(f.projectName('C:\\work\\quill')).toBe('quill');
    expect(f.projectName('')).toBe('No project');
    expect(f.projectName('/')).toBe('/');
  });
  it('shortens the home directory', () => {
    expect(f.shortPath('/Users/dev/code/x')).toBe('~/code/x');
    expect(f.shortPath('/home/dev/x')).toBe('~/x');
    expect(f.shortPath('C:\\Users\\dev\\code\\x')).toBe('~\\code\\x');
    expect(f.shortPath('/opt/x')).toBe('/opt/x');
  });
});

describe('misc', () => {
  it('percent and delta', () => {
    expect(f.percent(0.256)).toBe('26%');
    expect(f.percent(0.256, 1)).toBe('25.6%');
    expect(f.delta(120, 100)).toBeCloseTo(0.2);
    expect(f.delta(5, 0)).toBeNull();
  });
  it('dayKey and dayHeading use local time', () => {
    const noon = new Date(2026, 11, 12, 12, 0).getTime();
    expect(f.dayKey(noon)).toBe('2026-12-12');
    expect(f.dayHeading(noon, noon)).toBe('Today');
    expect(f.dayHeading(noon - 86_400_000, noon)).toBe('Yesterday');
    expect(f.dayHeading(new Date(2026, 11, 8, 9).getTime(), noon)).toBe('Tue 8 Dec');
    expect(f.dayLabel(new Date(2025, 0, 3).getTime(), noon)).toBe('3 Jan 2025');
    expect(f.clock(new Date(2026, 0, 1, 9, 5).getTime())).toBe('09:05');
  });
  it('modelLabel strips date suffixes', () => {
    expect(f.modelLabel('claude-sonnet-4-5-20250929')).toBe('claude-sonnet-4-5');
    expect(f.modelLabel('')).toBe('unknown model');
  });
});

describe('per-message cost', () => {
  it.each([
    [0, '$0.00'], [40, '<$0.0001'], [3400, '$0.0034'], [9999, '$0.0100'], [10_000, '$0.01'], [1_230_000, '$1.23'],
  ])('costFine %d micros → %s', (n, out) => expect(f.costFine(n)).toBe(out));
  it('says "no price" when tokens were spent but nothing was charged', () => {
    expect(f.costOrNoPrice(0, 1200)).toBe('no price');
    expect(f.costOrNoPrice(0, 0)).toBe('$0.00');
    expect(f.costOrNoPrice(250_000, 1200)).toBe('$0.25');
  });
});

describe('versionLabel', () => {
  it('adds one v, never two', () => {
    expect(f.versionLabel('0.1.3')).toBe('v0.1.3');
    expect(f.versionLabel('v0.1.3')).toBe('v0.1.3');
      });
});

describe('counted', () => {
  it('uses the singular only for exactly one', () => {
    expect(f.counted(1, 'session')).toBe('1 session');
    expect(f.counted(0, 'session')).toBe('0 sessions');
    expect(f.counted(1204, 'message')).toBe('1,204 messages');
    expect(f.counted(1, 'match', 'matches')).toBe('1 match');
    expect(f.counted(2500, 'message', undefined, f.compact)).toBe('2.5K messages');
  });
});
