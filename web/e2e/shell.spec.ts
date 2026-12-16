import type { Page } from '@playwright/test';
import { axeScan, expect, test } from './fixtures';

const rail = (page: Page) => page.getByRole('navigation', { name: 'Primary' });
const handle = (page: Page) => page.getByRole('separator', { name: /^Resize the navigation/ });
const railWidth = (page: Page): Promise<number> => rail(page).evaluate((el) => Math.round(el.getBoundingClientRect().width));
const storedPrefs = (page: Page): Promise<{ railWidth?: number; railCollapsed?: boolean }> =>
  page.evaluate(() => JSON.parse(window.localStorage.getItem('vigil.prefs.v1') ?? '{}') as { railWidth?: number; railCollapsed?: boolean });

test.describe('Sidebar', () => {
  test('User clicks the Vigil logo and lands on the home page', async ({ page }) => {
    await page.goto('/vault');
    const logo = rail(page).getByRole('link', { name: 'Vigil home' });
    await expect(logo).toHaveAttribute('href', '/');
    await logo.focus();
    await expect(logo).toBeFocused();
    await logo.click();
    await expect(page).toHaveURL(/\/$/);
    await expect(page.getByRole('heading', { level: 1, name: 'Pulse' })).toBeVisible();
  });

  test('User drags the sidebar edge to resize it, and the width survives a reload', async ({ page }) => {
    await page.goto('/sessions');
    await expect(page.getByRole('table', { name: 'Sessions' })).toBeVisible();
    expect(await railWidth(page)).toBe(220);
    const box = (await handle(page).boundingBox())!;
    const y = box.y + box.height / 2;
    const left = (await rail(page).boundingBox())!.x;

    await test.step('Drag wider: the rail follows the pointer and the content reflows', async () => {
      const tableBefore = (await page.getByRole('table', { name: 'Sessions' }).boundingBox())!.width;
      await page.mouse.move(box.x + box.width / 2, y);
      await page.mouse.down();
      await page.mouse.move(left + 300, y + 120, { steps: 8 });
      expect(await railWidth(page)).toBe(300);
      // Still dragging, far outside the handle: pointer capture keeps it going.
      await page.mouse.move(left + 320, 20, { steps: 4 });
      await page.mouse.up();
      expect(await railWidth(page)).toBe(320);
      await expect(handle(page)).toHaveAttribute('aria-valuenow', '320');
      expect((await page.getByRole('table', { name: 'Sessions' }).boundingBox())!.width).toBeLessThan(tableBefore);
      expect((await page.evaluate(() => window.getSelection()?.toString() ?? ''))).toBe('');
      expect((await storedPrefs(page)).railWidth).toBe(320);
    });

    await test.step('Reload: the width is remembered', async () => {
      await page.reload();
      await expect(page.getByRole('table', { name: 'Sessions' })).toBeVisible();
      expect(await railWidth(page)).toBe(320);
    });

    await test.step('Drag past the limits: it stops at the maximum, then snaps to icons and back', async () => {
      const b = (await handle(page).boundingBox())!;
      await page.mouse.move(b.x + b.width / 2, y);
      await page.mouse.down();
      await page.mouse.move(left + 600, y, { steps: 6 });
      expect(await railWidth(page)).toBe(360);
      await page.mouse.move(left + 90, y, { steps: 8 });
      await expect(rail(page)).toHaveAttribute('data-collapsed', 'false');
      await page.mouse.up();
      await expect(rail(page)).toHaveAttribute('data-collapsed', 'true');
      await expect.poll(() => railWidth(page)).toBe(64);

      const c = (await handle(page).boundingBox())!;
      await page.mouse.move(c.x + c.width / 2, y);
      await page.mouse.down();
      await page.mouse.move(left + 240, y, { steps: 8 });
      await page.mouse.up();
      await expect(rail(page)).toHaveAttribute('data-collapsed', 'false');
      await expect.poll(() => railWidth(page)).toBe(240);
    });

    await test.step('Double-click resets to the default width', async () => {
      const b = (await handle(page).boundingBox())!;
      await page.mouse.dblclick(b.x + b.width / 2, y);
      await expect.poll(() => railWidth(page)).toBe(220);
    });
  });

  test('User resizes and collapses the sidebar from the keyboard, and it persists', async ({ page }) => {
    await page.goto('/facts');
    await expect(page.getByRole('article').first()).toBeVisible();
    await handle(page).focus();
    await expect(handle(page)).toHaveAttribute('aria-orientation', 'vertical');
    await expect(handle(page)).toHaveAttribute('aria-valuenow', '220');
    await page.keyboard.press('ArrowRight');
    await page.keyboard.press('ArrowRight');
    await expect(handle(page)).toHaveAttribute('aria-valuenow', '252');
    await expect.poll(() => railWidth(page)).toBe(252);
    await page.keyboard.press('Home');
    await expect.poll(() => railWidth(page)).toBe(180);
    await page.keyboard.press('End');
    await expect.poll(() => railWidth(page)).toBe(360);
    await page.keyboard.press('ArrowLeft');
    await expect(handle(page)).toHaveAttribute('aria-valuenow', '344');

    await page.keyboard.press('Enter');
    await expect(rail(page)).toHaveAttribute('data-collapsed', 'true');
    await page.reload();
    await expect(rail(page)).toHaveAttribute('data-collapsed', 'true');
    await handle(page).focus();
    await page.keyboard.press('Enter');
    await expect(rail(page)).toHaveAttribute('data-collapsed', 'false');
    await expect.poll(() => railWidth(page)).toBe(344);

    // The existing collapse button still works.
    await rail(page).getByRole('button', { name: 'Collapse navigation' }).click();
    await expect(rail(page)).toHaveAttribute('data-collapsed', 'true');
    await rail(page).getByRole('button', { name: 'Expand navigation' }).click();
    await expect(rail(page)).toHaveAttribute('data-collapsed', 'false');
  });

  test('User collapses the sidebar: icons show tooltips, the active one is marked and links still navigate', async ({ page }) => {
    await page.goto('/sessions');
    await rail(page).getByRole('button', { name: 'Collapse navigation' }).click();
    await expect(rail(page)).toHaveAttribute('data-collapsed', 'true');
    await expect(rail(page).getByRole('link', { name: 'Sessions' })).toHaveAttribute('aria-current', 'page');
    await expect(rail(page).getByRole('link', { name: 'Vigil home' })).toBeVisible();

    await rail(page).getByRole('link', { name: 'Analytics' }).hover();
    await expect(page.getByRole('tooltip')).toContainText('Analytics');
    await rail(page).getByRole('link', { name: 'Analytics' }).click();
    await expect(page).toHaveURL(/\/analytics$/);
    await expect(rail(page).getByRole('link', { name: 'Analytics' })).toHaveAttribute('aria-current', 'page');
    await expect(rail(page).getByRole('link')).toHaveCount(9); // home + 8 screens; the developer Gallery is not in the rail
  });
});

test.describe('New session', () => {
  const dialog = (page: Page) => page.getByRole('dialog', { name: 'New session' });

  // Nothing is ever started here: every submitted request is one the daemon must refuse.
  test('User opens the dialog, sees which tools can start, is told what is missing and gets the daemon\'s refusal inline', async ({ page, api, guard }) => {
    const tools = await api.get<Array<{ id: string; name: string; prompt: boolean; available: boolean }>>('/launch/tools');
    expect(tools.length).toBeGreaterThan(0);
    const launches: string[] = [];
    page.on('request', (r) => {
      if (new URL(r.url()).pathname === '/api/v1/launch' && r.method() === 'POST') launches.push(r.postData() ?? '');
    });

    await page.goto('/');
    await page.getByRole('banner').getByRole('button', { name: 'New session' }).click();
    await expect(dialog(page)).toBeVisible();

    await test.step('Every tool is listed; the ones that cannot start are disabled and say why', async () => {
      const group = dialog(page).getByRole('radiogroup', { name: 'Tool' });
      await expect(group.getByRole('radio')).toHaveCount(tools.length);
      for (const t of tools) {
        const radio = group.getByRole('radio', { name: new RegExp(`^${t.name}`) });
        if (t.available) await expect(radio).toBeEnabled();
        else {
          await expect(radio).toBeDisabled();
          await expect(radio).toContainText('not installed');
        }
      }
    });

    await test.step('Start with nothing chosen: validation explains, and no request leaves the browser', async () => {
      await dialog(page).getByRole('button', { name: 'Start session' }).click();
      await expect(dialog(page).getByText('Choose or type a folder.')).toBeVisible();
      await dialog(page).getByRole('combobox', { name: 'Folder' }).fill('relative/path');
      await expect(dialog(page).getByText(/Use an absolute path/)).toBeVisible();
      expect(launches).toEqual([]);
    });

    const usable = tools.find((t) => t.available);
    await test.step('A folder that does not exist: the daemon refuses and its message is shown, the form stays', async () => {
      test.skip(!usable, 'no tool can be started on this machine, so the daemon refuses before it looks at the folder');
      const missing = '/vigil-e2e/this-folder-does-not-exist';
      await dialog(page).getByRole('radiogroup', { name: 'Tool' }).getByRole('radio', { name: new RegExp(`^${usable!.name}`) }).click();
      await dialog(page).getByRole('combobox', { name: 'Folder' }).fill(missing);
      await expect(dialog(page)).toContainText(`This will start ${usable!.name} on this computer in ${missing}`);
      const refused = page.waitForResponse((r) => new URL(r.url()).pathname === '/api/v1/launch');
      await page.keyboard.press('ControlOrMeta+Enter');
      const res = await refused;
      expect(res.status()).toBe(400);
      const body = (await res.json()) as { error: { code: string; message: string } };
      expect(body.error.code).toBe('bad_request');
      await expect(dialog(page).getByRole('alert')).toContainText(`Could not start the session: ${body.error.message}`);
      await expect(dialog(page).getByRole('combobox', { name: 'Folder' })).toHaveValue(missing);
      expect(launches).toHaveLength(1);
      expect(JSON.parse(launches[0]!)).toMatchObject({ tool: usable!.id, cwd: missing });
      // The refusal is the point of this step: it is the only error response and console error allowed in this test.
      expect(guard.errorResponses).toHaveLength(1);
      expect(guard.errorResponses[0]).toContain('400 POST');
      guard.errorResponses.length = 0;
      guard.consoleErrors.length = 0;
    });

    await test.step('Cancel closes it; the hotkey opens it again with a clean form', async () => {
      await dialog(page).getByRole('button', { name: 'Cancel' }).click();
      await expect(dialog(page)).toHaveCount(0);
      await page.keyboard.press('c');
      await expect(dialog(page)).toBeVisible();
      await expect(dialog(page).getByRole('combobox', { name: 'Folder' })).toHaveValue('');
      await expect(dialog(page).getByRole('textbox', { name: /First prompt/ })).toHaveValue('');
      await page.keyboard.press('Escape');
      await expect(dialog(page)).toHaveCount(0);
    });
  });

  test('User opens the folder suggestions, and they close on a click elsewhere, on Escape and after a choice', async ({ page, api }) => {
    const projects = (await api.get<Array<{ path: string }>>('/projects')).filter((p) => p.path !== '');
    test.skip(projects.length === 0, 'REASON: the archive has no projects to suggest');
    await page.goto('/');
    await page.getByRole('banner').getByRole('button', { name: 'New session' }).click();
    const folder = dialog(page).getByRole('combobox', { name: 'Folder' });
    const list = dialog(page).getByRole('listbox', { name: 'Known project folders' });
    await expect(list).toHaveCount(0);

    await test.step('Click the field: suggestions open without any inner scrollbar', async () => {
      await folder.click();
      await expect(list).toBeVisible();
      expect(await list.evaluate((el) => el.scrollHeight <= el.clientHeight + 1)).toBe(true);
    });

    await test.step('Click the dialog title (outside the list, inside the dialog): the list closes, the dialog stays', async () => {
      const title = (await dialog(page).getByRole('heading', { name: 'New session' }).boundingBox())!;
      await page.mouse.click(title.x + title.width / 2, title.y + title.height / 2);
      await expect(list).toHaveCount(0);
      await expect(dialog(page)).toBeVisible();
    });

    await test.step('Escape closes the list first and the dialog only on the next press', async () => {
      await folder.click();
      await expect(list).toBeVisible();
      await page.keyboard.press('Escape');
      await expect(list).toHaveCount(0);
      await expect(dialog(page)).toBeVisible();
    });

    await test.step('Choose a suggestion with the pointer: the field takes it and the list closes', async () => {
      await folder.click();
      const option = list.getByRole('option').first();
      const box = (await option.boundingBox())!;
      await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
      await expect(list).toHaveCount(0);
      await expect(folder).not.toHaveValue('');
      expect(projects.map((p) => p.path)).toContain(await folder.inputValue());
    });

    await page.keyboard.press('Escape');
    await expect(dialog(page)).toHaveCount(0);
  });

  test('User opens it from a project and from a session, and the folder is preselected', async ({ page, api }) => {
    const [session] = await api.sessions();
    await page.goto('/projects');
    const row = page.getByRole('table', { name: 'Projects' }).getByRole('row').nth(1);
    await row.getByRole('button', { name: /^New session in / }).click();
    await expect(dialog(page)).toBeVisible();
    await expect(dialog(page).getByRole('combobox', { name: 'Folder' })).not.toHaveValue('');
    await expect(page).toHaveURL(/\/projects$/);
    await page.keyboard.press('Escape');

    await page.goto(`/sessions/${encodeURIComponent(session!.id)}`);
    await page.getByRole('button', { name: 'New session in this folder' }).click();
    await expect(dialog(page).getByRole('combobox', { name: 'Folder' })).toHaveValue(session!.cwd);
    // The prompt is never prefilled from a transcript.
    await expect(dialog(page).getByRole('textbox', { name: /First prompt/ })).toHaveValue('');
  });

  for (const theme of ['dark', 'light'] as const) {
    test.describe(`${theme} theme`, () => {
      test.use({ theme });
      test('The dialog has no serious or critical WCAG 2.1 A/AA violations', async ({ page }) => {
        await page.goto('/');
        await page.keyboard.press('ControlOrMeta+k');
        await page.getByRole('combobox', { name: 'Command' }).fill('new session');
        await page.keyboard.press('Enter');
        await expect(dialog(page).getByRole('radiogroup', { name: 'Tool' })).toBeVisible();
        await dialog(page).getByRole('button', { name: 'Start session' }).click();
        await page.waitForFunction(() => document.getAnimations().every((a) => a.playState !== 'running' || a.effect?.getComputedTiming().iterations === Infinity));
        const results = await axeScan(page);
        const blocking = results.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical').map((v) => ({ rule: v.id, nodes: v.nodes.slice(0, 4).map((n) => n.target.join(' ')) }));
        expect(blocking, JSON.stringify(blocking, null, 2)).toEqual([]);
      });
    });
  }
});
