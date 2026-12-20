<div align="center">

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/hero-dark.svg">
  <source media="(prefers-color-scheme: light)" srcset="docs/assets/hero-light.svg">
  <img src="docs/assets/hero-dark.svg" alt="Vigil: every AI coding session you ever ran, kept forever, searchable in a second." width="100%">
</picture>

<br>

<a href="https://github.com/suryathakur15/vigil/actions/workflows/ci.yml"><img alt="CI" src="https://img.shields.io/github/actions/workflow/status/suryathakur15/vigil/ci.yml?branch=main&style=for-the-badge&label=CI&labelColor=141822&logo=githubactions&logoColor=white"></a>
<a href="https://www.npmjs.com/package/vigil-dashboard"><img alt="npm" src="https://img.shields.io/npm/v/vigil-dashboard?style=for-the-badge&color=7989ff&labelColor=141822&logo=npm&logoColor=white"></a>
<img alt="Go 1.26" src="https://img.shields.io/badge/Go-1.26-2bd2c2?style=for-the-badge&logo=go&logoColor=white&labelColor=141822">
<img alt="React" src="https://img.shields.io/badge/UI-React%20%2B%20Vite-59aaf8?style=for-the-badge&logo=react&logoColor=white&labelColor=141822">
<a href="https://github.com/suryathakur15/vigil/discussions"><img alt="Discussions" src="https://img.shields.io/badge/discussions-join-59aaf8?style=for-the-badge&logo=github&logoColor=white&labelColor=141822"></a>
<a href="CONTRIBUTING.md"><img alt="PRs welcome" src="https://img.shields.io/badge/PRs-welcome-46ce83?style=for-the-badge&labelColor=141822"></a>
<a href="LICENSE"><img alt="MIT license" src="https://img.shields.io/badge/license-MIT-f0b135?style=for-the-badge&labelColor=141822"></a>
<br>
<img alt="macOS, Windows, Linux" src="https://img.shields.io/badge/runs%20on-macOS%20%C2%B7%20Windows%20%C2%B7%20Linux-b682ed?style=for-the-badge&labelColor=141822">
<img alt="Telemetry: none" src="https://img.shields.io/badge/telemetry-none-46ce83?style=for-the-badge&labelColor=141822">
<img alt="Network: 127.0.0.1 only" src="https://img.shields.io/badge/network-127.0.0.1%20only-e579c4?style=for-the-badge&labelColor=141822">
<img alt="Data: never deleted" src="https://img.shields.io/badge/vault-append--only-f28e42?style=for-the-badge&labelColor=141822">

<h3>
  <a href="https://suryathakur15.github.io/vigil/">Website</a>
  <span> · </span>
  <a href="#-quick-start">Quick start</a>
  <span> · </span>
  <a href="#-a-look-inside">Screenshots</a>
  <span> · </span>
  <a href="#-how-it-works">How it works</a>
  <span> · </span>
  <a href="#-by-the-numbers">Benchmarks</a>
  <span> · </span>
  <a href="docs/api.md">API</a>
</h3>

</div>

Vigil is a **local-first archive and dashboard for AI agent sessions**. It watches the folders where Claude Code,
Codex, Cursor, Gemini CLI and GitHub Copilot CLI keep their history, copies every record into a permanent,
checksummed **vault** the moment it appears, and serves one fast web UI for browsing, searching and analysing all of
it.

> [!IMPORTANT]
> Agent tools delete old transcripts. Claude Code removes them after about **30 days** by default.
> Vigil's copy stays, verified by checksum, forever.

<table>
<tr>
<td width="33%" valign="top">

### 🔒 Nothing leaves
No outbound network calls (unless you turn on the daily update check). Listens on `127.0.0.1` only. A bearer token
guards every API call, even from your own machine.

</td>
<td width="33%" valign="top">

### 🧱 Nothing is lost
An append-only vault, synced to disk **before** indexing. Sealed segments are zstd-compressed and hash-chained;
`vigil verify` proves it.

</td>
<td width="33%" valign="top">

### ⚡ Nothing is slow
Sub-millisecond search over a million messages. One ~14 MB binary with the UI built in, and nothing else to install.

</td>
</tr>
</table>

<img src="docs/assets/divider.svg" width="100%" height="8" alt="">

## 🎬 Your agent asks. You answer from anywhere.

Send a prompt to a running Claude Code session from the browser. When it needs permission, Vigil asks you on whatever
screen you are on: Allow, Deny, or save a rule like `Bash(pnpm:*)` for this project or all of them.

<div align="center">
  <img src="docs/assets/demo.gif" alt="Demo: a Claude Code run in Vigil stops on 'Allow Bash? pnpm test'; the rule is edited to Bash(pnpm:*), saved for all projects, and the run finishes with all tests passing." width="100%">
  <br>
  <sub>Try it yourself in the <a href="https://suryathakur15.github.io/vigil/#demo">live demo on the website</a>.</sub>
</div>

<img src="docs/assets/divider.svg" width="100%" height="8" alt="">

## 🚀 Quick start

```bash
npx vigil-dashboard
```

That's it. Vigil backfills your history and opens the dashboard at **<http://127.0.0.1:7878>**.

To keep it archiving in the background, all the time:

```bash
npm install -g vigil-dashboard
vigil install        # start at login and keep running
```

<details>
<summary><b>No Node.js?</b> Download a binary, or build from source</summary>

<br>

- **Binary:** grab the archive for your system from [Releases](../../releases), unpack it, run `vigil`.
- **Source:** see [Install, step by step](#install-step-by-step) below. It takes about two minutes.

</details>

<picture>
  <img src="docs/assets/terminal.svg" alt="vigil serve: finds the agent tools, backfills the archive and starts watching on 127.0.0.1:7878" width="100%">
</picture>

<img src="docs/assets/divider.svg" width="100%" height="8" alt="">

## 📊 By the numbers

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/stats-dark.svg">
  <source media="(prefers-color-scheme: light)" srcset="docs/assets/stats-light.svg">
  <img src="docs/assets/stats-dark.svg" alt="Measured: 0.9 ms search over a million messages, 0.2 ms session list, 18,331 records/s backfill, 123 MB idle memory, vault 23% of source size, 60 fps scrolling, zero outbound calls, 480 tests." width="100%">
</picture>

Every number above comes from `make bench` and the test suites. Method, targets and the one target we miss are in
[docs/performance.md](docs/performance.md).

<img src="docs/assets/divider.svg" width="100%" height="8" alt="">

## 👀 A look inside

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="web/screenshots/pulse-dark.png">
  <source media="(prefers-color-scheme: light)" srcset="web/screenshots/pulse-light.png">
  <img src="web/screenshots/pulse-dark.png" alt="Pulse: what is running right now, cost and token trends" width="100%">
</picture>
<p align="center"><b>Pulse</b>: what's running right now, with cost and token trends at a glance</p>

<table>
<tr>
<td width="50%">
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="web/screenshots/sessions-dark.png">
  <source media="(prefers-color-scheme: light)" srcset="web/screenshots/sessions-light.png">
  <img src="web/screenshots/sessions-dark.png" alt="Sessions list">
</picture>
<p align="center"><b>Sessions</b>: every tool, one list, filters in the URL</p>
</td>
<td width="50%">
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="web/screenshots/detail-dark.png">
  <source media="(prefers-color-scheme: light)" srcset="web/screenshots/detail-light.png">
  <img src="web/screenshots/detail-dark.png" alt="Session transcript">
</picture>
<p align="center"><b>Transcript</b>: tool calls, diffs, thinking, tokens and cost</p>
</td>
</tr>
<tr>
<td width="50%">
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="web/screenshots/analytics-dark.png">
  <source media="(prefers-color-scheme: light)" srcset="web/screenshots/analytics-light.png">
  <img src="web/screenshots/analytics-dark.png" alt="Analytics">
</picture>
<p align="center"><b>Analytics</b>: spend, tokens, models and busiest projects</p>
</td>
<td width="50%">
<img src="web/screenshots/search-dark.png" alt="Full-text search">
<p align="center"><b>Search</b>: everything you ever typed or an agent ever answered</p>
</td>
</tr>
<tr>
<td width="50%">
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="web/screenshots/new-session-dark.png">
  <source media="(prefers-color-scheme: light)" srcset="web/screenshots/new-session-light.png">
  <img src="web/screenshots/new-session-dark.png" alt="Start a new session">
</picture>
<p align="center"><b>New session</b>: launch Claude Code, Codex, Gemini or Copilot in tmux</p>
</td>
<td width="50%">
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="web/screenshots/vault-dark.png">
  <source media="(prefers-color-scheme: light)" srcset="web/screenshots/vault-light.png">
  <img src="web/screenshots/vault-dark.png" alt="Vault health">
</picture>
<p align="center"><b>Vault</b>: verify integrity, snapshot, rebuild the index</p>
</td>
</tr>
</table>

<details>
<summary><b>More screens</b>: subagents, command palette, facts, projects, settings, phone layout</summary>

<br>

| | |
|---|---|
| ![Subagent sessions](web/screenshots/detail-subagent-dark.png) | ![Command palette](web/screenshots/palette-dark.png) |
| ![Facts](web/screenshots/facts-dark.png) | ![Projects](web/screenshots/projects-dark.png) |
| ![Settings: prices](web/screenshots/settings-prices-dark.png) | ![Gallery](web/screenshots/gallery-dark.png) |

<p align="center"><img src="web/screenshots/narrow-dark.png" alt="Phone layout" width="320"></p>

</details>

<img src="docs/assets/divider.svg" width="100%" height="8" alt="">

## 🧬 How it works

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/flow-dark.svg">
  <source media="(prefers-color-scheme: light)" srcset="docs/assets/flow-light.svg">
  <img src="docs/assets/flow-dark.svg" alt="Agent tools are scanned read-only, copied into an append-only checksummed vault, indexed in SQLite and served to a local web UI." width="100%">
</picture>

| Stage | What happens | Guarantee |
|---|---|---|
| **Scan** | Watches each tool's folder and reads new records | Read-only: never writes to another tool's files |
| **Vault** | Appends each record, synced to disk *before* indexing | Never rewritten, never deleted; checksummed and hash-chained |
| **Index** | Normalizes into SQLite with full-text search | Derived: delete it and `vigil reindex` rebuilds it from the vault |
| **UI** | React app embedded in the binary, live over SSE | Loopback only, token-guarded API ([docs/api.md](docs/api.md)) |

Crash in the middle of an ingest? Startup replays every vault record the index hasn't applied. `make crash` kills the
daemon 50 times mid-ingest and checks the result matches a clean run. Details: [docs/architecture.md](docs/architecture.md).

<img src="docs/assets/divider.svg" width="100%" height="8" alt="">

## ✨ What you get

| | Feature | |
|---|---|---|
| 🗂️ | **Sessions** | Every session from every tool in one list. Filter by tool, project, model, date or status; filters live in the URL, so views can be bookmarked and shared. |
| 📜 | **Session view** | The full transcript: tool calls, diffs, thinking blocks, token counts and estimated cost. |
| 🔎 | **Search** | Full-text search across everything you ever typed or an agent ever answered. |
| 📈 | **Pulse & Analytics** | What's running now, cost and token trends, the most active projects. |
| 💬 | **Prompt a running session** | Send a prompt to an existing Claude Code session from the browser, with model, effort, spending cap and images, and follow the run live. |
| 🖥️ | **Start a session** | Launch Claude Code, Codex, Gemini CLI or Copilot CLI in a folder you choose, inside tmux (macOS and Linux). |
| ☕ | **Keep awake** | Optionally keep the computer awake while agents are working. |
| 🛡️ | **Vault tools** | Verify integrity, take index snapshots, rebuild the index from the vault. |
| 📥 | **Imports** | Bring in ChatGPT and Claude.ai history from their official data exports. |

## 🎨 Palette

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/palette-dark.svg">
  <source media="(prefers-color-scheme: light)" srcset="docs/assets/palette-light.svg">
  <img src="docs/assets/palette-dark.svg" alt="Vigil colour palette: interface colours and one colour per agent tool." width="100%">
</picture>

Each tool has its own colour throughout the UI, so you can tell sessions apart at a glance. The accent hue is a single
token (`--accent-h` in [`web/src/ui/tokens.css`](web/src/ui/tokens.css)), and light and dark themes are both built in.

<img src="docs/assets/divider.svg" width="100%" height="8" alt="">

## Contents

1. [Supported tools](#supported-tools)
2. [Supported systems](#supported-systems)
3. [Install, step by step](#install-step-by-step) ([macOS](#macos) · [Windows](#windows) · [Linux](#linux))
4. [First run](#first-run)
5. [Everyday use](#everyday-use)
6. [Commands](#commands)
7. [Configuration](#configuration)
8. [Where your data lives](#where-your-data-lives)
9. [Updating](#updating)
10. [Uninstalling](#uninstalling)
11. [Troubleshooting](#troubleshooting)
12. [Privacy and security](#privacy-and-security)
13. [Development](#development)
14. [Contributing](#contributing)
15. [License](#license)

---

## Supported tools

| Tool | What Vigil reads |
|---|---|
| Claude Code | `<home>/.claude/projects` (or `$CLAUDE_CONFIG_DIR/projects`), including subagents |
| Claude Desktop | `<app data>/Claude/claude-code-sessions`: tags the Claude Code sessions it ran with the title and archive state you set in the app |
| Codex | `<home>/.codex/sessions` (or `$CODEX_HOME/sessions`) |
| GitHub Copilot CLI | `<home>/.copilot/session-state` |
| Cursor | `<app data>/Cursor/User/globalStorage/state.vscdb`, opened read-only |
| Gemini CLI | `<home>/.gemini/tmp` |
| ChatGPT | the official data export, with `vigil import chatgpt <file>` |
| Claude.ai | the official data export, with `vigil import claudeai <file>` |

`<home>` is your user folder and `<app data>` is your system's per-user application folder:

| System | `<home>` | `<app data>` |
|---|---|---|
| macOS | `/Users/<you>` | `~/Library/Application Support` |
| Windows | `C:\Users\<you>` | `%APPDATA%` (`C:\Users\<you>\AppData\Roaming`) |
| Linux | `/home/<you>` | `$XDG_CONFIG_HOME`, or `~/.config` |

Vigil works these folders out from the operating system on each computer. Nothing is hard-coded to one user or one
machine. A tool that is not installed is skipped.

Vigil only reads these locations. It never writes to another tool's files. The ChatGPT desktop app's local store is
encrypted, so Vigil does not read it. Use the export instead.

## Supported systems

| Feature | macOS | Windows | Linux |
|---|---|---|---|
| Archive, search, analytics, UI | yes | yes | yes |
| Start at login (`vigil install`) | launchd agent | Task Scheduler task | systemd user service |
| Send a prompt to a Claude Code session | yes | yes | yes |
| Keep the computer awake | `caffeinate` | built in | `systemd-inhibit` |
| Start a new session from the UI | yes (tmux, opens Terminal) | no (needs tmux) | yes (tmux; attach yourself) |

Vigil's tests run on macOS. The Windows and Linux builds compile and are covered by the cross-platform unit tests,
but they have had less real-world use. Please [open an issue](../../issues) if something doesn't work.

---

## Install, step by step

> [!TIP]
> **The fastest way:** `npm install -g vigil-dashboard` gives you a prebuilt `vigil` for macOS, Windows or Linux
> (Intel or ARM). Then skip to [First run](#first-run). The steps below build Vigil from source instead.

You build Vigil from source. It takes about two minutes. You need:

| Tool | Version | Why |
|---|---|---|
| [Git](https://git-scm.com/downloads) | any | to download the code |
| [Go](https://go.dev/dl/) | 1.26 or newer | builds the daemon |
| [Node.js](https://nodejs.org/) | 24 or newer | builds the web UI |
| [pnpm](https://pnpm.io/installation) | 10 or newer | the UI's package manager |
| tmux | any (optional) | only for "New session" on macOS and Linux |

You need Node and pnpm only to build Vigil. The finished binary needs neither.

### macOS

**1. Install the prerequisites** (with [Homebrew](https://brew.sh)):

```bash
brew install git go node
npm install -g pnpm
brew install tmux        # optional: for "New session"
```

**2. Download and build:**

```bash
git clone https://github.com/<your-account>/vigil.git
cd vigil
make build
```

This builds the UI, then the binary at `bin/vigil`.

**3. Try it in the foreground:**

```bash
./bin/vigil
```

Open <http://127.0.0.1:7878>. Press `Ctrl+C` to stop.

**4. Start it automatically at login (recommended):**

```bash
./bin/vigil install
```

This adds a launchd agent (`~/Library/LaunchAgents/dev.vigil.daemon.plist`). Vigil then starts at login and restarts
if it stops. The agent runs the binary from where it is now, so don't move or delete the `vigil` folder afterwards.
If you prefer a fixed location, copy `bin/vigil` to `/usr/local/bin/` and run `vigil install` from there.

### Windows

Use **PowerShell**. You don't need administrator rights.

**1. Install the prerequisites** (with [winget](https://learn.microsoft.com/windows/package-manager/winget/), built into Windows 10 and 11):

```powershell
winget install --id Git.Git -e
winget install --id GoLang.Go -e
winget install --id OpenJS.NodeJS -e
```

Close and reopen PowerShell so that the new programs are on your `PATH`, then:

```powershell
npm install -g pnpm
```

**2. Download and build:**

```powershell
git clone https://github.com/<your-account>/vigil.git
cd vigil
cd web; pnpm install --frozen-lockfile; pnpm build; cd ..
go build -ldflags "-X main.version=$(git describe --tags --always)" -o bin\vigil.exe .\cmd\vigil
```

If you have `make` (for example from Git Bash or MSYS2), `make build` does the same thing.

**3. Try it in the foreground:**

```powershell
.\bin\vigil.exe
```

Open <http://127.0.0.1:7878>. Press `Ctrl+C` to stop. If Windows Firewall asks, you can deny access: Vigil only
listens on your own computer.

**4. Start it automatically at login (recommended):**

```powershell
.\bin\vigil.exe install
```

This registers a Task Scheduler task called **Vigil** that starts at logon, runs on battery and restarts if it fails.
A console window may flash briefly at logon, then closes. The log goes to `%USERPROFILE%\.vigil\logs\vigil.log`.
Task Scheduler stops the daemon abruptly when you reinstall or uninstall. That is safe: the next start repairs the
vault and picks up where it left off.
The task runs the binary from where it is now, so don't move the `vigil` folder afterwards.

### Linux

**1. Install the prerequisites.** Distribution packages of Go are often too old, so install Go from
<https://go.dev/dl/>. On Debian or Ubuntu, for example:

```bash
sudo apt install git tmux          # tmux is optional
# Go: download and install from https://go.dev/dl/
# Node.js 24+: from https://nodejs.org/ or your version manager (nvm, fnm, mise)
npm install -g pnpm
```

**2. Download and build:**

```bash
git clone https://github.com/<your-account>/vigil.git
cd vigil
make build
```

**3. Try it in the foreground:**

```bash
./bin/vigil
```

Open <http://127.0.0.1:7878>. Press `Ctrl+C` to stop.

**4. Start it automatically at login (recommended):**

```bash
./bin/vigil install
```

This writes a systemd user service (`~/.config/systemd/user/vigil.service`), then enables and starts it. Check it
with `systemctl --user status vigil`. To keep Vigil running while you are logged out, run
`loginctl enable-linger $USER` once. On a system without systemd, start `vigil serve --background` from your own
start-up script instead.

---

## First run

1. Open <http://127.0.0.1:7878>.
2. On the first start Vigil reads everything already on disk. For about 175,000 records this took about 20 seconds
   on the development machine. After that it picks up new records within a second or two.
3. Run the doctor to see which tools Vigil found:

   ```bash
   vigil doctor          # on Windows: .\bin\vigil.exe doctor
   ```

   ```text
   [ok  ] data directory         /Users/you/.vigil (mode 700; must not be readable by others)
   [ok  ] daemon                 running on http://127.0.0.1:7878 (status 200)
   [ok  ] Claude Code            /Users/you/.claude/projects
   [ -- ] Cursor                 no data at /Users/you/Library/Application Support/Cursor/...
   ```

   `[ -- ]` only means that the tool is not installed, or hasn't saved anything yet.

## Everyday use

| Key | Does |
|---|---|
| `⌘K` / `Ctrl+K` | Command palette: jump to any session, project or page |
| `/` | Focus the filter on this page, or open Search |
| `g` then a letter | Go to a page: `p` Pulse, `s` Sessions, `f` Search, `a` Analytics, `r` Projects, `t` Facts, `v` Vault, `,` Settings |
| `c` | New session |
| `[` | Collapse or expand the sidebar |
| `?` | Show every shortcut |

**Send a prompt to a Claude Code session.** Open a session and type in the box at the bottom:

- `Enter` sends the prompt and `Shift+Enter` starts a new line.
- **Plan**, **Ask** and **Edit files** set what the agent may do.
- The options button sets the model, the effort and a spending cap in dollars.
- To attach images, use the paperclip, paste them, or drag them onto the box.

The run continues the same session, as `claude --resume` does, and the reply streams into the page. This needs the
`claude` command installed and signed in on the same computer.

**Import a ChatGPT or Claude.ai export.** Request your data export on the website and download the `.zip`, then run:

```bash
vigil import chatgpt ~/Downloads/chatgpt-export.zip
vigil import claudeai ~/Downloads/claude-export.zip
```

**Keep the computer awake.** Turn this on in **Settings**. Vigil then stops the computer from idle-sleeping while any
session has produced a record in the last 10 minutes. The display may still turn off. Closing a laptop lid on
battery still sleeps the machine, and no software can prevent that.

## Commands

| Command | Does |
|---|---|
| `vigil` or `vigil serve` | Run the daemon in the foreground |
| `vigil install` | Start at login and keep running (launchd, Task Scheduler or systemd) |
| `vigil uninstall` | Stop and remove that service. Your data is never removed |
| `vigil doctor` | Check the data directory, the daemon and each tool's folder |
| `vigil verify` | Check the vault (hashes, hash chain, sequence) and the index for damage |
| `vigil reindex` | Rebuild the index from the vault. The old index is kept beside the new one |
| `vigil snapshot` | Write an index snapshot now. One is also written daily, and the newest 14 are kept |
| `vigil import chatgpt\|claudeai <file>` | Queue an official data export (`.zip` or `conversations.json`) for import |
| `vigil version` | Print the version |

`verify`, `reindex` and `snapshot` need the daemon stopped, because the vault has exactly one writer. Run
`vigil uninstall` first and `vigil install` afterwards. While the daemon runs, use the **Vault** page instead.

## Configuration

Vigil needs no configuration. To change the defaults:

| Setting | Environment variable | `serve` flag | Default |
|---|---|---|---|
| Data directory | `VIGIL_HOME` | `--home DIR` | `.vigil` in your home folder |
| Listen address | `VIGIL_ADDR` | `--addr ADDR` | `127.0.0.1:7878` |
| Claude Code folder | `CLAUDE_CONFIG_DIR` | | `<home>/.claude` |
| Codex folder | `CODEX_HOME` | | `<home>/.codex` |

Vigil refuses to listen on anything but a loopback address. `vigil install` records the data directory and address
in effect when you run it, so set them before installing.

Prices: costs are estimates from a bundled price table. Models without a price count as $0 and are listed on the
**Settings** page, where you can add or change prices. Prices are saved to `prices.json` in the data directory.
Subscription plans are not modelled.

## Where your data lives

```text
<home>/.vigil/            (C:\Users\<you>\.vigil on Windows)
├── vault/                append-only segments + MANIFEST.jsonl   ← the system of record
├── index/vigil.db        SQLite index (derived; rebuildable)
├── snapshots/            daily index snapshots
├── inbox/<product>/      data exports queued by `vigil import`
├── prices.json           optional price overrides
├── settings.json         your settings (keep awake)
├── token                 local API token
├── machine.json          this computer's id and display name
└── logs/                 vigil.log when started by the service
```

On macOS and Linux the folder is created with mode `0700`. On Windows it inherits your user profile's permissions.

**What "never lose history" means:**

- A record is written to the vault and flushed to disk before it is indexed. After a crash at any point, the next
  start repairs the vault, with nothing lost and nothing duplicated.
- Full segments are compressed, hashed and chained. `vigil verify` detects a changed, missing or reordered segment.
- Vigil contains no code that deletes vault data. Archiving a session in the UI only hides it.
- Two things are not covered: records a tool wrote and deleted before Vigil first ran, and losing the whole disk.
  Back up `.vigil/vault` like any other important folder.

**More than one computer:** each computer runs its own Vigil and sees only its own files. There is no sync between
computers yet. Each sealed segment records which computer wrote it.

## Updating

Installed with npm:

```bash
npm install -g vigil-dashboard@latest
vigil install               # restarts the service on the new binary
```

Built from source:

```bash
cd vigil
git pull
make build                  # Windows: repeat the build commands from step 2
./bin/vigil install         # restarts the service on the new binary
```

Then reload the browser tab. Vigil upgrades its index in place. The vault format never changes underneath you.

## Uninstalling

```bash
./bin/vigil uninstall       # stops the service; your archive stays
```

To remove everything, also delete the `vigil` folder you cloned and the data directory (`~/.vigil`, or
`C:\Users\<you>\.vigil` on Windows). **Deleting the data directory deletes your archive.**

## Troubleshooting

| Problem | Fix |
|---|---|
| `vigil: another vigil process is using this data directory` | Vigil is already running, probably as the service. Open <http://127.0.0.1:7878>, or run `vigil uninstall` first |
| Port 7878 is in use | Run `VIGIL_ADDR=127.0.0.1:7879 vigil` (PowerShell: `$env:VIGIL_ADDR="127.0.0.1:7879"; .\bin\vigil.exe`), then run `install` again |
| A tool shows `no data` in `vigil doctor` | Use the tool once so that it saves a session. If it keeps its data somewhere else, set its override variable (see [Configuration](#configuration)) |
| "Claude Code is not installed" when sending a prompt | Install Claude Code and check that `claude` runs in a new terminal. On Windows, Vigil looks on `PATH`, in `%USERPROFILE%\.local\bin` and in `%APPDATA%\npm` |
| New session: "tmux is not installed" | `brew install tmux` (macOS) or `sudo apt install tmux` (Linux). Not available on Windows |
| The UI looks out of date after an update | Hard-reload the tab (`Cmd+Shift+R` or `Ctrl+Shift+R`) |
| Something else | Check the log: `.vigil/logs/vigil.log` (service), or the terminal output (foreground). Then see [docs/recovery.md](docs/recovery.md) |

## Privacy and security

- **Local only.** Vigil listens on loopback only and has no telemetry. It makes no outbound network calls unless you
  turn on **Check for updates** in Settings (off by default): then, once a day, it asks the npm registry for the latest
  version number, sending nothing but `User-Agent: vigil/<version>`.
- **Every API call needs the local token.** Requests with a non-loopback `Host` or a foreign `Origin` are rejected,
  and state-changing requests need a custom header. A web page on another site cannot drive your Vigil.
- **Transcripts are untrusted input.** The UI runs under a strict Content-Security-Policy and never renders raw HTML
  from a transcript.
- **Logs contain ids, counts and paths, never transcript content.**
- **Starting agents is explicit.** Vigil starts an agent only when you click Send or Start in the UI. Prompts are
  passed as data (stdin or a single argument) and never through a shell. Permission modes are limited to Plan, Ask
  and Edit files. There is no "skip permissions" mode.

Found a security problem? Please report it privately through the repository's security advisories rather than in a
public issue.

## Development

```bash
make check    # gofmt, go vet, Go tests, web lint, typecheck and unit tests
make test     # Go tests with the race detector
make e2e      # loopback-only socket check, then the browser and accessibility suite (Chromium)
VIGIL_E2E_BROWSERS=chromium,firefox,webkit make e2e   # all three browser engines
make crash    # stop the daemon abruptly 50 times during ingest and compare with a clean run
make bench    # 1 million synthetic messages; results in docs/performance.md
```

Run the UI with hot reload against a running daemon, or against a built-in mock with no daemon at all:

```bash
cd web
pnpm dev          # proxies /api to http://127.0.0.1:7878 (override with VIGIL_API)
pnpm dev:mock     # synthetic data in the browser
```

Before the first `make e2e`, install the browsers once with `cd web && pnpm exec playwright install`. The test suites
use only synthetic data: the end-to-end suite generates its own transcripts in a temporary folder and gives the daemon
a fake home folder.

Further reading:

- [docs/architecture.md](docs/architecture.md): how the pieces fit together
- [docs/api.md](docs/api.md): the HTTP API
- [docs/adapters.md](docs/adapters.md): how to add support for another tool
- [docs/recovery.md](docs/recovery.md): what to do when something breaks
- [docs/performance.md](docs/performance.md): measured numbers
- [CHANGELOG.md](CHANGELOG.md)

## Contributing

Vigil is open source and contributions are welcome: bug reports, ideas, docs, new tool adapters and code.

- 💬 **Questions and ideas:** [GitHub Discussions](https://github.com/suryathakur15/vigil/discussions)
- 🐛 **Bugs:** [open an issue](https://github.com/suryathakur15/vigil/issues/new/choose)
- 🛠️ **Code:** read [CONTRIBUTING.md](CONTRIBUTING.md) for setup, the checks to run and how to open a pull request.
  Good starting points are labelled [`good first issue`](https://github.com/suryathakur15/vigil/labels/good%20first%20issue).
- 🔒 **Security problems:** report them privately, see [SECURITY.md](SECURITY.md).

Everyone taking part follows the [Code of Conduct](CODE_OF_CONDUCT.md).

## License

[MIT](LICENSE)
