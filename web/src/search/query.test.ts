import { describe, expect, it } from 'vitest';
import { parseDay, parseQuery, resolveProject } from './query';

describe('parseQuery', () => {
  it('separates filters from text', () => {
    const p = parseQuery('tool:codex project:vigil kind:result before:2026-12-01 after:2026-11-01 "exact phrase" retry');
    expect(p).toMatchObject({ text: '"exact phrase" retry', source: 'codex', project: 'vigil', kind: 'tool_result' });
    expect(p.to).toBe(new Date(2026, 11, 1).getTime());
    expect(p.from).toBe(new Date(2026, 10, 1).getTime());
    expect(p.ignored).toEqual([]);
  });
  it('reports filters it cannot apply', () => {
    const p = parseQuery('model:opus before:tomorrow kind:banana hello');
    expect(p.text).toBe('hello');
    expect(p.ignored.map((i) => i.token)).toEqual(['model:opus', 'before:tomorrow', 'kind:banana']);
  });
  it('keeps unknown key:value tokens and quoted colons as text', () => {
    expect(parseQuery('error: http://x.test/a "tool:codex"').text).toBe('error: http://x.test/a "tool:codex"');
    expect(parseQuery('  ').text).toBe('');
  });
  it('accepts quoted values', () => expect(parseQuery('project:"my app" x').project).toBe('my app'));
});

describe('parseDay', () => {
  it('rejects impossible dates', () => {
    expect(parseDay('2026-02-31')).toBeNull();
    expect(parseDay('12/01/2026')).toBeNull();
    expect(parseDay('2026-02-28')).toBe(new Date(2026, 1, 28).getTime());
  });
});

describe('resolveProject', () => {
  const paths = ['/Users/dev/code/orbit-api', '/Users/dev/code/lantern-web'];
  it('matches by exact path, name, then partial name', () => {
    expect(resolveProject('/Users/dev/code/orbit-api', paths)).toBe(paths[0]);
    expect(resolveProject('Lantern-Web', paths)).toBe(paths[1]);
    expect(resolveProject('orbit', paths)).toBe(paths[0]);
    expect(resolveProject('nope', paths)).toBeUndefined();
  });
});
