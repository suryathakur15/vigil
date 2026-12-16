/** Text pools for mock transcripts. All content is synthetic. */

export const USER_PROMPTS = [
  'The retry queue hammers the upstream when it is down. Add exponential backoff with jitter and cap it at 30 seconds.',
  'Tests in `store_test` fail on CI but pass locally. Find out why and fix it.',
  'Can you walk me through how the config loader resolves precedence? Then simplify it.',
  'Add a `--json` flag to the status command. Keep the human output as the default.',
  'This screen feels slow when the list has a few thousand rows. Profile it and make it smooth.',
  'Write table-driven tests for the date range parser, including the timezone edge cases.',
  'Rename `fetchAll` to `listSessions` everywhere and update the docs.',
  'yes, go ahead',
  'That broke the build. Look at the error and fix it properly, do not just silence it.',
  'Before you change anything: what are the risks of switching the cache key format?',
  'Looks good. Now add a changelog entry and bump the minor version.',
  'The diff view cuts long lines off. Make them wrap and keep the gutter aligned.',
  'Why did you pick a mutex over a channel there?',
  'Run the linter and fix whatever it reports.',
] as const;

export const THINKING = [
  'The failure only shows up on CI, so it is probably ordering or timing. The test shares a temp directory between cases; if they run in parallel the second one sees the first one\'s files. Let me confirm by reading the setup helper before changing anything.',
  'Two options: patch the call site, or fix the helper so every caller benefits. The helper is used in six places and all of them have the same bug, so the helper is the right place. I should check for callers that rely on the old behaviour.',
  'I need the current shape of the config struct. Reading the file first, then grep for usages so I do not miss a field.',
  'Backoff should be base * 2^attempt with full jitter, capped. Attempt count must reset after a success, otherwise one bad minute penalises the queue for the rest of the day.',
  'The user asked for the reason, not a change. Answer directly, then offer the alternative.',
  'That test output is long. The interesting part is the first failure; everything after it is cascade.',
] as const;

export const ASSISTANT_TEXT = [
  'I found the cause. Both tests write to the same temporary directory, and the CI runner executes packages in parallel.\n\n**Fix:** give each test its own directory with `t.TempDir()`.\n\n```go\nfunc newTestStore(t *testing.T) *Store {\n\tt.Helper()\n\tdir := t.TempDir()\n\ts, err := Open(filepath.Join(dir, "vault"))\n\tif err != nil {\n\t\tt.Fatalf("open: %v", err)\n\t}\n\tt.Cleanup(func() { _ = s.Close() })\n\treturn s\n}\n```\n\nI will run the suite again to confirm.',
  'Here is how precedence resolves today:\n\n1. Built-in defaults\n2. The config file\n3. Environment variables\n4. Command-line flags\n\nThe loader does this in three separate passes, which is why a flag can be overridden by an empty environment variable. I will collapse it into one ordered merge.',
  'Done. Summary of the change:\n\n| File | Change |\n|---|---|\n| `queue/retry.ts` | Exponential backoff with full jitter, 30 s cap |\n| `queue/retry.test.ts` | Six new cases, fake timers |\n| `README.md` | Documented the new `maxDelayMs` option |\n\nAll 148 tests pass.',
  'The slow part is not rendering; it is that every row re-computes its formatted date on each scroll frame. I will memoise the formatter and virtualise the list.\n\n> Measured before: 38 ms per frame. Target: under 8 ms.',
  'I used a mutex because the critical section is tiny and there is no ownership hand-off. A channel would add a goroutine and make shutdown ordering harder to reason about. If the queue later needs back-pressure, a channel becomes the better fit.',
  'The linter reported three problems. Two were unused imports; the third was a real bug: an error from `Close()` was dropped. I now return it.',
  'That change is risky in one way: old cache entries become unreachable, so the first request after deploy is a cold miss for every key. Options:\n\n- **Dual-read** for one release, then remove the old format\n- Accept the cold start (simple, a few seconds of extra latency)\n\nI recommend dual-read. Shall I proceed?',
  'Rendering check for untrusted content: <img src=x onerror="alert(1)"> and <script>alert(2)</script> must appear as plain text, and ![tracker](http://example.invalid/pixel.png) must not load.',
] as const;

export const FILES = [
  'src/queue/retry.ts', 'src/queue/retry.test.ts', 'internal/store/store.go', 'internal/store/store_test.go',
  'src/config/loader.ts', 'cmd/status/status.go', 'web/src/sessions/Table.tsx', 'README.md', 'CHANGELOG.md',
  'scripts/release.sh', 'internal/index/rebuild.go', 'src/lib/dates.ts', 'pkg/cache/key.py', 'Cargo.toml',
] as const;

export const COMMANDS = [
  'pnpm test --run', 'go test ./... -race', 'pnpm lint', 'git status --short', 'go vet ./...', 'cargo check',
  'rg -n "fetchAll" --type ts', 'pnpm build', 'ls -la internal/store', 'git diff --stat',
] as const;

export const FILE_BODY = `import { sleep } from '../lib/time';

export type RetryOptions = {
  baseDelayMs: number;
  maxDelayMs: number;
  maxAttempts: number;
};

const DEFAULTS: RetryOptions = { baseDelayMs: 250, maxDelayMs: 30_000, maxAttempts: 8 };

export async function withRetry<T>(run: () => Promise<T>, options: Partial<RetryOptions> = {}): Promise<T> {
  const opts = { ...DEFAULTS, ...options };
  let attempt = 0;
  for (;;) {
    try {
      return await run();
    } catch (err) {
      attempt += 1;
      if (attempt >= opts.maxAttempts) throw err;
      await sleep(opts.baseDelayMs);
    }
  }
}
`;

export const EDIT_OLD = `      attempt += 1;
      if (attempt >= opts.maxAttempts) throw err;
      await sleep(opts.baseDelayMs);`;

export const EDIT_NEW = `      attempt += 1;
      if (attempt >= opts.maxAttempts) throw err;
      const ceiling = Math.min(opts.maxDelayMs, opts.baseDelayMs * 2 ** attempt);
      // Full jitter: spread retries so clients do not synchronise.
      await sleep(Math.random() * ceiling);`;

export const TEST_OK = ` RUN  v5.1.2

 ✓ src/queue/retry.test.ts (6 tests) 14ms
 ✓ src/config/loader.test.ts (11 tests) 9ms
 ✓ src/lib/dates.test.ts (23 tests) 21ms

 Test Files  3 passed (3)
      Tests  40 passed (40)
   Duration  812ms`;

export const TEST_FAIL = `--- FAIL: TestStoreReopen (0.02s)
    store_test.go:88: open: segment 000004.seg: checksum mismatch at offset 4096
--- FAIL: TestStoreCompact (0.01s)
    store_test.go:131: expected 3 segments, got 4
FAIL
FAIL	example.test/tessera/internal/store	0.412s
exit status 1`;

export function longOutput(lines: number): string {
  const out: string[] = [];
  for (let i = 1; i <= lines; i++) {
    const ms = ((i * 37) % 90) + 3;
    out.push(`ok  \texample.test/tessera/pkg/unit${String(i).padStart(3, '0')}\t0.${String(ms).padStart(3, '0')}s`);
  }
  return out.join('\n');
}

export const GREP_OUT = `src/queue/retry.ts:14:export async function withRetry<T>(
src/queue/worker.ts:41:    await withRetry(() => this.flush(batch), { maxAttempts: 5 });
src/sync/pull.ts:77:  return withRetry(() => client.pull(cursor));
src/sync/push.ts:52:  return withRetry(() => client.push(changes), { baseDelayMs: 500 });`;

export const TODOS = [
  { content: 'Reproduce the failure locally', status: 'completed' },
  { content: 'Isolate temp directories per test', status: 'in_progress' },
  { content: 'Run the suite with -race', status: 'pending' },
];
