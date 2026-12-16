import { expect, test } from './fixtures';

test.describe('First load', () => {
  test('User opens the app and the shell loads with a bootstrapped token', async ({ page, guard, api }) => {
    const bootstrap = page.waitForResponse((r) => new URL(r.url()).pathname === '/api/v1/bootstrap');
    const health = page.waitForRequest((r) => new URL(r.url()).pathname === '/api/v1/health');

    await test.step('Open the root address', async () => {
      await page.goto('/');
      await expect(page.getByRole('navigation', { name: 'Primary' })).toBeVisible();
      await expect(page.getByRole('heading', { level: 1, name: 'Pulse' })).toBeVisible();
      await expect(page.getByRole('banner')).toBeVisible();
    });

    await test.step('Verify the token from /bootstrap is used for API calls', async () => {
      const res = await bootstrap;
      expect(res.status()).toBe(200);
      expect(res.request().headers()['authorization']).toBeUndefined();
      const body = (await res.json()) as { data: { token: string; version: string } };
      expect(body.data.token.length).toBeGreaterThan(20);
      expect((await health).headers()['authorization']).toBe(`Bearer ${body.data.token}`);
      await expect(page.getByRole('navigation', { name: 'Primary' })).toContainText(`v${body.data.version}`);
    });

    await test.step('Verify the shell shows data from the daemon', async () => {
      const [newest] = await api.sessions();
      expect(newest).toBeDefined();
      await expect(page.getByRole('link', { name: newest!.title }).first()).toBeVisible();
      await expect(page.getByRole('status', { name: /^Live/ })).toBeVisible();
    });

    await test.step('Verify every request stayed on the loopback daemon', async () => {
      expect(guard.requests.length).toBeGreaterThan(5);
      for (const url of guard.requests) {
        const host = new URL(url).hostname;
        expect(['127.0.0.1', '']).toContain(host);
      }
    });
  });
});
