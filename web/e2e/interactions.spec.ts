/**
 * Real-pointer interaction checks. Every click here is a mouse press and
 * release at screen coordinates (never a forced or synthetic click), after
 * checking that the element under the pointer is the one meant to receive it.
 *
 * Regression this guards: a closed Select stayed mounted and left
 * `pointer-events: none` on <body>, so nothing on the page could be clicked.
 */
import type { Locator, Page } from '@playwright/test';
import { expect, sessionPath, settled, test } from './fixtures';

/** Press and release the mouse at the centre of `target`, which must be what the pointer would hit. */
async function pointerClick(page: Page, target: Locator): Promise<void> {
  await target.scrollIntoViewIfNeeded();
  // A route change cross-fades for up to 280 ms, and until it ends every engine reports <html> under the pointer.
  // Wait for that to finish (two seconds at most, so a transition that never ends still fails here).
  await expect
    .poll(() => page.evaluate(() => document.getAnimations().some((a) => (a.effect as KeyframeEffect | null)?.pseudoElement?.startsWith('::view-transition') ?? false)), {
      message: 'a view transition is still running',
      timeout: 2_000,
    })
    .toBe(false);
  const box = await target.boundingBox();
  if (!box) throw new Error('pointerClick: the target has no box');
  const x = box.x + box.width / 2;
  const y = box.y + box.height / 2;
  const onTop = await target.evaluate((el, p) => {
    const hit = document.elementFromPoint(p.x, p.y);
    if (hit !== null && (el === hit || el.contains(hit))) return '';
    return hit ? `${hit.tagName.toLowerCase()}.${String(hit.getAttribute('class') ?? '')}` : 'nothing';
  }, { x, y });
  expect(onTop, 'another element is on top of the click target').toBe('');
  await page.mouse.click(x, y);
}

/** Nothing may be left behind by a closed overlay: body accepts clicks and scrolling is not locked. */
async function expectPageUsable(page: Page): Promise<void> {
  await expect
    .poll(() => page.evaluate(() => ({ pointerEvents: getComputedStyle(document.body).pointerEvents, locked: document.body.hasAttribute('data-scroll-locked'), listboxes: document.querySelectorAll('[role="listbox"]').length })))
    .toEqual({ pointerEvents: 'auto', locked: false, listboxes: 0 });
}

/** Row actions appear on hover: put the pointer on the row and wait until they are opaque and clickable. */
async function showRowActions(article: Locator): Promise<void> {
  await article.scrollIntoViewIfNeeded();
  await article.hover();
  const raw = article.getByRole('button', { name: 'Show the raw record' });
  await expect.poll(() => raw.evaluate((el) => getComputedStyle(el.parentElement ?? el).opacity)).toBe('1');
}

const sessionsTable = (page: Page): Locator => page.getByRole('table', { name: 'Sessions' });
/** A session row by position, found without roles so it still resolves while an overlay hides the page from assistive tech. */
const dataRow = (page: Page, i: number): Locator => page.locator('[role="table"][aria-label="Sessions"] [role="row"]:has(input[type="checkbox"], [role="checkbox"])').nth(i);

test.describe('Selects', () => {
  for (const [screen, path, names] of [
    ['Sessions', '/sessions', ['Tool', 'Model', 'Project']],
    ['Analytics', '/analytics', ['Tool', 'Model', 'Project']],
  ] as const) {
    for (const name of names) {
      test(`${screen}: the ${name} select opens, closes on an outside click and on Escape, and leaves the page clickable`, async ({ page }) => {
        await page.goto(path);
        await settled(page);
        const trigger = page.locator(`[role="combobox"][aria-label="${name}"]`);
        const listbox = page.locator('[role="listbox"]');
        const url = page.url();

        await test.step('Outside click closes it without activating what is underneath', async () => {
          await pointerClick(page, trigger);
          await expect(listbox).toBeVisible();
          await expect(trigger).toHaveAttribute('aria-expanded', 'true');
          // The middle of the page: over a session row on Sessions, over a card on Analytics.
          await page.mouse.click(640, 520);
          await expect(listbox).toHaveCount(0);
          await expect(trigger).toHaveAttribute('aria-expanded', 'false');
          await expectPageUsable(page);
          expect(page.url(), 'the outside click must only dismiss').toBe(url);
          await expect(trigger).toBeFocused();
        });

        await test.step('Escape closes it and focus returns to the trigger', async () => {
          await pointerClick(page, trigger);
          await expect(listbox).toBeVisible();
          await page.keyboard.press('Escape');
          await expect(listbox).toHaveCount(0);
          await expectPageUsable(page);
          await expect(trigger).toBeFocused();
        });

        await test.step('Choosing an option with the pointer closes it and applies the choice', async () => {
          await pointerClick(page, trigger);
          const option = page.locator('[role="option"]').nth(1);
          const label = (await option.textContent()) ?? '';
          await pointerClick(page, option);
          await expect(listbox).toHaveCount(0);
          await expectPageUsable(page);
          await expect(trigger).toContainText(label.trim());
        });

        await test.step('The page underneath still responds to the pointer', async () => {
          await pointerClick(page, trigger);
          await pointerClick(page, page.locator('[role="option"]').first());
          await expect(listbox).toHaveCount(0);
          await pointerClick(page, page.getByRole('navigation', { name: 'Primary' }).getByRole('link', { name: 'Facts' }));
          await expect(page).toHaveURL(/\/facts$/);
        });
      });
    }
  }
});

test.describe('Dialogs', () => {
  test('Command palette: opens from the top bar, closes on an outside click and on Escape, and the page stays clickable', async ({ page }) => {
    await page.goto('/sessions');
    await expect(sessionsTable(page)).toBeVisible();
    const opener = page.getByRole('button', { name: /Commands/ });
    const palette = page.getByRole('dialog', { name: 'Command palette' });

    await pointerClick(page, opener);
    await expect(palette).toBeVisible();
    await page.mouse.click(30, 600);
    await expect(palette).toHaveCount(0);
    await expectPageUsable(page);
    await expect(page).toHaveURL(/\/sessions$/);

    await pointerClick(page, opener);
    await expect(palette).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(palette).toHaveCount(0);
    await expectPageUsable(page);
    await expect(opener).toBeFocused();

    await pointerClick(page, page.getByRole('button', { name: 'Has errors' }));
    await expect(page.getByRole('button', { name: 'Has errors' })).toHaveAttribute('aria-pressed', 'true');
    await pointerClick(page, page.getByRole('button', { name: 'Has errors' }));
  });

  test('Keyboard shortcut sheet: closes on an outside click, on Escape and with its close button', async ({ page }) => {
    await page.goto('/sessions');
    await expect(sessionsTable(page)).toBeVisible();
    const sheet = page.getByRole('dialog', { name: 'Keyboard shortcuts' });

    await page.keyboard.press('?');
    await expect(sheet).toBeVisible();
    await page.waitForTimeout(350);
    await page.mouse.click(20, 20);
    await expect(sheet).toHaveCount(0);
    await expectPageUsable(page);

    await page.keyboard.press('?');
    await expect(sheet).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(sheet).toHaveCount(0);

    await page.keyboard.press('?');
    await pointerClick(page, sheet.getByRole('button', { name: 'Close' }));
    await expect(sheet).toHaveCount(0);
    await expectPageUsable(page);

    await pointerClick(page, dataRow(page, 0).getByRole('link').first());
    await expect(page).toHaveURL(/\/sessions\/.+/);
  });
});

test.describe('Sessions list with the pointer', () => {
  test('User selects with the checkbox, toggles a filter chip, changes the range and opens a row', async ({ page, api }) => {
    const all = await api.sessions();
    await page.goto('/sessions');
    await expect(sessionsTable(page)).toBeVisible();
    await expect(dataRow(page, 0)).toBeVisible();

    await test.step('The checkbox selects the row and does not open it', async () => {
      const box = dataRow(page, 1).getByRole('checkbox');
      const size = await box.boundingBox();
      expect(Math.min(size!.width, size!.height), 'pointer targets are at least 24 px').toBeGreaterThanOrEqual(24);
      await pointerClick(page, box);
      await expect(page.getByRole('status').filter({ hasText: '1 selected' })).toBeVisible();
      await expect(page).toHaveURL(/\/sessions$/);
      await pointerClick(page, box);
      await expect(page.getByRole('status').filter({ hasText: '1 selected' })).toHaveCount(0);
    });

    await test.step('A filter chip toggles', async () => {
      const chip = page.getByRole('button', { name: 'Has errors' });
      await pointerClick(page, chip);
      await expect(chip).toHaveAttribute('aria-pressed', 'true');
      await pointerClick(page, chip);
      await expect(chip).toHaveAttribute('aria-pressed', 'false');
    });

    await test.step('The date range select changes the range', async () => {
      const range = page.locator('[role="combobox"][aria-label="Date range"]');
      await pointerClick(page, range);
      await pointerClick(page, page.locator('[role="option"]').filter({ hasText: 'All time' }));
      await expect(range).toContainText('All time');
      await expectPageUsable(page);
      await expect(dataRow(page, 0)).toBeVisible();
    });

    await test.step('Clicking the body of a row opens that session', async () => {
      const row = dataRow(page, 0);
      const title = ((await row.getByRole('link').first().textContent()) ?? '').trim();
      expect(all.some((s) => s.title === title)).toBe(true);
      // Left third of the row, away from the title link and the checkbox: the row itself is the target.
      const box = (await row.boundingBox())!;
      await page.mouse.click(box.x + box.width * 0.72, box.y + box.height / 2);
      await expect(page.getByRole('heading', { level: 1, name: title })).toBeVisible();
    });

    await test.step('The back link returns to the list, which still responds', async () => {
      await pointerClick(page, page.getByRole('link', { name: 'Back to sessions' }));
      await expect(page).toHaveURL(/\/sessions$/);
      await pointerClick(page, dataRow(page, 0).getByRole('link').first());
      await expect(page).toHaveURL(/\/sessions\/.+/);
    });
  });
});

test.describe('Session detail with the pointer', () => {
  test('User expands a tool call, opens and closes the raw record, uses the minimap and selects text', async ({ page, api }) => {
    const session = await api.longestSession();
    await page.goto(sessionPath(session.id));
    const feed = page.getByRole('feed', { name: 'Session timeline' });
    await expect(feed.getByRole('article').first()).toBeVisible();
    // Sessions open on their latest message; start this walk-through from the first one.
    await page.keyboard.press('Home');

    await test.step('A tool call expands and collapses', async () => {
      const tool = feed.getByRole('button', { name: /(succeeded|failed)$/ }).first();
      await pointerClick(page, tool);
      await expect(tool).toHaveAttribute('aria-expanded', 'true');
      await pointerClick(page, tool);
      await expect(tool).toHaveAttribute('aria-expanded', 'false');
    });

    await test.step('The raw record opens in the inspector, and the timeline stays usable beside it', async () => {
      const article = feed.getByRole('article').first();
      await showRowActions(article);
      await pointerClick(page, article.getByRole('button', { name: 'Show the raw record' }));
      const inspector = page.getByRole('complementary', { name: 'Inspector' });
      await expect(inspector.getByText('Vault record')).toBeVisible();

      // The inspector is a side panel, not a modal: the page beside it keeps working.
      const tool = feed.getByRole('button', { name: /(succeeded|failed)$/ }).first();
      await pointerClick(page, tool);
      await expect(tool).toHaveAttribute('aria-expanded', 'true');
      await expect(inspector).toBeVisible();

      await pointerClick(page, inspector.getByRole('button', { name: 'Close the inspector' }));
      await expect(inspector).toHaveCount(0);
      await expectPageUsable(page);
    });

    await test.step('Escape closes the inspector', async () => {
      const article = feed.getByRole('article').first();
      await showRowActions(article);
      await pointerClick(page, article.getByRole('button', { name: 'Show the raw record' }));
      const inspector = page.getByRole('complementary', { name: 'Inspector' });
      await expect(inspector).toBeVisible();
      await page.keyboard.press('Escape');
      await expect(inspector).toHaveCount(0);
    });

    await test.step('Dragging over message text selects it instead of being swallowed', async () => {
      const text = feed.getByRole('article').first().locator('p, pre, span').filter({ hasText: /\S{4,}/ }).last();
      // The inspector has just closed and the timeline is still widening: measure once the text has stopped moving.
      let last = '';
      await expect
        .poll(async () => {
          const now = JSON.stringify(await text.boundingBox());
          const still = now === last;
          last = now;
          return still;
        })
        .toBe(true);
      const box = (await text.boundingBox())!;
      await page.mouse.move(box.x + 2, box.y + box.height / 2);
      await page.mouse.down();
      await page.mouse.move(box.x + Math.min(box.width - 2, 160), box.y + box.height / 2, { steps: 6 });
      await page.mouse.up();
      expect((await page.evaluate(() => window.getSelection()?.toString() ?? '')).trim().length).toBeGreaterThan(2);
    });

    await test.step('A click on the minimap jumps the timeline', async () => {
      const map = page.getByRole('scrollbar', { name: /Session overview/ });
      const box = (await map.boundingBox())!;
      const top = (): Promise<number> => page.evaluate(() => document.getElementById('timeline')?.scrollTop ?? 0);
      const before = await top();
      await page.mouse.click(box.x + box.width / 2, box.y + box.height * 0.6);
      await expect.poll(top).not.toBe(before);
    });
  });

  test('On a narrow window the raw record opens as a sheet that an outside click closes', async ({ page, api }) => {
    await page.setViewportSize({ width: 420, height: 800 });
    const session = await api.longestSession();
    await page.goto(sessionPath(session.id));
    const feed = page.getByRole('feed', { name: 'Session timeline' });
    const article = feed.getByRole('article').first();
    await expect(article).toBeVisible();
    // No hover on touch: a tap on the row selects it, which shows its actions.
    const box = (await article.boundingBox())!;
    await page.mouse.click(box.x + 20, box.y + 12);
    await pointerClick(page, article.getByRole('button', { name: 'Show the raw record' }));
    const sheet = page.getByRole('dialog');
    await expect(sheet.getByText('Vault record')).toBeVisible();
    await page.mouse.click(210, 40);
    await expect(sheet).toHaveCount(0);
    await expectPageUsable(page);
  });
});
