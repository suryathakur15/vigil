/**
 * Search snippets mark matches with \u0001 … \u0002. The snippet is untrusted
 * text, so it is split into plain segments and rendered as React nodes; it is
 * never interpreted as HTML.
 */
export type SnippetSegment = { text: string; match: boolean };

const OPEN = '\u0001';
const CLOSE = '\u0002';

export function splitSnippet(snippet: string): SnippetSegment[] {
  const out: SnippetSegment[] = [];
  let buf = '';
  let inMatch = false;
  const flush = (): void => {
    if (buf !== '') out.push({ text: buf, match: inMatch });
    buf = '';
  };
  for (const ch of snippet) {
    if (ch === OPEN) {
      // A nested open marker is ignored: we are already inside a match.
      if (!inMatch) {
        flush();
        inMatch = true;
      }
    } else if (ch === CLOSE) {
      if (inMatch) {
        flush();
        inMatch = false;
      }
    } else {
      buf += ch;
    }
  }
  // An unterminated match still renders its text, highlighted.
  flush();
  return out;
}

/** Snippet with markers removed, for titles and aria labels. */
export function plainSnippet(snippet: string): string {
  return snippet.replaceAll(OPEN, '').replaceAll(CLOSE, '');
}
