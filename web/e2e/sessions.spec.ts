import type { Page } from '@playwright/test';
import { dollars, expect, sessionPath, settled, test } from './fixtures';

const table = (page: Page) => page.getByRole('table', { name: 'Sessions' });
const sessionRows = (page: Page) => table(page).getByRole('row').filter({ has: page.getByRole('checkbox') });
const countLabel = (page: Page) => page.getByRole('region', { name: 'Session list' }).getByText(/^\d+\+? sessions?$/);

async function openSessions(page: Page): Promise<void> {
  await page.goto('/sessions');
  await expect(table(page)).toBeVisible();
  await settled(page);
}

test.describe('Sessions list', () => {
  test('User sees the sessions the daemon holds, newest first', async ({ page, api }) => {
    const all = await api.sessions();
    await openSessions(page);
    await expect(countLabel(page)).toHaveText(`${all.length} sessions`);

    const first = all.slice(0, 5);
    for (const [i, x] of first.entries()) {
      const row = sessionRows(page).nth(i);
      await expect(row.getByRole('link', { name: x.title })).toHaveAttribute('href', sessionPath(x.id));
      await expect(row).toContainText(x.model);
    }
    const priced = first.find((x) => x.cost_micros >= 1_000_000);
    expect(priced).toBeDefined();
    await expect(sessionRows(page).filter({ hasText: priced!.title })).toContainText(dollars(priced!.cost_micros));
  });

  test('User narrows the list by typing part of a title', async ({ page, api }) => {
    const all = await api.sessions();
    const target = all[3]!;
    // The generator puts a unique "kw…" token in most titles; fall back to the whole title.
    const needle = target.title.split(' ').find((w) => w.startsWith('kw')) ?? target.title;
    const expected = await api.sessions(`&q=${encodeURIComponent(needle)}`);
    expect(expected.length).toBeGreaterThan(0);
    expect(expected.length).toBeLessThan(all.length);

    await openSessions(page);
    await page.getByRole('textbox', { name: 'Filter by title' }).fill(needle);
    await expect(countLabel(page)).toHaveText(`${expected.length} ${expected.length === 1 ? 'session' : 'sessions'}`);
    await expect(sessionRows(page)).toHaveCount(expected.length);
    await expect(sessionRows(page).first().getByRole('link', { name: expected[0]!.title })).toBeVisible();

    await page.getByRole('button', { name: 'Clear the title filter' }).click();
    await expect(countLabel(page)).toHaveText(`${all.length} sessions`);

    await page.getByRole('textbox', { name: 'Filter by title' }).fill('no-session-has-this-title');
    await expect(page.getByRole('heading', { name: 'No sessions match these filters' })).toBeVisible();
  });

  test('User scrolls the virtualised list to the bottom and more sessions load', async ({ page, api, guard }) => {
    const all = await api.sessions();
    const oldest = all[all.length - 1]!;
    // The generated archive fits in one default page (100), so ask the real daemon for smaller pages.
    const PAGE_SIZE = 20;
    await page.route(/\/api\/v1\/sessions\?/, async (route) => {
      const url = new URL(route.request().url());
      if (url.searchParams.get('limit') === '100') url.searchParams.set('limit', String(PAGE_SIZE));
      await route.continue({ url: url.toString() });
    });
    const cursorRequests = (): number => guard.requests.filter((u) => /\/api\/v1\/sessions\?.*cursor=[^&]/.test(u)).length;

    await openSessions(page);
    let loaded = 0;
    await test.step('Wait for the first pages to settle short of the full list', async () => {
      await expect(countLabel(page)).toHaveText(/^\d+\+ sessions$/);
      await expect
        .poll(async () => {
          const before = (await countLabel(page).textContent()) ?? '';
          await page.waitForTimeout(400);
          const after = (await countLabel(page).textContent()) ?? '';
          loaded = parseInt(after, 10);
          return before === after && after.includes('+');
        })
        .toBe(true);
      expect(loaded).toBeLessThan(all.length);
      // Virtualised: far fewer rows are in the document than sessions are loaded.
      expect(await sessionRows(page).count()).toBeLessThan(loaded);
      await expect(table(page).getByRole('link', { name: oldest.title })).toHaveCount(0);
    });

    await test.step('Scroll to the bottom until everything is loaded', async () => {
      const before = cursorRequests();
      const scroller = table(page).getByRole('rowgroup');
      await expect
        .poll(async () => {
          await scroller.evaluate((el) => {
            el.scrollTop = el.scrollHeight;
          });
          return countLabel(page).textContent();
        })
        .toBe(`${all.length} sessions`);
      expect(cursorRequests()).toBeGreaterThan(before);
      await scroller.evaluate((el) => {
        el.scrollTop = el.scrollHeight;
      });
      await expect(table(page).getByRole('link', { name: oldest.title })).toBeInViewport();
    });
  });

  test('User opens a session with the keyboard', async ({ page, api }) => {
    const all = await api.sessions();
    const second = all[1]!;
    await openSessions(page);
    await page.keyboard.press('j');
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('Enter');
    await expect(page).toHaveURL(new RegExp(`${sessionPath(second.id).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`));
    await expect(page.getByRole('heading', { level: 1, name: second.title })).toBeVisible();
  });
});
