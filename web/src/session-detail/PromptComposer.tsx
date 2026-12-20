import { ArrowUp, ChevronDown, ImagePlus, Paperclip, SlidersHorizontal, TriangleAlert, X } from 'lucide-react';
import { useId, useLayoutEffect, useRef, useState, type ClipboardEvent, type DragEvent, type KeyboardEvent } from 'react';
import { usePrefs } from '../app/prefs';
import { useModels } from '../lib/queries';
import type { PermissionMode, PromptRequest } from '../lib/types';
import { IconButton, Segmented } from '../ui/controls';
import { Popover, Select } from '../ui/overlays';
import { IMAGE_TYPES, imageFiles, MAX_IMAGES, readAttachment, vetFiles, type Attachment } from './attachments';
import s from './prompt.module.css';
import { EFFORTS, isSendKey, modelOptions, optionsSummary, parseBudget, promptProblem } from './promptRun';

// Ordered from least to most freedom, as in Claude Code.
const MODES: ReadonlyArray<{ value: PermissionMode; label: string; title: string; tone?: 'warn' }> = [
  { value: 'plan', label: 'Plan', title: 'Read-only: the agent can look but not change anything' },
  { value: 'default', label: 'Ask', title: 'Like Claude Code in a terminal: your allow rules apply, and anything else is asked here first' },
  { value: 'acceptEdits', label: 'Edit files', title: 'The agent may edit files in the session folder without asking' },
  { value: 'auto', label: 'Auto', title: "Claude Code's safety check approves each tool call: safe actions run, risky ones are blocked" },
  {
    value: 'bypassPermissions',
    label: 'Full access',
    title: 'No checks at all: the agent can run any command and change any file. Not remembered after a reload.',
    tone: 'warn',
  },
];

const EFFORT_OPTIONS = EFFORTS.map((e) => ({ value: e, label: `${e.charAt(0).toUpperCase()}${e.slice(1)}` }));
const MAX_TEXTAREA_PX = 260;

export type SendBody = Omit<PromptRequest, 'force'>;

type Props = {
  disabled: boolean;
  sending: boolean;
  onSend: (body: SendBody) => void;
  /** Changes each time a prompt was accepted (also after "Send anyway"); the form then clears. */
  clearSignal: number;
};

/** The input: text, images (attach, paste or drop), and how the turn runs (mode, model, effort, spending cap). */
export function PromptComposer({ disabled, sending, onSend, clearSignal }: Props) {
  const { prefs, update } = usePrefs();
  const models = useModels();
  const [text, setText] = useState('');
  const [attachments, setAttachments] = useState<Attachment[]>([]);
  const [budget, setBudget] = useState('');
  const [problems, setProblems] = useState<string[]>([]);
  const [dragging, setDragging] = useState(false);
  const textRef = useRef<HTMLTextAreaElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const inputId = useId();
  const capId = useId();
  const [cleared, setCleared] = useState(clearSignal);
  if (cleared !== clearSignal) {
    setCleared(clearSignal);
    setText('');
    setAttachments([]);
    setProblems([]);
  }

  // Grow with the text up to a limit; past it the box scrolls, never the page.
  useLayoutEffect(() => {
    const el = textRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, MAX_TEXTAREA_PX)}px`;
  }, [text]);

  const cap = parseBudget(budget);
  const problem = promptProblem(text) ?? (cap === null ? 'The spending cap must be between $0.01 and $1000.' : null);
  const canSend = !disabled && !sending && problem === null;
  const summary = optionsSummary(prefs.promptModel, prefs.promptEffort, prefs.showCost ? cap : 0);
  const customised = prefs.promptModel !== '' || prefs.promptEffort !== '' || (prefs.showCost && (cap ?? 0) > 0);

  const addFiles = (files: File[]): void => {
    if (files.length === 0) return;
    const { accepted, problems: refused } = vetFiles(attachments.length, files);
    setProblems(refused);
    Promise.all(accepted.map(readAttachment))
      .then((read) => setAttachments((cur) => [...cur, ...read].slice(0, MAX_IMAGES)))
      .catch((err: unknown) => setProblems((cur) => [...cur, err instanceof Error ? err.message : 'Could not read the image']));
  };

  const submit = (): void => {
    if (!canSend) return;
    onSend({
      prompt: text.trim(),
      permission_mode: prefs.promptMode,
      model: prefs.promptModel,
      effort: prefs.promptEffort,
      budget_usd: prefs.showCost ? (cap ?? 0) : 0,
      images: attachments.map(({ media_type, data }) => ({ media_type, data })),
    });
  };

  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>): void => {
    if (isSendKey({ key: e.key, shiftKey: e.shiftKey, isComposing: e.nativeEvent.isComposing })) {
      e.preventDefault();
      submit();
    }
  };

  const onPaste = (e: ClipboardEvent<HTMLTextAreaElement>): void => {
    const files = imageFiles(e.clipboardData);
    if (files.length === 0) return; // plain text pastes normally
    e.preventDefault();
    addFiles(files);
  };

  const onDrop = (e: DragEvent<HTMLFormElement>): void => {
    e.preventDefault();
    setDragging(false);
    addFiles(imageFiles(e.dataTransfer));
  };

  return (
    <form
      className={s.composer}
      data-dragging={dragging || undefined}
      data-disabled={disabled || undefined}
      onSubmit={(e) => {
        e.preventDefault();
        submit();
      }}
      onDragOver={(e) => {
        if (Array.from(e.dataTransfer.types).includes('Files')) {
          e.preventDefault();
          setDragging(true);
        }
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDragging(false);
      }}
      onDrop={onDrop}
    >
      {dragging && (
        <div className={s.dropHint} aria-hidden>
          <ImagePlus size={18} /> Drop images to attach
        </div>
      )}
      {attachments.length > 0 && (
        <ul className={s.thumbs} aria-label="Attached images">
          {attachments.map((a) => (
            <li key={a.id} className={s.thumb}>
              <img src={a.preview} alt={a.name} />
              <button type="button" className={s.thumbRemove} aria-label={`Remove ${a.name}`} onClick={() => setAttachments((cur) => cur.filter((x) => x.id !== a.id))}>
                <X size={12} />
              </button>
            </li>
          ))}
        </ul>
      )}
      <label htmlFor={inputId} className="sr-only">
        Prompt for this session
      </label>
      <textarea
        ref={textRef}
        id={inputId}
        className={s.textarea}
        rows={2}
        value={text}
        placeholder={disabled ? 'Wait for the current run to finish…' : 'Message this session…'}
        disabled={disabled}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={onKeyDown}
        onPaste={onPaste}
      />
      <div className={s.toolbar}>
        <IconButton label="Attach images" onClick={() => fileRef.current?.click()} disabled={disabled || attachments.length >= MAX_IMAGES}>
          <Paperclip />
        </IconButton>
        <input
          ref={fileRef}
          type="file"
          accept={IMAGE_TYPES.join(',')}
          multiple
          hidden
          onChange={(e) => {
            addFiles(Array.from(e.target.files ?? []));
            e.target.value = '';
          }}
        />
        <Segmented size="sm" label="Permission mode" value={prefs.promptMode} onChange={(v) => update({ promptMode: v })} options={MODES} />
        <Popover
          label="Run options"
          solid
          trigger={
            <button type="button" className={s.optionsButton} data-on={customised || undefined} aria-label={`Run options: ${summary}`}>
              <SlidersHorizontal size={14} aria-hidden />
              <span className="truncate">{summary}</span>
              <ChevronDown size={13} aria-hidden />
            </button>
          }
        >
          <div className={s.optionsPanel}>
            <div className={s.field}>
              <span className={s.fieldLabel}>Model</span>
              <Select label="Model" allLabel="Session model" value={prefs.promptModel} onChange={(v) => update({ promptModel: v })} options={modelOptions((models.data ?? []).map((m) => m.id))} />
            </div>
            <div className={s.field}>
              <span className={s.fieldLabel}>Effort</span>
              <Select label="Effort" allLabel="Session effort" value={prefs.promptEffort} onChange={(v) => update({ promptEffort: v })} options={EFFORT_OPTIONS} />
            </div>
            {prefs.showCost && (
            <div className={s.field}>
              <label className={s.fieldLabel} htmlFor={capId}>
                Spending cap
              </label>
              <input
                id={capId}
                className={s.budget}
                inputMode="decimal"
                aria-label="Spending cap in dollars"
                placeholder="No cap"
                value={budget}
                aria-invalid={cap === null || undefined}
                onChange={(e) => setBudget(e.target.value)}
              />
              <span className={s.fieldHint}>The turn stops once it has spent this much, in dollars.</span>
            </div>
            )}
          </div>
        </Popover>
        <span className={s.spacer} />
        <span className={s.hint}>
          <kbd>↵</kbd> send · <kbd>⇧↵</kbd> new line
        </span>
        <button type="submit" className={s.send} disabled={!canSend} aria-label="Send" title={problem ?? 'Send (Enter)'} data-sending={sending || undefined}>
          <ArrowUp size={16} aria-hidden />
        </button>
      </div>
      {prefs.promptMode === 'bypassPermissions' && (
        <p className={s.danger} role="note">
          <TriangleAlert size={14} aria-hidden /> Full access: the agent can run any command and change or delete any file
          without asking. Use it only in a folder you trust it with.
        </p>
      )}
      {problems.map((p) => (
        <p key={p} className={s.warn} role="alert">
          <TriangleAlert size={14} aria-hidden /> {p}
        </p>
      ))}
    </form>
  );
}
