import { Check, Copy } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { exact } from '../lib/format';
import { highlight, type Token } from '../lib/highlight';
import s from './code.module.css';

export function CopyButton({ text, label = 'Copy' }: { text: string; label?: string }) {
  const [done, setDone] = useState(false);
  useEffect(() => {
    if (!done) return;
    const t = setTimeout(() => setDone(false), 1400);
    return () => clearTimeout(t);
  }, [done]);
  const copy = (): void => {
    navigator.clipboard.writeText(text).then(
      () => setDone(true),
      (err: unknown) => console.warn('vigil: copy failed', err),
    );
  };
  return (
    <button type="button" className={s.copy} onClick={copy} aria-label={done ? 'Copied' : label} title={done ? 'Copied' : label}>
      {done ? <Check size={13} /> : <Copy size={13} />}
    </button>
  );
}

function useTokens(code: string, lang: string): Token[] | null {
  const [state, setState] = useState<{ key: string; tokens: Token[] | null }>({ key: '', tokens: null });
  const key = `${lang}\u0000${code}`;
  useEffect(() => {
    if (!lang) return;
    let live = true;
    highlight(code, lang).then(
      (tokens) => {
        if (live) setState({ key, tokens });
      },
      (err: unknown) => console.warn('vigil: syntax highlighting failed', err),
    );
    return () => {
      live = false;
    };
  }, [code, lang, key]);
  return state.key === key ? state.tokens : null;
}

type Props = {
  code: string;
  lang?: string;
  /** Lines shown before "show all". 0 disables clipping. */
  clipLines?: number;
  label?: string;
  tone?: 'default' | 'error';
  /** Extra note shown in the footer, for example "clipped by the server". */
  note?: string;
};

/** Code or output. Text is rendered as text nodes; highlighting adds spans only. */
export function CodeBlock({ code, lang = '', clipLines = 24, label, tone = 'default', note }: Props) {
  const [expanded, setExpanded] = useState(false);
  const { shown, total, clipped } = useMemo(() => {
    const lines = code.split('\n');
    const over = clipLines > 0 && lines.length > clipLines + 4;
    return {
      shown: over && !expanded ? lines.slice(0, clipLines).join('\n') : code,
      total: lines.length,
      clipped: over,
    };
  }, [code, clipLines, expanded]);
  const tokens = useTokens(shown, lang);

  return (
    <div className={`${s.block} ${tone === 'error' ? s.error : ''}`}>
      {(label || lang) && (
        <div className={s.bar}>
          <span className="truncate">{label ?? lang}</span>
          <CopyButton text={code} />
        </div>
      )}
      <pre className={s.pre} tabIndex={0}>
        <code>{tokens ? tokens.map((t, i) => (t.cls ? <span key={i} className={t.cls}>{t.text}</span> : t.text)) : shown}</code>
      </pre>
      {!label && !lang && (
        <div className={s.floatCopy}>
          <CopyButton text={code} />
        </div>
      )}
      {(clipped || note) && (
        <div className={s.foot}>
          {clipped && (
            <button type="button" className={s.more} onClick={() => setExpanded((v) => !v)} aria-expanded={expanded}>
              {expanded ? 'Show less' : `Show all ${exact(total)} lines`}
            </button>
          )}
          {note && <span className={s.note}>{note}</span>}
        </div>
      )}
    </div>
  );
}
