import {
  Bot,
  Check,
  ChevronRight,
  CircleDashed,
  FilePen,
  FilePlus2,
  FileText,
  Globe,
  ListChecks,
  Search,
  SquareTerminal,
  Wrench,
  X,
  type LucideIcon,
} from 'lucide-react';
import { memo, useMemo } from 'react';
import { diffLines, diffStats } from '../lib/diff';
import { bytes, duration, shortPath } from '../lib/format';
import { displayToolName, languageForPath, summarizeToolCall, type ToolCategory, type ToolSummary } from '../lib/toolSummary';
import { CodeBlock } from '../ui/CodeBlock';
import { DiffView } from '../ui/DiffView';
import s from './detail.module.css';
import type { OrphanResultItem, ToolItem } from './model';

const ICONS: Record<ToolCategory, LucideIcon> = {
  shell: SquareTerminal,
  read: FileText,
  edit: FilePen,
  write: FilePlus2,
  search: Search,
  web: Globe,
  agent: Bot,
  todo: ListChecks,
  other: Wrench,
};

function PathText({ path }: { path: string }) {
  const short = shortPath(path);
  const cut = short.lastIndexOf('/');
  return (
    <span className={s.toolTarget} title={path}>
      {cut >= 0 && <span className={s.pathDir}>{short.slice(0, cut + 1)}</span>}
      <span className={s.pathBase}>{short.slice(cut + 1)}</span>
    </span>
  );
}

function prettyJson(raw: string | undefined): string {
  if (!raw) return '';
  try {
    return JSON.stringify(JSON.parse(raw) as unknown, null, 2);
  } catch {
    // Clipped or non-JSON input is shown exactly as it arrived.
    return raw;
  }
}

function clipNote(part: { clipped?: boolean; bytes: number; text: string }): string | undefined {
  return part.clipped ? `Clipped by Vigil: ${bytes(part.text.length)} of ${bytes(part.bytes)}. The raw record has all of it.` : undefined;
}

function ToolInput({ item, sum }: { item: ToolItem; sum: ToolSummary }) {
  if (sum.edits.length > 0) {
    return (
      <>
        {sum.edits.map((e, i) => (
          <DiffView key={i} before={e.before} after={e.after} path={e.path} />
        ))}
      </>
    );
  }
  const command = sum.input && typeof sum.input.command === 'string' ? sum.input.command : null;
  if (command !== null) return <CodeBlock code={command} lang="bash" label="Command" clipLines={16} />;
  // Some tools (Codex exec) pass a plain script instead of JSON.
  if (!sum.input && sum.category === 'shell') return <CodeBlock code={item.call.tool_input ?? ''} lang="bash" label="Command" clipLines={16} />;
  return <CodeBlock code={prettyJson(item.call.tool_input)} lang="json" label="Input" clipLines={16} />;
}

type Props = { item: ToolItem; open: boolean; onToggle: () => void; pending: boolean };

export const ToolCallRow = memo(function ToolCallRow({ item, open, onToggle, pending }: Props) {
  const name = item.call.tool_name || 'tool';
  const shown = displayToolName(name);
  const sum = useMemo(() => summarizeToolCall(name, item.call.tool_input), [name, item.call.tool_input]);
  const stats = useMemo(() => {
    if (sum.edits.length === 0) return null;
    return sum.edits.reduce(
      (acc, e) => {
        const st = diffStats(diffLines(e.before, e.after));
        return { added: acc.added + st.added, removed: acc.removed + st.removed };
      },
      { added: 0, removed: 0 },
    );
  }, [sum.edits]);
  const Icon = ICONS[sum.category];
  const status = item.error ? 'error' : item.result ? 'ok' : pending ? 'pending' : 'none';
  const outputLang = sum.category === 'read' && sum.isPath ? languageForPath(sum.summary) : '';

  return (
    <div className={s.tool} data-open={open} data-error={item.error}>
      <button type="button" className={s.toolHead} onClick={onToggle} aria-expanded={open}>
        <ChevronRight className={s.chev} size={14} aria-hidden />
        <span className={s.toolIcon} data-cat={sum.category}>
          <Icon size={14} aria-hidden />
        </span>
        <span className={s.toolName} title={name}>
          {shown.name}
        </span>
        {shown.server && <span className={s.toolServer}>{shown.server}</span>}
        {sum.isPath ? <PathText path={sum.summary} /> : <span className={s.toolTarget}>{sum.summary}</span>}
        <span className={s.toolMeta}>
          {stats && (
            <span className={s.toolDiff}>
              <span className={s.plus}>+{stats.added}</span> <span className={s.minus}>−{stats.removed}</span>
            </span>
          )}
          {item.durationMs !== null && item.durationMs >= 1000 && <span className="num">{duration(item.durationMs)}</span>}
          {status === 'error' && (
            <span className={s.statusErr}>
              <X size={13} aria-hidden /> failed
            </span>
          )}
          {status === 'ok' && <Check size={14} className={s.statusOk} aria-label="succeeded" />}
          {status === 'pending' && <CircleDashed size={14} className={s.statusPending} aria-label="running" />}
          {status === 'none' && <span className={s.statusNone}>no result</span>}
        </span>
      </button>
      {open && (
        <div className={s.toolBody}>
          <ToolInput item={item} sum={sum} />
          {item.result ? (
            <CodeBlock
              code={item.result.text === '' ? '(no output)' : item.result.text}
              lang={outputLang}
              label={item.error ? 'Error output' : 'Output'}
              tone={item.error ? 'error' : 'default'}
              note={clipNote(item.result)}
            />
          ) : (
            <p className={s.toolEmpty}>{pending ? 'Waiting for the result…' : 'No result was recorded for this call.'}</p>
          )}
        </div>
      )}
    </div>
  );
});

type OrphanProps = { item: OrphanResultItem; open: boolean; onToggle: () => void };

/** A tool result with no matching call in this session. */
export const OrphanResultRow = memo(function OrphanResultRow({ item, open, onToggle }: OrphanProps) {
  return (
    <div className={s.tool} data-open={open} data-error={item.error}>
      <button type="button" className={s.toolHead} onClick={onToggle} aria-expanded={open}>
        <ChevronRight className={s.chev} size={14} aria-hidden />
        <span className={s.toolIcon} data-cat="other">
          <Wrench size={14} aria-hidden />
        </span>
        <span className={s.toolName}>{item.part.tool_name || 'Tool result'}</span>
        <span className={s.toolTarget}>{item.part.text.slice(0, 160).replace(/\s+/g, ' ')}</span>
        <span className={s.toolMeta}>
          {item.error ? (
            <span className={s.statusErr}>
              <X size={13} aria-hidden /> failed
            </span>
          ) : (
            <span className={s.statusNone}>result only</span>
          )}
        </span>
      </button>
      {open && (
        <div className={s.toolBody}>
          <CodeBlock code={item.part.text} label="Output" tone={item.error ? 'error' : 'default'} note={clipNote(item.part)} />
        </div>
      )}
    </div>
  );
});
