# Changelog

## 1.0.4 — 2026-12-20

- **Approval alerts**: when a run sent from Vigil waits for your answer, the tab title shows the count ("(1) …") and a
  card with Allow, Deny and Open appears on every screen, not only on the session page. Optional, in Settings →
  Appearance → Approval alerts: a desktop notification while Vigil is in a background tab, and a short chime. Both
  are off by default; nothing leaves your machine.
- **Editable "always allow" rules**: Edit rule on an approval lets you change what is saved, for example
  `Bash(git fetch:*)` instead of one exact command, with suggestions from narrow to the whole tool, and save it for
  this project (`.claude/settings.local.json`) or all projects (`~/.claude/settings.json`). The daemon checks the rule
  is well formed and for the tool being asked about.
- API: `POST /prompt-runs/{id}/approve` takes `rule` and `scope`; new `GET /prompt-runs` lists every remembered run.

## 1.0.3 — 2026-12-20

- **Hide costs everywhere**: Settings → Appearance → What to show → Show costs. Off removes every cost and spend view
  (the Cost columns in Sessions and Projects, the cost tile and Spend card on Pulse, cost charts and columns in
  Analytics, per-message and per-run prices, the spending cap, the "most expensive session" fact). Nothing is shown as
  $0, and layouts close up around what was removed. The project leaderboard ranks by tokens instead.
- More ways to make Vigil yours, in Settings → Appearance: **Background** (Aurora, a still Gradient, or Plain),
  **Buttons** (Solid, Gradient, Soft, Outline), **Corners** (Rounded, Soft, Sharp) and **Text size** (Small, Default,
  Large), with a live preview and a Reset appearance button.
- Optional update notice. Turn on **Settings → System → Updates → Check for updates** and Vigil asks the npm registry
  once a day for the latest version number (it sends nothing but `User-Agent: vigil/<version>`). When a newer release
  is out, the sidebar shows it with the command to update, `npm i -g vigil-dashboard@latest`, and a link to what's
  new; dismissing hides it until the next release. Off by default: Vigil still makes no outbound network calls unless
  you turn this on. `VIGIL_NO_UPDATE_CHECK=1` removes the option. New endpoints: `GET`/`PUT /api/v1/settings/updates`.

## 1.0.2 — 2026-12-19

- The prompt box offers every Claude Code permission mode: Plan, Ask, Edit files, **Auto** (Claude Code's safety check
  approves or blocks each tool call) and **Full access** (`bypassPermissions`, no checks). Full access is shown in red
  with a warning and is never restored after a reload.
- A prompt sent from a session page now reads like one typed in the terminal. It appears in the transcript at once,
  the agent's tool calls and answer follow fully rendered, and a slim line below says what the agent is doing right now
  ("Reading src/app.ts", not raw JSON), with elapsed time and Stop. Once done, that line becomes a summary anchored to
  its turn: status, time, cost and turns, and which tools were refused for lack of approval. The page follows the run
  while you are at the bottom. The separate run card above the prompt box is gone.
- Run outcomes list the refused tools (`outcome.denied_tools`), not only how many.
- Prompts sent from Vigil get the same permissions as Claude Code in a terminal. Your allow and deny rules apply, and a
  tool call that still needs approval is put to you on the session page: **Allow**, **Always allow** (saves Claude
  Code's suggested rule, e.g. `Bash(npm test)`, to the project's `.claude/settings.local.json`, so the terminal stops
  asking too) or **Deny**. Before, such calls were refused because nobody was there to approve them. New endpoint:
  `POST /api/v1/prompt-runs/{id}/approve`.

## 1.0.1 — 2026-12-17

- A session page opens on its latest messages instead of the first one, and stays there while older history loads.
  Scrolling, clicking or pressing a key stops that, and a link to a message (`?m=`) still opens on that message.
- Session page shortcuts: `Home` jumps to the first message, `End` (like `G`) to the latest.

## 1.0.0 — 2026-12-16

- Install with npm: `npx vigil-dashboard` runs the dashboard and opens it in the browser; `npm install -g
  vigil-dashboard` installs the `vigil` command. Prebuilt binaries for macOS, Linux and Windows (x64 and arm64).
- The Release workflow (run by hand from Actions) attaches the binaries to a GitHub release and publishes to npm
  through trusted publishing, with no stored token.
- Website at https://suryathakur15.github.io/vigil/, with a redesigned README and npm page.

## 0.1.5 — 2026-12-16

- Windows and Linux support. Tool folders come from the operating system on each computer (home folder and the
  per-user application folder), and `CLAUDE_CONFIG_DIR` and `CODEX_HOME` are honoured.
- `vigil install` uses a Task Scheduler task on Windows and a systemd user service on Linux (launchd on macOS, as
  before). `vigil serve` accepts `--home`, `--addr` and `--background`.
- Keep awake works on Windows (built in) and Linux (`systemd-inhibit`).
- Programs are found through bash and other POSIX login shells, not only zsh. On Windows they are found on `PATH`.
- Step-by-step README for all three systems.
- MIT license.

## 0.1.4 — 2026-12-15

- Send a prompt to an existing Claude Code session from its page, with a model, effort, spending cap and images,
  and follow the run live.
- Claude Desktop: sessions it ran are tagged with the title and archive state set in the app.
- Session page: a larger reading area, a collapsible header and a redesigned input box.
- Sessions filters are kept in the URL.

## 0.1.3 — 2026-12-15

- Optional: keep the computer awake while agents are working (Settings).

## 0.1.2 — 2026-12-13

- New session dialog: folder suggestions are Vigil's own list and close on any click outside, on Escape and after a
  choice (the browser's built-in list could stay open).
- Page changes are instant: the transition animation swallowed clicks for about a quarter second after navigating.
- Safari: closing a dialog returns focus to the control that opened it.
- A price change no longer shows the old cost for a moment on screens opened afterwards.
- Browser suite passes in Chromium, Firefox and WebKit.

## 0.1.1 — 2026-12-13

- Start a new session from the UI (tmux + Terminal).
- Home page redesigned; pages no longer contain scrolling sub-sections (tabs instead).
- Each computer has an id and a name, recorded in every sealed vault segment.
- Search: the kind filter no longer needs a join (index schema 3, upgraded in place).
- Gemini CLI: checked against a real chat file; the session context block is no longer shown as the first prompt.
- Price for GPT-5.6 Luna.
- `vigil uninstall` waits until the daemon has stopped.

## 0.1.0 — 2026-12-13

First release. Observe-only.

### Sources
- Claude Code (with subagents), Codex, GitHub Copilot CLI, Cursor: checked against real data.
- Gemini CLI, ChatGPT export, Claude.ai export: built from documentation, not yet checked against real data.

### Storage
- Append-only vault with per-record checksums, sealed and compressed segments, and a hash-chained manifest.
- SQLite index with full-text search and hourly rollups, rebuildable from the vault.
- Crash recovery with no loss and no duplicates; daily index snapshots.

### Interface
- Pulse, Sessions, Session detail, Search, Analytics, Projects, Facts, Vault, Settings; command palette; dark and
  light themes.
- Session detail: per-message tokens and estimated cost, subagents shown inside the parent timeline.
- Live activity for sessions of any length.
- Settings: price list editable; saving recomputes every stored cost.

### Operations
- `vigil install`, `uninstall`, `doctor`, `verify`, `reindex`, `snapshot`, `import`.
- Loopback only, token on every request, no outbound network calls.

### Known limits
- Cost figures are estimates from a small bundled price table; unpriced models count as $0.
- Cursor stores no token counts, so Cursor sessions have no tokens or cost.
- macOS only (launchd install; paths of the tools' data).
