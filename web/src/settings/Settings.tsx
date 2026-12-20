import { Camera, Check, Info, Laptop, Moon, Sun } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { usePrefs } from '../app/prefs';
import { errorMessage } from '../lib/api';
import { compact, counted, dateTime, exact, modelLabel, relativeTime } from '../lib/format';
import { ACCENTS, DEFAULT_PREFS } from '../lib/prefs';
import { useHealth, useMachine, useModels, usePrices, useSaveMachine, useSaveUpdates, useSnapshotVault, useSources, useVaultStatus } from '../lib/queries';
import type { ModelInfo, Source } from '../lib/types';
import { useTabParam } from '../lib/tabParam';
import { Badge, Button, Segmented, TabPanel, Tabs, TextInput, Toggle } from '../ui/controls';
import { EmptyState, QueryBoundary, Skeleton } from '../ui/feedback';
import { Card, KeyValues, Page, PageHeader, SourceBadge } from '../ui/surfaces';
import { PriceEditor } from './Prices';
import s from './settings.module.css';
import { notifyPermission } from '../app/approvals';

function Notice({ children }: { children: ReactNode }) {
  return (
    <p className={s.notice} role="note">
      <Info size={14} aria-hidden />
      <span>{children}</span>
    </p>
  );
}

function Row({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return (
    <div className={s.row}>
      <div className={s.rowText}>
        <span className={s.rowLabel}>{label}</span>
        {hint && <span className={s.rowHint}>{hint}</span>}
      </div>
      <div className={s.rowControl}>{children}</div>
    </div>
  );
}

const STATUS = {
  ok: { tone: 'ok', label: 'Reading' },
  no_data: { tone: 'neutral', label: 'No data' },
  error: { tone: 'err', label: 'Error' },
} as const;

function SourceRows({ sources }: { sources: Source[] }) {
  return (
    <ul className={s.list}>
      {sources.map((x) => (
        <li key={x.id} className={s.sourceRow}>
          <div className={s.sourceMain}>
            <div className={s.sourceHead}>
              <SourceBadge source={x.id} label={x.name} />
              <Badge tone={STATUS[x.status].tone}>{x.kind === 'metadata' && x.status === 'ok' ? 'Tagging' : STATUS[x.status].label}</Badge>
              {x.verified ? (
                <Badge tone="accent" title="Checked against real data on this machine">
                  <Check aria-hidden /> Verified
                </Badge>
              ) : (
                <Badge title="Built from documentation; not yet checked against real data on this machine">Unverified</Badge>
              )}
            </div>
            <p className={`${s.detail} mono`} data-error={x.status === 'error' || undefined}>
              {x.detail || 'No path reported'}
            </p>
          </div>
          <div className={`${s.sourceCounts} num`}>
            {x.kind === 'metadata' ? (
              <span title="Adds the app name and titles to sessions another source reads">Tags {counted(x.sessions, 'session')}</span>
            ) : (
              <>
                <span>{counted(x.sessions, 'session')}</span>
                <span>{counted(x.messages, 'message', undefined, compact)}</span>
              </>
            )}
            <span>{x.last_at ? relativeTime(x.last_at) : 'never'}</span>
          </div>
        </li>
      ))}
    </ul>
  );
}

function Appearance() {
  const { prefs, update } = usePrefs();
  return (
    <Card title="Appearance" subtitle="Saved in this browser">
      <Row label="Theme" hint="System follows your operating system">
        <Segmented
          label="Theme"
          value={prefs.theme}
          onChange={(theme) => update({ theme })}
          options={[
            { value: 'dark', label: <><Moon aria-hidden /> Dark</> },
            { value: 'light', label: <><Sun aria-hidden /> Light</> },
            { value: 'system', label: <><Laptop aria-hidden /> System</> },
          ]}
        />
      </Row>
      <Row label="Accent" hint="Used for focus, selection and primary actions">
        <div className={s.swatches} role="radiogroup" aria-label="Accent colour">
          {ACCENTS.map((a) => (
            <button
              key={a.id}
              type="button"
              role="radio"
              aria-checked={prefs.accent === a.id}
              aria-label={a.label}
              title={a.label}
              className={s.swatch}
              style={{ background: `oklch(66% 0.19 ${a.hue})` }}
              onClick={() => update({ accent: a.id })}
            >
              {prefs.accent === a.id && <Check size={14} aria-hidden />}
            </button>
          ))}
        </div>
      </Row>
      <Row label="Density" hint="Compact fits more rows on screen">
        <Segmented
          label="Density"
          value={prefs.density}
          onChange={(density) => update({ density })}
          options={[
            { value: 'comfortable', label: 'Comfortable' },
            { value: 'compact', label: 'Compact' },
          ]}
        />
      </Row>
      <Row label="Background" hint="Aurora drifts slowly; Gradient is the same colours, still; Plain is flat">
        <Segmented
          label="Background"
          value={prefs.backdrop}
          onChange={(backdrop) => update({ backdrop })}
          options={[
            { value: 'aurora', label: 'Aurora' },
            { value: 'gradient', label: 'Gradient' },
            { value: 'plain', label: 'Plain' },
          ]}
        />
      </Row>
      <Row label="Buttons" hint="How primary actions are filled">
        <Segmented
          label="Button style"
          value={prefs.buttonStyle}
          onChange={(buttonStyle) => update({ buttonStyle })}
          options={[
            { value: 'solid', label: 'Solid' },
            { value: 'gradient', label: 'Gradient' },
            { value: 'soft', label: 'Soft' },
            { value: 'outline', label: 'Outline' },
          ]}
        />
      </Row>
      <Row label="Corners" hint="Roundness of cards, buttons and inputs">
        <Segmented
          label="Corners"
          value={prefs.corners}
          onChange={(corners) => update({ corners })}
          options={[
            { value: 'rounded', label: 'Rounded' },
            { value: 'soft', label: 'Soft' },
            { value: 'sharp', label: 'Sharp' },
          ]}
        />
      </Row>
      <Row label="Text size">
        <Segmented
          label="Text size"
          value={prefs.textSize}
          onChange={(textSize) => update({ textSize })}
          options={[
            { value: 'small', label: 'Small' },
            { value: 'default', label: 'Default' },
            { value: 'large', label: 'Large' },
          ]}
        />
      </Row>
      <Row label="Reduce motion" hint="Your system setting is always honoured; this turns motion off here as well">
        <Toggle label="Reduce motion" hideLabel checked={prefs.reduceMotion} onChange={(reduceMotion) => update({ reduceMotion })} />
      </Row>
      <div className={s.preview} aria-label="Preview">
        <span className={s.previewLabel}>Preview</span>
        <Button variant="primary" tabIndex={-1}>
          Primary
        </Button>
        <Button tabIndex={-1}>Secondary</Button>
        <Badge tone="accent">Badge</Badge>
        <span className={s.spacer} />
        <Button
          variant="ghost"
          size="sm"
          onClick={() =>
            update({
              theme: DEFAULT_PREFS.theme,
              accent: DEFAULT_PREFS.accent,
              density: DEFAULT_PREFS.density,
              backdrop: DEFAULT_PREFS.backdrop,
              buttonStyle: DEFAULT_PREFS.buttonStyle,
              corners: DEFAULT_PREFS.corners,
              textSize: DEFAULT_PREFS.textSize,
            })
          }
        >
          Reset appearance
        </Button>
      </div>
    </Card>
  );
}

function Alerts() {
  const { prefs, update } = usePrefs();
  const [perm, setPerm] = useState(notifyPermission);
  const setNotify = async (on: boolean) => {
    if (!on || perm === 'granted') return update({ approvalNotify: on });
    if (perm === 'unsupported' || perm === 'denied') return;
    const answer = await Notification.requestPermission();
    setPerm(answer);
    if (answer === 'granted') update({ approvalNotify: true });
  };
  const notifyHint =
    perm === 'unsupported'
      ? 'This browser cannot show notifications'
      : perm === 'denied'
        ? 'Notifications are blocked for this page; allow them in the browser\'s site settings'
        : 'When a run needs approval and Vigil is in a background tab. Your browser asks first.';
  return (
    <Card title="Approval alerts" subtitle="When a run sent from Vigil waits for your answer">
      <p className={s.cardNote}>The waiting count always shows in the tab title, and a card with Allow and Deny appears on every screen.</p>
      <Row label="Desktop notification" hint={notifyHint}>
        <Toggle label="Desktop notification" hideLabel disabled={perm === 'unsupported' || perm === 'denied'} checked={prefs.approvalNotify && perm === 'granted'} onChange={(on) => void setNotify(on)} />
      </Row>
      <Row label="Play a sound" hint="A short chime, made in the browser">
        <Toggle label="Play a sound" hideLabel checked={prefs.approvalSound} onChange={(approvalSound) => update({ approvalSound })} />
      </Row>
    </Card>
  );
}

function Display() {
  const { prefs, update } = usePrefs();
  return (
    <Card title="What to show" subtitle="Saved in this browser">
      <Row label="Show costs" hint="Off removes every cost and spend view: columns, tiles, charts and per-message prices. Nothing is shown as $0.">
        <Toggle label="Show costs" hideLabel checked={prefs.showCost} onChange={(showCost) => update({ showCost })} />
      </Row>
    </Card>
  );
}

function Pricing({ models }: { models: ModelInfo[] }) {
  if (models.length === 0) return <EmptyState title="No models seen yet">Models appear here after the first session is archived.</EmptyState>;
  return (
    <ul className={s.list}>
      {models.map((m) => (
        <li key={m.id} className={s.modelRow}>
          <span className="mono truncate" title={m.id}>{modelLabel(m.id)}</span>
          <span className={s.provider}>{m.provider || 'unknown provider'}</span>
          {m.priced ? <Badge tone="ok">Priced</Badge> : <Badge tone="warn" title="No price matches this model, so its cost is not counted">No price</Badge>}
        </li>
      ))}
    </ul>
  );
}

/** A name is 1 to 60 characters on one line; the same rule the daemon applies. */
export function machineNameError(name: string): string | null {
  const n = name.trim();
  if (n === '') return 'Enter a name.';
  if (n.length > 60) return 'Use 60 characters or fewer.';
  if (/[\r\n]/.test(n)) return 'Use a single line.';
  return null;
}

function ThisComputer() {
  const machine = useMachine();
  const save = useSaveMachine();
  const [draft, setDraft] = useState<string | null>(null);
  const saved = machine.data?.name ?? '';
  const name = draft ?? saved;
  const problem = draft === null ? null : machineNameError(name);
  const dirty = draft !== null && name.trim() !== saved;
  const submit = (): void => {
    if (!dirty || problem) return;
    save.mutate(name.trim(), { onSuccess: () => setDraft(null) });
  };
  return (
    <Card title="This computer" subtitle="The name is shown next to history from this machine. The id is fixed and written into every sealed vault segment.">
      <QueryBoundary query={machine} skeleton={<Skeleton height={96} radius={10} />} errorTitle="Could not load this computer's name" compactError>
        {(m) => (
          <>
            <Row label="Name" hint="1 to 60 characters">
              <form
                className={s.machineForm}
                onSubmit={(e) => {
                  e.preventDefault();
                  submit();
                }}
              >
                <TextInput
                  value={name}
                  onChange={(e) => {
                    setDraft(e.target.value);
                    if (save.isError) save.reset();
                  }}
                  aria-label="Name of this computer"
                  aria-invalid={problem !== null || undefined}
                  maxLength={80}
                  spellCheck={false}
                  disabled={save.isPending}
                />
                <Button type="submit" variant="primary" loading={save.isPending} disabled={!dirty || problem !== null}>
                  Save name
                </Button>
              </form>
            </Row>
            <Row label="Id" hint="Read-only">
              <span className="mono">{m.id || 'not reported'}</span>
            </Row>
            <div aria-live="polite">
              {problem && <p className={s.fail}>{problem}</p>}
              {save.isError && <p className={s.fail}>Could not save the name: {errorMessage(save.error)}</p>}
              {save.isSuccess && draft === null && <p className={s.saved}>Saved.</p>}
            </div>
          </>
        )}
      </QueryBoundary>
    </Card>
  );
}

function Updates() {
  const health = useHealth();
  const save = useSaveUpdates();
  const u = health.data?.update ?? null;
  return (
    <Card title="Updates" subtitle="Off by default, so Vigil makes no outbound network calls">
      {u === null ? (
        <Notice>{health.data ? 'Update checks are not available in this build (a development build, or VIGIL_NO_UPDATE_CHECK is set).' : 'Loading…'}</Notice>
      ) : (
        <>
          <Row label="Check for updates" hint="Once a day, ask the npm registry for the latest version number. Nothing about you is sent.">
            <Toggle label="Check for updates" hideLabel checked={u.enabled} disabled={save.isPending} onChange={(on) => save.mutate(on)} />
          </Row>
          <div aria-live="polite">
            {u.enabled && u.checked_at > 0 && (
              <p className={s.saved}>
                {u.available ? `Vigil ${u.latest} is available (you have ${u.current}).` : `Up to date (${u.current}).`} Checked {relativeTime(u.checked_at)}.
              </p>
            )}
            {u.enabled && u.checked_at === 0 && !save.isPending && <p className={s.saved}>Checking…</p>}
            {save.isError && <p className={s.fail}>Could not save: {errorMessage(save.error)}</p>}
          </div>
        </>
      )}
    </Card>
  );
}

function Snapshots() {
  const vault = useVaultStatus();
  const snapshot = useSnapshotVault();
  const last = snapshot.data ?? vault.data?.last_snapshot ?? null;
  return (
    <Card title="Snapshots" subtitle="A snapshot is a copy of the index. The vault itself never needs one.">
      <Row label="Last snapshot" hint={last ? last.path : 'None written yet'}>
        <span className="num">{last ? `${relativeTime(last.at)} · ${dateTime(last.at)}` : '–'}</span>
      </Row>
      <Row label="Write a snapshot" hint="A snapshot schedule cannot be set from the UI yet; the API does not expose it">
        <Button icon={<Camera />} loading={snapshot.isPending} onClick={() => snapshot.mutate()}>
          Snapshot now
        </Button>
      </Row>
      <div aria-live="polite">{snapshot.isError && <p className={s.fail}>Snapshot failed: {errorMessage(snapshot.error)}</p>}</div>
    </Card>
  );
}

const TAB_IDS = ['appearance', 'sources', 'pricing', 'system'] as const;
const TABS = [
  { value: 'appearance', label: 'Appearance' },
  { value: 'sources', label: 'Sources' },
  { value: 'pricing', label: 'Pricing' },
  { value: 'system', label: 'This computer and system' },
] as const;

export default function Settings() {
  const { prefs } = usePrefs();
  const [tab, setTab] = useTabParam(TAB_IDS);
  const sources = useSources();
  const models = useModels();
  const prices = usePrices();
  const health = useHealth();
  const host = window.location.host || '127.0.0.1';

  return (
    <Page width="narrow">
      <PageHeader
        title="Settings"
        subtitle={
          health.data?.update?.enabled
            ? 'Vigil runs on this machine. Its only outbound call is the daily update check you turned on.'
            : 'Vigil runs on this machine and makes no outbound network calls.'
        }
      />

      <div>
        <Tabs label="Settings sections" value={tab} onChange={setTab} tabs={TABS}>
          <TabPanel value="appearance" className={s.panel}>
            <Appearance />
            <Display />
            <Alerts />
          </TabPanel>

          <TabPanel value="sources" className={s.panel}>
            <Card title="Sources" subtitle="Every agent tool Vigil knows how to read">
              <QueryBoundary query={sources} skeleton={<Skeleton height={220} radius={10} />} errorTitle="Could not load sources" compactError>
                {(list) => <SourceRows sources={list} />}
              </QueryBoundary>
              <Notice>Sources cannot be switched on or off, or pointed at another path, from the UI yet. The API reports them read-only.</Notice>
            </Card>
          </TabPanel>

          {/* Kept mounted so unsaved price edits survive a look at another tab. */}
          <TabPanel value="pricing" keepMounted className={s.panel}>
            {!prefs.showCost && <Notice>Costs are hidden everywhere (Appearance → What to show). Prices here are kept for when you turn them back on.</Notice>}
            <Card title="Pricing" subtitle="What each model costs, used to estimate every cost Vigil shows">
              <QueryBoundary query={prices} skeleton={<Skeleton height={260} radius={10} />} errorTitle="Could not load prices" compactError>
                {(p) => <PriceEditor settings={p} models={models.data ?? []} />}
              </QueryBoundary>
            </Card>
            <Card title="Models seen in your history" subtitle="Whether a price matches each one">
              <QueryBoundary query={models} skeleton={<Skeleton height={180} radius={10} />} errorTitle="Could not load models" compactError>
                {(list) => <Pricing models={list} />}
              </QueryBoundary>
            </Card>
          </TabPanel>

          <TabPanel value="system" className={s.panel}>
            <ThisComputer />

            <Snapshots />

            <Card title="Network" subtitle="Where this UI is served from">
              <KeyValues
                items={[
                  ['Address', <span key="h" className="mono">{host}</span>],
                  ['Binding', 'Loopback only. Other machines cannot reach Vigil.'],
                  ['Authentication', 'A local token, issued to this page by the daemon'],
                ]}
              />
              <Notice>The port is set when the daemon starts. It cannot be changed from the UI.</Notice>
            </Card>

            <Updates />

            <Card title="About">
              <KeyValues
                items={[
                  ['Version', <span key="v" className="mono">{health.data?.version ?? (health.isError ? 'daemon not reachable' : '…')}</span>],
                  ['Sessions archived', health.data ? exact(health.data.sessions) : '–'],
                  ['Messages archived', health.data ? exact(health.data.messages) : '–'],
                  ['Vault records', health.data ? exact(health.data.vault_records) : '–'],
                ]}
              />
            </Card>
          </TabPanel>
        </Tabs>
      </div>
    </Page>
  );
}
