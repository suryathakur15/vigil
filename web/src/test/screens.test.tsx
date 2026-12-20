import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { api, setTransport } from '../lib/api';
import { mockFetch, resetMachine } from '../mock';
import { getStore, MARATHON_ID, ORCHESTRATOR_ID, resetStore } from '../mock/sessions';
import { clearTranscripts } from '../mock/transcript';
import { failingTransport, renderRoute } from './render';

// uPlot draws on a canvas, which jsdom does not implement.
vi.mock('uplot', () => ({
  default: class {
    static paths = { bars: () => () => null, stepped: () => () => null, linear: () => () => null };
    setSize(): void {}
    setData(): void {}
    destroy(): void {}
  },
}));

const marathon = `/sessions/${encodeURIComponent(MARATHON_ID)}`;

beforeEach(() => {
  resetMachine();
  resetStore();
  clearTranscripts();
  setTransport(mockFetch);
});

describe('screens render against the mock API', () => {
  it('Pulse shows live sessions, period totals and the dashboard cards', async () => {
    renderRoute('/');
    expect(await screen.findByRole('heading', { name: 'Pulse' })).toBeInTheDocument();
    await waitFor(() => expect(screen.getAllByRole('link', { name: /, live$/ }).length).toBe(3));
    expect(await within(screen.getByRole('region', { name: 'Period totals' })).findByText('Est. cost')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Continue where you left off' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Spend' })).toBeInTheDocument();
    expect(await screen.findByText('Fact of the day')).toBeInTheDocument();
    expect(screen.getByRole('region', { name: 'Archive health' })).toBeInTheDocument();
  });

  it('Sessions lists rows, groups them and filters by title', async () => {
    const user = userEvent.setup();
    renderRoute('/sessions');
    const table = await screen.findByRole('table', { name: 'Sessions' });
    expect(within(table).getByText('Today')).toBeInTheDocument();
    expect(within(table).getAllByRole('checkbox').length).toBeGreaterThan(3);
    await user.type(screen.getByRole('textbox', { name: 'Filter by title' }), 'zzz-no-such-title');
    expect(await screen.findByText('No sessions match these filters')).toBeInTheDocument();
  });

  it('Sessions applies ?project= from a link and keyboard selection works', async () => {
    const user = userEvent.setup();
    renderRoute(`/sessions?project=${encodeURIComponent('/Users/dev/code/orbit-api')}`);
    const table = await screen.findByRole('table', { name: 'Sessions' });
    await waitFor(() => expect(screen.getByRole('combobox', { name: 'Project' })).toHaveTextContent('orbit-api'));
    await user.keyboard('jx');
    expect(await screen.findByText('1 selected')).toBeInTheDocument();
    expect(within(table).getAllByRole('checkbox', { checked: true })).toHaveLength(1);
  });

  it('Sessions keeps its filters in the URL: links keep them, changes write them, a bare visit restores the last choice', async () => {
    const user = userEvent.setup();
    const first = renderRoute(`/sessions?project=${encodeURIComponent('/Users/dev/code/orbit-api')}&errors=1`);
    await screen.findByRole('table', { name: 'Sessions' });
    // The link's filters stay in the address bar, so Back and reload keep them.
    expect(first.router.state.location.search).toBe(`?project=${encodeURIComponent('/Users/dev/code/orbit-api')}&errors=1`);
    await user.click(screen.getByRole('button', { name: /Has errors/ }));
    await waitFor(() => expect(first.router.state.location.search).toBe(`?project=${encodeURIComponent('/Users/dev/code/orbit-api')}`));
    first.unmount();

    const again = renderRoute('/sessions');
    await screen.findByRole('table', { name: 'Sessions' });
    await waitFor(() => expect(again.router.state.location.search).toBe(`?project=${encodeURIComponent('/Users/dev/code/orbit-api')}`));
    expect(screen.getByRole('combobox', { name: 'Project' })).toHaveTextContent('orbit-api');
  });

  it('Sessions turns a filter off again when its chip is pressed twice', async () => {
    const user = userEvent.setup();
    const { router } = renderRoute('/sessions');
    await screen.findByRole('table', { name: 'Sessions' });
    const chip = screen.getByRole('button', { name: /Has errors/ });
    await user.click(chip);
    await waitFor(() => expect(router.state.location.search).toBe('?errors=1'));
    expect(chip).toHaveAttribute('aria-pressed', 'true');
    await user.click(chip);
    await waitFor(() => expect(chip).toHaveAttribute('aria-pressed', 'false'));
    expect(router.state.location.search).toBe('');
    expect(JSON.parse(window.localStorage.getItem('vigil.prefs.v1') ?? '{}')).toMatchObject({ sessionFilters: { errors: false } });
  });

  it('Sessions applies ?client= from the palette command and lists only Desktop sessions', async () => {
    renderRoute('/sessions?client=Claude%20Desktop');
    const table = await screen.findByRole('table', { name: 'Sessions' });
    await waitFor(() => expect(JSON.parse(window.localStorage.getItem('vigil.prefs.v1') ?? '{}')).toMatchObject({ sessionFilters: { client: 'Claude Desktop' } }));
    await waitFor(() => expect(within(table).getAllByText('Desktop').length).toBeGreaterThan(0));
    const rows = within(table).getAllByRole('row').slice(1).filter((r) => r.querySelector('a[href^="/sessions/"]'));
    for (const r of rows) expect(within(r).getByText('Desktop')).toBeInTheDocument();
  });

  it('Session detail shows the header, timeline rows and expands a tool call', async () => {
    const user = userEvent.setup();
    renderRoute(marathon);
    expect(await screen.findByRole('heading', { name: /Marathon: migrate the storage engine/ })).toBeInTheDocument();
    expect(screen.getByText('5,000')).toBeInTheDocument();
    const feed = await screen.findByRole('feed', { name: 'Session timeline' });
    expect(within(feed).getAllByText('You').length).toBeGreaterThan(0);
    // Virtualised: far fewer rows are mounted than the session has messages.
    expect(within(feed).getAllByRole('article').length).toBeLessThan(80);
    const tool = within(feed).getAllByRole('button', { expanded: false }).find((b) => /Bash|Read|Edit|Grep|Write|Glob|Task|TodoWrite/.test(b.textContent ?? ''));
    expect(tool).toBeDefined();
    await user.click(tool!);
    expect(tool).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByRole('scrollbar', { name: /Session overview/ })).toBeInTheDocument();
  });

  it('Session detail opens the raw record in the inspector', async () => {
    const user = userEvent.setup();
    renderRoute(marathon);
    const feed = await screen.findByRole('feed', { name: 'Session timeline' });
    await user.click(within(feed).getAllByRole('button', { name: 'Show the raw record' })[0]!);
    const inspector = await screen.findByRole('complementary', { name: 'Inspector' });
    expect(await within(inspector).findByText('Original record')).toBeInTheDocument();
    expect(within(inspector).getByText('Vault location')).toBeInTheDocument();
  });

  it('Pulse describes what a long live session is doing, from its tail', async () => {
    renderRoute('/');
    const cards = await screen.findAllByRole('link', { name: /, live$/ });
    // Every live card gets a specific line, including the 1,400-message one; "active" was the old fallback.
    await waitFor(() => {
      for (const c of cards) expect(within(c).queryByText('active')).toBeNull();
    });
  });

  it('Session detail shows tokens and cost per message', async () => {
    renderRoute(marathon);
    const feed = await screen.findByRole('feed', { name: 'Session timeline' });
    const lines = await within(feed).findAllByLabelText(/^Tokens for this message: [\d,]+ in, [\d,]+ out\. Estimated cost: \$/);
    expect(lines.length).toBeGreaterThan(0);
    expect(lines[0]).toHaveTextContent(/in.*out/);
  });

  it('Session detail keeps resumes and forks in the header and moves subagents into the timeline', async () => {
    renderRoute(`/sessions/${encodeURIComponent(ORCHESTRATOR_ID)}`);
    const family = await screen.findByRole('navigation', { name: 'Related sessions' });
    expect(within(family).getAllByRole('link')).toHaveLength(2);
    expect(within(family).getByText(/3 subagents inline in the timeline/)).toBeInTheDocument();
    expect(within(family).queryByText(/Subagent:/)).toBeNull();

    expect(await screen.findByRole('feed', { name: 'Session timeline' })).toBeInTheDocument();
  });

  it('Session detail reports a missing session with a retry', async () => {
    renderRoute('/sessions/nope%3Amissing');
    expect(await screen.findByText('Could not open this session')).toBeInTheDocument();
    expect(screen.getByText('session not found')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Retry' })).toBeInTheDocument();
  });

  it('Search shows highlighted results and parsed filter chips', async () => {
    renderRoute('/search?q=tool%3Aclaudecode%20backoff');
    expect(await screen.findByText(/Tool: Claude Code/)).toBeInTheDocument();
    const results = await screen.findByRole('region', { name: 'Results' });
    await waitFor(() => expect(within(results).getAllByRole('listitem').length).toBeGreaterThan(0));
    expect(results.querySelectorAll('mark').length).toBeGreaterThan(0);
    const first = within(results).getAllByRole('link')[0];
    expect(first?.getAttribute('href')).toMatch(/^\/sessions\/claudecode%3A.+\?m=\d+$/);
  });

  it('Search can list the newest matches first and keeps that order in the URL', async () => {
    const user = userEvent.setup();
    const calls = vi.fn(mockFetch);
    const { router } = renderRoute('/search?q=backoff', calls);
    const order = await screen.findByRole('radiogroup', { name: 'Order' });
    expect(within(order).getByRole('radio', { name: 'Best match' })).toHaveAttribute('aria-checked', 'true');
    await user.click(within(order).getByRole('radio', { name: 'Newest' }));
    expect(router.state.location.search).toBe('?q=backoff&sort=newest');
    await waitFor(() => expect(calls.mock.calls.some((c) => String(c[0]).includes('/search?') && String(c[0]).includes('sort=newest'))).toBe(true));
    const results = screen.getByRole('region', { name: 'Results' });
    await waitFor(() => expect(within(results).getAllByRole('listitem').length).toBeGreaterThan(0));
  });

  it('Analytics renders its cards', async () => {
    renderRoute('/analytics');
    expect(await screen.findByRole('heading', { name: 'Analytics' })).toBeInTheDocument();
    await waitFor(() => expect(screen.getAllByText(/claude-sonnet-4-5/).length).toBeGreaterThan(0));
    expect(screen.getAllByRole('radiogroup').length).toBeGreaterThan(1);
  });

  it('Projects lists every project', async () => {
    renderRoute('/projects');
    expect(await screen.findByRole('heading', { name: 'Projects' })).toBeInTheDocument();
    expect(await screen.findByText('orbit-api')).toBeInTheDocument();
    expect(screen.getByText('lantern-web')).toBeInTheDocument();
  });

  it('Facts shows fact cards', async () => {
    renderRoute('/facts');
    expect(await screen.findByText('Longest streak')).toBeInTheDocument();
    expect(screen.getByText('Night-owl score')).toBeInTheDocument();
    // Facts about one session link to it instead of printing its id.
    const longest = screen.getByText('Longest session').closest('article');
    if (!longest) throw new Error('no Longest session card');
    const link = within(longest).getByRole('link', { name: /.+/ });
    expect(link.getAttribute('href')).toMatch(/^\/sessions\/[^/]+$/);
    expect(longest.textContent).not.toMatch(/claudecode:|codex:|cursor:/);
  });

  it('Vault shows status and runs a verification', async () => {
    const user = userEvent.setup();
    renderRoute('/vault');
    const verify = await screen.findByRole('button', { name: /Verify now/ });
    await user.click(verify);
    await waitFor(() => expect(screen.getAllByText(/verif/i).length).toBeGreaterThan(1));
    expect(screen.getByRole('button', { name: /Snapshot now/ })).toBeInTheDocument();
  });

  it('Settings changes the theme and persists it', async () => {
    const user = userEvent.setup();
    renderRoute('/settings');
    const light = await screen.findByRole('radio', { name: /light/i });
    await user.click(light);
    expect(document.documentElement.dataset.theme).toBe('light');
    expect(JSON.parse(window.localStorage.getItem('vigil.prefs.v1') ?? '{}')).toMatchObject({ theme: 'light' });
    await user.click(screen.getByRole('tab', { name: 'Sources' }));
    expect(await screen.findByText('Claude Code')).toBeInTheDocument();
  });

  it('Settings: the update check is off until turned on, then the rail says a new version is out', async () => {
    const user = userEvent.setup();
    renderRoute('/settings?tab=system');
    const toggle = await screen.findByRole('switch', { name: 'Check for updates' });
    expect(toggle).not.toBeChecked();
    expect(screen.getByText('Vigil runs on this machine and makes no outbound network calls.')).toBeInTheDocument();
    expect(screen.queryByRole('complementary', { name: 'Update available' })).not.toBeInTheDocument();
    await user.click(toggle);
    expect(await screen.findByRole('complementary', { name: 'Update available' })).toHaveTextContent('Vigil 1.0.3 is available');
    expect(screen.getByText(/Vigil 1\.0\.3 is available \(you have 1\.0\.2\)/)).toBeInTheDocument();
    expect(screen.getByText(/Its only outbound call is the daily update check you turned on/)).toBeInTheDocument();
  });

  /** Dollar amounts a reader could see (cells kept for the table layout are marked hidden). */
  const visibleDollars = (): string[] =>
    screen
      .queryAllByText(/\$\d/)
      .filter((e) => !e.closest('[hidden]'))
      .map((e) => e.textContent ?? '');

  it('a run waiting for approval is announced on every screen, and can be answered there', async () => {
    const user = userEvent.setup();
    const target = getStore()
      .all()
      .find((x) => x.source === 'claudecode' && x.relation === '' && Date.now() - x.last_at > 2 * 60_000);
    if (!target) throw new Error('no idle Claude Code session');
    await api.sendPrompt(target.id, { prompt: 'check it', permission_mode: 'default', force: false, model: '', effort: '', budget_usd: 0, images: [] });
    renderRoute('/sessions');
    const card = await screen.findByRole('group', { name: /^Approval needed: Bash in / }, { timeout: 4000 });
    expect(within(card).getByText('pnpm test')).toBeInTheDocument();
    await waitFor(() => expect(document.title).toMatch(/^\(1\) /));
    await user.click(within(card).getByRole('button', { name: 'Allow' }));
    await waitFor(() => expect(screen.queryByRole('group', { name: /^Approval needed/ })).not.toBeInTheDocument());
    await waitFor(() => expect(document.title).not.toMatch(/^\(\d+\) /));
  });

  it('Settings can hide costs everywhere: the views are removed, not shown as $0', async () => {
    const user = userEvent.setup();
    const { unmount } = renderRoute('/settings');
    await user.click(await screen.findByRole('switch', { name: 'Show costs' }));
    expect(document.documentElement.dataset.cost).toBe('hidden');
    expect(JSON.parse(window.localStorage.getItem('vigil.prefs.v1') ?? '{}')).toMatchObject({ showCost: false });
    unmount();

    const pulse = renderRoute('/');
    const totals = await screen.findByRole('region', { name: 'Period totals' });
    await within(totals).findByText('Tokens');
    expect(within(totals).queryByText('Est. cost')).not.toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Spend' })).not.toBeInTheDocument();
    expect(visibleDollars()).toEqual([]);
    pulse.unmount();

    const sessions = renderRoute('/sessions');
    await screen.findAllByRole('row');
    expect(screen.queryByRole('columnheader', { name: 'Cost' })).not.toBeInTheDocument();
    expect(screen.getByRole('columnheader', { name: 'Tokens' })).toBeInTheDocument();
    expect(visibleDollars()).toEqual([]);
    sessions.unmount();

    renderRoute('/analytics');
    await screen.findByText('New sessions');
    expect(screen.queryByText('Estimated cost')).not.toBeInTheDocument();
    expect(screen.queryByRole('radio', { name: 'Cost' })).not.toBeInTheDocument();
    expect(visibleDollars()).toEqual([]);
  });

  it('Settings applies appearance choices to the page', async () => {
    const user = userEvent.setup();
    renderRoute('/settings');
    await user.click(await screen.findByRole('radio', { name: 'Plain' }));
    await user.click(screen.getByRole('radio', { name: 'Outline' }));
    await user.click(screen.getByRole('radio', { name: 'Sharp' }));
    await user.click(screen.getByRole('radio', { name: 'Large' }));
    const root = document.documentElement.dataset;
    expect([root.backdrop, root.buttons, root.corners, root.text]).toEqual(['plain', 'outline', 'sharp', 'large']);
    await user.click(screen.getByRole('button', { name: 'Reset appearance' }));
    expect([root.backdrop, root.buttons, root.corners, root.text]).toEqual(['aurora', 'solid', 'rounded', 'default']);
  });

  it('Settings shows Claude Desktop as a source that tags sessions, with the daemon names and plurals', async () => {
    const user = userEvent.setup();
    renderRoute('/settings');
    await user.click(await screen.findByRole('tab', { name: 'Sources' }));
    const row = (await screen.findByText('Claude Desktop')).closest('li');
    if (!row) throw new Error('no Claude Desktop row');
    expect(within(row).getByText('Tagging')).toBeInTheDocument();
    expect(within(row).getByText(/^Tags \d+ sessions?$/)).toBeInTheDocument();
    expect(within(row).queryByText('No data')).not.toBeInTheDocument();
    expect(screen.getByText('Codex CLI')).toBeInTheDocument();
    expect(screen.queryByText(/\b1 sessions\b|\b1 messages\b/)).not.toBeInTheDocument();
  });

  it('Settings edits price overrides: add from an unpriced model, validate, save, discard', async () => {
    const user = userEvent.setup();
    renderRoute('/settings?tab=pricing');
    expect(await screen.findByText(/estimates in US dollars per million tokens/)).toBeInTheDocument();
    expect(screen.getByText(/Saving recomputes every stored cost/)).toBeInTheDocument();
    expect(screen.getByText('/Users/dev/.vigil/prices.json')).toBeInTheDocument();
    expect(screen.getByRole('table', { name: 'Bundled prices, read-only' })).toBeInTheDocument();
    const save = screen.getByRole('button', { name: 'Save prices' });
    expect(save).toBeDisabled();

    await user.click(await screen.findByRole('button', { name: 'Add a price for local-qwen-coder' }));
    expect(screen.getByRole('textbox', { name: 'Match text, override 1' })).toHaveValue('local-qwen-coder');
    expect(screen.queryByRole('button', { name: 'Add a price for local-qwen-coder' })).toBeNull();

    // Prices are blank: saving is refused on the client and says why.
    await user.click(save);
    expect(await screen.findByText(/Override 1: Input must be a number from 0 to 100000/)).toBeInTheDocument();
    for (const f of ['Input', 'Output', 'Cache read', 'Cache write']) {
      await user.type(screen.getByRole('textbox', { name: new RegExp(`^${f} price .* override 1$`) }), '2');
    }
    await user.click(save);
    expect(await screen.findByText(/Saved\. Stored costs were recomputed/)).toBeInTheDocument();
    expect(screen.getByRole('textbox', { name: 'Match text, override 1' })).toHaveValue('local-qwen-coder');
    await waitFor(() => expect(screen.queryByText('No price')).toBeNull());

    // Discard throws an unsaved edit away; delete + save removes the override again.
    await user.click(screen.getByRole('button', { name: 'Add row' }));
    expect(screen.getByText('Unsaved changes')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Discard' }));
    expect(screen.queryByRole('textbox', { name: 'Match text, override 2' })).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Delete override 1' }));
    await user.click(screen.getByRole('button', { name: 'Save prices' }));
    expect(await screen.findByText(/No overrides\./)).toBeInTheDocument();
    expect(await screen.findByRole('button', { name: 'Add a price for local-qwen-coder' })).toBeInTheDocument();
  });

  it('Settings shows the server message when a save is rejected', async () => {
    const user = userEvent.setup();
    const rejecting: typeof mockFetch = async (input, init) =>
      init?.method === 'PUT'
        ? new Response(JSON.stringify({ data: null, error: { code: 'bad_request', message: 'prices file is not writable' }, meta: {} }), { status: 400 })
        : mockFetch(input, init);
    renderRoute('/settings?tab=pricing', rejecting);
    await user.click(await screen.findByRole('button', { name: 'Add row' }));
    await user.type(screen.getByRole('textbox', { name: 'Match text, override 1' }), 'foo');
    for (const f of ['Input', 'Output', 'Cache read', 'Cache write']) {
      await user.type(screen.getByRole('textbox', { name: new RegExp(`^${f} price .* override 1$`) }), '1');
    }
    await user.click(screen.getByRole('button', { name: 'Save prices' }));
    expect(await screen.findByText('Could not save prices: prices file is not writable')).toBeInTheDocument();
    expect(screen.getByText('Unsaved changes')).toBeInTheDocument();
  });

  it('Settings keeps the tab in the URL and keeps unsaved price edits across tabs', async () => {
    const user = userEvent.setup();
    const { router } = renderRoute('/settings');
    expect(await screen.findByRole('tab', { name: 'Appearance' })).toHaveAttribute('aria-selected', 'true');
    await user.click(screen.getByRole('tab', { name: 'Pricing' }));
    expect(router.state.location.search).toBe('?tab=pricing');
    await user.click(await screen.findByRole('button', { name: 'Add row' }));
    await user.type(screen.getByRole('textbox', { name: 'Match text, override 1' }), 'draft-model');
    await user.click(screen.getByRole('tab', { name: 'Appearance' }));
    expect(router.state.location.search).toBe('');
    expect(screen.queryByRole('textbox', { name: 'Match text, override 1' })).toBeNull();
    await user.click(screen.getByRole('tab', { name: 'Pricing' }));
    expect(screen.getByRole('textbox', { name: 'Match text, override 1' })).toHaveValue('draft-model');
  });

  it('Analytics opens the tab named in the URL', async () => {
    renderRoute('/analytics?tab=activity');
    expect(await screen.findByRole('tab', { name: 'Activity' })).toHaveAttribute('aria-selected', 'true');
    expect(await screen.findByRole('heading', { name: 'Activity calendar' })).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Cache hit rate' })).toBeNull();
  });

  it('Settings renames this computer and the shell shows the new name', async () => {
    const user = userEvent.setup();
    renderRoute('/settings?tab=system');
    const input = await screen.findByRole('textbox', { name: 'Name of this computer' });
    expect(input).toHaveValue('dev-laptop');
    expect(screen.getByText('mock-3f9a2c71d04e')).toBeInTheDocument();
    const save = screen.getByRole('button', { name: 'Save name' });
    expect(save).toBeDisabled();
    await user.clear(input);
    expect(screen.getByText('Enter a name.')).toBeInTheDocument();
    expect(save).toBeDisabled();
    await user.type(input, 'studio-mac');
    await user.click(save);
    expect(await screen.findByText('Saved.')).toBeInTheDocument();
    await waitFor(() => expect(within(screen.getByRole('navigation', { name: 'Primary' })).getByText(/· studio-mac$/)).toBeInTheDocument());
  });

  it('Gallery renders the component set', async () => {
    renderRoute('/gallery');
    expect(await screen.findByRole('heading', { name: /gallery/i, level: 1 })).toBeInTheDocument();
    expect(screen.getAllByRole('button').length).toBeGreaterThan(10);
  });
});

describe('app shell', () => {
  it('opens the command palette with Ctrl+K and navigates', async () => {
    const user = userEvent.setup();
    const { router } = renderRoute('/facts');
    await screen.findByText('Longest streak');
    await user.keyboard('{Control>}k{/Control}');
    const input = await screen.findByRole('combobox', { name: 'Command' });
    await user.type(input, 'vault');
    await user.keyboard('{Enter}');
    await waitFor(() => expect(router.state.location.pathname).toBe('/vault'));
  });

  it('finds a session by title in the palette and switches density', async () => {
    const user = userEvent.setup();
    const { router } = renderRoute('/facts');
    await screen.findByText('Longest streak');
    await user.keyboard('{Control>}k{/Control}');
    await user.type(await screen.findByRole('combobox', { name: 'Command' }), 'Marathon');
    await user.click(await screen.findByRole('option', { name: /Marathon: migrate/ }));
    await waitFor(() => expect(router.state.location.pathname).toContain('mock-marathon'));
    await user.keyboard('{Control>}k{/Control}');
    await user.type(await screen.findByRole('combobox', { name: 'Command' }), 'density compact');
    await user.keyboard('{Enter}');
    expect(document.documentElement.dataset.density).toBe('compact');
  });

  it('navigates with g chords and shows the shortcut sheet with ?', async () => {
    const user = userEvent.setup();
    const { router } = renderRoute('/facts');
    await screen.findByText('Longest streak');
    await user.keyboard('gs');
    await waitFor(() => expect(router.state.location.pathname).toBe('/sessions'));
    await user.keyboard('?');
    expect(await screen.findByRole('dialog', { name: 'Keyboard shortcuts' })).toBeInTheDocument();
  });

  it('shows an error state with retry when the API fails', async () => {
    renderRoute('/projects', failingTransport(500, 'internal', 'index is locked'));
    expect(await screen.findByText('index is locked')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Retry' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Copy details' })).toBeInTheDocument();
  });
});
