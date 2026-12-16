import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { Providers } from '../app/App';
import { api, setTransport } from '../lib/api';
import type { Session } from '../lib/types';
import { mockFetch } from '../mock';
import { ORCHESTRATOR_ID, resetStore } from '../mock/sessions';
import { clearTranscripts } from '../mock/transcript';
import { testClient } from '../test/render';
import type { SubagentItem } from './model';
import { SUB_MAX_ROWS, SUB_MORE_ROWS, SUB_PREVIEW_ROWS, SubagentCard, subWindow } from './SubagentCard';

beforeEach(() => {
  resetStore();
  clearTranscripts();
  setTransport(mockFetch);
});

const itemFor = (child: Session): SubagentItem => ({ type: 'subagent', key: `sub:${child.id}`, seq: 1, vaultSeq: 1, ts: child.started_at, turn: 1, child, attached: true });

function Harness({ child, onRaw }: { child: Session; onRaw: () => void }) {
  const [open, setOpen] = useState(false);
  return <SubagentCard item={itemFor(child)} open={open} onToggle={() => setOpen((o) => !o)} onRaw={onRaw} depth={0} />;
}

function show(child: Session, transport = mockFetch, onRaw: () => void = () => undefined): ReturnType<typeof vi.fn> {
  const calls = vi.fn(transport);
  setTransport(calls);
  render(
    <Providers client={testClient()}>
      <MemoryRouter>
        <Harness child={child} onRaw={onRaw} />
      </MemoryRouter>
    </Providers>,
  );
  return calls;
}

const messageCalls = (calls: ReturnType<typeof vi.fn>): unknown[] => calls.mock.calls.filter((c) => String(c[0]).includes('/messages'));

describe('subWindow', () => {
  it('shows the preview, then grows by a step', () => {
    expect(subWindow(60, SUB_PREVIEW_ROWS, false)).toEqual({ shown: SUB_PREVIEW_ROWS, canShowMore: true, needsFetch: false, capped: false });
    expect(subWindow(60, SUB_PREVIEW_ROWS + SUB_MORE_ROWS, false).shown).toBe(SUB_PREVIEW_ROWS + SUB_MORE_ROWS);
  });
  it('has nothing more to show once every loaded row is visible and the server has no more', () => {
    expect(subWindow(5, SUB_PREVIEW_ROWS, false)).toEqual({ shown: 5, canShowMore: false, needsFetch: false, capped: false });
  });
  it('asks for the next page when the next step runs past what is loaded', () => {
    expect(subWindow(20, SUB_PREVIEW_ROWS, true)).toMatchObject({ shown: SUB_PREVIEW_ROWS, canShowMore: true, needsFetch: true });
    expect(subWindow(60, SUB_PREVIEW_ROWS, true).needsFetch).toBe(false);
  });
  it('stops at the cap and points at the full session', () => {
    expect(subWindow(500, 10_000, true)).toEqual({ shown: SUB_MAX_ROWS, canShowMore: false, needsFetch: false, capped: true });
    expect(subWindow(SUB_MAX_ROWS, 10_000, false).capped).toBe(false);
  });
});

describe('SubagentCard', () => {
  it('shows a collapsed summary and fetches nothing until it is expanded', async () => {
    const child = (await api.session(ORCHESTRATOR_ID)).children.find((c) => c.relation === 'subagent' && c.cost_micros > 0)!;
    const calls = show(child);
    const toggle = screen.getByRole('button', { name: `Subagent: ${child.title}` });
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    expect(toggle).toHaveTextContent(`${child.message_count} msgs`);
    expect(toggle).toHaveTextContent(/tok/);
    expect(toggle).toHaveTextContent(/\$\d/);
    expect(screen.getByRole('link', { name: /Open the full session/ })).toHaveAttribute('href', `/sessions/${encodeURIComponent(child.id)}`);
    expect(messageCalls(calls)).toHaveLength(0);
  });

  it('expands to the first rows of the child timeline, with no scroll area of its own, and a link to the full session', async () => {
    const user = userEvent.setup();
    const child = (await api.session(ORCHESTRATOR_ID)).children.find((c) => c.relation === 'subagent' && c.cost_micros > 0)!;
    const onRaw = vi.fn();
    const calls = show(child, mockFetch, onRaw);
    await user.click(screen.getByRole('button', { name: `Subagent: ${child.title}` }));
    const nested = await screen.findByRole('group', { name: 'Subagent transcript' });
    expect(within(nested).getAllByText('You').length).toBeGreaterThan(0);
    expect(messageCalls(calls).length).toBe(1);
    expect(String(messageCalls(calls)[0])).toContain(encodeURIComponent(child.id));
    expect(nested).not.toHaveAttribute('tabindex');
    expect(within(nested).getAllByRole('button', { name: 'Show the raw record' }).length).toBeLessThanOrEqual(SUB_PREVIEW_ROWS);
    expect(screen.getByText(new RegExp(`Showing \\d+ rows? · ${child.message_count} messages in this subagent`))).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Open full session/ })).toHaveAttribute('href', `/sessions/${encodeURIComponent(child.id)}`);
    // Rows are the ordinary timeline rows: the raw-record action works from inside the card.
    await user.click(within(nested).getAllByRole('button', { name: 'Show the raw record' })[0]!);
    expect(onRaw).toHaveBeenCalledTimes(1);
  });

  it('says "no price" for a subagent on an unpriced model', async () => {
    const child = (await api.session(ORCHESTRATOR_ID)).children.find((c) => c.model === 'local-qwen-coder')!;
    show(child);
    expect(screen.getByRole('button', { name: `Subagent: ${child.title}` })).toHaveTextContent('no price');
  });

  it('reports a failed load with a retry', async () => {
    const user = userEvent.setup();
    const child = (await api.session(ORCHESTRATOR_ID)).children.find((c) => c.relation === 'subagent')!;
    const failing: typeof mockFetch = async (input, init) =>
      input.includes('/messages') ? new Response(JSON.stringify({ data: null, error: { code: 'internal', message: 'index is locked' }, meta: {} }), { status: 500 }) : mockFetch(input, init);
    show(child, failing);
    await user.click(screen.getByRole('button', { name: `Subagent: ${child.title}` }));
    expect(await screen.findByText('Could not load the subagent transcript')).toBeInTheDocument();
    expect(screen.getByText('index is locked')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Retry' })).toBeInTheDocument();
  });
});
