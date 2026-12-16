import { Coins, Hash, Inbox } from 'lucide-react';
import type { CSSProperties } from 'react';
import { ApiError } from '../lib/api';
import { Button } from '../ui/controls';
import { CodeBlock } from '../ui/CodeBlock';
import { DiffView } from '../ui/DiffView';
import { EmptyState, ErrorState, LiveDot, LiveIndicator, Skeleton, SkeletonRows } from '../ui/feedback';
import { Markdown } from '../ui/Markdown';
import { Card, KeyValues, Meter, SourceBadge, StatCard } from '../ui/surfaces';
import { Section, Specimen } from './Section';
import s from './gallery.module.css';

const SOURCES = ['claudecode', 'codex', 'cursor', 'copilot', 'gemini', 'some-new-tool'] as const;

export function Identity() {
  return (
    <Section id="identity" title="Source identity" note="One fixed hue, icon and label per agent tool. Unknown ids fall back to a neutral identity.">
      <Specimen label="With label">
        {SOURCES.map((id) => (
          <SourceBadge key={id} source={id} />
        ))}
      </Specimen>
      <Specimen label="Icon only, small">
        {SOURCES.map((id) => (
          <SourceBadge key={id} source={id} showLabel={false} size="sm" />
        ))}
      </Specimen>
    </Section>
  );
}

export function Surfaces() {
  return (
    <Section id="surfaces" title="StatCard, Card and Meter" note="Content sits on solid surfaces. Numbers use tabular figures.">
      <div className={s.cards}>
        <StatCard label="Tokens" icon={<Hash />} value="3.4M" delta={0.12} hint="vs previous 7 days" />
        <StatCard label="Estimated cost" icon={<Coins />} value="$41.87" delta={0.31} invert hint="a rise in cost reads as a warning" />
        <StatCard label="Sessions" value="128" delta={-0.08} hint="vs previous 7 days" />
        <Card title="Card" subtitle="With a subtitle and actions" actions={<Button size="sm" variant="ghost">Action</Button>}>
          <KeyValues
            items={[
              ['Model', <span key="m" className="mono">claude-sonnet-4-5</span>],
              ['Turns', '14'],
              ['Duration', '12m 08s'],
            ]}
          />
        </Card>
      </div>
      <Specimen label="Meter" column>
        <Meter value={0.32} label="Context window" />
        <Meter value={0.71} label="Budget" tone="warn" />
        <Meter value={0.96} label="Failure share" tone="err" />
      </Specimen>
    </Section>
  );
}

export function States() {
  return (
    <Section id="states" title="Loading, empty, error and live" note="Every data view defines all four.">
      <div className={s.states}>
        <Card title="Loading" pad={false}>
          <SkeletonRows rows={4} />
        </Card>
        <Card title="Empty">
          <EmptyState icon={<Inbox size={18} />} title="No sessions match" action={<Button size="sm">Clear filters</Button>}>
            Remove a filter or widen the date range.
          </EmptyState>
        </Card>
        <Card title="Error">
          <ErrorState error={new ApiError('internal', 'The index is busy rebuilding. Try again in a moment.', 500)} onRetry={() => undefined} compact />
        </Card>
      </div>
      <Specimen label="Live">
        <LiveIndicator />
        <LiveIndicator paused />
        <LiveDot tone="ok" pulse label="Streaming" />
        <LiveDot tone="warn" label="Reconnecting" />
        <LiveDot tone="err" label="Error" />
        <LiveDot tone="idle" label="Idle" />
      </Specimen>
      <Specimen label="Skeleton" column>
        <Skeleton width="60%" />
        <Skeleton width="40%" />
        <Skeleton height={64} radius={10} />
      </Specimen>
    </Section>
  );
}

const CODE = `export function backoff(attempt: number, base = 250, max = 30_000): number {
  const ceiling = Math.min(max, base * 2 ** attempt);
  // Full jitter keeps clients from retrying in step.
  return Math.random() * ceiling;
}`;

const LONG = Array.from({ length: 60 }, (_, i) => `ok  \texample.test/pkg/unit${String(i + 1).padStart(3, '0')}\t0.0${(i * 7) % 90}s`).join('\n');

const BEFORE = `await sleep(opts.baseDelayMs);
return attempt;`;
const AFTER = `const ceiling = Math.min(opts.maxDelayMs, opts.baseDelayMs * 2 ** attempt);
await sleep(Math.random() * ceiling);
return attempt;`;

const MD = `Markdown is rendered as React elements. **Raw HTML is never interpreted.**

1. Lists, \`inline code\` and [links](https://example.invalid) work
2. Images are not loaded: ![a tracking pixel](http://example.invalid/p.png)

> <img src=x onerror="alert(1)"> appears as plain text.

| Tool | Calls |
|---|---|
| Bash | 412 |
| Read | 367 |

\`\`\`go
func main() { fmt.Println("highlighted") }
\`\`\``;

export function Content() {
  return (
    <Section id="content" title="CodeBlock, DiffView and Markdown" note="Transcript content is untrusted. It is always rendered as text nodes.">
      <div className={s.contentGrid}>
        <Specimen label="CodeBlock" column>
          <CodeBlock code={CODE} lang="typescript" />
          <CodeBlock code={LONG} label="Long output, clipped" />
          <CodeBlock code={'exit status 1\nchecksum mismatch at offset 4096'} tone="error" label="Error output" />
        </Specimen>
        <Specimen label="DiffView" column>
          <DiffView before={BEFORE} after={AFTER} path="/Users/dev/code/src/queue/retry.ts" />
        </Specimen>
        <Specimen label="Markdown" column>
          <Markdown text={MD} />
        </Specimen>
      </div>
    </Section>
  );
}

const SWATCHES: ReadonlyArray<readonly [string, ReadonlyArray<string>]> = [
  ['Surfaces', ['--bg-0', '--surface-sunken', '--surface-solid', '--surface-raised']],
  ['Text', ['--text-1', '--text-2', '--text-3']],
  ['Accent and status', ['--accent', '--accent-strong', '--ok', '--warn', '--err']],
  ['Sources', ['--src-anthropic', '--src-openai', '--src-google', '--src-cursor', '--src-copilot', '--src-local', '--src-generic']],
  ['Chart series', ['--series-1', '--series-2', '--series-3', '--series-4', '--series-5', '--series-6', '--series-7']],
];

export function Tokens() {
  return (
    <Section id="tokens" title="Tokens" note="OKLCH custom properties. Both themes come from the same scale; the accent hue is user-selectable.">
      {SWATCHES.map(([group, names]) => (
        <Specimen key={group} label={group}>
          {names.map((n) => (
            <span key={n} className={s.token}>
              <span className={s.tokenChip} style={{ background: `var(${n})` } as CSSProperties} aria-hidden />
              <span className="mono">{n}</span>
            </span>
          ))}
        </Specimen>
      ))}
      <Specimen label="Radius">
        <span className={s.radius} style={{ borderRadius: 'var(--r-control)' }}>8 control</span>
        <span className={s.radius} style={{ borderRadius: 'var(--r-card)' }}>14 card</span>
        <span className={s.radius} style={{ borderRadius: 'var(--r-panel)' }}>20 panel</span>
      </Specimen>
      <Specimen label="Depth">
        <span className={s.depth}>Solid surface</span>
        <span className={`${s.depth} glass`}>Glass</span>
        <span className={`${s.depth} glass-strong`}>Glass, floating</span>
      </Specimen>
    </Section>
  );
}
