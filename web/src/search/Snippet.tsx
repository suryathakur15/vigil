import { useMemo } from 'react';
import { splitSnippet } from '../lib/snippet';

/**
 * Renders a search snippet. The snippet is untrusted text: it is split on the
 * match markers and every piece becomes a text node, with matches in <mark>.
 */
export function Snippet({ text, className }: { text: string; className?: string }) {
  const segments = useMemo(() => splitSnippet(text), [text]);
  return (
    <span className={className}>
      {segments.map((seg, i) => (seg.match ? <mark key={i}>{seg.text}</mark> : <span key={i}>{seg.text}</span>))}
    </span>
  );
}
