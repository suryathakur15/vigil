import { dollars, expect, settled, test } from './fixtures';

type Totals = { sessions: number; messages: number; user_turns: number; cost_micros: number };
type Project = { path: string; sessions: number; cost_micros: number };
type Fact = { id: string; title: string; value: string; detail: string };
type VaultStatus = { vault: { records: number; sealed_segments: number }; index: { sessions: number; messages: number; parts: number } };

const n = (v: number): string => v.toLocaleString('en-US');

test.describe('Screens show real numbers from the daemon', () => {
  test('User widens Analytics to all time and sees totals and charts', async ({ page, api }) => {
    const totals = (await api.get<{ current: Totals }>('/analytics/overview')).current;
    const models = await api.get<Array<{ key: string }>>('/analytics/breakdown?dim=model');
    expect(totals.sessions).toBeGreaterThan(0);

    await page.goto('/analytics');
    await page.getByRole('radiogroup', { name: 'Date range' }).getByRole('radio', { name: 'All time' }).click();
    const region = page.getByRole('region', { name: 'Totals' });
    await expect(region).toContainText(`New sessions${n(totals.sessions)}`);
    // The stat tiles print compact numbers: 30,000 messages is "30K", and cost is whole dollars.
    expect(totals.messages).toBe(30_000);
    await expect(region).toContainText('30K messages');
    await expect(region).toContainText(`$${n(Math.round(totals.cost_micros / 1_000_000))}`);
    await settled(page);
    await expect(page.getByRole('heading', { name: 'No activity in this range' })).toHaveCount(0);

    await test.step('Switch the model leaderboard to its table and compare with the API', async () => {
      await page.getByRole('radiogroup', { name: 'Model leaderboard: view' }).getByRole('radio', { name: 'Table' }).click();
      // Messages without a model (prompts) are grouped under an empty key; only named models are checked.
      for (const m of models.filter((x) => x.key !== '')) await expect(page.getByRole('main').getByRole('cell', { name: m.key, exact: true }).first()).toBeVisible();
    });
  });

  test('User sees every project with its spend', async ({ page, api }) => {
    const projects = await api.get<Project[]>('/projects');
    await page.goto('/projects');
    const table = page.getByRole('table', { name: 'Projects' });
    await expect(table).toBeVisible();
    await expect(page.getByRole('main')).toContainText(`${projects.length} working directories`);
    await expect(table.getByRole('row')).toHaveCount(projects.length + 1);
    for (const p of projects) {
      const row = table.getByRole('row').filter({ hasText: p.path });
      await expect(row).toContainText(dollars(p.cost_micros));
      await expect(row.getByRole('cell').nth(2)).toHaveText(n(p.sessions));
    }
  });

  test('User sees every fact the daemon computed', async ({ page, api }) => {
    const facts = await api.get<Fact[]>(`/facts?tz=${encodeURIComponent(Intl.DateTimeFormat().resolvedOptions().timeZone)}`);
    expect(facts.length).toBeGreaterThan(5);
    await page.goto('/facts');
    await expect(page.getByRole('heading', { level: 1, name: 'Facts' })).toBeVisible();
    await expect(page.getByRole('main').getByRole('article')).toHaveCount(facts.length);
    for (const f of facts) {
      const card = page.getByRole('article').filter({ has: page.getByRole('heading', { name: f.title, exact: true }) });
      await expect(card).toContainText(f.value);
    }
  });

  test('User verifies the vault and gets an OK result', async ({ page, api }) => {
    const status = await api.get<VaultStatus>('/vault/status');
    await page.goto('/vault?tab=storage');
    await expect(page.getByRole('heading', { level: 1, name: 'Vault' })).toBeVisible();
    const main = page.getByRole('main');
    await expect(main).toContainText(`Sessions${n(status.index.sessions)}`);
    await expect(main).toContainText(`Messages${n(status.index.messages)}`);
    await expect(main).toContainText(`Parts${n(status.index.parts)}`);

    await page.getByRole('tab', { name: 'Integrity' }).click();
    const verify = page.waitForResponse((r) => r.url().endsWith('/api/v1/vault/verify') && r.request().method() === 'POST');
    await page.getByRole('button', { name: 'Verify now' }).click();
    const result = (await (await verify).json()) as { data: { ok: boolean; records: number; segments: number; problems: string[] } };
    expect(result.data.ok).toBe(true);
    expect(result.data.problems).toEqual([]);
    expect(result.data.records).toBe(status.vault.records);
    await expect(main.getByText('Vault verified')).toBeVisible();
    await expect(main).toContainText(`${n(result.data.segments)} segments, ${n(result.data.records)} records`);
    await expect(main.getByText(/problems? found/)).toHaveCount(0);
  });
});
