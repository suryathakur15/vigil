/**
 * Scroll smoothness. Frame intervals are measured with requestAnimationFrame
 * while the list is scrolled programmatically for about three seconds.
 * Headless numbers are noisy, so the only hard floor is 30 fps median;
 * the real output is the JSON report under e2e/results/.
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Page } from '@playwright/test';
import { expect, scrollerOf, sessionPath, test } from './fixtures';

const RESULTS = join(dirname(fileURLToPath(import.meta.url)), 'results', 'scroll-perf.json');
const DURATION_MS = 3000;
const MIN_MEDIAN_FPS = 30;

type Stats = { frames: number; durationMs: number; medianMs: number; p95Ms: number; maxMs: number; fps: number; medianFps: number; scrolledPx: number };

/** Scroll the marked element down and back up at ~2400 px/s, recording every frame interval. */
async function measure(page: Page): Promise<Stats> {
  const raw = await page.evaluate(
    (duration) =>
      new Promise<{ intervals: number[]; scrolled: number }>((done) => {
        const el = document.querySelector<HTMLElement>('[data-e2e-scroller]');
        if (!el) throw new Error('no scroller marked');
        el.scrollTop = 0;
        const intervals: number[] = [];
        let dir = 1;
        let scrolled = 0;
        let start = 0;
        let last = 0;
        const frame = (now: number): void => {
          if (start === 0) {
            start = now;
          } else {
            const dt = now - last;
            intervals.push(dt);
            const max = el.scrollHeight - el.clientHeight;
            const step = Math.min(200, dt * 2.4);
            let next = el.scrollTop + dir * step;
            if (next >= max) {
              next = max;
              dir = -1;
            } else if (next <= 0) {
              next = 0;
              dir = 1;
            }
            scrolled += Math.abs(next - el.scrollTop);
            el.scrollTop = next;
          }
          last = now;
          if (now - start < duration) requestAnimationFrame(frame);
          else done({ intervals, scrolled });
        };
        requestAnimationFrame(frame);
      }),
    DURATION_MS,
  );
  const sorted = [...raw.intervals].sort((a, b) => a - b);
  const at = (q: number): number => sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))] ?? 0;
  const total = raw.intervals.reduce((a, b) => a + b, 0);
  const round = (v: number): number => Math.round(v * 100) / 100;
  return {
    frames: raw.intervals.length,
    durationMs: round(total),
    medianMs: round(at(0.5)),
    p95Ms: round(at(0.95)),
    maxMs: round(sorted[sorted.length - 1] ?? 0),
    fps: round((raw.intervals.length / total) * 1000),
    medianFps: round(1000 / at(0.5)),
    scrolledPx: Math.round(raw.scrolled),
  };
}

function record(name: string, stats: Stats, extra: Record<string, unknown>): void {
  mkdirSync(dirname(RESULTS), { recursive: true });
  let all: Record<string, unknown> = {};
  try {
    all = JSON.parse(readFileSync(RESULTS, 'utf8')) as Record<string, unknown>;
  } catch (err) {
    // First measurement of a run on a clean checkout: there is no file yet.
    if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw err;
  }
  const next = { ...all, [name]: { ...stats, ...extra, measuredAt: new Date().toISOString() } };
  writeFileSync(RESULTS, `${JSON.stringify(next, null, 2)}\n`);
  process.stdout.write(`\n[scroll-perf] ${name}: ${JSON.stringify({ ...stats, ...extra })}\n`);
}

test.describe('Scroll performance', () => {
  test('User scrolls the sessions list smoothly', async ({ page, api, browser }) => {
    const total = (await api.sessions()).length;
    await page.goto('/sessions');
    await expect(page.getByRole('table', { name: 'Sessions' }).getByRole('row').nth(3)).toBeVisible();
    await scrollerOf(page, '[role="table"][aria-label="Sessions"] [role="rowgroup"]');
    const stats = await measure(page);
    record('sessionsList', stats, { sessions: total, browser: `${browser.browserType().name()} ${browser.version()}` });
    test.info().annotations.push({ type: 'scrollPerf', description: JSON.stringify(stats) });
    expect(stats.scrolledPx).toBeGreaterThan(2000);
    expect(stats.frames).toBeGreaterThan(30);
    expect(stats.medianFps).toBeGreaterThanOrEqual(MIN_MEDIAN_FPS);
  });

  test('User scrolls the longest session timeline smoothly', async ({ page, api, browser }) => {
    const session = await api.longestSession();
    await page.goto(sessionPath(session.id));
    const feed = page.getByRole('feed', { name: 'Session timeline' });
    await expect(feed.getByRole('article').first()).toBeVisible();
    await scrollerOf(page, '[role="feed"]');
    // Wait until every page of messages has arrived: the scroll height stops growing.
    const height = (): Promise<number> => page.evaluate(() => document.querySelector('[data-e2e-scroller]')?.scrollHeight ?? 0);
    await expect
      .poll(async () => {
        const before = await height();
        await page.waitForTimeout(700);
        return (await height()) === before;
      }, { timeout: 30_000 })
      .toBe(true);
    // The session opened on its latest message; measure a scroll down from the first one.
    await page.keyboard.press('Home');
    await expect.poll(() => page.evaluate(() => document.querySelector('[data-e2e-scroller]')?.scrollTop ?? -1)).toBeLessThan(40);

    const stats = await measure(page);
    record('longestSessionTimeline', stats, {
      messages: session.message_count,
      scrollHeightPx: await height(),
      browser: `${browser.browserType().name()} ${browser.version()}`,
    });
    test.info().annotations.push({ type: 'scrollPerf', description: JSON.stringify(stats) });
    expect(stats.scrolledPx).toBeGreaterThan(2000);
    expect(stats.frames).toBeGreaterThan(30);
    expect(stats.medianFps).toBeGreaterThanOrEqual(MIN_MEDIAN_FPS);
  });
});
