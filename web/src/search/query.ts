/**
 * Power-user query syntax: `tool:codex project:vigil kind:tool_result
 * before:2026-12-01 after:2026-11-01 "exact phrase" free text`.
 * Recognised `key:value` tokens become filters; everything else is the text query.
 */
export type ParsedQuery = {
  text: string;
  source?: string;
  /** Project name or path as typed; resolved to a cwd by the caller. */
  project?: string;
  kind?: string;
  from?: number;
  to?: number;
  /** Tokens that look like filters but cannot be applied, with the reason. */
  ignored: Array<{ token: string; reason: string }>;
};

const KIND_ALIASES: Record<string, string> = {
  text: 'text',
  thinking: 'thinking',
  tool: 'tool_call',
  call: 'tool_call',
  tool_call: 'tool_call',
  result: 'tool_result',
  output: 'tool_result',
  tool_result: 'tool_result',
};

// A token is a quoted phrase, key:"quoted value", or a run of non-spaces.
export const TOKEN = /(?:[\w-]+:)?"[^"]*"|\S+/g;

/** Local midnight for `YYYY-MM-DD`, or null when the date is not valid. */
export function parseDay(value: string): number | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!m) return null;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const date = new Date(y, mo - 1, d);
  // Reject overflow such as 2026-02-31, which Date would roll forward.
  if (date.getFullYear() !== y || date.getMonth() !== mo - 1 || date.getDate() !== d) return null;
  return date.getTime();
}

const unquote = (v: string): string => v.replace(/^"|"$/g, '');

export function parseQuery(input: string): ParsedQuery {
  const out: ParsedQuery = { text: '', ignored: [] };
  const text: string[] = [];
  for (const token of input.match(TOKEN) ?? []) {
    const colon = token.indexOf(':');
    const key = colon > 0 && !token.startsWith('"') ? token.slice(0, colon).toLowerCase() : '';
    const value = key ? unquote(token.slice(colon + 1)) : '';
    if (!key || value === '') {
      text.push(token);
      continue;
    }
    switch (key) {
      case 'tool':
      case 'source':
        out.source = value.toLowerCase();
        break;
      case 'project':
        out.project = value;
        break;
      case 'kind': {
        const kind = KIND_ALIASES[value.toLowerCase()];
        if (kind) out.kind = kind;
        else out.ignored.push({ token, reason: 'unknown kind' });
        break;
      }
      case 'before':
      case 'after': {
        const day = parseDay(value);
        if (day === null) out.ignored.push({ token, reason: 'use YYYY-MM-DD' });
        else if (key === 'before') out.to = day;
        else out.from = day;
        break;
      }
      case 'model':
        out.ignored.push({ token, reason: 'search cannot filter by model yet' });
        break;
      default:
        // Not a filter we know: treat it as text (URLs, "error:", "TODO:" and so on).
        text.push(token);
    }
  }
  out.text = text.join(' ').trim();
  return out;
}

/** Resolve a typed project (name or path) against the known project paths. */
export function resolveProject(typed: string, paths: readonly string[]): string | undefined {
  if (paths.includes(typed)) return typed;
  const lower = typed.toLowerCase();
  const base = (p: string): string => p.replace(/[\\/]+$/, '').split(/[\\/]/).pop()?.toLowerCase() ?? '';
  return paths.find((p) => base(p) === lower) ?? paths.find((p) => base(p).includes(lower));
}
