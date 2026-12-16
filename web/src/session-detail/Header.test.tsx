import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it } from 'vitest';
import { setTransport } from '../lib/api';
import { mockFetch } from '../mock';
import { MARATHON_ID, resetStore } from '../mock/sessions';
import { renderRoute } from '../test/render';

beforeEach(() => {
  window.localStorage.clear();
  resetStore();
  setTransport(mockFetch);
});

describe('Session header', () => {
  it('replaces the top bar on a session page, which keeps it on other screens', async () => {
    renderRoute(`/sessions/${encodeURIComponent(MARATHON_ID)}`, mockFetch);
    await screen.findByRole('button', { name: 'Show session details' });
    expect(screen.queryByPlaceholderText(/Search every session/)).not.toBeInTheDocument();
    await waitFor(() => expect(document.title).toMatch(/ · Vigil$/));
    expect(document.title).not.toBe('Vigil');
  });

  it('keeps the top bar on the sessions list', async () => {
    renderRoute('/sessions', mockFetch);
    expect(await screen.findByPlaceholderText(/Search every session/)).toBeInTheDocument();
  });

  it('starts collapsed, expands on request and remembers the choice', async () => {
    const user = userEvent.setup();
    renderRoute(`/sessions/${encodeURIComponent(MARATHON_ID)}`, mockFetch);
    const show = await screen.findByRole('button', { name: 'Show session details' });
    expect(show).toHaveAttribute('aria-expanded', 'false');
    // Folded details are inert: out of the tab order and hidden from assistive technology.
    expect(screen.getByText('Tool calls').closest('[inert]')).not.toBeNull();

    await user.click(show);
    const hide = screen.getByRole('button', { name: 'Hide session details' });
    expect(hide).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByText('Tool calls').closest('[inert]')).toBeNull();
    expect(JSON.parse(window.localStorage.getItem('vigil.prefs.v1') ?? '{}')).toMatchObject({ sessionHeader: 'expanded' });

    await user.click(hide);
    expect(JSON.parse(window.localStorage.getItem('vigil.prefs.v1') ?? '{}')).toMatchObject({ sessionHeader: 'compact' });
  });
});
