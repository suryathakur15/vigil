import { describe, expect, it } from 'vitest';
import type { LaunchTool, Project } from '../lib/types';
import { defaultTool, folderOptions, hasErrors, isAbsolutePath, launchBody, validateLaunch } from './launchForm';

const TOOLS: LaunchTool[] = [
  { id: 'claudecode', name: 'Claude Code', prompt: true, available: true },
  { id: 'cursor', name: 'Cursor', prompt: false, available: true },
  { id: 'gemini', name: 'Gemini CLI', prompt: true, available: false },
];
const form = { tool: 'claudecode', cwd: '/Users/dev/code/orbit-api', prompt: '', openTerminal: true };
const project = (path: string, last_at: number): Project => ({ path, sessions: 1, messages: 1, tokens: 0, cost_micros: 0, last_at, sources: '' });

describe('launch form', () => {
  it('recognises absolute paths only', () => {
    expect(isAbsolutePath('/Users/dev/x')).toBe(true);
    expect(isAbsolutePath('~/code/x')).toBe(true);
    expect(isAbsolutePath('C:\\code\\x')).toBe(true);
    expect(isAbsolutePath('code/x')).toBe(false);
    expect(isAbsolutePath('/a\n/b')).toBe(false);
  });

  it('preselects the last tool when it is still available, else the first available one', () => {
    expect(defaultTool(TOOLS, 'cursor')).toBe('cursor');
    expect(defaultTool(TOOLS, 'gemini')).toBe('claudecode');
    expect(defaultTool(TOOLS, '')).toBe('claudecode');
    expect(defaultTool([], 'x')).toBe('');
  });

  it('offers known folders, most recent first', () => {
    expect(folderOptions([project('/a', 1), project('', 9), project('/b', 5)])).toEqual(['/b', '/a']);
  });

  it('accepts a complete form and explains each problem', () => {
    expect(hasErrors(validateLaunch(form, TOOLS))).toBe(false);
    expect(validateLaunch({ ...form, tool: '' }, TOOLS).tool).toBe('Choose a tool.');
    expect(validateLaunch({ ...form, tool: 'gemini' }, TOOLS).tool).toBe('Gemini CLI is not installed on this machine.');
    expect(validateLaunch({ ...form, cwd: '  ' }, TOOLS).cwd).toBe('Choose or type a folder.');
    expect(validateLaunch({ ...form, cwd: 'relative/dir' }, TOOLS).cwd).toMatch(/absolute path/);
    expect(validateLaunch({ ...form, prompt: 'x'.repeat(16 * 1024 + 1) }, TOOLS).prompt).toMatch(/16 KB/);
  });

  it('sends the prompt only when the tool takes one and it is not blank', () => {
    expect(launchBody({ ...form, cwd: ' /a/b ', prompt: 'fix the tests' }, TOOLS)).toEqual({ tool: 'claudecode', cwd: '/a/b', prompt: 'fix the tests', open_terminal: true });
    expect(launchBody({ ...form, prompt: '   ' }, TOOLS)).toEqual({ tool: 'claudecode', cwd: form.cwd, open_terminal: true });
    expect(launchBody({ ...form, tool: 'cursor', prompt: 'ignored', openTerminal: false }, TOOLS)).toEqual({ tool: 'cursor', cwd: form.cwd, open_terminal: false });
  });
});
