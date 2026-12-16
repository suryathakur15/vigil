import { fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { describe, expect, it } from 'vitest';
import { FolderCombobox, MAX_SUGGESTIONS, matchFolders } from './FolderCombobox';

const folders = ['/Users/dev/code/orbit-api', '/Users/dev/code/lantern-web', '/Users/dev/code/quill-cli', '/Users/dev/sandbox/kestrel-ml'];

function Harness({ initial = '' }: { initial?: string }) {
  const [value, setValue] = useState(initial);
  return (
    <div>
      <label htmlFor="f">Folder</label>
      <FolderCombobox id="f" value={value} onChange={setValue} folders={folders} invalid={false} describedBy="h" />
      <p id="h">hint</p>
      <button type="button">Elsewhere in the dialog</button>
    </div>
  );
}

describe('matchFolders', () => {
  it('needs every typed word, ignores case, drops an exact match and caps the list', () => {
    expect(matchFolders(folders, '')).toEqual(folders);
    expect(matchFolders(folders, 'CODE web')).toEqual(['/Users/dev/code/lantern-web']);
    expect(matchFolders(folders, '/Users/dev/code/orbit-api')).toEqual([]);
    expect(matchFolders(Array.from({ length: 20 }, (_, i) => `/p/${i}`), 'p')).toHaveLength(MAX_SUGGESTIONS);
  });
});

describe('FolderCombobox', () => {
  it('opens on a click, not on focus alone, and closes on a press anywhere outside it', async () => {
    const user = userEvent.setup();
    render(<Harness />);
    const input = screen.getByRole('combobox', { name: 'Folder' });
    input.focus(); // a dialog focusing its first field must not pop a list open
    expect(screen.queryByRole('listbox')).not.toBeInTheDocument();
    await user.click(input);
    expect(screen.getByRole('listbox')).toBeInTheDocument();
    expect(input).toHaveAttribute('aria-expanded', 'true');

    fireEvent.pointerDown(document.body); // empty space: nothing focusable, so no blur would fire
    expect(screen.queryByRole('listbox')).not.toBeInTheDocument();
    expect(input).toHaveAttribute('aria-expanded', 'false');

    await user.click(input);
    expect(screen.getByRole('listbox')).toBeInTheDocument();
    fireEvent.pointerDown(screen.getByRole('button', { name: 'Elsewhere in the dialog' }));
    expect(screen.queryByRole('listbox')).not.toBeInTheDocument();
  });

  it('stays open for a press inside the field, and a press on an option chooses it and closes', async () => {
    const user = userEvent.setup();
    render(<Harness />);
    const input = screen.getByRole('combobox', { name: 'Folder' });
    await user.click(input);
    fireEvent.pointerDown(input);
    expect(screen.getByRole('listbox')).toBeInTheDocument();
    fireEvent.pointerDown(screen.getByRole('option', { name: /lantern-web/ }));
    expect(input).toHaveValue('/Users/dev/code/lantern-web');
    expect(screen.queryByRole('listbox')).not.toBeInTheDocument();
  });

  it('narrows while typing; arrows and Enter choose; Escape closes the list first; Tab closes it', async () => {
    const user = userEvent.setup();
    render(<Harness />);
    const input = screen.getByRole('combobox', { name: 'Folder' });
    await user.type(input, 'code');
    expect(screen.getAllByRole('option')).toHaveLength(3);
    await user.keyboard('{ArrowDown}{ArrowDown}');
    expect(screen.getAllByRole('option')[1]).toHaveAttribute('aria-selected', 'true');
    await user.keyboard('{Enter}');
    expect(input).toHaveValue('/Users/dev/code/lantern-web');
    expect(screen.queryByRole('listbox')).not.toBeInTheDocument();

    await user.clear(input);
    expect(screen.getByRole('listbox')).toBeInTheDocument();
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('listbox')).not.toBeInTheDocument();

    await user.type(input, 'k');
    expect(screen.getByRole('listbox')).toBeInTheDocument();
    await user.tab();
    expect(screen.queryByRole('listbox')).not.toBeInTheDocument();
  });

  it('shows no list when nothing matches, and free text is kept', async () => {
    const user = userEvent.setup();
    render(<Harness />);
    const input = screen.getByRole('combobox', { name: 'Folder' });
    await user.type(input, '/somewhere/else');
    expect(screen.queryByRole('listbox')).not.toBeInTheDocument();
    expect(input).toHaveValue('/somewhere/else');
  });
});
