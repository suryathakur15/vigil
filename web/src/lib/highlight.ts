/**
 * Lazy syntax highlighting. lowlight (highlight.js grammars) returns a syntax
 * tree, which we flatten to `{ text, cls }` tokens and render as React nodes.
 * No HTML string is ever produced, so untrusted code cannot inject markup.
 */
export type Token = { text: string; cls: string };

type HastNode = { type: string; value?: string; children?: HastNode[]; properties?: { className?: unknown } };

type Highlighter = {
  registered: (lang: string) => boolean;
  highlight: (lang: string, code: string) => HastNode;
};

const ALIASES: Record<string, string> = {
  ts: 'typescript',
  tsx: 'typescript',
  js: 'javascript',
  jsx: 'javascript',
  sh: 'bash',
  shell: 'bash',
  zsh: 'bash',
  console: 'bash',
  yml: 'yaml',
  html: 'xml',
  golang: 'go',
  py: 'python',
  rs: 'rust',
  md: 'markdown',
  patch: 'diff',
};

/** Highlighting very large blocks blocks the main thread; show them plain. */
export const MAX_HIGHLIGHT_CHARS = 60_000;

let loader: Promise<Highlighter> | null = null;

async function load(): Promise<Highlighter> {
  const [{ createLowlight }, ...grammars] = await Promise.all([
    import('./lowlightCore'),
    import('highlight.js/lib/languages/typescript'),
    import('highlight.js/lib/languages/javascript'),
    import('highlight.js/lib/languages/json'),
    import('highlight.js/lib/languages/bash'),
    import('highlight.js/lib/languages/go'),
    import('highlight.js/lib/languages/python'),
    import('highlight.js/lib/languages/rust'),
    import('highlight.js/lib/languages/css'),
    import('highlight.js/lib/languages/xml'),
    import('highlight.js/lib/languages/yaml'),
    import('highlight.js/lib/languages/markdown'),
    import('highlight.js/lib/languages/sql'),
    import('highlight.js/lib/languages/diff'),
  ]);
  const names = [
    'typescript',
    'javascript',
    'json',
    'bash',
    'go',
    'python',
    'rust',
    'css',
    'xml',
    'yaml',
    'markdown',
    'sql',
    'diff',
  ];
  const low = createLowlight();
  grammars.forEach((g, i) => {
    const name = names[i];
    if (name) low.register(name, g.default);
  });
  return {
    registered: (lang) => low.registered(lang),
    highlight: (lang, code) => low.highlight(lang, code) as HastNode,
  };
}

function classOf(node: HastNode): string {
  const c = node.properties?.className;
  return Array.isArray(c) ? c.filter((x): x is string => typeof x === 'string').join(' ') : '';
}

function flatten(node: HastNode, cls: string, out: Token[]): void {
  if (node.type === 'text') {
    if (node.value) out.push({ text: node.value, cls });
    return;
  }
  const own = node.type === 'element' ? classOf(node) || cls : cls;
  for (const child of node.children ?? []) flatten(child, own, out);
}

export function normalizeLanguage(lang: string): string {
  const l = lang.trim().toLowerCase();
  return ALIASES[l] ?? l;
}

/** Returns tokens, or null when the language is unknown or the code is too large. */
export async function highlight(code: string, lang: string): Promise<Token[] | null> {
  const name = normalizeLanguage(lang);
  if (!name || code.length > MAX_HIGHLIGHT_CHARS) return null;
  loader ??= load();
  const hl = await loader;
  if (!hl.registered(name)) return null;
  const out: Token[] = [];
  flatten(hl.highlight(name, code), '', out);
  return out;
}
