import { expect, test } from './fixtures';

type Hit = { session_id: string; title: string; message_seq: number; snippet: string };

test.describe('Search', () => {
  test('User searches for a word, sees highlighted hits and opens one at the message', async ({ page, api }) => {
    const hits = await api.get<Hit[]>('/search?q=vault&limit=50');
    expect(hits.length).toBeGreaterThan(0);
    const top = hits[0]!;

    await page.goto('/search');
    const box = page.getByRole('main').getByRole('textbox', { name: 'Search every session' });
    await box.fill('vault');
    await box.press('Enter');

    const results = page.getByRole('region', { name: 'Results' });
    const items = results.getByRole('listitem');
    await expect(items).toHaveCount(hits.length);
    await expect(page).toHaveURL(/[?&]q=vault/);

    await test.step('Verify snippets highlight the matched word', async () => {
      const first = items.first();
      await expect(first).toContainText(top.title);
      const marks = first.locator('mark');
      expect(await marks.count()).toBe(top.snippet.split('\u0001').length - 1);
      for (const text of await marks.allTextContents()) expect(text.toLowerCase()).toBe('vault');
      // Marker bytes from the API never reach the page.
      const shown = (await results.textContent()) ?? '';
      expect(shown.includes('\u0001') || shown.includes('\u0002')).toBe(false);
    });

    await test.step('Open the first hit and land on its message', async () => {
      await items.first().getByRole('link').click();
      await expect(page).toHaveURL(new RegExp(`/sessions/${encodeURIComponent(top.session_id)}\\?m=${top.message_seq}$`));
      await expect(page.getByRole('heading', { level: 1, name: top.title })).toBeVisible();
      const feed = page.getByRole('feed', { name: 'Session timeline' });
      await expect(feed.getByText(new RegExp(`^#${top.message_seq} ·`)).first()).toBeInViewport({ timeout: 20_000 });
    });
  });
});
