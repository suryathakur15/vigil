import { describe, expect, it } from 'vitest';
import { ruleProblem, ruleSuggestions } from './rules';
import type { PromptApproval } from './types';

const ask = (tool: string, input: string, rules: string[] = []): PromptApproval => ({ id: 'q', tool, input, description: '', blocked_path: '', rules, at: 0 });

describe('always-allow rules', () => {
  it('accepts the forms Claude Code saves, for the tool being asked about', () => {
    for (const r of ['Bash', 'Bash(npm test)', ' Bash(git fetch:*) ', 'mcp__github__get_issue']) expect(ruleProblem(r, r.trim().split('(')[0] ?? '')).toBeNull();
    expect(ruleProblem('Write(src/**)', 'Bash')).toMatch(/must be for Bash/);
    expect(ruleProblem('Bash(git fetch:*', 'Bash')).toMatch(/looks like/);
    expect(ruleProblem('Bash()', 'Bash')).toMatch(/between the brackets/);
    expect(ruleProblem('Bash(ls)\nWrite(x)', 'Bash')).toMatch(/one line/);
    expect(ruleProblem('', 'Bash')).toMatch(/Write a rule/);
    expect(ruleProblem('Ba sh(ls)', 'Ba sh')).toMatch(/looks like/);
  });
  it('offers the suggestion, wider prefixes of a plain command, and the whole tool', () => {
    expect(ruleSuggestions(ask('Bash', '{"command":"git fetch origin main"}', ['Bash(git fetch origin main)']))).toEqual([
      'Bash(git fetch origin main)',
      'Bash(git fetch:*)',
      'Bash(git:*)',
      'Bash',
    ]);
    // No prefix rules for chains, where "cd x:*" would allow far more than it says.
    expect(ruleSuggestions(ask('Bash', '{"command":"cd web && pnpm test"}'))).toEqual(['Bash']);
    expect(ruleSuggestions(ask('Write', '{"file_path":"/a/b.ts"}', ['Write']))).toEqual(['Write']);
  });
});
