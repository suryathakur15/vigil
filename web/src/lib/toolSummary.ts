/**
 * Turns a tool call's JSON input into a one-line summary and, when the input
 * describes a file edit, into before/after text for the diff view.
 */
import { isRecord, type Rec } from './decode';

export type ToolCategory = 'shell' | 'read' | 'edit' | 'write' | 'search' | 'web' | 'agent' | 'todo' | 'other';

export type ToolEdit = { path: string; before: string; after: string };

export type ToolSummary = {
  category: ToolCategory;
  /** Short verb for activity lines: "running", "editing"… */
  verb: string;
  /** One line describing the target: the command, path, pattern or query. */
  summary: string;
  /** True when `summary` is a file path (rendered in mono, basename emphasised). */
  isPath: boolean;
  edits: ToolEdit[];
  /** Parsed input, or null when it was not a JSON object. */
  input: Rec | null;
};

const CATEGORY_RULES: ReadonlyArray<readonly [RegExp, ToolCategory]> = [
  [/todo|plan/i, 'todo'],
  [/bash|shell|exec|terminal|command|run_/i, 'shell'],
  [/web|fetch|http|browser|chrome|url|navigate/i, 'web'],
  [/multiedit|edit|patch|replace|str_replace/i, 'edit'],
  [/write|create_file|save/i, 'write'],
  [/grep|glob|search|find|^ls$|^rg$|list/i, 'search'],
  [/read|view|cat|open/i, 'read'],
  [/task|agent|delegate|spawn/i, 'agent'],
];

const VERBS: Record<ToolCategory, string> = {
  shell: 'running',
  read: 'reading',
  edit: 'editing',
  write: 'writing',
  search: 'searching',
  web: 'fetching',
  agent: 'delegating',
  todo: 'planning',
  other: 'using',
};

const PATH_KEYS = [
  'file_path', 'path', 'filename', 'file', 'notebook_path', 'target_file', 'targetFile', 'relativeWorkspacePath', 'filePath',
] as const;
const SUMMARY_KEYS = [
  'command',
  'cmd',
  ...PATH_KEYS,
  'pattern',
  'globPattern',
  'query',
  'searchTerm',
  'url',
  'description',
  'prompt',
  'title',
  'name',
  'task_name',
  'skill',
  'action',
  'message',
  'recap',
  'explanation',
  'text',
] as const;
/** Whole-file content keys: shown as an all-added diff. */
const CONTENT_KEYS = ['content', 'streamingContent', 'file_text', 'contents'] as const;
const OLD_KEYS = ['old_string', 'old_str', 'old_text', 'oldText'] as const;
const NEW_KEYS = ['new_string', 'new_str', 'new_text', 'newText'] as const;

/** Split an MCP tool name `mcp__server__tool` into its parts for display. */
export function displayToolName(name: string): { name: string; server: string } {
  const m = /^mcp__(.+?)__(.+)$/.exec(name);
  return m ? { name: m[2] ?? name, server: (m[1] ?? '').replace(/_/g, ' ') } : { name, server: '' };
}

export function toolCategory(name: string): ToolCategory {
  for (const [re, cat] of CATEGORY_RULES) if (re.test(name)) return cat;
  return 'other';
}

function firstString(r: Rec, keys: readonly string[]): string | undefined {
  for (const k of keys) {
    const v = r[k];
    if (typeof v === 'string' && v !== '') return v;
  }
  return undefined;
}

export function oneLine(text: string, max = 160): string {
  const flat = text.replace(/\s+/g, ' ').trim();
  return flat.length > max ? `${flat.slice(0, max - 1)}…` : flat;
}

export function parseToolInput(raw: string | undefined): Rec | null {
  if (!raw) return null;
  try {
    const v: unknown = JSON.parse(raw);
    return isRecord(v) ? v : null;
  } catch {
    // Tool input is sometimes clipped mid-JSON; that is expected, not an error.
    return null;
  }
}

function editFrom(r: Rec, path: string): ToolEdit | null {
  const before = firstString(r, OLD_KEYS);
  const after = firstString(r, NEW_KEYS);
  if (before === undefined && after === undefined) return null;
  return { path, before: before ?? '', after: after ?? '' };
}

function collectEdits(input: Rec, category: ToolCategory): ToolEdit[] {
  const path = firstString(input, PATH_KEYS) ?? '';
  const out: ToolEdit[] = [];
  const single = editFrom(input, path);
  if (single) out.push(single);
  if (Array.isArray(input.edits)) {
    for (const e of input.edits) {
      if (!isRecord(e)) continue;
      const edit = editFrom(e, firstString(e, PATH_KEYS) ?? path);
      if (edit) out.push(edit);
    }
  }
  if (out.length === 0 && (category === 'write' || category === 'edit')) {
    const content = firstString(input, CONTENT_KEYS);
    if (content !== undefined) out.push({ path, before: '', after: content });
  }
  return out;
}

export function summarizeToolCall(name: string, rawInput: string | undefined): ToolSummary {
  const category = toolCategory(name);
  const verb = VERBS[category];
  const input = parseToolInput(rawInput);
  if (!input) {
    return { category, verb, summary: oneLine(rawInput ?? ''), isPath: false, edits: [], input: null };
  }
  const edits = collectEdits(input, category);
  const path = firstString(input, PATH_KEYS);
  const isShell = typeof input.command === 'string' || typeof input.cmd === 'string';
  let summary = firstString(input, SUMMARY_KEYS);
  if (summary === undefined) {
    const values = Object.values(input);
    const anyString = values.find((v): v is string => typeof v === 'string' && v !== '');
    // Some tools take a list (paths, questions); show its string items.
    const anyList = values.find((v): v is unknown[] => Array.isArray(v) && v.some((x) => typeof x === 'string'));
    summary = anyString ?? anyList?.filter((x): x is string => typeof x === 'string').join(', ') ?? '';
  }
  return {
    category,
    verb,
    summary: oneLine(summary),
    isPath: !isShell && path !== undefined && summary === path,
    edits,
    input,
  };
}

/** Guess a highlight language from a file path. */
export function languageForPath(path: string): string {
  const ext = /\.([a-z0-9]+)$/i.exec(path)?.[1]?.toLowerCase() ?? '';
  const map: Record<string, string> = {
    ts: 'typescript',
    tsx: 'typescript',
    js: 'javascript',
    jsx: 'javascript',
    mjs: 'javascript',
    json: 'json',
    go: 'go',
    py: 'python',
    rs: 'rust',
    sh: 'bash',
    zsh: 'bash',
    css: 'css',
    html: 'xml',
    xml: 'xml',
    yml: 'yaml',
    yaml: 'yaml',
    md: 'markdown',
    sql: 'sql',
    diff: 'diff',
  };
  return map[ext] ?? '';
}
