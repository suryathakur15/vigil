import type { PromptApproval } from './types';

/** The longest rule the daemon accepts. */
export const MAX_RULE = 500;

const TOOL_NAME = /^[A-Za-z0-9_.-]+$/;

/**
 * Why a rule cannot be saved for a tool, or null when it can. Mirrors the daemon's check: "Tool" or "Tool(content)",
 * one line, for the tool being asked about.
 */
export function ruleProblem(rule: string, tool: string): string | null {
  const r = rule.trim();
  if (r === '') return 'Write a rule, for example Bash(git fetch:*)';
  if (r.length > MAX_RULE || /[\n\r\0]/.test(r)) return `A rule is one line of at most ${MAX_RULE} characters`;
  const open = r.indexOf('(');
  let name = r;
  if (open >= 0) {
    if (!r.endsWith(')') || open === 0) return 'A rule looks like Bash, Bash(npm test) or Bash(git fetch:*)';
    if (r.slice(open + 1, -1).trim() === '') return 'Put something between the brackets, or leave them out to allow every call';
    name = r.slice(0, open);
  }
  if (!TOOL_NAME.test(name)) return 'A rule looks like Bash, Bash(npm test) or Bash(git fetch:*)';
  if (name !== tool) return `The rule must be for ${tool}, the tool being asked about`;
  return null;
}

/** The shell command of a Bash approval, if there is one. */
function bashCommand(input: string): string {
  try {
    const v: unknown = JSON.parse(input);
    if (typeof v === 'object' && v !== null && typeof (v as { command?: unknown }).command === 'string') return (v as { command: string }).command;
  } catch {
    // not JSON: no command
  }
  return '';
}

/**
 * Rules to offer for "always allow", narrowest first: Claude Code's own suggestions, then for a simple shell command
 * the same command with any arguments ("Bash(git fetch:*)"), and last the whole tool.
 */
export function ruleSuggestions(a: PromptApproval): string[] {
  const out = [...a.rules];
  if (a.tool === 'Bash') {
    const cmd = bashCommand(a.input).trim();
    // Prefix rules only make sense for one plain command, not pipelines or chains.
    if (cmd !== '' && !/[;&|<>`$()\n]/.test(cmd)) {
      const words = cmd.split(/\s+/);
      if (words.length > 2) out.push(`Bash(${words.slice(0, 2).join(' ')}:*)`);
      if (words.length > 1) out.push(`Bash(${words[0]}:*)`);
    }
  }
  out.push(a.tool);
  return [...new Set(out)];
}
