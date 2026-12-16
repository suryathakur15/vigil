import { Camera, CheckCircle2, Copy, Database, HardDrive, Layers, ScanSearch, ShieldCheck, TriangleAlert } from 'lucide-react';
import { useState } from 'react';
import { errorMessage } from '../lib/api';
import { bytes, compact, counted, dateTime, exact, relativeTime } from '../lib/format';
import { useHeatmap, useSnapshotVault, useSources, useVaultStatus, useVerifyVault } from '../lib/queries';
import type { Source, VaultStatus } from '../lib/types';
import { useTabParam } from '../lib/tabParam';
import { Badge, Button, TabPanel, Tabs } from '../ui/controls';
import { EmptyState, ErrorState, LiveDot, QueryBoundary, Skeleton } from '../ui/feedback';
import { Card, KeyValues, Page, PageHeader, SourceBadge, StatCard } from '../ui/surfaces';
import { GrowthChart } from './GrowthChart';
import s from './vault.module.css';

function Stats({ v }: { v: VaultStatus }) {
  const onDisk = v.vault.sealed_bytes + v.vault.active_bytes;
  const ratio = v.vault.sealed_bytes > 0 ? v.vault.plain_bytes / v.vault.sealed_bytes : 0;
  return (
    <section className={s.stats} aria-label="Vault totals">
      <StatCard label="Records" icon={<Database />} value={compact(v.vault.records)} hint="Original records, never rewritten" title={exact(v.vault.records)} />
      <StatCard label="Size on disk" icon={<HardDrive />} value={bytes(onDisk)} hint={`${bytes(v.vault.plain_bytes)} before compression`} />
      <StatCard label="Compression" icon={<Layers />} value={ratio > 0 ? `${ratio.toFixed(1)}×` : '–'} hint="Plain bytes ÷ sealed bytes" />
      <StatCard label="Sealed segments" icon={<ShieldCheck />} value={exact(v.vault.sealed_segments)} hint={`${bytes(v.vault.active_bytes)} in the open segment`} />
    </section>
  );
}

/** Problems listed before "Show all": the list never scrolls on its own. */
const PROBLEM_PREVIEW = 5;

function Integrity({ v }: { v: VaultStatus }) {
  const verify = useVerifyVault();
  const snapshot = useSnapshotVault();
  const [copied, setCopied] = useState(false);
  const [allProblems, setAllProblems] = useState(false);
  const last = verify.data ?? v.last_verify;
  const problems = last?.problems ?? [];

  const copyPath = (): void => {
    navigator.clipboard.writeText(v.dir).then(
      () => setCopied(true),
      (err: unknown) => console.warn('vigil: could not copy the vault path', err),
    );
  };

  return (
    <Card title="Integrity" subtitle="Verify re-reads every segment and checks each checksum" className={s.wide}>
      <div className={s.integrity}>
        <div className={s.verdict} data-ok={last ? last.ok : undefined}>
          {last === null ? <ScanSearch size={22} aria-hidden /> : last.ok ? <CheckCircle2 size={22} aria-hidden /> : <TriangleAlert size={22} aria-hidden />}
          <div>
            <p className={s.verdictTitle}>{last === null ? 'Never verified' : last.ok ? 'Vault verified' : `${problems.length} problem${problems.length === 1 ? '' : 's'} found`}</p>
            <p className={s.verdictSub}>
              {last === null ? 'Run a verification to check every record.' : `Checked ${relativeTime(last.at)} · ${dateTime(last.at)}`}
              {verify.data && ` · ${counted(verify.data.segments, 'segment')}, ${counted(verify.data.records, 'record')}`}
            </p>
          </div>
        </div>

        {problems.length > 0 && (
          <>
            <ul className={s.problems}>
              {(allProblems ? problems : problems.slice(0, PROBLEM_PREVIEW)).map((p) => (
                <li key={p} className="mono">
                  {p}
                </li>
              ))}
            </ul>
            {problems.length > PROBLEM_PREVIEW && (
              <button type="button" className={s.problemsMore} onClick={() => setAllProblems((x) => !x)} aria-expanded={allProblems}>
                {allProblems ? 'Show fewer' : `Show all ${exact(problems.length)} problems`}
              </button>
            )}
          </>
        )}

        <div className={s.buttons}>
          <Button variant="primary" icon={<ShieldCheck />} loading={verify.isPending} onClick={() => verify.mutate()}>
            Verify now
          </Button>
          <Button icon={<Camera />} loading={snapshot.isPending} onClick={() => snapshot.mutate()}>
            Snapshot now
          </Button>
          <Button variant="ghost" icon={<Copy />} onClick={copyPath} title="Reveal in Finder is not available from the browser">
            {copied ? 'Path copied' : 'Copy vault path'}
          </Button>
        </div>

        <div aria-live="polite" className={s.results}>
          {verify.isError && <p className={s.fail}>Verification failed: {errorMessage(verify.error)}</p>}
          {snapshot.isError && <p className={s.fail}>Snapshot failed: {errorMessage(snapshot.error)}</p>}
          {snapshot.data && (
            <p className={s.done}>
              Snapshot written {relativeTime(snapshot.data.at)} to <span className="mono">{snapshot.data.path}</span>
            </p>
          )}
        </div>
      </div>
    </Card>
  );
}

function Details({ v }: { v: VaultStatus }) {
  return (
    <Card title="Index" subtitle="Rebuildable from the vault at any time">
      <KeyValues
        items={[
          ['Location', <span key="d" className="mono">{v.dir}</span>],
          ['Sessions', exact(v.index.sessions)],
          ['Messages', exact(v.index.messages)],
          ['Parts', exact(v.index.parts)],
          ['Index size', bytes(v.index.bytes)],
          ['Last snapshot', v.last_snapshot ? `${relativeTime(v.last_snapshot.at)} · ${dateTime(v.last_snapshot.at)}` : 'None yet'],
          ['Snapshot file', v.last_snapshot ? <span key="p" className="mono">{v.last_snapshot.path}</span> : '–'],
        ]}
      />
    </Card>
  );
}

const STATUS_TONE = { ok: 'ok', no_data: 'idle', error: 'err' } as const;

function Lag({ sources }: { sources: Source[] }) {
  const active = sources.filter((x) => x.status !== 'no_data');
  if (active.length === 0) return <EmptyState title="No sources have data yet">Run an agent tool and its sessions appear here.</EmptyState>;
  return (
    <ul className={s.lag}>
      {active.map((x) => (
        <li key={x.id} className={s.lagRow}>
          <SourceBadge source={x.id} />
          {x.status === 'error' && <Badge tone="err" title={x.detail}>error</Badge>}
          <span className={`${s.lagCount} num`}>{counted(x.messages, 'message', undefined, compact)}</span>
          <span className={s.lagWhen} title={dateTime(x.last_at)}>
            <LiveDot tone={STATUS_TONE[x.status]} />
            {x.last_at ? `last record ${relativeTime(x.last_at)}` : 'no records'}
          </span>
        </li>
      ))}
    </ul>
  );
}

const TAB_IDS = ['integrity', 'storage'] as const;
const TABS = [
  { value: 'integrity', label: 'Integrity' },
  { value: 'storage', label: 'Index and growth' },
] as const;

export default function Vault() {
  const [tab, setTab] = useTabParam(TAB_IDS);
  const status = useVaultStatus();
  const sources = useSources();
  const heat = useHeatmap({});

  return (
    <Page>
      <PageHeader title="Vault" subtitle="The permanent archive. Records are appended, sealed and never edited." />
      <QueryBoundary
        query={status}
        skeleton={
          <div className={s.stats} role="status" aria-label="Loading vault status">
            {Array.from({ length: 4 }, (_, i) => (
              <Skeleton key={i} height={118} radius={14} />
            ))}
          </div>
        }
        errorTitle="Could not load the vault status"
      >
        {(v) => (
          <>
            <Stats v={v} />
            <div>
              <Tabs label="Vault sections" value={tab} onChange={setTab} tabs={TABS}>
                <TabPanel value="integrity" className={s.panel}>
                  <Integrity v={v} />
                  <Card title="Source lag" subtitle="Time since each tool last wrote a record">
                    <QueryBoundary query={sources} skeleton={<Skeleton height={160} radius={10} />} compactError errorTitle="Could not load sources">
                      {(list) => <Lag sources={list} />}
                    </QueryBoundary>
                  </Card>
                </TabPanel>
                <TabPanel value="storage" className={s.panel}>
                  <Card title="Messages archived over time" subtitle="Running total of indexed messages by day. Disk size history is not recorded." className={s.wide}>
                    {heat.data ? (
                      heat.data.length > 0 ? <GrowthChart days={heat.data} /> : <EmptyState title="Nothing archived yet" />
                    ) : heat.isError ? (
                      <ErrorState error={heat.error} onRetry={() => void heat.refetch()} compact />
                    ) : (
                      <Skeleton height={160} radius={10} />
                    )}
                  </Card>
                  <Details v={v} />
                </TabPanel>
              </Tabs>
            </div>
          </>
        )}
      </QueryBoundary>
    </Page>
  );
}
