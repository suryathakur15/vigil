import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { setTransport } from '../lib/api';
import type { Session } from '../lib/types';
import { mockFetch } from '../mock';
import { resetPrompts } from '../mock/prompts';
import { getStore, resetStore } from '../mock/sessions';
import { renderRoute } from '../test/render';

beforeEach(() => {
  resetStore();
  resetPrompts();
  setTransport(mockFetch);
});

const pick = (live: boolean, source = 'claudecode'): Session => {
  const s = getStore()
    .all()
    .find((x) => x.source === source && x.relation === '' && (Date.now() - x.last_at < 2 * 60_000) === live);
  if (!s) throw new Error(`mock store has no ${live ? 'live' : 'idle'} ${source} session`);
  return s;
};

const prompts = (calls: ReturnType<typeof vi.fn>): unknown[] => calls.mock.calls.filter((c) => String(c[0]).endsWith('/prompt'));

async function open(s: Session): Promise<{ user: ReturnType<typeof userEvent.setup>; calls: ReturnType<typeof vi.fn> }> {
  const user = userEvent.setup();
  const calls = vi.fn(mockFetch);
  renderRoute(`/sessions/${encodeURIComponent(s.id)}`, calls);
  await screen.findByRole('textbox', { name: 'Prompt for this session' });
  return { user, calls };
}

/** jsdom does not scroll by itself: jump the timeline to its end, where a run is shown, like a reader at the bottom. */
async function toEnd(): Promise<HTMLElement> {
  const feed = screen.getByRole('feed', { name: 'Session timeline' });
  await act(async () => {
    feed.scrollTop = 10_000_000;
    fireEvent.scroll(feed);
    await new Promise((done) => setTimeout(done, 20));
  });
  return feed;
}

/** The run's line in the timeline, once it is there. */
async function runRow(): Promise<HTMLElement> {
  let row: HTMLElement | null = null;
  await waitFor(async () => {
    await toEnd();
    row = screen.getByRole('region', { name: 'Prompt run' });
  });
  if (!row) throw new Error('no run row');
  return row;
}

describe('Prompt panel', () => {
  it('sends the prompt with the chosen mode and follows the run to the answer', async () => {
    const { user, calls } = await open(pick(false));
    const send = screen.getByRole('button', { name: 'Send' });
    expect(send).toBeDisabled();

    await user.click(screen.getByRole('radio', { name: 'Edit files' }));
    await user.click(screen.getByRole('button', { name: 'Run options: Session defaults' }));
    await user.click(await screen.findByRole('combobox', { name: 'Model' }));
    await user.click(await screen.findByRole('option', { name: 'Haiku (latest)' }));
    await user.click(screen.getByRole('combobox', { name: 'Effort' }));
    await user.click(await screen.findByRole('option', { name: 'High' }));
    await user.type(screen.getByRole('textbox', { name: 'Spending cap in dollars' }), '2.5');
    const png = new File([new Uint8Array([0x89, 0x50, 0x4e, 0x47])], 'shot.png', { type: 'image/png' });
    const fileInput = document.querySelector<HTMLInputElement>('input[type="file"]');
    if (!fileInput) throw new Error('no file input');
    await user.upload(fileInput, png);
    expect(await screen.findByRole('img', { name: 'shot.png' })).toBeInTheDocument();
    await user.keyboard('{Escape}');
    expect(screen.getByRole('button', { name: 'Run options: Haiku · high effort · $2.50 cap' })).toBeInTheDocument();
    const box = screen.getByRole('textbox', { name: 'Prompt for this session' });
    await user.type(box, 'check{Shift>}{Enter}{/Shift}src/app.ts');
    expect(box).toHaveValue('check\nsrc/app.ts');
    await user.clear(box);
    await user.type(box, 'check src/app.ts{Enter}');

    // The prompt and the agent's answer arrive in the transcript itself, in order, followed by the run's summary.
    await waitFor(async () => expect(within(await runRow()).getByText('Done')).toBeInTheDocument());
    const feed = await toEnd();
    const text = feed.textContent ?? '';
    expect(text.indexOf('check src/app.ts')).toBeGreaterThan(-1);
    expect(text.indexOf('Looked at src/app.ts: nothing to change.')).toBeGreaterThan(text.indexOf('check src/app.ts'));
    expect(within(feed).queryByText('Sending…')).not.toBeInTheDocument();
    const card = await runRow();
    expect(within(card).getByText(/\$0\.04 of \$2\.50 · 2 turns/)).toBeInTheDocument();
    expect(within(card).getByText('Edit files')).toBeInTheDocument();
    expect(screen.getByRole('textbox', { name: 'Prompt for this session' })).toHaveValue('');

    const sent = prompts(calls);
    expect(sent).toHaveLength(1);
    expect(JSON.parse(String((sent[0] as [string, RequestInit])[1].body))).toEqual({
      prompt: 'check src/app.ts',
      permission_mode: 'acceptEdits',
      model: 'haiku',
      effort: 'high',
      budget_usd: 2.5,
      images: [{ media_type: 'image/png', data: 'iVBORw==' }],
      force: false,
    });
    expect(screen.queryByRole('img', { name: 'shot.png' })).not.toBeInTheDocument();
    expect(within(card).getByText(/1 image/)).toBeInTheDocument();
  });

  it('offers every Claude Code mode, and warns while Full access is chosen', async () => {
    const { user, calls } = await open(pick(false));
    const modes = within(screen.getByRole('radiogroup', { name: 'Permission mode' })).getAllByRole('radio');
    expect(modes.map((m) => m.textContent)).toEqual(['Plan', 'Ask', 'Edit files', 'Auto', 'Full access']);
    expect(screen.queryByText(/Full access: the agent can run any command/)).not.toBeInTheDocument();

    await user.click(screen.getByRole('radio', { name: 'Full access' }));
    expect(screen.getByRole('radio', { name: 'Full access' })).toHaveAttribute('aria-checked', 'true');
    expect(screen.getByText(/Full access: the agent can run any command/)).toBeInTheDocument();
    await user.click(screen.getByRole('radio', { name: 'Auto' }));
    expect(screen.queryByText(/Full access: the agent can run any command/)).not.toBeInTheDocument();

    await user.type(screen.getByRole('textbox', { name: 'Prompt for this session' }), 'tidy up');
    await user.click(screen.getByRole('button', { name: 'Send' }));
    await runRow();
    const body = JSON.parse(String((prompts(calls)[0] as [string, RequestInit])[1].body)) as { permission_mode: string };
    expect(body.permission_mode).toBe('auto');
  });

  it('asks before sending into a session that was active moments ago', async () => {
    const { user, calls } = await open(pick(true));
    await user.type(screen.getByRole('textbox', { name: 'Prompt for this session' }), 'keep going');
    await user.click(screen.getByRole('button', { name: 'Send' }));
    expect(await screen.findByText(/may still be open elsewhere/)).toBeInTheDocument();
    expect(screen.queryByRole('region', { name: 'Prompt run' })).not.toBeInTheDocument();

    expect(screen.getByRole('textbox', { name: 'Prompt for this session' })).toHaveValue('keep going');
    await user.click(screen.getByRole('button', { name: 'Send anyway' }));
    await runRow(); // fails unless the run line is shown
    expect(screen.getByRole('textbox', { name: 'Prompt for this session' })).toHaveValue('');
    const bodies = prompts(calls).map((c) => JSON.parse(String((c as [string, RequestInit])[1].body)) as { force: boolean });
    expect(bodies.map((b) => b.force)).toEqual([false, true]);
  });

  it('shows a failed run with the reason', async () => {
    const { user } = await open(pick(false));
    await user.type(screen.getByRole('textbox', { name: 'Prompt for this session' }), 'please fail');
    await user.click(screen.getByRole('button', { name: 'Send' }));
    await waitFor(async () => expect(within(await runRow()).getByText('Failed')).toBeInTheDocument());
    expect(within(await runRow()).getByRole('alert')).toHaveTextContent('Claude Code reported an error');
  });

  it('shows the prompt at once, says what the agent is doing, and can stop it', async () => {
    const { user, calls } = await open(pick(false));
    await user.type(screen.getByRole('textbox', { name: 'Prompt for this session' }), 'look around, slow{Enter}');
    const row = await runRow();
    expect(within(row).getByRole('button', { name: 'Stop' })).toBeInTheDocument();
    expect(within(row).queryByText(/\{/)).not.toBeInTheDocument(); // plain words, never raw JSON
    await user.click(within(row).getByRole('button', { name: 'Stop' }));
    await waitFor(async () => expect(within(await runRow()).getByText('Cancelled')).toBeInTheDocument());
    expect(calls.mock.calls.some((c) => String(c[0]).endsWith('/cancel'))).toBe(true);
  });

  it('asks before a tool call that needs approval, like Claude Code in a terminal', async () => {
    const { user, calls } = await open(pick(false));
    await user.click(screen.getByRole('radio', { name: 'Ask' }));
    await user.type(screen.getByRole('textbox', { name: 'Prompt for this session' }), 'check and test{Enter}');

    let card: HTMLElement | null = null;
    await waitFor(async () => {
      await toEnd();
      card = screen.getByRole('group', { name: 'Approval needed: Bash' });
    });
    if (!card) throw new Error('no approval card');
    expect(within(await runRow()).getByText('Waiting for your approval')).toBeInTheDocument();
    expect(within(card).getByText('pnpm test')).toBeInTheDocument();
    expect(within(card).getByText('Run the test suite')).toBeInTheDocument();

    await user.click(within(card).getByRole('button', { name: /Always allow Bash\(pnpm test\)/ }));
    await waitFor(async () => expect(within(await runRow()).getByText('Done')).toBeInTheDocument());
    expect(screen.queryByRole('group', { name: /Approval needed/ })).not.toBeInTheDocument();
    const answers = calls.mock.calls.filter((c) => String(c[0]).endsWith('/approve'));
    expect(answers).toHaveLength(1);
    expect(JSON.parse(String((answers[0] as [string, RequestInit])[1].body))).toMatchObject({ decision: 'allow_always' });
  });

  it('saves an edited always-allow rule, for all projects if chosen', async () => {
    const { user, calls } = await open(pick(false));
    await user.click(screen.getByRole('radio', { name: 'Ask' }));
    await user.type(screen.getByRole('textbox', { name: 'Prompt for this session' }), 'test it{Enter}');
    let card: HTMLElement | null = null;
    await waitFor(async () => {
      await toEnd();
      card = screen.getByRole('group', { name: 'Approval needed: Bash' });
    });
    if (!card) throw new Error('no approval card');
    await user.click(within(card).getByRole('button', { name: 'Edit rule' }));
    // The timeline renders only rows near the screen; find the editor again after each step, as a reader at the bottom.
    const editor = async (): Promise<HTMLElement> => {
      let el: HTMLElement | null = null;
      await waitFor(async () => {
        await toEnd();
        el = screen.getByRole('group', { name: 'Always allow rule' });
      });
      if (!el) throw new Error('no rule editor');
      return el;
    };
    const field = async () => within(await editor()).getByRole('textbox');
    expect(await field()).toHaveValue('Bash(pnpm test)');

    await user.clear(await field());
    await user.type(await field(), 'Write(src/**)');
    await user.click(within(await editor()).getByRole('button', { name: 'Save rule and allow' }));
    expect(within(await editor()).getByRole('alert')).toHaveTextContent('The rule must be for Bash');

    await user.click(within(await editor()).getByRole('button', { name: 'Bash(pnpm:*)' }));
    expect(await field()).toHaveValue('Bash(pnpm:*)');
    await user.click(within(await editor()).getByRole('radio', { name: 'All projects' }));
    expect(within(await editor()).getByText('~/.claude/settings.json')).toBeInTheDocument();
    await user.click(within(await editor()).getByRole('button', { name: 'Save rule and allow' }));

    await waitFor(async () => expect(within(await runRow()).getByText('Done')).toBeInTheDocument());
    const answers = calls.mock.calls.filter((c) => String(c[0]).endsWith('/approve'));
    expect(answers).toHaveLength(1);
    expect(JSON.parse(String((answers[0] as [string, RequestInit])[1].body))).toMatchObject({ decision: 'allow_always', rule: 'Bash(pnpm:*)', scope: 'user' });
  });

  it('reports a denied tool call in the run summary', async () => {
    const { user } = await open(pick(false));
    await user.click(screen.getByRole('radio', { name: 'Ask' }));
    await user.type(screen.getByRole('textbox', { name: 'Prompt for this session' }), 'test it{Enter}');
    let card: HTMLElement | null = null;
    await waitFor(async () => {
      await toEnd();
      card = screen.getByRole('group', { name: 'Approval needed: Bash' });
    });
    if (!card) throw new Error('no approval card');
    await user.click(within(card).getByRole('button', { name: 'Deny' }));
    await waitFor(async () => expect(within(await runRow()).getByText('Done')).toBeInTheDocument());
    expect(within(await runRow()).getByRole('note')).toHaveTextContent('One tool call was refused: Bash.');
  });

  it('hides a finished run summary when asked, keeping the turn in the transcript', async () => {
    const { user } = await open(pick(false));
    await user.type(screen.getByRole('textbox', { name: 'Prompt for this session' }), 'quick look{Enter}');
    await waitFor(async () => expect(within(await runRow()).getByText('Done')).toBeInTheDocument());
    await user.click(within(await runRow()).getByRole('button', { name: 'Hide this run summary' }));
    const feed = await toEnd();
    expect(screen.queryByRole('region', { name: 'Prompt run' })).not.toBeInTheDocument();
    expect(within(feed).getAllByText('quick look').length).toBeGreaterThan(0);
    expect(localStorage.getItem('vigil.hiddenRuns')).toContain('run-');
  });

  it('is not offered for tools that cannot be resumed', async () => {
    const other = getStore()
      .all()
      .find((x) => x.source !== 'claudecode' && x.relation === '');
    if (!other) throw new Error('mock store has no non-Claude session');
    renderRoute(`/sessions/${encodeURIComponent(other.id)}`, mockFetch);
    await screen.findByRole('region', { name: 'Transcript' });
    expect(screen.queryByRole('textbox', { name: 'Prompt for this session' })).not.toBeInTheDocument();
  });
});
