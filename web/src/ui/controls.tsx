import * as RSwitch from '@radix-ui/react-switch';
import type { ButtonHTMLAttributes, InputHTMLAttributes, ReactNode, Ref } from 'react';
import s from './controls.module.css';
import { Tooltip } from './overlays';

export function cx(...parts: Array<string | false | null | undefined>): string {
  return parts.filter(Boolean).join(' ');
}

type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: 'primary' | 'secondary' | 'ghost' | 'danger';
  size?: 'sm' | 'md';
  icon?: ReactNode;
  loading?: boolean;
  ref?: Ref<HTMLButtonElement>;
};

export function Button({ variant = 'secondary', size = 'md', icon, loading, children, className, disabled, ...rest }: ButtonProps) {
  return (
    <button
      type="button"
      {...rest}
      disabled={disabled || loading}
      aria-busy={loading || undefined}
      className={cx(s.button, s[variant], size === 'sm' && s.sm, className)}
    >
      {loading ? <span className={s.spinner} aria-hidden /> : icon}
      {children}
    </button>
  );
}

type IconButtonProps = Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'children'> & {
  label: string;
  children: ReactNode;
  active?: boolean;
  shortcut?: string;
  ref?: Ref<HTMLButtonElement>;
};

/** Icon-only button. `label` is required: it is the accessible name and the tooltip. */
export function IconButton({ label, children, active, shortcut, className, ...rest }: IconButtonProps) {
  return (
    <Tooltip content={label} shortcut={shortcut}>
      <button type="button" {...rest} aria-label={label} aria-pressed={active} className={cx(s.iconButton, active && s.active, className)}>
        {children}
      </button>
    </Tooltip>
  );
}

type ChipProps = {
  children: ReactNode;
  selected?: boolean;
  onClick?: () => void;
  onRemove?: () => void;
  icon?: ReactNode;
  title?: string;
};

/** Filter chip. Toggles when `onClick` is given; shows a remove affordance when `onRemove` is given. */
export function Chip({ children, selected, onClick, onRemove, icon, title }: ChipProps) {
  const body = (
    <>
      {icon}
      <span className="truncate">{children}</span>
    </>
  );
  return (
    <span className={cx(s.chip, selected && s.chipSelected)} title={title}>
      {onClick ? (
        <button type="button" className={s.chipMain} aria-pressed={selected} onClick={onClick}>
          {body}
        </button>
      ) : (
        <span className={s.chipMain}>{body}</span>
      )}
      {onRemove && (
        <button type="button" className={s.chipRemove} aria-label="Remove filter" onClick={onRemove}>
          ×
        </button>
      )}
    </span>
  );
}

type BadgeProps = { children: ReactNode; tone?: 'neutral' | 'accent' | 'ok' | 'warn' | 'err'; title?: string; mono?: boolean };

export function Badge({ children, tone = 'neutral', title, mono }: BadgeProps) {
  return (
    <span className={cx(s.badge, s[`tone_${tone}`], mono && 'mono')} title={title}>
      {children}
    </span>
  );
}

export function Kbd({ children }: { children: ReactNode }) {
  return <kbd className={s.kbd}>{children}</kbd>;
}

type SegmentedProps<V extends string> = {
  value: V;
  onChange: (v: V) => void;
  /** tone 'warn' marks a risky choice: it is shown in the error colour while selected. */
  options: ReadonlyArray<{ value: V; label: ReactNode; title?: string; tone?: 'warn' }>;
  label: string;
  size?: 'sm' | 'md';
};

export function Segmented<V extends string>({ value, onChange, options, label, size = 'md' }: SegmentedProps<V>) {
  return (
    <div role="radiogroup" aria-label={label} className={cx(s.segmented, size === 'sm' && s.segSm)}>
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          role="radio"
          aria-checked={o.value === value}
          title={o.title}
          className={cx(s.segment, o.value === value && s.segmentOn, o.value === value && o.tone === 'warn' && s.segmentWarn)}
          onClick={() => onChange(o.value)}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

type ToggleProps = { checked: boolean; onChange: (v: boolean) => void; label: string; disabled?: boolean; hideLabel?: boolean };

export function Toggle({ checked, onChange, label, disabled, hideLabel }: ToggleProps) {
  return (
    <label className={s.toggleRow}>
      <RSwitch.Root className={s.switch} checked={checked} onCheckedChange={onChange} disabled={disabled} aria-label={label}>
        <RSwitch.Thumb className={s.thumb} />
      </RSwitch.Root>
      {!hideLabel && <span>{label}</span>}
    </label>
  );
}

type TextInputProps = InputHTMLAttributes<HTMLInputElement> & { icon?: ReactNode; trailing?: ReactNode; ref?: Ref<HTMLInputElement> };

export function TextInput({ icon, trailing, className, ref, ...rest }: TextInputProps) {
  return (
    <span className={cx(s.inputWrap, className)}>
      {icon && <span className={s.inputIcon}>{icon}</span>}
      <input ref={ref} {...rest} className={s.input} />
      {trailing && <span className={s.inputTrail}>{trailing}</span>}
    </span>
  );
}

export { TabPanel, Tabs, type TabDef } from './Tabs';
