import type { Page } from '@playwright/test';
import { expect, test } from './fixtures';

const MODEL = 'claude-opus-5-5';

async function spendOnFacts(page: Page): Promise<number> {
  await page.getByRole('navigation', { name: 'Primary' }).getByRole('link', { name: 'Facts' }).click();
  const card = page.getByRole('article').filter({ has: page.getByRole('heading', { name: 'Estimated spend', exact: true }) });
  const text = (await card.getByText(/^\$[\d,.]+$/).textContent()) ?? '';
  return Number(text.replace(/[$,]/g, ''));
}

async function openSettings(page: Page): Promise<void> {
  await page.getByRole('navigation', { name: 'Primary' }).getByRole('link', { name: 'Settings' }).click();
  await page.getByRole('tab', { name: 'Pricing' }).click();
  await expect(page.getByRole('button', { name: 'Add row' })).toBeEnabled();
}

test.describe('Settings: price overrides', () => {
  // Prices are daemon-wide state: start from none whatever an earlier test (or an earlier browser) left, and
  // always clear afterwards. A failed cleanup fails the test instead of leaking into the next one.
  test.beforeEach(async ({ api }) => {
    await api.clearPriceOverrides();
  });

  test.afterEach(async ({ api }) => {
    await api.clearPriceOverrides();
  });

  test('User adds a price override, sees costs change, removes it and sees them revert', async ({ page, api }) => {
    const costBefore = await api.totalCostMicros();
    await page.goto('/');
    const spendBefore = await spendOnFacts(page);
    expect(spendBefore).toBeCloseTo(costBefore / 1_000_000, 1);

    await test.step('Add a free price for one model and save', async () => {
      await openSettings(page);
      await expect(page.getByText('No overrides. The bundled prices below are used as they are.')).toBeVisible();
      await page.getByRole('button', { name: 'Add row' }).click();
      await page.getByRole('textbox', { name: 'Match text, override 1' }).fill(MODEL);
      for (const field of ['Input', 'Output', 'Cache read', 'Cache write']) {
        await page.getByRole('textbox', { name: `${field} price in dollars per million tokens, override 1` }).fill('0');
      }
      await expect(page.getByText('Unsaved changes')).toBeVisible();
      await page.getByRole('button', { name: 'Save prices' }).click();
      await expect(page.getByText('Saved. Stored costs were recomputed.')).toBeVisible();
    });

    await test.step('Verify the estimated spend dropped', async () => {
      const costAfter = await api.totalCostMicros();
      expect(costAfter).toBeLessThan(costBefore);
      const spendAfter = await spendOnFacts(page);
      expect(spendAfter).toBeLessThan(spendBefore);
      expect(spendAfter).toBeCloseTo(costAfter / 1_000_000, 1);
    });

    await test.step('Verify the override survives a reload', async () => {
      await page.goto('/settings?tab=pricing');
      await expect(page.getByRole('textbox', { name: 'Match text, override 1' })).toHaveValue(MODEL);
    });

    await test.step('Delete the override and save', async () => {
      await page.getByRole('button', { name: 'Delete override 1' }).click();
      await page.getByRole('button', { name: 'Save prices' }).click();
      await expect(page.getByText('Saved. Stored costs were recomputed.')).toBeVisible();
      await expect(page.getByText('No overrides. The bundled prices below are used as they are.')).toBeVisible();
    });

    await test.step('Verify the estimated spend is back to the original', async () => {
      // Totals are sums of per-event costs, so reverting a price returns them exactly.
      expect(await api.totalCostMicros()).toBe(costBefore);
      expect(await spendOnFacts(page)).toBe(spendBefore);
    });
  });

  test('User enters an invalid price, sees an error and nothing is saved', async ({ page, api }) => {
    const costBefore = await api.totalCostMicros();
    const writes: string[] = [];
    page.on('request', (r) => {
      if (r.method() !== 'GET') writes.push(`${r.method()} ${r.url()}`);
    });
    await page.goto('/settings?tab=pricing');
    await expect(page.getByRole('button', { name: 'Add row' })).toBeEnabled();
    await page.getByRole('button', { name: 'Add row' }).click();
    await page.getByRole('textbox', { name: 'Match text, override 1' }).fill('claude-sonnet-5');
    const input = page.getByRole('textbox', { name: 'Input price in dollars per million tokens, override 1' });
    await input.fill('-3');
    for (const field of ['Output', 'Cache read', 'Cache write']) {
      await page.getByRole('textbox', { name: `${field} price in dollars per million tokens, override 1` }).fill('1');
    }
    await page.getByRole('button', { name: 'Save prices' }).click();

    await expect(page.getByRole('alert').filter({ hasText: 'Override 1' })).toContainText('Override 1: Input must be a number from 0 to 100000');
    await expect(input).toHaveAttribute('aria-invalid', 'true');
    await expect(page.getByText('Saved. Stored costs were recomputed.')).toHaveCount(0);
    await expect(page.getByText('Unsaved changes')).toBeVisible();

    expect(writes, 'no write request may leave the browser').toEqual([]);
    const overrides = await api.get<{ overrides: unknown[] }>('/settings/prices');
    expect(overrides.overrides).toEqual([]);
    expect(await api.totalCostMicros()).toBe(costBefore);

    await page.reload();
    await expect(page.getByText('No overrides. The bundled prices below are used as they are.')).toBeVisible();
  });
});
