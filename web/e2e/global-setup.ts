/**
 * Builds everything the suite needs and starts a private daemon.
 *
 * Safety rules, enforced below:
 * - every file lives under a fresh directory in the OS temp dir;
 * - the daemon runs with HOME and VIGIL_HOME pointing into that directory, so
 *   it never reads ~/.claude, ~/.codex, Cursor data or ~/.vigil;
 * - the port is picked by the OS and is never 7878 (an installed daemon).
 */
import { execFileSync, spawn, type ChildProcess } from 'node:child_process';
import { closeSync, mkdtempSync, openSync, readFileSync, realpathSync, rmSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const WEB_DIR = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const REPO_DIR = resolve(WEB_DIR, '..');

export const EXPECTED_MESSAGES = 30_000;
const SEED = 5;
const RESERVED_PORT = 7878;
const READY_TIMEOUT_MS = 180_000;

type Health = { messages: number; sessions: number; ingest: { backfilling: boolean } };

function run(cmd: string, args: string[], cwd: string): void {
  // pnpm is a .cmd script on Windows, which only a shell can start; the arguments here are all fixed.
  execFileSync(cmd, args, { cwd, stdio: 'inherit', shell: process.platform === 'win32' && cmd === 'pnpm' });
}

function freePort(): Promise<number> {
  return new Promise((done, fail) => {
    const srv = createServer();
    srv.once('error', fail);
    srv.listen(0, '127.0.0.1', () => {
      const addr = srv.address();
      const port = typeof addr === 'object' && addr !== null ? addr.port : 0;
      srv.close(() => (port > 0 && port !== RESERVED_PORT ? done(port) : freePort().then(done, fail)));
    });
  });
}

const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

function readToken(dataDir: string): string | null {
  try {
    return readFileSync(join(dataDir, 'token'), 'utf8').trim() || null;
  } catch (err) {
    // The daemon writes the token on startup; until then the file does not exist.
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw err;
  }
}

async function fetchHealth(url: string, token: string): Promise<Health | null> {
  try {
    const res = await fetch(`${url}/api/v1/health`, { headers: { Authorization: `Bearer ${token}` } });
    if (!res.ok) return null;
    const body = (await res.json()) as { data: Health | null };
    return body.data;
  } catch {
    // Connection refused while the daemon is still starting: poll again.
    return null;
  }
}

/** Ready means: backfill finished and the message count is the expected one on two polls in a row. */
async function waitUntilReady(url: string, dataDir: string, daemon: ChildProcess, logPath: string): Promise<string> {
  const deadline = Date.now() + READY_TIMEOUT_MS;
  let stable = 0;
  let last: Health | null = null;
  while (Date.now() < deadline) {
    if (daemon.exitCode !== null) throw new Error(`vigil exited early with code ${daemon.exitCode}\n${tail(logPath)}`);
    const token = readToken(dataDir);
    last = token ? await fetchHealth(url, token) : null;
    if (token && last && !last.ingest.backfilling && last.messages === EXPECTED_MESSAGES) {
      stable += 1;
      if (stable >= 2) return token;
    } else {
      stable = 0;
    }
    await sleep(500);
  }
  throw new Error(`vigil was not ready after ${READY_TIMEOUT_MS} ms; last health: ${JSON.stringify(last)}\n${tail(logPath)}`);
}

function tail(logPath: string): string {
  try {
    return readFileSync(logPath, 'utf8').split('\n').slice(-30).join('\n');
  } catch (err) {
    return `(no daemon log: ${String(err)})`;
  }
}

async function stop(daemon: ChildProcess): Promise<void> {
  if (daemon.exitCode !== null || daemon.signalCode !== null) return;
  const exited = new Promise<void>((r) => daemon.once('exit', () => r()));
  daemon.kill('SIGTERM');
  const timedOut = await Promise.race([exited.then(() => false), sleep(8_000).then(() => true)]);
  if (timedOut) {
    daemon.kill('SIGKILL');
    await exited;
  }
}

export default async function globalSetup(): Promise<() => Promise<void>> {
  const tmpRoot = realpathSync(tmpdir());
  const tmp = mkdtempSync(join(tmpRoot, 'vigil-e2e-'));
  if (!tmp.startsWith(tmpRoot + sep)) throw new Error(`refusing to use ${tmp}: not inside the OS temp directory`);
  const home = join(tmp, 'home');
  const dataDir = join(tmp, 'data');
  const logPath = join(tmp, 'daemon.log');
  let daemon: ChildProcess | null = null;

  const cleanup = async (): Promise<void> => {
    if (daemon) await stop(daemon);
    if (process.env.VIGIL_E2E_KEEP !== '1') rmSync(tmp, { recursive: true, force: true });
  };

  try {
    // The binary embeds web/dist, so the UI is built first.
    run('pnpm', ['build'], WEB_DIR);
    const exe = process.platform === 'win32' ? '.exe' : '';
    run('go', ['build', '-o', join(tmp, `vigil${exe}`), './cmd/vigil'], REPO_DIR);
    run('go', ['build', '-o', join(tmp, `vigil-gen${exe}`), './cmd/vigil-gen'], REPO_DIR);
    run(join(tmp, `vigil-gen${exe}`), ['-home', home, '-messages', String(EXPECTED_MESSAGES), '-seed', String(SEED)], tmp);

    const port = await freePort();
    const url = `http://127.0.0.1:${port}`;
    // Drop every setting of the developer's shell that could point the daemon at real data: VIGIL_*, the tools' own
    // folder overrides, and the per-user folders each system derives the home and application folders from.
    const real = new Set(['CLAUDE_CONFIG_DIR', 'CODEX_HOME', 'XDG_CONFIG_HOME', 'APPDATA', 'LOCALAPPDATA', 'USERPROFILE']);
    const inherited = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith('VIGIL_') && !real.has(k.toUpperCase())));
    const log = openSync(logPath, 'a');
    daemon = spawn(join(tmp, `vigil${exe}`), ['serve'], {
      cwd: tmp,
      env: {
        ...inherited,
        HOME: home,
        USERPROFILE: home,
        APPDATA: join(home, 'AppData', 'Roaming'),
        LOCALAPPDATA: join(home, 'AppData', 'Local'),
        XDG_CONFIG_HOME: join(home, '.config'),
        VIGIL_HOME: dataDir,
        VIGIL_ADDR: `127.0.0.1:${port}`,
      },
      stdio: ['ignore', log, log],
    });
    closeSync(log);

    const token = await waitUntilReady(url, dataDir, daemon, logPath);
    process.env.VIGIL_E2E_URL = url;
    process.env.VIGIL_E2E_TOKEN = token;
  } catch (err) {
    await cleanup();
    throw err;
  }

  return cleanup;
}
