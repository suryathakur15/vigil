import { Braces, Brain, ChevronRight, Cog, ImageOff, Link2, User } from 'lucide-react';
import { memo } from 'react';
import { bytes, clock, compact, modelLabel } from '../lib/format';
import { Markdown } from '../ui/Markdown';
import s from './detail.module.css';
import type { TimelineItem } from './model';
import { SubagentCard } from './SubagentCard';
import { RunRow } from './RunRow';
import { OrphanResultRow, ToolCallRow } from './ToolCallRow';
import { UsageLine } from './UsageLine';

/** Prompts longer than this render as plain text until expanded: pasted logs are common. */
const LONG_PROMPT = 4000;

export type RowActions = {
  onToggle: (key: string) => void;
  onRaw: (item: TimelineItem) => void;
  onCopyLink: (item: TimelineItem) => void;
  onSelect: (index: number) => void;
};

type Props = {
  item: TimelineItem;
  index: number;
  open: boolean;
  active: boolean;
  highlighted: boolean;
  fresh: boolean;
  /** The session is live, so a call without a result may still be running. */
  live: boolean;
  actions: RowActions;
  /** How many subagent cards this row is nested inside; 0 in the main timeline. */
  depth?: number;
};

function Body({ item, open, live, actions, depth = 0 }: Pick<Props, 'item' | 'open' | 'live' | 'actions' | 'depth'>) {
  const toggle = (): void => actions.onToggle(item.key);
  switch (item.type) {
    case 'user': {
      const long = item.text.length > LONG_PROMPT;
      return (
        <div className={s.user} data-pending={item.pending || undefined}>
          <div className={s.userHead}>
            <span className={s.avatar}>
              <User size={13} aria-hidden />
            </span>
            <span className={s.who}>You</span>
            <span className={s.turnNo}>{item.pending ? 'Sending…' : `Turn ${item.turn}`}</span>
            <time className={s.time} dateTime={new Date(item.ts).toISOString()}>
              {clock(item.ts)}
            </time>
          </div>
          <div className={s.userText}>{long && !open ? `${item.text.slice(0, LONG_PROMPT)}…` : item.text}</div>
          {long && (
            <button type="button" className={s.inlineMore} onClick={toggle} aria-expanded={open}>
              {open ? 'Show less' : `Show all ${compact(item.text.length)} characters`}
            </button>
          )}
        </div>
      );
    }
    case 'text':
      // System text (prompts, reminders, hook output) is long and rarely the point: collapsed by default.
      if (item.role === 'system') {
        return (
          <div className={s.thinking} data-open={open}>
            <button type="button" className={s.thinkHead} onClick={toggle} aria-expanded={open}>
              <ChevronRight className={s.chev} size={14} aria-hidden />
              <Cog size={14} aria-hidden />
              <span>System</span>
              <span className={s.thinkMeta}>{open ? '' : item.text.replace(/\s+/g, ' ').slice(0, 140)}</span>
              <span className={`${s.thinkSize} num`}>{compact(item.text.length)} chars</span>
            </button>
            {open && <div className={s.thinkBody}>{item.text}</div>}
          </div>
        );
      }
      return (
        <div className={s.assistant} data-role={item.role}>
          {item.role !== 'assistant' && <div className={s.roleTag}>{item.role}</div>}
          <Markdown text={item.text} />
          {item.part.clipped && <p className={s.clipNote}>Clipped by Vigil at {bytes(item.text.length)}. Open the raw record for the full text.</p>}
        </div>
      );
    case 'thinking':
      return (
        <div className={s.thinking} data-open={open}>
          <button type="button" className={s.thinkHead} onClick={toggle} aria-expanded={open}>
            <ChevronRight className={s.chev} size={14} aria-hidden />
            <Brain size={14} aria-hidden />
            <span>Thinking</span>
            <span className={s.thinkMeta}>{open ? '' : item.text.replace(/\s+/g, ' ').slice(0, 140)}</span>
            <span className={`${s.thinkSize} num`}>{compact(item.text.length)} chars</span>
          </button>
          {open && <div className={s.thinkBody}>{item.text}</div>}
        </div>
      );
    case 'tool':
      return <ToolCallRow item={item} open={open} onToggle={toggle} pending={live} />;
    case 'result':
      return <OrphanResultRow item={item} open={open} onToggle={toggle} />;
    case 'subagent':
      return <SubagentCard item={item} open={open} onToggle={toggle} onRaw={actions.onRaw} depth={depth} />;
    case 'run':
      return <RunRow run={item.run} />;
    case 'image':
      return (
        <div className={s.image}>
          <ImageOff size={14} aria-hidden /> Image attachment ({bytes(item.part.bytes)}). Open the raw record to see its source.
        </div>
      );
  }
}

export const TimelineRow = memo(function TimelineRow({ item, index, open, active, highlighted, fresh, live, actions, depth = 0 }: Props) {
  return (
    <div
      className={s.row}
      data-type={item.type}
      data-active={active}
      data-highlight={highlighted}
      data-fresh={fresh}
      onClick={() => actions.onSelect(index)}
    >
      <Body item={item} open={open} live={live} actions={actions} depth={depth} />
      {item.usage && (
        <div className={s.usageRow}>
          <UsageLine usage={item.usage} />
        </div>
      )}
      {/* A subagent card carries its own link; a run line and a prompt still on its way have no record yet. */}
      {hasRecord(item) && <RowTools item={item} actions={actions} />}
    </div>
  );
});

function RowTools({ item, actions }: Pick<Props, 'item' | 'actions'>) {
  return (
    <div className={s.rowActions}>
      <span className={`${s.rowTime} num`}>
        #{item.seq} · {modelLabelFor(item)}
        {clock(item.ts)}
      </span>
      <button type="button" className={s.rowAction} onClick={() => actions.onCopyLink(item)} aria-label="Copy a link to this message" title="Copy link">
        <Link2 size={13} />
      </button>
      <button type="button" className={s.rowAction} onClick={() => actions.onRaw(item)} aria-label="Show the raw record" title="Raw record (i)">
        <Braces size={13} />
      </button>
    </div>
  );
}

function hasRecord(item: TimelineItem): boolean {
  return item.type !== 'subagent' && item.type !== 'run' && !(item.type === 'user' && item.pending);
}

function modelLabelFor(item: TimelineItem): string {
  return item.type === 'text' && item.model ? `${modelLabel(item.model)} · ` : '';
}
