import { expect, test } from './fixtures';

test.describe('Command palette', () => {
  test('User opens the palette with the keyboard and goes to a screen', async ({ page }) => {
    await page.goto('/');
    await expect(page.getByRole('heading', { level: 1, name: 'Pulse' })).toBeVisible();

    await page.keyboard.press('ControlOrMeta+k');
    const palette = page.getByRole('dialog', { name: 'Command palette' });
    await expect(palette).toBeVisible();
    const input = palette.getByRole('combobox', { name: 'Command' });
    await expect(input).toBeFocused();

    await input.fill('vault');
    await expect(palette.getByRole('option').first()).toHaveText(/^Vault/);
    await expect(palette.getByRole('option').first()).toHaveAttribute('aria-selected', 'true');
    await page.keyboard.press('Enter');

    await expect(palette).toBeHidden();
    await expect(page).toHaveURL(/\/vault$/);
    await expect(page.getByRole('heading', { level: 1, name: 'Vault' })).toBeVisible();
  });

  test('User finds a session by title in the palette and opens it', async ({ page, api }) => {
    const target = (await api.sessions())[6]!;
    await page.goto('/analytics');
    await page.getByRole('button', { name: /^Commands/ }).click();
    const palette = page.getByRole('dialog', { name: 'Command palette' });
    await palette.getByRole('combobox', { name: 'Command' }).fill(target.title);
    await palette.getByRole('option').filter({ hasText: target.title }).first().click();
    await expect(page).toHaveURL(new RegExp(`/sessions/${encodeURIComponent(target.id)}$`));
    await expect(page.getByRole('heading', { level: 1, name: target.title })).toBeVisible();
  });

  test('User dismisses the palette with Escape and stays on the page', async ({ page }) => {
    await page.goto('/facts');
    await page.keyboard.press('ControlOrMeta+k');
    const palette = page.getByRole('dialog', { name: 'Command palette' });
    await expect(palette).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(palette).toBeHidden();
    await expect(page).toHaveURL(/\/facts$/);
  });
});
