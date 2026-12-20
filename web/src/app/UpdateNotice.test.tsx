import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it } from 'vitest';
import type { UpdateStatus } from '../lib/types';
import { TooltipProvider } from '../ui/overlays';
import { UPDATE_COMMAND, UpdateNotice } from './UpdateNotice';

const newer: UpdateStatus = { enabled: true, current: '1.0.2', latest: '1.0.3', available: true, checked_at: 1 };

beforeEach(() => localStorage.clear());

describe('UpdateNotice', () => {
  it('names the new version and the command to update', () => {
    render(<UpdateNotice update={newer} collapsed={false} />);
    const box = screen.getByRole('complementary', { name: 'Update available' });
    expect(box).toHaveTextContent('Vigil 1.0.3 is available');
    expect(box).toHaveTextContent(UPDATE_COMMAND);
    expect(box).toHaveTextContent('You have 1.0.2.');
    expect(screen.getByRole('link', { name: "What's new" })).toHaveAttribute('href', 'https://github.com/suryathakur15/vigil/releases/tag/v1.0.3');
  });

  it('stays hidden when up to date, for development builds, and once dismissed until the next release', async () => {
    const { rerender } = render(<UpdateNotice update={{ ...newer, available: false }} collapsed={false} />);
    expect(screen.queryByRole('complementary')).not.toBeInTheDocument();
    rerender(<UpdateNotice update={null} collapsed={false} />);
    expect(screen.queryByRole('complementary')).not.toBeInTheDocument();

    rerender(<UpdateNotice update={newer} collapsed={false} />);
    await userEvent.click(screen.getByRole('button', { name: 'Dismiss until the next release' }));
    expect(screen.queryByRole('complementary')).not.toBeInTheDocument();
    expect(localStorage.getItem('vigil.updateDismissed')).toBe('1.0.3');

    rerender(<UpdateNotice update={{ ...newer, latest: '1.0.4' }} collapsed={false} />);
    expect(screen.getByRole('complementary', { name: 'Update available' })).toHaveTextContent('1.0.4');
  });

  it('shrinks to an icon in the collapsed rail', () => {
    render(
      <TooltipProvider>
        <UpdateNotice update={newer} collapsed />
      </TooltipProvider>,
    );
    expect(screen.getByRole('link', { name: 'Vigil 1.0.3 is available' })).toBeInTheDocument();
  });
});
