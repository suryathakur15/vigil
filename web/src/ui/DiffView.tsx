import { useMemo, useState } from 'react';
import { diffLines, diffStats } from '../lib/diff';
import { shortPath } from '../lib/format';
import s from './code.module.css';

type Props = { before: string; after: string; path?: string; clipLines?: number };

const SIGN = { same: ' ', add: '+', del: '−' } as const;
const NAME = { same: 'unchanged', add: 'added', del: 'removed' } as const;

/** Unified line diff of a file edit. */
export function DiffView({ before, after, path, clipLines = 40 }: Props) {
  const [expanded, setExpanded] = useState(false);
  const lines = useMemo(() => diffLines(before, after), [before, after]);
  const stats = useMemo(() => diffStats(lines), [lines]);
  const over = lines.length > clipLines + 4;
  const shown = over && !expanded ? lines.slice(0, clipLines) : lines;

  return (
    <div className={s.block}>
      <div className={s.bar}>
        <span className="truncate mono">{path ? shortPath(path) : 'edit'}</span>
        <span className={s.diffStats}>
          <span className={s.plus}>+{stats.added}</span>
          <span className={s.minus}>−{stats.removed}</span>
        </span>
      </div>
      <div className={s.diff} role="table" aria-label={`Diff${path ? ` of ${path}` : ''}: ${stats.added} added, ${stats.removed} removed`}>
        {shown.map((l, i) => (
          <div key={i} role="row" className={`${s.diffLine} ${s[`d_${l.type}`]}`}>
            <span role="cell" className={s.gutter} aria-hidden>
              {l.oldNo ?? ''}
            </span>
            <span role="cell" className={s.gutter} aria-hidden>
              {l.newNo ?? ''}
            </span>
            <span role="cell" className={s.sign} aria-label={NAME[l.type]}>
              {SIGN[l.type]}
            </span>
            <span role="cell" className={s.diffText}>
              {l.text === '' ? ' ' : l.text}
            </span>
          </div>
        ))}
      </div>
      {over && (
        <div className={s.foot}>
          <button type="button" className={s.more} onClick={() => setExpanded((v) => !v)} aria-expanded={expanded}>
            {expanded ? 'Show less' : `Show all ${lines.length} lines`}
          </button>
        </div>
      )}
    </div>
  );
}
