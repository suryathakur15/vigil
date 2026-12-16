import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { projectName, shortPath } from '../lib/format';
import s from './launch.module.css';

/** How many suggestions are shown at once. The list never scrolls; typing narrows it. */
export const MAX_SUGGESTIONS = 6;

/** Known folders that match what was typed, best first: every typed word must appear in the path. */
export function matchFolders(folders: ReadonlyArray<string>, typed: string): string[] {
  const words = typed.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const hits = words.length === 0 ? [...folders] : folders.filter((f) => words.every((w) => f.toLowerCase().includes(w)));
  return hits.filter((f) => f !== typed.trim()).slice(0, MAX_SUGGESTIONS);
}

type Props = {
  id: string;
  value: string;
  onChange: (value: string) => void;
  folders: ReadonlyArray<string>;
  invalid: boolean;
  describedBy: string;
};

/**
 * Folder field with suggestions from known projects. The suggestion list is our own, not the browser's `datalist`,
 * so that it closes the same way everywhere: on a click anywhere outside it, on Escape, on Tab and after a choice.
 */
export function FolderCombobox({ id, value, onChange, folders, invalid, describedBy }: Props) {
  const listId = useId();
  const wrap = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const options = useMemo(() => matchFolders(folders, value), [folders, value]);
  const shown = open && options.length > 0;

  // Close on a press anywhere outside the field and its list, including elsewhere inside the dialog.
  useEffect(() => {
    if (!shown) return;
    const onPointerDown = (e: PointerEvent): void => {
      if (e.target instanceof Node && wrap.current?.contains(e.target)) return;
      setOpen(false);
    };
    document.addEventListener('pointerdown', onPointerDown, true);
    return () => document.removeEventListener('pointerdown', onPointerDown, true);
  }, [shown]);

  const choose = (folder: string): void => {
    onChange(folder);
    setOpen(false);
    setActive(-1);
  };

  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>): void => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      if (options.length === 0) return;
      e.preventDefault();
      setOpen(true);
      const step = e.key === 'ArrowDown' ? 1 : -1;
      setActive((i) => (shown ? (i + step + options.length) % options.length : step === 1 ? 0 : options.length - 1));
    } else if (e.key === 'Enter' && shown && active >= 0 && !e.metaKey && !e.ctrlKey) {
      e.preventDefault(); // choose the suggestion; do not submit the form
      const picked = options[active];
      if (picked !== undefined) choose(picked);
    } else if (e.key === 'Escape' && shown) {
      e.preventDefault();
      e.stopPropagation(); // the first Escape closes the list, not the dialog
      setOpen(false);
      setActive(-1);
    } else if (e.key === 'Tab') {
      setOpen(false);
    }
  };

  return (
    <div className={s.combo} ref={wrap}>
      <input
        id={id}
        className={s.input}
        role="combobox"
        aria-expanded={shown}
        data-suggestions-open={shown}
        aria-controls={listId}
        aria-autocomplete="list"
        aria-activedescendant={shown && active >= 0 ? `${listId}-${active}` : undefined}
        aria-invalid={invalid || undefined}
        aria-describedby={describedBy}
        value={value}
        onChange={(e) => {
          onChange(e.target.value);
          setOpen(true);
          setActive(-1);
        }}
        onClick={() => setOpen(true)}
        onKeyDown={onKeyDown}
        placeholder="/absolute/path/to/a/project"
        spellCheck={false}
        autoCapitalize="none"
        autoComplete="off"
      />
      {shown && (
        <ul className={s.suggestions} id={listId} role="listbox" aria-label="Known project folders">
          {options.map((folder, i) => (
            <li
              key={folder}
              id={`${listId}-${i}`}
              role="option"
              aria-selected={i === active}
              className={s.suggestion}
              // pointerdown, not click: the choice must land before the input loses focus
              onPointerDown={(e) => {
                e.preventDefault();
                choose(folder);
              }}
              onMouseEnter={() => setActive(i)}
            >
              <span className={s.suggestionName}>{projectName(folder)}</span>
              <span className={s.suggestionPath}>{shortPath(folder)}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
