import { describe, expect, it } from 'vitest';
import { displayToolName, languageForPath, summarizeToolCall, toolCategory } from './toolSummary';

const j = (v: unknown): string => JSON.stringify(v);

describe('toolCategory', () => {
  it.each([
    ['Bash', 'shell'], ['shell', 'shell'], ['Read', 'read'], ['read_file', 'read'], ['Edit', 'edit'], ['MultiEdit', 'edit'],
    ['apply_patch', 'edit'], ['Write', 'write'], ['TodoWrite', 'todo'], ['Grep', 'search'], ['Glob', 'search'],
    ['WebSearch', 'web'], ['WebFetch', 'web'], ['Task', 'agent'], ['mystery', 'other'],
  ])('%s → %s', (name, cat) => expect(toolCategory(name)).toBe(cat));
});

describe('summarizeToolCall', () => {
  it('summarises a shell command on one line', () => {
    const s = summarizeToolCall('Bash', j({ command: 'pnpm test\n  --run', description: 'Run tests' }));
    expect(s).toMatchObject({ category: 'shell', verb: 'running', summary: 'pnpm test --run', isPath: false, edits: [] });
  });
  it('summarises a file read as a path', () => {
    const s = summarizeToolCall('Read', j({ file_path: '/a/b/c.ts' }));
    expect(s).toMatchObject({ category: 'read', summary: '/a/b/c.ts', isPath: true });
  });
  it('extracts an edit as before/after', () => {
    const s = summarizeToolCall('Edit', j({ file_path: '/a/x.go', old_string: 'a', new_string: 'b' }));
    expect(s.edits).toEqual([{ path: '/a/x.go', before: 'a', after: 'b' }]);
    expect(s.summary).toBe('/a/x.go');
  });
  it('supports alternative key names and multi-edits', () => {
    const s = summarizeToolCall('MultiEdit', j({ path: '/a/x.py', edits: [{ old_str: '1', new_str: '2' }, { old_string: '3', new_string: '' }] }));
    expect(s.edits).toEqual([
      { path: '/a/x.py', before: '1', after: '2' },
      { path: '/a/x.py', before: '3', after: '' },
    ]);
  });
  it('treats a write as an all-added diff', () => {
    const s = summarizeToolCall('Write', j({ file_path: '/a/new.md', content: '# hi' }));
    expect(s.edits).toEqual([{ path: '/a/new.md', before: '', after: '# hi' }]);
  });
  it('falls back through pattern, query and any string', () => {
    expect(summarizeToolCall('Grep', j({ pattern: 'foo\\(' })).summary).toBe('foo\\(');
    expect(summarizeToolCall('WebSearch', j({ query: 'vite proxy' })).summary).toBe('vite proxy');
    expect(summarizeToolCall('custom', j({ n: 3, note: 'hello' })).summary).toBe('hello');
    expect(summarizeToolCall('custom', j({ n: 3 })).summary).toBe('');
  });
  it('survives input that is not a JSON object', () => {
    expect(summarizeToolCall('Bash', '{"command": "ls').summary).toBe('{"command": "ls');
    expect(summarizeToolCall('Bash', undefined)).toMatchObject({ summary: '', input: null });
    expect(summarizeToolCall('Bash', '[1,2]').input).toBeNull();
  });
  it('clips very long summaries', () => {
    const s = summarizeToolCall('Bash', j({ command: 'x'.repeat(500) }));
    expect(s.summary.length).toBe(160);
    expect(s.summary.endsWith('…')).toBe(true);
  });
});

describe('tool shapes from other agent tools', () => {
  it('reads camelCase path and query keys', () => {
    expect(summarizeToolCall('read_file_v2', j({ targetFile: '/a/b.ts', charsLimit: 10 }))).toMatchObject({ category: 'read', summary: '/a/b.ts', isPath: true });
    expect(summarizeToolCall('glob_file_search', j({ globPattern: '**/*.go', targetDirectory: '/a' })).summary).toBe('**/*.go');
    expect(summarizeToolCall('web_search', j({ searchTerm: 'sse reconnect' }))).toMatchObject({ category: 'web', summary: 'sse reconnect' });
    expect(summarizeToolCall('rg', j({ pattern: 'TODO', paths: ['src'] }))).toMatchObject({ category: 'search', summary: 'TODO' });
  });
  it('shows whole-file content as an all-added diff', () => {
    const s = summarizeToolCall('edit_file_v2', j({ relativeWorkspacePath: 'src/x.ts', streamingContent: 'a\nb' }));
    expect(s.edits).toEqual([{ path: 'src/x.ts', before: '', after: 'a\nb' }]);
  });
  it('treats non-JSON input as a one-line script', () => {
    expect(summarizeToolCall('exec', 'ls -la\necho done')).toMatchObject({ category: 'shell', summary: 'ls -la echo done', input: null });
  });
  it('falls back to list items and splits MCP names', () => {
    expect(summarizeToolCall('read_lints', j({ paths: ['a.ts', 'b.ts'] })).summary).toBe('a.ts, b.ts');
    expect(displayToolName('mcp__claude-in-chrome__navigate')).toEqual({ name: 'navigate', server: 'claude-in-chrome' });
    expect(displayToolName('Bash')).toEqual({ name: 'Bash', server: '' });
    expect(toolCategory('mcp__claude-in-chrome__navigate')).toBe('web');
  });
});

describe('languageForPath', () => {
  it('maps extensions', () => {
    expect(languageForPath('/a/b.tsx')).toBe('typescript');
    expect(languageForPath('x.go')).toBe('go');
    expect(languageForPath('Makefile')).toBe('');
  });
});
