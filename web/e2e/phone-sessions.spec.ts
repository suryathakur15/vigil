/**
 * On a phone the session title gets the row: tags shrink to icons and the number columns step aside.
 */
import { expect, test } from './fixtures';

test.use({ viewport: { width: 390, height: 844 } });

test('phone Sessions list shows readable titles', async ({ page }) => {
  await page.goto('/sessions');
  const table = page.getByRole('table', { name: 'Sessions' });
  await expect(table).toBeVisible();
  const titles = table.getByRole('row').locator('a[href^="/sessions/"]');
  await expect(titles.first()).toBeVisible();
  const widths = await titles.evaluateAll((els) => els.slice(0, 12).map((el) => el.getBoundingClientRect().width));
  // Every title gets at least half of a 390 px row, unless it is shorter than that.
  const lengths = await titles.evaluateAll((els) => els.slice(0, 12).map((el) => (el as HTMLElement).scrollWidth));
  widths.forEach((w, i) => expect(w, `title ${i} is squeezed`).toBeGreaterThanOrEqual(Math.min(lengths[i] ?? 0, 180) - 1));
  const scrollWidth = await page.evaluate(() => document.documentElement.scrollWidth);
  expect(scrollWidth).toBeLessThanOrEqual(390);
});
