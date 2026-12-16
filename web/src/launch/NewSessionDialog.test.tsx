import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { setTransport } from '../lib/api';
import { mockFetch } from '../mock';
import { resetStore } from '../mock/sessions';
import { renderRoute } from '../test/render';

beforeEach(() => {
  resetStore();
  setTransport(mockFetch);
});

const launches = (calls: ReturnType<typeof vi.fn>): unknown[] => calls.mock.calls.filter((c) => String(c[0]).endsWith('/launch'));

async function openDialog(): Promise<{ user: ReturnType<typeof userEvent.setup>; dialog: HTMLElement; calls: ReturnType<typeof vi.fn> }> {
  const user = userEvent.setup();
  const calls = vi.fn(mockFetch);
  renderRoute('/facts', calls);
  await screen.findByText('Longest streak');
  await user.click(screen.getByRole('button', { name: 'New session' }));
  const dialog = await screen.findByRole('dialog', { name: 'New session' });
  await within(dialog).findByRole('radiogroup', { name: 'Tool' });
  return { user, dialog, calls };
}

describe('New session dialog', () => {
  it('has the tool list before the first click, so the first opening shows the form at once', async () => {
    const user = userEvent.setup();
    const calls = vi.fn(mockFetch);
    renderRoute('/facts', calls);
    await screen.findByText('Longest streak');
    await waitFor(() => expect(calls.mock.calls.some((c) => String(c[0]).endsWith('/launch/tools'))).toBe(true));
    await user.click(screen.getByRole('button', { name: 'New session' }));
    const dialog = screen.getByRole('dialog', { name: 'New session' });
    expect(within(dialog).queryByText(/Checking which tools/)).not.toBeInTheDocument();
    expect(within(dialog).getByRole('radiogroup', { name: 'Tool' })).toBeInTheDocument();
  });

  it('lists the tools, disables the one that is not installed and starts nothing until asked', async () => {
    const { user, dialog, calls } = await openDialog();
    expect(within(dialog).getByRole('radio', { name: /^Claude Code/ })).toHaveAttribute('aria-checked', 'true');
    expect(within(dialog).getByRole('radio', { name: /Gemini CLI.*not installed/ })).toBeDisabled();
    expect(within(dialog).getByRole('checkbox', { name: 'Open a Terminal window' })).toBeChecked();
    expect(within(dialog).getByRole('textbox', { name: /First prompt/ })).toHaveValue('');

    await user.click(within(dialog).getByRole('button', { name: 'Start session' }));
    expect(within(dialog).getByText('Choose or type a folder.')).toBeInTheDocument();
    expect(launches(calls)).toHaveLength(0);
  });

  it('disables the first prompt for a tool that cannot take one, and says why', async () => {
    const { user, dialog } = await openDialog();
    await user.click(within(dialog).getByRole('radio', { name: /^Cursor/ }));
    expect(within(dialog).getByRole('textbox', { name: /First prompt/ })).toBeDisabled();
    expect(within(dialog).getByText(/Cursor cannot be given a first prompt/)).toBeInTheDocument();
  });

  it('shows the tool and folder before starting, then the tmux session and the attach command', async () => {
    const { user, dialog, calls } = await openDialog();
    await user.type(within(dialog).getByRole('combobox', { name: 'Folder' }), '/Users/dev/code/orbit-api');
    expect(within(dialog).getByText(/This will start/)).toHaveTextContent('This will start Claude Code on this computer in /Users/dev/code/orbit-api');
    await user.type(within(dialog).getByRole('textbox', { name: /First prompt/ }), 'fix the flaky test');
    await user.keyboard('{Control>}{Enter}{/Control}');
    expect(await within(dialog).findByText(/Claude Code started in/)).toBeInTheDocument();
    expect(within(dialog).getByText('tmux attach -t vigil-claudecode-1')).toBeInTheDocument();
    expect(within(dialog).getByText('A Terminal window was opened on the session.')).toBeInTheDocument();
    expect(within(dialog).getByText(/appears under Live/)).toBeInTheDocument();
    const sent = launches(calls);
    expect(sent).toHaveLength(1);
    expect(JSON.parse(String((sent[0] as [string, RequestInit])[1].body))).toEqual({ tool: 'claudecode', cwd: '/Users/dev/code/orbit-api', prompt: 'fix the flaky test', open_terminal: true });
    expect(JSON.parse(window.localStorage.getItem('vigil.prefs.v1') ?? '{}')).toMatchObject({ launchTool: 'claudecode', launchOpenTerminal: true });
  });

  it('shows the daemon message when it refuses, and keeps the form', async () => {
    const { user, dialog } = await openDialog();
    const folder = within(dialog).getByRole('combobox', { name: 'Folder' });
    await user.type(folder, '/missing/project');
    await user.click(within(dialog).getByRole('button', { name: 'Start session' }));
    expect(await within(dialog).findByText(/Could not start the session: folder does not exist: \/missing\/project/)).toBeInTheDocument();
    expect(folder).toHaveValue('/missing/project');
    await waitFor(() => expect(within(dialog).getByRole('button', { name: 'Start session' })).toBeEnabled());
  });
});
