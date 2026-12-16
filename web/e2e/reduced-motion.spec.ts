import type { Page } from '@playwright/test';
import { expect, sessionPath, settled, test } from './fixtures';

/** Longest transition or animation, in seconds, on any element or its pseudo-elements. */
async function longestMotion(page: Page): Promise<{ seconds: number; where: string; checked: number }> {
  return page.evaluate(() => {
    const seconds = (list: string): number =>
      Math.max(0, ...list.split(',').map((t) => (t.trim().endsWith('ms') ? parseFloat(t) / 1000 : parseFloat(t) || 0)));
    let worst = 0;
    let where = '';
    let checked = 0;
    for (const el of document.querySelectorAll('*')) {
      for (const pseudo of [null, '::before', '::after']) {
        const cs = getComputedStyle(el, pseudo);
        const d = Math.max(
          cs.transitionProperty === 'none' ? 0 : seconds(cs.transitionDuration),
          cs.animationName === 'none' ? 0 : seconds(cs.animationDuration),
        );
        checked += 1;
        if (d > worst) {
          worst = d;
          where = `${el.tagName.toLowerCase()}.${String(el.getAttribute('class') ?? '')}${pseudo ?? ''}`;
        }
      }
    }
    for (const a of document.getAnimations()) {
      const d = Number(a.effect?.getComputedTiming().duration ?? 0) / 1000;
      if (Number.isFinite(d) && d > worst) {
        worst = d;
        where = 'document.getAnimations()';
      }
    }
    return { seconds: worst, where, checked };
  });
}

const LIMIT_S = 0.011;

test.describe('Reduced motion (system setting)', () => {
  test.use({ reducedMotion: 'reduce' });

  test('User with reduced motion can use the app and nothing animates', async ({ page, api }) => {
    const session = await api.longestSession();
    const routes = ['/', '/sessions', sessionPath(session.id), '/search?q=vault', '/analytics', '/vault', '/settings', '/gallery'];
    for (const route of routes) {
      await test.step(`Check ${route}`, async () => {
        await page.goto(route);
        await expect(page.getByRole('main')).toBeVisible();
        if (route !== '/gallery') await settled(page);
        const m = await longestMotion(page);
        expect(m.checked).toBeGreaterThan(300);
        expect(m.seconds, `longest motion on ${route} is at ${m.where}`).toBeLessThanOrEqual(LIMIT_S);
      });
    }

    await test.step('Open the command palette, check it, and navigate with it', async () => {
      await page.goto('/');
      await page.keyboard.press('ControlOrMeta+k');
      const palette = page.getByRole('dialog', { name: 'Command palette' });
      await expect(palette).toBeVisible();
      const m = await longestMotion(page);
      expect(m.seconds, `longest motion with the palette open is at ${m.where}`).toBeLessThanOrEqual(LIMIT_S);
      await palette.getByRole('combobox', { name: 'Command' }).fill('sessions');
      await page.keyboard.press('Enter');
      await expect(page).toHaveURL(/\/sessions$/);
      await expect(page.getByRole('table', { name: 'Sessions' })).toBeVisible();
    });

    await test.step('Open a session from the list', async () => {
      const first = (await api.sessions())[0]!;
      await page.getByRole('link', { name: first.title }).click();
      await expect(page.getByRole('heading', { level: 1, name: first.title })).toBeVisible();
      await expect(page.getByRole('feed').getByRole('article').first()).toBeVisible();
    });
  });
});

test.describe('Reduced motion (in-app switch)', () => {
  test('User turns on "Reduce motion" in Settings and nothing animates', async ({ page }) => {
    await page.goto('/settings');
    const toggle = page.getByRole('switch', { name: 'Reduce motion' });
    await expect(toggle).toHaveAttribute('aria-checked', 'false');
    expect((await longestMotion(page)).seconds).toBeGreaterThan(LIMIT_S);
    await toggle.click();
    await expect(toggle).toHaveAttribute('aria-checked', 'true');
    const m = await longestMotion(page);
    expect(m.seconds, `longest motion is at ${m.where}`).toBeLessThanOrEqual(LIMIT_S);
  });
});
