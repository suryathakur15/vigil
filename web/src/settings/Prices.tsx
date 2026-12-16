import { Plus, Trash2 } from 'lucide-react';
import { useMemo, useRef, useState } from 'react';
import { errorMessage } from '../lib/api';
import { modelLabel } from '../lib/format';
import { useSavePrices } from '../lib/queries';
import type { ModelInfo, PriceEntry, PriceSettings } from '../lib/types';
import { Badge, Button, IconButton, TextInput } from '../ui/controls';
import {
  PRICE_FIELDS,
  PRICE_LABELS,
  blankRow,
  entriesFromRows,
  rowsFromEntries,
  unpricedModels,
  validateRows,
  type PriceRow,
  type RowErrors,
} from './priceForm';
import s from './settings.module.css';

function HeadRow() {
  return (
    <div className={s.priceRow} role="row" data-head>
      <span role="columnheader">Match</span>
      <span role="columnheader">Provider</span>
      {PRICE_FIELDS.map((f) => (
        <span key={f} role="columnheader" className={s.priceNum}>
          {PRICE_LABELS[f]}
        </span>
      ))}
      <span role="columnheader" aria-label="Actions" />
    </div>
  );
}

type RowProps = {
  row: PriceRow;
  n: number;
  errors: RowErrors;
  showErrors: boolean;
  disabled: boolean;
  onChange: (patch: Partial<PriceRow>) => void;
  onDelete: () => void;
};

function EditRow({ row, n, errors, showErrors, disabled, onChange, onDelete }: RowProps) {
  // An empty field is only an error once the user has tried to save.
  const bad = (field: 'match' | (typeof PRICE_FIELDS)[number]): boolean => errors[field] !== undefined && (showErrors || row[field].trim() !== '');
  return (
    <div className={s.priceRow} role="row">
      <span role="cell">
        <TextInput
          className={s.priceInput}
          value={row.match}
          onChange={(e) => onChange({ match: e.target.value })}
          placeholder="part of the model id"
          aria-label={`Match text, override ${n}`}
          aria-invalid={bad('match') || undefined}
          title={bad('match') ? errors.match : undefined}
          disabled={disabled}
          spellCheck={false}
          autoCapitalize="none"
        />
      </span>
      <span role="cell">
        <TextInput
          className={s.priceInput}
          value={row.provider}
          onChange={(e) => onChange({ provider: e.target.value })}
          placeholder="optional"
          aria-label={`Provider, override ${n}`}
          disabled={disabled}
          spellCheck={false}
        />
      </span>
      {PRICE_FIELDS.map((f) => (
        <span key={f} role="cell" data-label={PRICE_LABELS[f]}>
          <TextInput
            className={`${s.priceInput} ${s.priceNum}`}
            value={row[f]}
            onChange={(e) => onChange({ [f]: e.target.value })}
            inputMode="decimal"
            placeholder="0"
            aria-label={`${PRICE_LABELS[f]} price in dollars per million tokens, override ${n}`}
            aria-invalid={bad(f) || undefined}
            title={bad(f) ? errors[f] : undefined}
            disabled={disabled}
          />
        </span>
      ))}
      <span role="cell">
        <IconButton label={`Delete override ${n}`} onClick={onDelete} disabled={disabled}>
          <Trash2 />
        </IconButton>
      </span>
    </div>
  );
}

/** Bundled rows shown before "Show all": the list never scrolls on its own. */
const BUNDLED_PREVIEW = 8;

function BundledTable({ entries }: { entries: PriceEntry[] }) {
  const [all, setAll] = useState(false);
  const over = entries.length > BUNDLED_PREVIEW + 2;
  const shown = over && !all ? entries.slice(0, BUNDLED_PREVIEW) : entries;
  return (
    <>
      <div className={s.priceTable} role="table" aria-label="Bundled prices, read-only" data-readonly>
        <HeadRow />
        {shown.map((e, i) => (
          <div key={`${e.match}:${i}`} className={s.priceRow} role="row">
            <span role="cell" className="mono truncate" title={e.match}>
              {e.match}
            </span>
            <span role="cell" className={`${s.provider} truncate`}>
              {e.provider || '–'}
            </span>
            {PRICE_FIELDS.map((f) => (
              <span key={f} role="cell" className={`${s.priceNum} num`} data-label={PRICE_LABELS[f]}>
                {e[f]}
              </span>
            ))}
            <span role="cell" />
          </div>
        ))}
      </div>
      {over && (
        <div className={s.priceMore}>
          <span className="num">
            Showing {shown.length} of {entries.length} bundled prices
          </span>
          <button type="button" className={s.priceMoreButton} onClick={() => setAll((v) => !v)} aria-expanded={all}>
            {all ? 'Show fewer' : `Show all ${entries.length}`}
          </button>
        </div>
      )}
    </>
  );
}

type Props = { settings: PriceSettings; models: ModelInfo[] };

/**
 * Price overrides: add, edit and delete rows, then save or discard.
 * The draft exists only while there are unsaved edits; otherwise the rows
 * are whatever the daemon last reported.
 */
export function PriceEditor({ settings, models }: Props) {
  const save = useSavePrices();
  const [draft, setDraft] = useState<PriceRow[] | null>(null);
  const [attempted, setAttempted] = useState(false);
  const [savedOnce, setSavedOnce] = useState(false);
  const nextKey = useRef(0);

  const saved = useMemo(() => rowsFromEntries(settings.overrides), [settings.overrides]);
  const rows = draft ?? saved;
  const dirty = draft !== null;
  const check = useMemo(() => validateRows(rows), [rows]);
  const missing = useMemo(() => unpricedModels(models, rows), [models, rows]);
  const locked = !settings.editable || save.isPending;

  const edit = (next: PriceRow[]): void => {
    setDraft(next);
    setSavedOnce(false);
    if (save.isError) save.reset();
  };
  const addRow = (prefill?: { match: string; provider: string }): void => {
    nextKey.current += 1;
    edit([...rows, blankRow(`new:${nextKey.current}`, prefill)]);
  };
  const discard = (): void => {
    setDraft(null);
    setAttempted(false);
    save.reset();
  };
  const submit = (): void => {
    setAttempted(true);
    if (!check.valid) return;
    save.mutate(entriesFromRows(rows), {
      onSuccess: () => {
        setDraft(null);
        setAttempted(false);
        setSavedOnce(true);
      },
    });
  };

  const problems = attempted ? [...new Set([check.form, ...check.rows.flatMap((e, i) => Object.values(e).map((m) => `Override ${i + 1}: ${m}`))])].filter((m): m is string => !!m) : [];

  return (
    <div className={s.prices}>
      <p className={s.priceIntro}>
        Prices are <strong>estimates in US dollars per million tokens</strong>. An override applies to every model whose id contains its match text; the first match wins, and
        overrides are checked before the bundled prices. <strong>Saving recomputes every stored cost</strong> with the new prices. Token counts never change.
      </p>
      <p className={s.priceFile}>
        Overrides file: <code className="mono">{settings.path || 'not reported'}</code>
      </p>
      {!settings.editable && (
        <p className={s.fail} role="note">
          The daemon reports that the overrides file cannot be changed, so prices are read-only here.
        </p>
      )}

      <h3 className={s.subheading}>Your overrides</h3>
      {rows.length === 0 ? (
        <p className={s.priceEmpty}>No overrides. The bundled prices below are used as they are.</p>
      ) : (
        <div className={s.priceTable} role="table" aria-label="Your price overrides">
            <HeadRow />
            {rows.map((row, i) => (
              <EditRow
                key={row.key}
                row={row}
                n={i + 1}
                errors={check.rows[i] ?? {}}
                showErrors={attempted}
                disabled={locked}
                onChange={(patch) => edit(rows.map((r) => (r.key === row.key ? { ...r, ...patch } : r)))}
                onDelete={() => edit(rows.filter((r) => r.key !== row.key))}
              />
            ))}
        </div>
      )}

      {missing.length > 0 && (
        <div className={s.missing}>
          <h3 className={s.subheading}>Models with no price</h3>
          <p className={s.priceEmpty}>Seen in your history, but no price matches them, so their cost is not counted.</p>
          <ul className={s.list}>
            {missing.map((m) => (
              <li key={m.id} className={s.modelRow}>
                <span className="mono truncate" title={m.id}>
                  {modelLabel(m.id)}
                </span>
                <span className={s.provider}>{m.provider || 'unknown provider'}</span>
                <Button size="sm" icon={<Plus />} disabled={locked} onClick={() => addRow({ match: m.id, provider: m.provider })} aria-label={`Add a price for ${m.id}`}>
                  Add price
                </Button>
              </li>
            ))}
          </ul>
        </div>
      )}

      <div className={s.priceActions}>
        <Button icon={<Plus />} onClick={() => addRow()} disabled={locked}>
          Add row
        </Button>
        <span className={s.priceStatus} aria-live="polite">
          {dirty ? 'Unsaved changes' : savedOnce ? 'Saved. Stored costs were recomputed.' : ''}
        </span>
        <Button variant="ghost" onClick={discard} disabled={!dirty || save.isPending}>
          Discard
        </Button>
        <Button variant="primary" onClick={submit} loading={save.isPending} disabled={!dirty || !settings.editable}>
          Save prices
        </Button>
      </div>

      <div role="alert">
        {problems.length > 0 && (
          <ul className={s.problems}>
            {problems.map((m) => (
              <li key={m}>{m}</li>
            ))}
          </ul>
        )}
        {save.isError && <p className={s.fail}>Could not save prices: {errorMessage(save.error)}</p>}
      </div>

      <h3 className={s.subheading}>
        Bundled prices <Badge>read-only</Badge>
      </h3>
      {settings.bundled.length === 0 ? <p className={s.priceEmpty}>The daemon reported no bundled prices.</p> : <BundledTable entries={settings.bundled} />}
    </div>
  );
}
