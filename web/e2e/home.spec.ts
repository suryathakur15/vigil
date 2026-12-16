import { expect, settled, test, type Session } from './fixtures';

type Totals = { sessions: number; user_turns: number; tokens_in: number; tokens_out: number; errors: number; cost_micros: number };
type BreakdownRow = { key: string; sessions: number; cost_micros: number };
type Tool = { name: string; calls: number; errors: number };
type Source = { id: string; name: string; status: 'ok' | 'no_data' | 'error' };
type VaultStatus = { vault: { records: number }; last_verify: { at: number; ok: boolean } | null; last_snapshot: { at: number } | null };
type Row = Session & { last_at: number; relation: string; archived: boolean };

const DAY_MS = 86_400_000;
const n = (v: number): string => v.toLocaleString('en-US');

/** The same window the home page asks for: the last `days` local calendar days, ending at the next local midnight. */
function range(days: number): string {
  const d = new Date();
  d.setHours(0, 0, 0, 0);
  const to = d.getTime() + DAY_MS;
  return `from=${to - days * DAY_MS}&to=${to}`;
}

/** Cost as the stat tiles print it. */
function money(micros: number): string {
  if (micros <= 0) return '$0.00';
  const dollars = micros / 1_000_000;
  if (dollars < 0.01) return '<$0.01';
  if (dollars >= 10_000) return '$';
  if (dollars >= 1000) return `$${n(Math.round(dollars))}`;
  return `$${dollars.toFixed(2)}`;
}

test.describe('Home page', () => {
  test('User sees period totals, spend, recent work and archive health that match the daemon', async ({ page, api }) => {
    await page.goto('/');
    await expect(page.getByRole('heading', { level: 1, name: 'Pulse' })).toBeVisible();
    const totals = page.getByRole('region', { name: 'Period totals' });

    await test.step('Today is the default period', async () => {
      const today = (await api.get<{ current: Totals }>(`/analytics/overview?${range(1)}`)).current;
      await expect(page.getByRole('radio', { name: 'Today' })).toHaveAttribute('aria-checked', 'true');
      await expect(totals).toContainText(`New sessions${n(today.sessions)}`);
      if (today.user_turns < 1000) await expect(totals).toContainText(`Turns${today.user_turns}`);
      await expect(totals.getByRole('link')).toHaveCount(6);
    });

    await test.step('Switch to 30 days: the tiles and the URL follow', async () => {
      await page.getByRole('radio', { name: '30 days' }).click();
      await expect(page).toHaveURL(/\?period=30$/);
      const o = await api.get<{ current: Totals; previous: Totals }>(`/analytics/overview?${range(30)}`);
      await expect(totals).toContainText(`New sessions${n(o.current.sessions)}`);
      if (o.current.user_turns < 1000) await expect(totals).toContainText(`Turns${o.current.user_turns}`);
      await expect(totals).toContainText(`Errors${n(o.current.errors)}`);
      await expect(totals).toContainText(money(o.current.cost_micros));
      await expect(totals.getByText('vs previous 30 days')).toBeVisible();
      await settled(page);
    });

    await test.step('Spend: the total and the top model and project by cost, or a plain "nothing" when the period is empty', async () => {
      const o = await api.get<{ current: Totals }>(`/analytics/overview?${range(30)}`);
      const top = (rows: BreakdownRow[]): BreakdownRow | undefined => rows.filter((r) => r.key !== '' && r.cost_micros > 0).sort((a, b) => b.cost_micros - a.cost_micros)[0];
      const model = top(await api.get<BreakdownRow[]>(`/analytics/breakdown?dim=model&limit=50&${range(30)}`));
      const project = top(await api.get<BreakdownRow[]>(`/analytics/breakdown?dim=project&limit=50&${range(30)}`));
      const spend = page.locator('section').filter({ has: page.getByRole('heading', { name: 'Spend', exact: true }) });
      await expect(spend).toContainText(money(o.current.cost_micros));
      const models = spend.getByRole('list', { name: 'Top models by estimated cost' });
      if (model) {
        expect(await models.getByRole('listitem').count()).toBeLessThanOrEqual(5);
        await expect(models.getByRole('listitem').first()).toContainText(model.key.replace(/-\d{8}$/, ''));
        await expect(models.getByRole('listitem').first()).toContainText(money(model.cost_micros));
      } else {
        await expect(spend.getByRole('tabpanel', { name: 'By model' })).toContainText('No priced usage in the last 30 days.');
      }

      await spend.getByRole('tab', { name: 'By project' }).click();
      const projects = spend.getByRole('list', { name: 'Top projects by estimated cost' });
      if (project) {
        await expect(projects.getByRole('listitem').first()).toContainText(project.key.split('/').filter(Boolean).pop() ?? '');
        await expect(projects.getByRole('listitem').first()).toContainText(money(project.cost_micros));
      } else {
        await expect(spend.getByRole('tabpanel', { name: 'By project' })).toContainText('No priced usage in the last 30 days.');
      }
      await expect(models).toHaveCount(0);
    });

    await test.step('Continue where you left off: the latest session of each project, one click to open', async () => {
      const recent = await api.get<Row[]>('/sessions?subagents=1&limit=60');
      const seen = new Set<string>();
      const expected = recent.filter((s) => {
        if (s.relation === 'subagent' || s.archived || seen.has(s.cwd)) return false;
        seen.add(s.cwd);
        return true;
      }).slice(0, 5);
      expect(expected.length).toBeGreaterThan(0);
      const list = page.getByRole('list', { name: 'Latest session in each project' });
      await expect(list.getByRole('link')).toHaveCount(expected.length);
      for (const [i, s] of expected.entries()) {
        const link = list.getByRole('link').nth(i);
        await expect(link).toContainText(s.title);
        await expect(link).toContainText(`${n(s.message_count)} messages`);
        await expect(link).toHaveAttribute('href', `/sessions/${encodeURIComponent(s.id)}`);
      }
    });

    await test.step('Tools: the most used tool and its failures, or a plain "nothing" when the period is empty', async () => {
      const tools = await api.get<Tool[]>(`/analytics/tools?limit=30&${range(30)}`);
      const top = [...tools].filter((x) => x.calls > 0).sort((a, b) => b.calls - a.calls)[0];
      const list = page.getByRole('list', { name: 'Top tools by number of calls' });
      if (top) {
        await expect(list.getByRole('listitem').first()).toContainText(top.name);
        await expect(list.getByRole('listitem').first()).toContainText(top.errors > 0 ? `${n(top.errors)} failed` : 'none failed');
        expect(await list.getByRole('listitem').count()).toBeLessThanOrEqual(5);
      } else {
        await expect(page.getByRole('main')).toContainText('No tool calls in the last 30 days.');
      }
    });

    await test.step('Needs attention and archive health agree with the vault and the sources', async () => {
      const vault = await api.get<VaultStatus>('/vault/status');
      const sources = await api.get<Source[]>('/sources');
      const errored = await api.get<Row[]>(`/sessions?errors=1&limit=50&${range(30)}`);
      const ok = sources.filter((s) => s.status === 'ok').length;
      const broken = sources.filter((s) => s.status === 'error');
      const health = page.getByRole('region', { name: 'Archive health' });
      await expect(health).toContainText(`Records${n(vault.vault.records)}`);
      await expect(health).toContainText(`${ok} of ${ok + broken.length} reading`);
      await expect(health).toContainText(vault.last_snapshot ? 'Last snapshot' : 'none yet');

      const main = page.getByRole('main');
      if (vault.last_verify === null) {
        await expect(health).toContainText('Last verifiednever');
        const item = main.getByRole('listitem').filter({ hasText: 'The vault has never been verified' });
        await expect(item.getByRole('link')).toHaveAttribute('href', '/vault');
        await expect(item).toContainText('Verify now');
      }
      if (errored.length > 0) {
        const item = main.getByRole('listitem').filter({ hasText: /sessions? with errors in the last 30 days/ });
        await expect(item).toContainText(`${errored.length}${errored.length === 50 ? '+' : ''} session`);
        await expect(item.getByRole('link')).toHaveAttribute('href', '/sessions?errors=1&days=30');
      }
      for (const s of broken) await expect(main.getByText(`${s.name} cannot be read`)).toBeVisible();
    });

    await test.step('Sources being watched and this computer', async () => {
      const sources = await api.get<Source[]>('/sources');
      const health = await api.get<{ machine?: { name: string } }>('/health');
      const list = page.getByRole('list', { name: 'Sources being watched' });
      await expect(list.getByRole('link')).toHaveCount(Math.min(5, sources.length));
      const reading = sources.find((s) => s.status === 'ok');
      expect(reading).toBeDefined();
      await expect(list.getByRole('link').first()).toHaveAttribute('href', '/settings?tab=sources');
      if (health.machine?.name) {
        await expect(page.getByRole('region', { name: 'Archive health' })).toContainText(`This computer${health.machine.name}`);
        await expect(page.getByRole('navigation', { name: 'Primary' })).toContainText(health.machine.name);
      }
    });

    await test.step('A reload keeps the period', async () => {
      await page.reload();
      await expect(page.getByRole('radio', { name: '30 days' })).toHaveAttribute('aria-checked', 'true');
    });
  });

  test('User clicks the Sessions tile and the newest session to continue, and each goes where it says', async ({ page, api }) => {
    await page.goto('/?period=30');
    await page.getByRole('region', { name: 'Period totals' }).getByRole('link', { name: /^New sessions/ }).click();
    await expect(page).toHaveURL(/\/sessions\?days=30$/); // the filter stays in the URL
    await expect(page.getByRole('combobox', { name: 'Date range' })).toContainText('30 days');

    await page.goto('/');
    const [newest] = await api.sessions();
    const first = page.getByRole('list', { name: 'Latest session in each project' }).getByRole('link').first();
    await expect(first).toContainText(newest!.title);
    await first.click();
    await expect(page.getByRole('heading', { level: 1, name: newest!.title })).toBeVisible();
  });

  test('User follows "Review sessions" and lands on the sessions filtered to errors', async ({ page, api }) => {
    const errored = await api.get<Row[]>(`/sessions?errors=1&limit=50&${range(30)}`);
    test.skip(errored.length === 0, 'the synthetic archive has no session with errors in the last 30 days');
    await page.goto('/?period=30');
    await page.getByRole('link', { name: /Review sessions$/ }).click();
    await expect(page).toHaveURL(/\/sessions\?errors=1/);
    await expect(page.getByRole('button', { name: 'Has errors' })).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByRole('table', { name: 'Sessions' }).getByRole('link', { name: errored[0]!.title }).first()).toBeVisible();
  });
});
