import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { describe, expect, it } from 'vitest';
import { nextTabIndex, TabPanel, Tabs } from './Tabs';

const TABS = [
  { value: 'one', label: 'One' },
  { value: 'two', label: 'Two' },
  { value: 'three', label: 'Three' },
] as const;

function Harness() {
  const [value, setValue] = useState('one');
  return (
    <Tabs value={value} onChange={setValue} tabs={TABS} label="Sections">
      <TabPanel value="one">first panel</TabPanel>
      <TabPanel value="two" keepMounted>
        <input aria-label="Draft" />
      </TabPanel>
      <TabPanel value="three">third panel</TabPanel>
    </Tabs>
  );
}

describe('nextTabIndex', () => {
  it('wraps with the arrow keys and jumps with Home and End', () => {
    expect(nextTabIndex('ArrowRight', 2, 3)).toBe(0);
    expect(nextTabIndex('ArrowLeft', 0, 3)).toBe(2);
    expect(nextTabIndex('Home', 2, 3)).toBe(0);
    expect(nextTabIndex('End', 0, 3)).toBe(2);
    expect(nextTabIndex('a', 0, 3)).toBeNull();
    expect(nextTabIndex('ArrowRight', 0, 0)).toBeNull();
  });
});

describe('Tabs', () => {
  it('exposes a tab list with one tab stop and a labelled panel', () => {
    render(<Harness />);
    expect(screen.getByRole('tablist', { name: 'Sections' })).toBeInTheDocument();
    const tabs = screen.getAllByRole('tab');
    expect(tabs.map((t) => t.getAttribute('tabindex'))).toEqual(['0', '-1', '-1']);
    expect(screen.getByRole('tab', { name: 'One' })).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByRole('tabpanel', { name: 'One' })).toHaveTextContent('first panel');
    expect(screen.queryByText('third panel')).toBeNull();
  });

  it('moves and activates with the keyboard', async () => {
    const user = userEvent.setup();
    render(<Harness />);
    await user.tab();
    expect(screen.getByRole('tab', { name: 'One' })).toHaveFocus();
    await user.keyboard('{ArrowRight}');
    expect(screen.getByRole('tab', { name: 'Two' })).toHaveFocus();
    expect(screen.getByRole('tab', { name: 'Two' })).toHaveAttribute('aria-selected', 'true');
    await user.keyboard('{End}');
    expect(screen.getByRole('tabpanel', { name: 'Three' })).toHaveTextContent('third panel');
    await user.keyboard('{ArrowRight}');
    expect(screen.getByRole('tab', { name: 'One' })).toHaveFocus();
  });

  it('keeps the state of a keepMounted panel while another tab is shown', async () => {
    const user = userEvent.setup();
    render(<Harness />);
    await user.click(screen.getByRole('tab', { name: 'Two' }));
    await user.type(screen.getByRole('textbox', { name: 'Draft' }), 'unsaved');
    await user.click(screen.getByRole('tab', { name: 'Three' }));
    expect(screen.queryByRole('textbox', { name: 'Draft' })).toBeNull();
    await user.click(screen.getByRole('tab', { name: 'Two' }));
    expect(screen.getByRole('textbox', { name: 'Draft' })).toHaveValue('unsaved');
  });
});
