import { expect, test } from './fixtures';

test.describe('Tabbed screens', () => {
  test('User opens a deep link to an Analytics tab and moves between tabs with the keyboard', async ({ page }) => {
    await page.goto('/analytics?tab=activity');
    const tablist = page.getByRole('tablist', { name: 'Analytics sections' });
    const tab = (name: string) => tablist.getByRole('tab', { name });

    await test.step('The linked tab is selected and only its panel is shown', async () => {
      await expect(tab('Activity')).toHaveAttribute('aria-selected', 'true');
      await expect(page.getByRole('tabpanel', { name: 'Activity' }).getByRole('heading', { name: 'Activity calendar' })).toBeVisible();
      await expect(page.getByRole('heading', { name: 'Cache hit rate' })).toHaveCount(0);
      await expect(page.getByRole('tabpanel')).toHaveCount(1);
    });

    await test.step('One tab stop; arrow keys move, select and update the URL', async () => {
      await expect(tab('Activity')).toHaveAttribute('tabindex', '0');
      await expect(tab('Overview')).toHaveAttribute('tabindex', '-1');
      await tab('Activity').focus();
      await page.keyboard.press('ArrowLeft');
      await expect(tab('Projects and tools')).toBeFocused();
      await expect(tab('Projects and tools')).toHaveAttribute('aria-selected', 'true');
      await expect(page).toHaveURL(/\/analytics\?tab=breakdown$/);
      await expect(page.getByRole('heading', { name: 'Tool usage' })).toBeVisible();

      await page.keyboard.press('ArrowRight');
      await page.keyboard.press('ArrowRight');
      await expect(tab('Overview')).toBeFocused();
      // The first tab is the default, so it is not written to the URL.
      await expect(page).toHaveURL(/\/analytics$/);
      await expect(page.getByRole('heading', { name: 'Cache hit rate' })).toBeVisible();

      await page.keyboard.press('End');
      await expect(tab('Activity')).toHaveAttribute('aria-selected', 'true');
      await page.keyboard.press('Home');
      await expect(tab('Overview')).toHaveAttribute('aria-selected', 'true');
    });

    await test.step('A reload stays on the chosen tab', async () => {
      await tab('Projects and tools').click();
      await expect(page).toHaveURL(/tab=breakdown$/);
      await page.reload();
      await expect(tab('Projects and tools')).toHaveAttribute('aria-selected', 'true');
      await expect(page.getByRole('heading', { name: 'Project leaderboard' })).toBeVisible();
    });
  });

  test('User deep links into Settings and Vault tabs', async ({ page }) => {
    await page.goto('/settings?tab=system');
    await expect(page.getByRole('tab', { name: 'This computer and system' })).toHaveAttribute('aria-selected', 'true');
    await expect(page.getByRole('button', { name: 'Snapshot now' })).toBeVisible();
    await expect(page.getByRole('switch', { name: 'Reduce motion' })).toHaveCount(0);

    await page.goto('/vault?tab=storage');
    await expect(page.getByRole('tab', { name: 'Index and growth' })).toHaveAttribute('aria-selected', 'true');
    await expect(page.getByRole('button', { name: 'Verify now' })).toHaveCount(0);

    // An unknown tab falls back to the first one instead of an empty page.
    await page.goto('/vault?tab=nope');
    await expect(page.getByRole('tab', { name: 'Integrity' })).toHaveAttribute('aria-selected', 'true');
    await expect(page.getByRole('button', { name: 'Verify now' })).toBeVisible();
  });
});
