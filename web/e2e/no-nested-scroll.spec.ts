/**
 * One scroll container per page. Inside `main`, only the page itself (or the
 * single virtualised list that is the page, as in Sessions and Session detail)
 * may scroll vertically: no card, panel, table or list with its own scrollbar.
 */
import type { Page } from '@playwright/test';
import { expect, sessionPath, settled, test, type Api } from './fixtures';

type Screen = { name: string; settle?: boolean; open: (page: Page, api: Api) => Promise<void> };

type Scroller = { el: string; scrollHeight: number; clientHeight: number };

/** Elements inside `main` that can actually be scrolled vertically right now. */
async function verticalScrollers(page: Page): Promise<Scroller[]> {
  return page.evaluate(() => {
    const main = document.querySelector('main');
    if (!main) throw new Error('no main element');
    const out: Array<{ el: string; scrollHeight: number; clientHeight: number }> = [];
    for (const el of main.querySelectorAll<HTMLElement>('*')) {
      const oy = getComputedStyle(el).overflowY;
      if ((oy === 'auto' || oy === 'scroll') && el.scrollHeight > el.clientHeight + 1) {
        out.push({ el: `${el.tagName.toLowerCase()}.${String(el.getAttribute('class') ?? '')}`, scrollHeight: el.scrollHeight, clientHeight: el.clientHeight });
      }
    }
    return out;
  });
}

const allTime = async (page: Page): Promise<void> => {
  await page.getByRole('radiogroup', { name: 'Date range' }).getByRole('radio', { name: 'All time' }).click();
};

const SCREENS: Screen[] = [
  { name: 'Pulse', open: async (page) => { await page.goto('/'); } },
  { name: 'Pulse, 30 days', open: async (page) => { await page.goto('/?period=30'); } },
  { name: 'Sessions', open: async (page) => { await page.goto('/sessions'); await expect(page.getByRole('table', { name: 'Sessions' })).toBeVisible(); } },
  {
    name: 'Session detail',
    open: async (page, api) => {
      await page.goto(sessionPath((await api.longestSession()).id));
      await expect(page.getByRole('feed').getByRole('article').first()).toBeVisible();
    },
  },
  {
    name: 'Session detail with a tool call open and the raw record shown',
    open: async (page, api) => {
      await page.goto(sessionPath((await api.longestSession()).id));
      const feed = page.getByRole('feed');
      await expect(feed.getByRole('article').first()).toBeVisible();
      await page.keyboard.press('Home');
      await feed.getByRole('button', { name: /(succeeded|failed)$/ }).first().click();
      const article = feed.getByRole('article').first();
      await article.hover();
      await article.getByRole('button', { name: 'Show the raw record' }).click();
      await expect(page.getByText('Vault record')).toBeVisible();
    },
  },
  { name: 'Search results', open: async (page) => { await page.goto('/search?q=vault'); await expect(page.getByRole('region', { name: 'Results' }).getByRole('listitem').first()).toBeVisible(); } },
  { name: 'Analytics, overview', open: async (page) => { await page.goto('/analytics'); await allTime(page); } },
  {
    name: 'Analytics, overview with the time series as a table',
    open: async (page) => {
      await page.goto('/analytics');
      await allTime(page);
      await page.getByRole('radiogroup', { name: 'Tokens over time: view' }).getByRole('radio', { name: 'Table' }).click();
      await expect(page.getByRole('table', { name: 'Tokens over time' })).toBeVisible();
    },
  },
  { name: 'Analytics, projects and tools', open: async (page) => { await page.goto('/analytics?tab=breakdown'); await allTime(page); } },
  {
    name: 'Analytics, activity with both tables',
    open: async (page) => {
      await page.goto('/analytics?tab=activity');
      await allTime(page);
      await page.getByRole('radiogroup', { name: 'Activity calendar: view' }).getByRole('radio', { name: 'Table' }).click();
      await page.getByRole('radiogroup', { name: 'When you work: view' }).getByRole('radio', { name: 'Table' }).click();
      const more = page.getByRole('button', { name: /^Show all [\d,]+ rows$/ });
      if ((await more.count()) > 0) await more.first().click();
    },
  },
  { name: 'Projects', open: async (page) => { await page.goto('/projects'); await expect(page.getByRole('table', { name: 'Projects' })).toBeVisible(); } },
  { name: 'Facts', open: async (page) => { await page.goto('/facts'); await expect(page.getByRole('article').first()).toBeVisible(); } },
  { name: 'Vault, integrity', open: async (page) => { await page.goto('/vault'); await expect(page.getByRole('button', { name: 'Verify now' })).toBeVisible(); } },
  { name: 'Vault, index and growth', open: async (page) => { await page.goto('/vault?tab=storage'); await expect(page.getByRole('heading', { name: 'Index', exact: true })).toBeVisible(); } },
  { name: 'Settings, appearance', open: async (page) => { await page.goto('/settings'); await expect(page.getByRole('switch', { name: 'Reduce motion' })).toBeVisible(); } },
  { name: 'Settings, sources', open: async (page) => { await page.goto('/settings?tab=sources'); await expect(page.getByRole('heading', { name: 'Sources', exact: true })).toBeVisible(); } },
  {
    name: 'Settings, pricing with every bundled price shown',
    open: async (page) => {
      await page.goto('/settings?tab=pricing');
      await expect(page.getByRole('table', { name: 'Bundled prices, read-only' })).toBeVisible();
      const more = page.getByRole('button', { name: /^Show all \d+$/ });
      if ((await more.count()) > 0) await more.click();
    },
  },
  { name: 'Settings, this computer and system', open: async (page) => { await page.goto('/settings?tab=system'); await expect(page.getByRole('button', { name: 'Snapshot now' })).toBeVisible(); } },
  { name: 'Gallery', settle: false, open: async (page) => { await page.goto('/gallery'); await expect(page.getByRole('main').getByRole('heading').first()).toBeVisible(); } },
];

for (const viewport of [{ width: 1280, height: 720 }, { width: 420, height: 800 }]) {
  test.describe(`One scroll container per page, ${viewport.width} wide`, () => {
    test.use({ viewport });

    for (const screen of SCREENS) {
      test(`${screen.name} has no scrollable area inside the page`, async ({ page, api }) => {
        await screen.open(page, api);
        if (screen.settle !== false) await settled(page);
        // Entrance animations move panels a few pixels; measure the settled layout.
        await page.waitForFunction(() => document.getAnimations().every((a) => a.playState !== 'running' || a.effect?.getComputedTiming().iterations === Infinity));
        const scrollers = await verticalScrollers(page);
        expect(scrollers.length, `more than one vertical scroll container in main: ${JSON.stringify(scrollers, null, 2)}`).toBeLessThanOrEqual(1);
        // The page must not scroll sideways either.
        const sideways = await page.evaluate(() => {
          if (document.documentElement.scrollWidth <= window.innerWidth) return [];
          return [...document.querySelectorAll<HTMLElement>('body *')]
            .filter((el) => el.getBoundingClientRect().right > window.innerWidth + 1 && !el.closest('pre') && getComputedStyle(el).position !== 'fixed')
            .slice(0, 8)
            .map((el) => `${el.tagName.toLowerCase()}.${String(el.getAttribute('class') ?? '')} right=${Math.round(el.getBoundingClientRect().right)}`);
        });
        expect(sideways, 'the page scrolls sideways because of these elements').toEqual([]);
      });
    }
  });
}
