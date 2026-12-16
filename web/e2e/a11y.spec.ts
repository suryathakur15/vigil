import type { Page } from '@playwright/test';
import { axeScan, expect, sessionPath, settled, test, type Api } from './fixtures';

/** `demo` screens show loading placeholders on purpose, so they never "settle". */
type Screen = { name: string; demo?: boolean; open: (page: Page, api: Api) => Promise<void> };

const heading = (page: Page, name: string) => expect(page.getByRole('heading', { level: 1, name })).toBeVisible();

const SCREENS: Screen[] = [
  { name: 'Pulse', open: async (page) => { await page.goto('/'); await heading(page, 'Pulse'); await expect(page.getByRole('region', { name: 'Archive health' })).toBeVisible(); } },
  {
    name: 'Pulse, 30 days with the spend split by project',
    open: async (page) => {
      await page.goto('/?period=30');
      await heading(page, 'Pulse');
      await page.getByRole('tab', { name: 'By project' }).click();
      await expect(page.getByRole('tabpanel', { name: 'By project' })).toBeVisible();
    },
  },
  { name: 'Sessions', open: async (page) => { await page.goto('/sessions'); await expect(page.getByRole('table', { name: 'Sessions' })).toBeVisible(); } },
  {
    name: 'Sessions with a row selected by keyboard',
    open: async (page) => {
      await page.goto('/sessions');
      await expect(page.getByRole('table', { name: 'Sessions' }).getByRole('checkbox').first()).toBeVisible();
      await page.keyboard.press('j');
      await page.keyboard.press('x');
      await expect(page.getByRole('status').filter({ hasText: '1 selected' })).toBeVisible();
    },
  },
  {
    name: 'Session detail',
    open: async (page, api) => {
      const s = await api.longestSession();
      await page.goto(sessionPath(s.id));
      await expect(page.getByRole('feed').getByRole('article').first()).toBeVisible();
    },
  },
  {
    name: 'Session detail with the raw record open',
    open: async (page, api) => {
      const s = await api.longestSession();
      await page.goto(sessionPath(s.id));
      const article = page.getByRole('feed').getByRole('article').first();
      await article.hover();
      await article.getByRole('button', { name: 'Show the raw record' }).click();
      await expect(page.getByText('Vault record')).toBeVisible();
    },
  },
  { name: 'Search results', open: async (page) => { await page.goto('/search?q=vault'); await expect(page.getByRole('region', { name: 'Results' }).getByRole('listitem').first()).toBeVisible(); } },
  {
    name: 'Analytics',
    open: async (page) => {
      await page.goto('/analytics');
      await page.getByRole('radiogroup', { name: 'Date range' }).getByRole('radio', { name: 'All time' }).click();
      await expect(page.getByRole('heading', { name: 'No activity in this range' })).toHaveCount(0);
    },
  },
  { name: 'Analytics, projects and tools tab', open: async (page) => { await page.goto('/analytics?tab=breakdown'); await expect(page.getByRole('tab', { name: 'Projects and tools' })).toHaveAttribute('aria-selected', 'true'); } },
  {
    name: 'Analytics, activity tab as a table',
    open: async (page) => {
      await page.goto('/analytics?tab=activity');
      await page.getByRole('radiogroup', { name: 'Date range' }).getByRole('radio', { name: 'All time' }).click();
      await page.getByRole('radiogroup', { name: 'Activity calendar: view' }).getByRole('radio', { name: 'Table' }).click();
      await expect(page.getByRole('table', { name: 'Activity calendar' })).toBeVisible();
    },
  },
  { name: 'Projects', open: async (page) => { await page.goto('/projects'); await expect(page.getByRole('table', { name: 'Projects' })).toBeVisible(); } },
  { name: 'Facts', open: async (page) => { await page.goto('/facts'); await expect(page.getByRole('article').first()).toBeVisible(); } },
  { name: 'Vault', open: async (page) => { await page.goto('/vault'); await expect(page.getByRole('button', { name: 'Verify now' })).toBeVisible(); } },
  { name: 'Vault, index and growth tab', open: async (page) => { await page.goto('/vault?tab=storage'); await expect(page.getByRole('heading', { name: 'Index', exact: true })).toBeVisible(); } },
  { name: 'Settings', open: async (page) => { await page.goto('/settings'); await expect(page.getByRole('switch', { name: 'Reduce motion' })).toBeVisible(); } },
  { name: 'Settings, sources tab', open: async (page) => { await page.goto('/settings?tab=sources'); await expect(page.getByRole('heading', { name: 'Sources', exact: true })).toBeVisible(); } },
  { name: 'Settings, pricing tab', open: async (page) => { await page.goto('/settings?tab=pricing'); await expect(page.getByRole('button', { name: 'Add row' })).toBeVisible(); } },
  { name: 'Settings, this computer and system tab', open: async (page) => { await page.goto('/settings?tab=system'); await expect(page.getByRole('button', { name: 'Snapshot now' })).toBeVisible(); } },
  { name: 'Gallery', demo: true, open: async (page) => { await page.goto('/gallery'); await expect(page.getByRole('main').getByRole('heading').first()).toBeVisible(); } },
  {
    name: 'Command palette',
    open: async (page) => {
      await page.goto('/');
      await heading(page, 'Pulse');
      await page.keyboard.press('ControlOrMeta+k');
      await expect(page.getByRole('dialog', { name: 'Command palette' })).toBeVisible();
    },
  },
  {
    name: 'Keyboard shortcuts sheet',
    open: async (page) => {
      await page.goto('/sessions');
      await expect(page.getByRole('table', { name: 'Sessions' })).toBeVisible();
      await page.keyboard.press('?');
      await expect(page.getByRole('dialog')).toBeVisible();
    },
  },
];

for (const theme of ['dark', 'light'] as const) {
  test.describe(`Accessibility, ${theme} theme`, () => {
    test.use({ theme });

    for (const screen of SCREENS) {
      test(`${screen.name} has no serious or critical WCAG 2.1 A/AA violations`, async ({ page, api }) => {
        await screen.open(page, api);
        if (!screen.demo) await settled(page);
        await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
        // Let entrance fades finish: axe reads colours mid-transition otherwise.
        await page.waitForFunction(() => document.getAnimations().every((a) => a.playState !== 'running' || a.effect?.getComputedTiming().iterations === Infinity));

        const results = await axeScan(page);
        const blocking = results.violations
          .filter((v) => v.impact === 'serious' || v.impact === 'critical')
          .map((v) => ({
            rule: v.id,
            impact: v.impact,
            help: v.help,
            nodes: v.nodes.slice(0, 5).map((x) => ({ target: x.target.join(' '), summary: x.failureSummary?.split('\n').slice(0, 3).join(' | ') })),
            count: v.nodes.length,
          }));
        expect(blocking, JSON.stringify(blocking, null, 2)).toEqual([]);
        expect(results.passes.length).toBeGreaterThan(10);
      });
    }
  });
}
