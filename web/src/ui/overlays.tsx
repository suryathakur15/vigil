import * as RDialog from '@radix-ui/react-dialog';
import * as RPopover from '@radix-ui/react-popover';
import * as RSelect from '@radix-ui/react-select';
import * as RTooltip from '@radix-ui/react-tooltip';
import { Check, ChevronDown, X } from 'lucide-react';
import type { ReactNode } from 'react';
import s from './overlays.module.css';

export const TooltipProvider = RTooltip.Provider;

type TooltipProps = { content: ReactNode; shortcut?: string; children: ReactNode; side?: 'top' | 'right' | 'bottom' | 'left' };

export function Tooltip({ content, shortcut, children, side = 'bottom' }: TooltipProps) {
  return (
    <RTooltip.Root>
      <RTooltip.Trigger asChild>{children}</RTooltip.Trigger>
      <RTooltip.Portal>
        <RTooltip.Content side={side} sideOffset={6} collisionPadding={8} className={`${s.tooltip} glass-strong`}>
          {content}
          {shortcut && <kbd className={s.tooltipKey}>{shortcut}</kbd>}
        </RTooltip.Content>
      </RTooltip.Portal>
    </RTooltip.Root>
  );
}

type PopoverProps = {
  trigger: ReactNode;
  children: ReactNode;
  align?: 'start' | 'center' | 'end';
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  label: string;
  /** An opaque surface instead of glass: for forms, where text behind must not show through. */
  solid?: boolean;
};

export function Popover({ trigger, children, align = 'start', open, onOpenChange, label, solid }: PopoverProps) {
  return (
    <RPopover.Root open={open} onOpenChange={onOpenChange}>
      <RPopover.Trigger asChild>{trigger}</RPopover.Trigger>
      <RPopover.Portal>
        <RPopover.Content align={align} sideOffset={8} collisionPadding={12} aria-label={label} className={`${s.popover} ${solid ? s.dialogSolid : 'glass-strong'}`}>
          {children}
        </RPopover.Content>
      </RPopover.Portal>
    </RPopover.Root>
  );
}

type DialogProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description?: string;
  children: ReactNode;
  /** Hide the visible header (the title stays available to assistive tech). */
  bare?: boolean;
  width?: number;
  /** An opaque surface instead of glass: for forms, where text behind the dialog must not show through. */
  solid?: boolean;
};

/**
 * The last element outside any overlay that held focus, or null once focus was dropped (a click on empty space).
 * A dialog gives focus back to it on close, whether it was opened by a button, a hotkey or another overlay's item.
 */
let lastFocused: HTMLElement | null = null;
const IN_OVERLAY = '[role="dialog"], [role="listbox"], [role="menu"]';
const FOCUSABLE = 'button:not(:disabled), a[href], input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [tabindex]:not([tabindex="-1"])';
if (typeof document !== 'undefined') {
  document.addEventListener('focusin', (e) => {
    if (e.target instanceof HTMLElement && !e.target.closest(IN_OVERLAY)) lastFocused = e.target;
  });
  document.addEventListener('focusout', (e) => {
    if (e.relatedTarget === null && e.target instanceof HTMLElement && !e.target.closest(IN_OVERLAY) && document.hasFocus()) lastFocused = null;
  });
  // Safari and Firefox on macOS do not focus a button or a link when it is clicked, so focus events alone miss an
  // opener used with the pointer. Record the clicked control as well, and forget it on a press on empty space,
  // which is what the focus events above do in engines that focus on click.
  document.addEventListener(
    'click',
    (e) => {
      const el = e.target instanceof Element ? e.target.closest<HTMLElement>(FOCUSABLE) : null;
      if (el && !el.closest(IN_OVERLAY)) lastFocused = el;
    },
    true,
  );
  document.addEventListener(
    'mousedown',
    (e) => {
      if (!(e.target instanceof Element) || document.querySelector(IN_OVERLAY)) return;
      if (!e.target.closest(FOCUSABLE)) lastFocused = null;
    },
    true,
  );
}

function restoreFocus(e: Event): void {
  const el = lastFocused;
  if (!el || !el.isConnected) return;
  e.preventDefault();
  el.focus();
}

export function Dialog({ open, onOpenChange, title, description, children, bare, width = 520, solid }: DialogProps) {
  return (
    <RDialog.Root open={open} onOpenChange={onOpenChange}>
      <RDialog.Portal>
        <RDialog.Overlay className={s.overlay} />
        <RDialog.Content className={`${s.dialog} ${solid ? s.dialogSolid : 'glass-strong'}`} style={{ maxWidth: width }}
          onCloseAutoFocus={restoreFocus}
          // An open suggestion list inside the dialog takes the first Escape for itself; the dialog closes on the next.
          onEscapeKeyDown={(e) => {
            if (e.target instanceof Element && e.target.closest('[role="dialog"]')?.querySelector('[data-suggestions-open="true"]')) e.preventDefault();
          }}
        >
          {bare ? (
            <RDialog.Title className="sr-only">{title}</RDialog.Title>
          ) : (
            <header className={s.dialogHeader}>
              <div>
                <RDialog.Title className={s.dialogTitle}>{title}</RDialog.Title>
                {description && <RDialog.Description className={s.dialogDesc}>{description}</RDialog.Description>}
              </div>
              <RDialog.Close className={s.close} aria-label="Close">
                <X size={16} />
              </RDialog.Close>
            </header>
          )}
          {!description && <RDialog.Description className="sr-only">{title}</RDialog.Description>}
          {children}
        </RDialog.Content>
      </RDialog.Portal>
    </RDialog.Root>
  );
}

type SheetProps = { open: boolean; onOpenChange: (open: boolean) => void; title: string; children: ReactNode };

/** Bottom sheet for narrow viewports. */
export function Sheet({ open, onOpenChange, title, children }: SheetProps) {
  return (
    <RDialog.Root open={open} onOpenChange={onOpenChange}>
      <RDialog.Portal>
        <RDialog.Overlay className={s.overlay} />
        <RDialog.Content className={`${s.sheet} glass-strong`}>
          <div className={s.sheetGrip} aria-hidden />
          <header className={s.dialogHeader}>
            <RDialog.Title className={s.dialogTitle}>{title}</RDialog.Title>
            <RDialog.Close className={s.close} aria-label="Close">
              <X size={16} />
            </RDialog.Close>
          </header>
          <RDialog.Description className="sr-only">{title}</RDialog.Description>
          <div className={s.sheetBody}>{children}</div>
        </RDialog.Content>
      </RDialog.Portal>
    </RDialog.Root>
  );
}

export type SelectOption = { value: string; label: string; icon?: ReactNode };

type SelectProps = {
  value: string;
  onChange: (v: string) => void;
  options: ReadonlyArray<SelectOption>;
  label: string;
  /** Label for the empty value. When set, an "all" item is offered. */
  allLabel?: string;
};

// Radix Select forbids an empty-string item value, so "all" is encoded.
const ALL = '__all__';

export function Select({ value, onChange, options, label, allLabel }: SelectProps) {
  const current = options.find((o) => o.value === value);
  return (
    <RSelect.Root value={value === '' ? ALL : value} onValueChange={(v) => onChange(v === ALL ? '' : v)}>
      <RSelect.Trigger className={`${s.selectTrigger} ${value !== '' && allLabel ? s.selectOn : ''}`} aria-label={label}>
        {current?.icon}
        <span className="truncate">
          <RSelect.Value>{current ? current.label : (allLabel ?? label)}</RSelect.Value>
        </span>
        <RSelect.Icon className={s.selectChevron}>
          <ChevronDown size={14} />
        </RSelect.Icon>
      </RSelect.Trigger>
      <RSelect.Portal>
        <RSelect.Content position="popper" sideOffset={6} className={`${s.selectContent} glass-strong`}>
          <RSelect.Viewport className={s.selectViewport}>
            {allLabel !== undefined && (
              <RSelect.Item value={ALL} className={s.selectItem}>
                <RSelect.ItemText>{allLabel}</RSelect.ItemText>
                <RSelect.ItemIndicator className={s.selectCheck}>
                  <Check size={14} />
                </RSelect.ItemIndicator>
              </RSelect.Item>
            )}
            {options.map((o) => (
              <RSelect.Item key={o.value} value={o.value} className={s.selectItem}>
                {o.icon}
                <RSelect.ItemText>{o.label}</RSelect.ItemText>
                <RSelect.ItemIndicator className={s.selectCheck}>
                  <Check size={14} />
                </RSelect.ItemIndicator>
              </RSelect.Item>
            ))}
          </RSelect.Viewport>
        </RSelect.Content>
      </RSelect.Portal>
    </RSelect.Root>
  );
}
