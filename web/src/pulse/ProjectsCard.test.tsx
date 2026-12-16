import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import type { BreakdownRow } from '../lib/types';
import { ProjectsCard } from './Overview';

const ZERO = { sessions: 0, messages: 0, user_turns: 0, tool_calls: 0, errors: 0, tokens_in: 0, tokens_out: 0, cache_read: 0, cache_write: 0, cost_micros: 0 };
const row = (key: string, messages: number, sessions: number): BreakdownRow => ({ ...ZERO, key, messages, sessions, cost_micros: 1_000_000 });

function show(rows: BreakdownRow[]): void {
  render(
    <MemoryRouter>
      <ProjectsCard days={1} query={{ data: rows, error: null, isPending: false, isError: false, refetch: () => undefined }} />
    </MemoryRouter>,
  );
}

describe('Most active projects', () => {
  it('links a project to its sessions and says how many there are', () => {
    show([row('/work/api', 228, 1)]);
    expect(screen.getByText(/^1 session · /)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /api/ })).toHaveAttribute('href', '/sessions?project=%2Fwork%2Fapi&days=1');
  });

  it('never offers "0 sessions" or a link to an empty list for work done in a folder sessions have left', () => {
    show([row('/work/api/web', 120, 0)]);
    expect(screen.queryByText(/0 sessions/)).not.toBeInTheDocument();
    expect(screen.getByText(/sessions moved on/)).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /web/ })).not.toBeInTheDocument();
  });
});
