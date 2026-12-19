import { useEffect, useRef, type KeyboardEvent, type PointerEvent } from 'react';
import s from './detail.module.css';
import { isError, type TimelineItem } from './model';

type Props = {
  items: TimelineItem[];
  /** First and last visible row. */
  range: { start: number; end: number };
  onJump: (index: number) => void;
  theme: string;
};

const WIDTH = 22;

function cssVar(name: string): string {
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim() || '#888';
}

function draw(canvas: HTMLCanvasElement, items: TimelineItem[]): void {
  const height = canvas.clientHeight;
  if (height === 0) return;
  const dpr = window.devicePixelRatio || 1;
  canvas.width = WIDTH * dpr;
  canvas.height = height * dpr;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  ctx.scale(dpr, dpr);
  ctx.clearRect(0, 0, WIDTH, height);
  if (items.length === 0) return;

  const colors = { user: cssVar('--accent'), err: cssVar('--err'), tool: cssVar('--text-3'), text: cssVar('--text-2'), sub: cssVar('--series-2') };
  const step = height / items.length;
  const h = Math.max(1.5, Math.min(4, step));
  // Two passes so prompts and errors are never hidden under tool ticks.
  ctx.globalAlpha = 0.5;
  items.forEach((it, i) => {
    if (it.type === 'user' || it.type === 'subagent' || it.type === 'run' || isError(it)) return;
    ctx.fillStyle = it.type === 'tool' ? colors.tool : colors.text;
    const w = it.type === 'tool' ? 6 : 10;
    ctx.fillRect(WIDTH - 4 - w, i * step, w, h);
  });
  ctx.globalAlpha = 1;
  items.forEach((it, i) => {
    if (it.type === 'user') {
      ctx.fillStyle = colors.user;
      ctx.fillRect(4, i * step, WIDTH - 8, Math.max(2, h));
    } else if (it.type === 'subagent') {
      ctx.fillStyle = colors.sub;
      ctx.fillRect(4, i * step, 7, Math.max(2, h));
    } else if (isError(it)) {
      ctx.fillStyle = colors.err;
      ctx.fillRect(WIDTH - 12, i * step, 8, Math.max(2, h));
    }
  });
}

/** Narrow overview strip: prompt boundaries, tool density, subagents and errors. Click or drag to jump. */
export function Minimap({ items, range, onJump, theme }: Props) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const dragging = useRef(false);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    draw(canvas, items);
    const ro = new ResizeObserver(() => draw(canvas, items));
    ro.observe(canvas);
    return () => ro.disconnect();
  }, [items, theme]);

  const jumpTo = (e: PointerEvent<HTMLDivElement>): void => {
    const rect = e.currentTarget.getBoundingClientRect();
    const ratio = Math.min(1, Math.max(0, (e.clientY - rect.top) / rect.height));
    onJump(Math.min(items.length - 1, Math.floor(ratio * items.length)));
  };

  const onKey = (e: KeyboardEvent): void => {
    const page = Math.max(1, range.end - range.start);
    const target =
      e.key === 'ArrowDown' ? range.start + 1
      : e.key === 'ArrowUp' ? range.start - 1
      : e.key === 'PageDown' ? range.start + page
      : e.key === 'PageUp' ? range.start - page
      : e.key === 'Home' ? 0
      : e.key === 'End' ? items.length - 1
      : null;
    if (target === null) return;
    e.preventDefault();
    onJump(Math.min(items.length - 1, Math.max(0, target)));
  };

  const count = Math.max(1, items.length);
  const top = (range.start / count) * 100;
  const size = Math.max(1.5, ((range.end - range.start + 1) / count) * 100);

  return (
    <div
      className={s.minimap}
      role="scrollbar"
      aria-label="Session overview. Prompts, tool calls, subagents and errors."
      aria-controls="timeline"
      aria-orientation="vertical"
      aria-valuemin={0}
      aria-valuemax={count - 1}
      aria-valuenow={range.start}
      tabIndex={0}
      onKeyDown={onKey}
      onPointerDown={(e) => {
        dragging.current = true;
        e.currentTarget.setPointerCapture?.(e.pointerId);
        jumpTo(e);
      }}
      onPointerMove={(e) => dragging.current && jumpTo(e)}
      onPointerUp={() => {
        dragging.current = false;
      }}
      onPointerCancel={() => {
        dragging.current = false;
      }}
    >
      <canvas ref={canvasRef} className={s.minimapCanvas} aria-hidden />
      <div className={s.minimapView} style={{ top: `${top}%`, height: `${Math.min(100 - top, size)}%` }} aria-hidden />
    </div>
  );
}
