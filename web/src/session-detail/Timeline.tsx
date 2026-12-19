import { useVirtualizer } from '@tanstack/react-virtual';
import { useCallback, useEffect, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState, type Ref } from 'react';
import { useKeys } from '../lib/hotkeys';
import s from './detail.module.css';
import { Minimap } from './Minimap';
import { estimateHeight, findFrom, indexOfSeq, isError, type TimelineItem } from './model';
import { TimelineRow, type RowActions } from './TimelineRow';

export type TimelineHandle = { scrollToEnd: () => void; isAtEnd: () => boolean };

type Props = {
  items: TimelineItem[];
  /** Message seq from `?m=`; scrolled to once it has loaded. */
  targetSeq: number | null;
  /** True once every page of history has loaded. */
  complete: boolean;
  /** Rows from this index on arrived live and slide in. */
  freshFrom: number;
  live: boolean;
  theme: string;
  onRaw: (item: TimelineItem) => void;
  onCopyLink: (item: TimelineItem) => void;
  /** Called when the reader moves away from the top or back to it; the page uses it to shrink the header. */
  onScrolled?: (scrolled: boolean) => void;
  ref?: Ref<TimelineHandle>;
};

// Hysteresis: the header shrinks after this many pixels and grows again only near the very top, so it never flickers.
const SCROLLED_AT = 64;
const TOP_AT = 8;

const END_SLACK = 120;

export function Timeline({ items, targetSeq, complete, freshFrom, live, theme, onRaw, onCopyLink, onScrolled, ref }: Props) {
  const scrollRef = useRef<HTMLDivElement>(null);
  // True while the reader is at the bottom. Then anything that makes the timeline taller (new messages, the live run
  // line, rows growing once measured) keeps the view at the bottom, like a chat.
  const atEnd = useRef(targetSeq === null);
  const onScrolledRef = useRef(onScrolled);
  useEffect(() => {
    onScrolledRef.current = onScrolled;
  });
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    let scrolled = false;
    let frame = 0;
    const check = (): void => {
      frame = 0;
      atEnd.current = el.scrollHeight - el.scrollTop - el.clientHeight < END_SLACK;
      const next = scrolled ? el.scrollTop > TOP_AT : el.scrollTop > SCROLLED_AT;
      if (next !== scrolled) {
        scrolled = next;
        onScrolledRef.current?.(next);
      }
    };
    const onScroll = (): void => {
      if (!frame) frame = requestAnimationFrame(check);
    };
    el.addEventListener('scroll', onScroll, { passive: true });
    check();
    return () => {
      el.removeEventListener('scroll', onScroll);
      if (frame) cancelAnimationFrame(frame);
    };
  }, []);
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(() => new Set());
  const [active, setActive] = useState(-1);
  const [highlight, setHighlight] = useState<string | null>(null);
  const jumped = useRef(false);
  // A session opens on its latest messages, like a chat. Until the reader
  // scrolls, clicks anywhere (the minimap too) or presses a key, each page of
  // history that loads keeps the view pinned to the end. A deep link (`?m=`)
  // opens on its message instead.
  const followEnd = useRef(targetSeq === null);
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const stop = (): void => {
      followEnd.current = false;
    };
    const opts = { passive: true } as const;
    el.addEventListener('wheel', stop, opts);
    el.addEventListener('touchmove', stop, opts);
    window.addEventListener('pointerdown', stop, opts);
    window.addEventListener('keydown', stop);
    return () => {
      el.removeEventListener('wheel', stop);
      el.removeEventListener('touchmove', stop);
      window.removeEventListener('pointerdown', stop);
      window.removeEventListener('keydown', stop);
    };
  }, []);

  const virt = useVirtualizer({
    count: items.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: (i) => {
      const it = items[i];
      return it ? estimateHeight(it) : 48;
    },
    getItemKey: (i) => items[i]?.key ?? i,
    overscan: 6,
    paddingStart: 20,
    paddingEnd: 96,
  });

  // Pin to the end while history loads, then once more after the rows have
  // been measured (heights start as estimates). `complete` ends the pinning:
  // after that, live messages follow the reader only if they are at the end.
  const last = items.length - 1;
  useEffect(() => {
    if (!followEnd.current || last < 0) return;
    virt.scrollToIndex(last, { align: 'end' });
    const settle = setTimeout(() => {
      if (followEnd.current) virt.scrollToIndex(last, { align: 'end' });
    }, 150);
    const done = setTimeout(() => {
      if (followEnd.current) virt.scrollToIndex(last, { align: 'end' });
      if (complete) followEnd.current = false;
    }, 600);
    return () => {
      clearTimeout(settle);
      clearTimeout(done);
    };
  }, [last, complete, virt]);

  const total = virt.getTotalSize();
  useLayoutEffect(() => {
    const el = scrollRef.current;
    if (!el || followEnd.current || !atEnd.current) return;
    el.scrollTop = el.scrollHeight;
  }, [total, items.length]);

  const goTo = useCallback(
    (index: number, align: 'start' | 'center' | 'auto' = 'auto') => {
      if (index < 0 || index >= items.length) return;
      setActive(index);
      virt.scrollToIndex(index, { align });
    },
    [items.length, virt],
  );

  useImperativeHandle(ref, () => ({
    scrollToEnd: () => {
      atEnd.current = true;
      virt.scrollToIndex(items.length - 1, { align: 'end' });
      // Then to the true bottom, past the end padding, once the last rows are measured.
      requestAnimationFrame(() => {
        const el = scrollRef.current;
        if (el) el.scrollTop = el.scrollHeight;
      });
    },
    isAtEnd: () => {
      const el = scrollRef.current;
      return !el || el.scrollHeight - el.scrollTop - el.clientHeight < END_SLACK;
    },
  }));

  // Deep link: jump once the target message has been loaded.
  useEffect(() => {
    if (targetSeq === null || jumped.current) return;
    const index = indexOfSeq(items, targetSeq);
    const it = items[index];
    if (!it || it.seq < targetSeq) return;
    jumped.current = true;
    setActive(index);
    setHighlight(it.key);
    virt.scrollToIndex(index, { align: 'start' });
    // Row heights are estimates until measured; settle once more after layout.
    const t = setTimeout(() => virt.scrollToIndex(index, { align: 'start' }), 120);
    return () => clearTimeout(t);
  }, [items, targetSeq, virt]);

  const toggle = useCallback((key: string) => {
    setExpanded((cur) => {
      const next = new Set(cur);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  }, []);

  const actions = useMemo<RowActions>(() => ({ onToggle: toggle, onRaw, onCopyLink, onSelect: setActive }), [toggle, onRaw, onCopyLink]);

  const current = items[active];
  useKeys(
    {
      j: () => goTo(Math.min(items.length - 1, active + 1)),
      k: () => goTo(Math.max(0, active - 1)),
      ArrowDown: () => goTo(Math.min(items.length - 1, active + 1)),
      ArrowUp: () => goTo(Math.max(0, active - 1)),
      n: () => goTo(findFrom(items, active, 1, (i) => i.type === 'user'), 'start'),
      p: () => goTo(findFrom(items, active, -1, (i) => i.type === 'user'), 'start'),
      e: () => goTo(findFrom(items, active, 1, isError), 'center'),
      G: () => goTo(items.length - 1, 'start'),
      End: () => goTo(items.length - 1, 'start'),
      Home: () => goTo(0, 'start'),
      Enter: () => current && toggle(current.key),
      i: () => current && onRaw(current),
    },
    items.length > 0,
  );

  const rows = virt.getVirtualItems();
  const range = { start: rows[0]?.index ?? 0, end: rows[rows.length - 1]?.index ?? 0 };

  return (
    <div className={s.timelineWrap}>
      <div ref={scrollRef} className={s.timelineScroll} id="timeline" role="feed" aria-label="Session timeline" aria-busy={false} tabIndex={-1}>
        <div className={s.timelineInner} style={{ height: virt.getTotalSize() }}>
          {rows.map((v) => {
            const item = items[v.index];
            if (!item) return null;
            return (
              <div
                key={v.key}
                ref={virt.measureElement}
                data-index={v.index}
                className={s.virtualRow}
                style={{ transform: `translateY(${v.start}px)` }}
                role="article"
                aria-posinset={v.index + 1}
                aria-setsize={items.length}
              >
                <TimelineRow
                  item={item}
                  index={v.index}
                  open={expanded.has(item.key)}
                  active={v.index === active}
                  highlighted={highlight === item.key}
                  fresh={v.index >= freshFrom}
                  live={live}
                  actions={actions}
                />
              </div>
            );
          })}
        </div>
      </div>
      <Minimap items={items} range={range} onJump={(i) => goTo(i, 'start')} theme={theme} />
    </div>
  );
}
