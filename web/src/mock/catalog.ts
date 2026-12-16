/** Synthetic catalogue for mock mode. Every name here is invented. */
import type { ModelInfo, Source } from '../lib/types';

export const MOCK_HOME = '/Users/dev';
export const MOCK_VERSION = '0.1.0-mock';
export const MOCK_TOKEN = 'mock-token-not-a-secret';

export const PROJECTS = [
  { path: `${MOCK_HOME}/code/orbit-api`, weight: 9, branches: ['main', 'feat/rate-limits', 'fix/retry-jitter'] },
  { path: `${MOCK_HOME}/code/lantern-web`, weight: 8, branches: ['main', 'feat/command-palette', 'chore/deps'] },
  { path: `${MOCK_HOME}/code/quill-cli`, weight: 6, branches: ['main', 'feat/shell-completions'] },
  { path: `${MOCK_HOME}/code/tessera-db`, weight: 5, branches: ['main', 'perf/compaction'] },
  { path: `${MOCK_HOME}/code/harbor-infra`, weight: 4, branches: ['main', 'feat/blue-green'] },
  { path: `${MOCK_HOME}/code/pebble-notes`, weight: 3, branches: ['main', 'feat/offline-sync'] },
  { path: `${MOCK_HOME}/sandbox/kestrel-ml`, weight: 2, branches: ['main', 'exp/quantise'] },
  { path: `${MOCK_HOME}/sandbox/scratch`, weight: 1, branches: [''] },
] as const;

/** Prices in micro-dollars per token: [input, output, cache read, cache write]. */
export const MODELS = [
  { id: 'claude-opus-4-5', provider: 'anthropic', source: 'claudecode', weight: 3, price: [15, 75, 1.5, 18.75] },
  { id: 'claude-sonnet-4-5', provider: 'anthropic', source: 'claudecode', weight: 7, price: [3, 15, 0.3, 3.75] },
  { id: 'claude-haiku-4-5', provider: 'anthropic', source: 'claudecode', weight: 2, price: [1, 5, 0.1, 1.25] },
  { id: 'gpt-5-codex', provider: 'openai', source: 'codex', weight: 5, price: [1.25, 10, 0.125, 0] },
  { id: 'gpt-5-mini', provider: 'openai', source: 'codex', weight: 2, price: [0.25, 2, 0.025, 0] },
  { id: 'cursor-composer-1', provider: 'cursor', source: 'cursor', weight: 4, price: [1.25, 10, 0.125, 0] },
  { id: 'claude-sonnet-4-5', provider: 'anthropic', source: 'cursor', weight: 2, price: [3, 15, 0.3, 3.75] },
  { id: 'gpt-5-codex', provider: 'openai', source: 'copilot', weight: 3, price: [1.25, 10, 0.125, 0] },
  { id: 'gemini-2.5-pro', provider: 'google', source: 'gemini', weight: 4, price: [1.25, 10, 0.31, 0] },
  { id: 'gemini-2.5-flash', provider: 'google', source: 'gemini', weight: 2, price: [0.3, 2.5, 0.075, 0] },
  { id: 'local-qwen-coder', provider: 'local', source: 'aider', weight: 1, price: [0, 0, 0, 0] },
] as const;

export const SOURCE_WEIGHTS: ReadonlyArray<readonly [string, number]> = [
  ['claudecode', 46],
  ['codex', 20],
  ['cursor', 14],
  ['gemini', 10],
  ['copilot', 7],
  ['aider', 3],
];

export const SOURCE_META: ReadonlyArray<Pick<Source, 'id' | 'name' | 'provider' | 'detail' | 'verified'>> = [
  { id: 'claudecode', name: 'Claude Code', provider: 'anthropic', detail: `${MOCK_HOME}/.claude/projects`, verified: true },
  { id: 'claudedesktop', name: 'Claude Desktop', provider: 'anthropic', detail: `${MOCK_HOME}/Library/Application Support/Claude/claude-code-sessions`, verified: true },
  { id: 'codex', name: 'Codex CLI', provider: 'openai', detail: `${MOCK_HOME}/.codex/sessions`, verified: true },
  { id: 'cursor', name: 'Cursor', provider: 'cursor', detail: `${MOCK_HOME}/Library/Application Support/Cursor/User`, verified: true },
  { id: 'gemini', name: 'Gemini CLI', provider: 'google', detail: `${MOCK_HOME}/.gemini/tmp`, verified: false },
  { id: 'copilot', name: 'GitHub Copilot', provider: 'github', detail: `${MOCK_HOME}/.copilot/history`, verified: false },
  { id: 'aider', name: 'Aider', provider: 'local', detail: `${MOCK_HOME}/.aider`, verified: false },
  { id: 'windsurf', name: 'Windsurf', provider: 'windsurf', detail: 'No sessions found on this machine', verified: false },
];

export function mockModels(): ModelInfo[] {
  const seen = new Map<string, ModelInfo>();
  for (const m of MODELS) {
    if (!seen.has(m.id)) seen.set(m.id, { id: m.id, provider: m.provider, priced: m.provider !== 'local' });
  }
  return [...seen.values()];
}

export const TITLE_VERBS = [
  'Add', 'Fix', 'Refactor', 'Investigate', 'Speed up', 'Write tests for', 'Document', 'Migrate', 'Harden', 'Simplify',
  'Debug', 'Review', 'Profile', 'Clean up',
] as const;

export const TITLE_OBJECTS = [
  'the retry backoff in the request queue', 'pagination on the sessions endpoint', 'the flaky snapshot test',
  'token refresh on wake from sleep', 'the config loader', 'the search index rebuild', 'error handling in the importer',
  'the release workflow', 'structured logging', 'the settings screen', 'cache invalidation after writes',
  'the CLI help output', 'the websocket reconnect loop', 'dark mode contrast', 'the migration script',
  'memory use during backfill', 'the date range picker', 'the changelog generator', 'shell completions',
  'the rate limiter', 'keyboard navigation in the table', 'the diff renderer', 'startup time', 'the upload pipeline',
] as const;

export const TOOL_STATS: ReadonlyArray<readonly [string, number, number]> = [
  ['Bash', 0.27, 0.09],
  ['Read', 0.24, 0.01],
  ['Edit', 0.18, 0.04],
  ['Grep', 0.11, 0.005],
  ['Write', 0.05, 0.01],
  ['Glob', 0.05, 0.002],
  ['TodoWrite', 0.04, 0],
  ['Task', 0.025, 0.03],
  ['WebFetch', 0.02, 0.14],
  ['shell', 0.015, 0.11],
  ['apply_patch', 0.005, 0.07],
];
