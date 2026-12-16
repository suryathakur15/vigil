import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { api, setTransport } from '../lib/api';
import { cost } from '../lib/format';
import { rangeForDays } from '../lib/range';
import { mockFetch } from '../mock';
import { setMockScenario } from '../mock/scenario';
import { resetStore } from '../mock/sessions';
import { clearTranscripts } from '../mock/transcript';
import { renderRoute } from '../test/render';

beforeEach(() => {
  setMockScenario('full');
  resetStore();
  clearTranscripts();
  setTransport(mockFetch);
});

afterEach(() => {
  setMockScenario(null);
  resetStore();
});

describe('Pulse', () => {
  it('shows the totals of the chosen period and keeps the period in the URL', async () => {
    const user = userEvent.setup();
    const { router } = renderRoute('/');
    const totals = await screen.findByRole('region', { name: 'Period totals' });
    const today = (await api.overview(rangeForDays(1))).current;
    await waitFor(() => expect(within(totals).getByText(cost(today.cost_micros))).toBeInTheDocument());
    expect(within(totals).getByText('vs all of yesterday')).toBeInTheDocument();
    expect(within(totals).getAllByRole('link')).toHaveLength(6);

    await user.click(screen.getByRole('radio', { name: '7 days' }));
    expect(router.state.location.search).toBe('?period=7');
    const week = (await api.overview(rangeForDays(7))).current;
    await waitFor(() => expect(within(totals).getByText(cost(week.cost_micros))).toBeInTheDocument());
    expect(within(totals).getByText('vs previous 7 days')).toBeInTheDocument();
    expect(within(totals).getByRole('link', { name: /^Errors/ })).toHaveAttribute('href', '/sessions?errors=1&days=7');
    expect(within(totals).getByRole('link', { name: /^Est\. cost/ })).toHaveAttribute('href', '/analytics?days=7');
  });

  it('lists what needs attention with a link to the place that fixes it', async () => {
    renderRoute('/?period=7');
    const heading = await screen.findByRole('heading', { name: /Needs attention/ });
    const section = heading.closest('section')!;
    expect(await within(section).findByText('GitHub Copilot cannot be read')).toBeInTheDocument();
    expect(await within(section).findByText('The vault has not been verified for over a week')).toBeInTheDocument();
    expect(await within(section).findByText(/sessions with errors in the last 7 days/)).toBeInTheDocument();
    expect(await within(section).findByText(/usage but no price/)).toBeInTheDocument();
    expect(within(section).getByRole('link', { name: /Add prices$/ })).toHaveAttribute('href', '/settings?tab=pricing');
    expect(within(section).getByRole('link', { name: /Review sessions$/ })).toHaveAttribute('href', '/sessions?errors=1&days=7');
  });

  it('offers the latest session of each project and the spend split as tabs', async () => {
    const user = userEvent.setup();
    renderRoute('/?period=30');
    const list = await screen.findByRole('list', { name: 'Latest session in each project' });
    const rows = within(list).getAllByRole('link');
    expect(rows.length).toBe(5);
    expect(rows[0]?.getAttribute('href')).toMatch(/^\/sessions\/.+/);

    expect(await screen.findByRole('list', { name: 'Top models by estimated cost' })).toBeInTheDocument();
    await user.click(screen.getByRole('tab', { name: 'By project' }));
    const projects = await screen.findByRole('list', { name: 'Top projects by estimated cost' });
    expect(within(projects).getAllByRole('listitem').length).toBeLessThanOrEqual(5);
    expect(screen.queryByRole('list', { name: 'Top models by estimated cost' })).toBeNull();
    expect(within(projects).getAllByRole('link')[0]?.getAttribute('href')).toMatch(/^\/sessions\?project=.+&days=30$/);
  });

  it('shows the sources being watched, the most active projects and this computer', async () => {
    renderRoute('/?period=30');
    const sources = await screen.findByRole('list', { name: 'Sources being watched' });
    expect(within(sources).getAllByRole('link').length).toBeLessThanOrEqual(5);
    expect(within(sources).getByText('cannot read')).toBeInTheDocument();
    expect(await screen.findByRole('list', { name: 'Most active projects' })).toBeInTheDocument();
    const health = screen.getByRole('region', { name: 'Archive health' });
    expect(await within(health).findByText('dev-laptop')).toBeInTheDocument();
    expect(within(health).getByText('Size')).toBeInTheDocument();
  });

  it('shows the same live count in the rail and in Live now, and never lists a subagent', async () => {
    renderRoute('/');
    const live = await screen.findByRole('region', { name: /Live now/ });
    await waitFor(() => expect(within(live).queryAllByRole('link', { name: /, live$/ }).length).toBeGreaterThan(0));
    const cards = within(live).getAllByRole('link', { name: /, live$/ });
    const badge = await screen.findByLabelText(/^\d+ live sessions$/);
    expect(badge).toHaveAccessibleName(`${cards.length} live sessions`);
    const all = await api.sessions({ subagents: true, limit: 60 });
    const subagentTitles = new Set(all.items.filter((x) => x.relation === 'subagent').map((x) => `${x.title || 'Untitled session'}, live`));
    for (const card of cards) expect(subagentTitles.has(card.getAttribute('aria-label') ?? '')).toBe(false);
  });

  it('explains what Vigil is watching when the archive is brand new', async () => {
    setMockScenario('empty');
    resetStore();
    renderRoute('/');
    expect(await screen.findByRole('heading', { name: 'Your archive is empty, and Vigil is watching' })).toBeInTheDocument();
    const watching = await screen.findByRole('list', { name: 'Folders Vigil is watching' });
    expect(within(watching).getByText('/Users/dev/.claude/projects')).toBeInTheDocument();
    expect(within(watching).getAllByText('Watching, nothing yet').length).toBeGreaterThan(3);
    expect(screen.queryByRole('region', { name: 'Period totals' })).toBeNull();
    expect(screen.queryByRole('heading', { name: /Needs attention/ })).toBeNull();
    expect(within(screen.getByRole('region', { name: 'Archive health' })).getByText('never')).toBeInTheDocument();
  });
});
