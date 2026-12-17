import type { Page } from '@playwright/test';
import { expect, sessionPath, test, type Message } from './fixtures';

const feed = (page: Page) => page.getByRole('feed', { name: 'Session timeline' });
const n = (v: number): string => v.toLocaleString('en-US');

test.describe('Session detail', () => {
  test('User reads a session: messages, tool calls and per-message usage', async ({ page, api }) => {
    const session = await api.longestSession();
    const messages = await api.messages(session.id);

    await page.goto(sessionPath(session.id));
    await expect(page.getByRole('heading', { level: 1, name: session.title })).toBeVisible();
    await expect(page.getByRole('definition').first()).toHaveText(n(session.message_count));
    await expect(feed(page).getByRole('article').first()).toBeVisible();

    await test.step('The session opens on its latest message', async () => {
      // The whole history has loaded and the view sits at the end of it.
      const fromEnd = (): Promise<number> =>
        page.evaluate(() => {
          const el = document.getElementById('timeline');
          return el && el.scrollTop > 0 ? el.scrollHeight - el.scrollTop - el.clientHeight : Number.POSITIVE_INFINITY;
        });
      await expect.poll(fromEnd, { timeout: 20_000 }).toBeLessThan(200);
    });

    await test.step('Home jumps back to the first message', async () => {
      await page.keyboard.press('Home');
      await expect.poll(() => page.evaluate(() => document.getElementById('timeline')?.scrollTop ?? -1)).toBeLessThan(40);
    });

    await test.step('Verify the first prompt and the first reply are rendered', async () => {
      const prompt = messages.find((m) => m.role === 'user' && m.parts.some((p) => p.kind === 'text'));
      const reply = messages.find((m) => m.role === 'assistant' && m.parts.some((p) => p.kind === 'text'));
      expect(prompt && reply).toBeTruthy();
      const text = (m: Message): string => m.parts.find((p) => p.kind === 'text')!.text.slice(0, 60);
      await expect(feed(page).getByText(text(prompt!)).first()).toBeVisible();
      await expect(feed(page).getByText(text(reply!)).first()).toBeVisible();
    });

    await test.step('Verify a tool call row is rendered with its outcome', async () => {
      const call = messages.flatMap((m) => m.parts).find((p) => p.kind === 'tool_call' && p.tool_name);
      expect(call).toBeDefined();
      const row = feed(page).getByRole('button', { name: new RegExp(`^${call!.tool_name} .*(succeeded|failed)$`) }).first();
      await expect(row).toBeVisible();
      await row.click();
      await expect(row).toHaveAttribute('aria-expanded', 'true');
    });

    await test.step('Verify the usage and cost line of an assistant message', async () => {
      const withUsage = messages.find((m) => m.role === 'assistant' && m.usage && m.usage.cost_micros > 0);
      expect(withUsage).toBeDefined();
      const u = withUsage!.usage!;
      const line = feed(page).getByLabel(new RegExp(`^Tokens for this message: ${n(u.in)} in, ${n(u.out)} out\\. Estimated cost: \\$\\d`)).first();
      await expect(line).toBeVisible();
      await expect(line).toContainText(/\d in/);
      await expect(line).toContainText(/\$\d+\.\d{2}/);
    });
  });

  test('User opens the raw record of a message', async ({ page, api }) => {
    const session = await api.longestSession();
    const [first] = await api.messages(session.id, 5);
    const raw = await api.get<{ seq: number; raw: string; key: string }>(`/raw/${first!.vault_seq}`);

    await page.goto(sessionPath(session.id));
    const article = feed(page).getByRole('article').first();
    await article.hover();
    await article.getByRole('button', { name: 'Show the raw record' }).click();

    await expect(page.getByRole('heading', { name: 'Record', exact: true })).toBeVisible();
    await expect(page.getByText('Vault record')).toBeVisible();
    await expect(page.getByText(`#${n(raw.seq)}`, { exact: true })).toBeVisible();
    await expect(page.getByText(raw.key, { exact: true })).toBeVisible();
    // The record is shown as the tool wrote it: its own session id is in the JSON.
    await expect(page.getByText(/"sessionId"/).first()).toBeVisible();
  });

  test('User reloads a deep link and lands on the same message', async ({ page, api }) => {
    const session = await api.longestSession();
    // A message on the third page of 200, so the link only works if older pages are walked.
    const all = await api.get<Message[]>(`/sessions/${encodeURIComponent(session.id)}/messages?tail=150`);
    const target = all.find((m) => m.role === 'user' && m.parts.some((p) => p.kind === 'text'))!;
    const marker = (): ReturnType<Page['getByText']> => feed(page).getByText(new RegExp(`^#${target.seq} ·`)).first();

    await page.goto(`${sessionPath(session.id)}?m=${target.seq}`);
    await expect(page.getByRole('heading', { level: 1, name: session.title })).toBeVisible();
    await expect(marker()).toBeInViewport({ timeout: 20_000 });

    await page.reload();
    await expect(page).toHaveURL(new RegExp(`m=${target.seq}$`));
    await expect(page.getByRole('heading', { level: 1, name: session.title })).toBeVisible();
    await expect(marker()).toBeInViewport({ timeout: 20_000 });
    await expect(feed(page).getByText(target.parts.find((p) => p.kind === 'text')!.text.slice(0, 50)).first()).toBeInViewport();
  });
});
