<p align="center">
  <a href="https://suryathakur15.github.io/vigil/">
    <img src="https://raw.githubusercontent.com/suryathakur15/vigil/main/docs/assets/hero-dark.svg" alt="Vigil: every AI coding session you ever ran, kept forever, searchable in a second." width="100%">
  </a>
</p>

<p align="center">
  <a href="https://www.npmjs.com/package/vigil-dashboard"><img alt="npm version" src="https://img.shields.io/npm/v/vigil-dashboard?style=for-the-badge&color=7989ff&labelColor=141822&logo=npm&logoColor=white"></a>
  <a href="https://www.npmjs.com/package/vigil-dashboard"><img alt="npm downloads" src="https://img.shields.io/npm/dm/vigil-dashboard?style=for-the-badge&color=2bd2c2&labelColor=141822&label=downloads"></a>
  <a href="https://github.com/suryathakur15/vigil"><img alt="GitHub stars" src="https://img.shields.io/github/stars/suryathakur15/vigil?style=for-the-badge&color=f0b135&labelColor=141822&logo=github&logoColor=white"></a>
  <a href="https://github.com/suryathakur15/vigil/blob/main/LICENSE"><img alt="MIT license" src="https://img.shields.io/badge/license-MIT-46ce83?style=for-the-badge&labelColor=141822"></a>
</p>

<p align="center">
  <img alt="macOS, Windows, Linux" src="https://img.shields.io/badge/runs%20on-macOS%20%C2%B7%20Windows%20%C2%B7%20Linux-b682ed?style=for-the-badge&labelColor=141822">
  <img alt="Telemetry: none" src="https://img.shields.io/badge/telemetry-none-46ce83?style=for-the-badge&labelColor=141822">
  <img alt="Network: 127.0.0.1 only" src="https://img.shields.io/badge/network-127.0.0.1%20only-e579c4?style=for-the-badge&labelColor=141822">
  <img alt="Vault: append-only" src="https://img.shields.io/badge/vault-append--only-f28e42?style=for-the-badge&labelColor=141822">
</p>

<h3 align="center">Your AI agents forget. Vigil doesn't.</h3>

<p align="center">
  <b>Claude Code</b> · <b>Codex</b> · <b>Cursor</b> · <b>Gemini CLI</b> · <b>GitHub Copilot CLI</b> · <b>ChatGPT</b> · <b>Claude.ai</b>
  <br>
  every session, every tool call, every token, in one beautiful local dashboard.
</p>

<p align="center">
  <img src="https://raw.githubusercontent.com/suryathakur15/vigil/main/docs/assets/terminal.svg" alt="vigil serve: finds the agent tools, backfills the archive and starts watching on 127.0.0.1:7878" width="90%">
</p>

## ⚡ One command. That's it.

```bash
npx vigil-dashboard
```

Vigil finds your agent history, backfills it into a permanent vault and opens the dashboard at
**<http://127.0.0.1:7878>**. No account, no cloud, no config.

> **Why it matters:** Claude Code deletes transcripts after about 30 days by default. Vigil copies every record the
> moment it appears, checksums it, and keeps it forever.

<img src="https://raw.githubusercontent.com/suryathakur15/vigil/main/docs/assets/divider.svg" width="100%" height="8" alt="">

## 👀 See it in action

<p align="center">
  <img src="https://raw.githubusercontent.com/suryathakur15/vigil/main/docs/assets/demo.gif" alt="Demo: Claude Code asks 'Allow Bash? pnpm test' in Vigil; the rule is edited to Bash(pnpm:*) and saved, and the run finishes." width="100%">
  <br>
  <sub>Your agent asks, you answer from any tab. <a href="https://suryathakur15.github.io/vigil/#demo">Try the live demo</a>.</sub>
</p>

<p align="center">
  <img src="https://raw.githubusercontent.com/suryathakur15/vigil/main/web/screenshots/pulse-dark.png" alt="Pulse: what is running right now, cost and token trends" width="100%">
  <br><b>Pulse</b>: what's running right now, with cost and token trends at a glance
</p>

<table>
<tr>
<td width="50%" align="center">
<img src="https://raw.githubusercontent.com/suryathakur15/vigil/main/web/screenshots/sessions-dark.png" alt="Sessions list">
<br><b>Sessions</b>: every tool, one list
</td>
<td width="50%" align="center">
<img src="https://raw.githubusercontent.com/suryathakur15/vigil/main/web/screenshots/detail-dark.png" alt="Session transcript">
<br><b>Transcript</b>: tool calls, diffs, thinking, cost
</td>
</tr>
<tr>
<td width="50%" align="center">
<img src="https://raw.githubusercontent.com/suryathakur15/vigil/main/web/screenshots/analytics-dark.png" alt="Analytics">
<br><b>Analytics</b>: spend, tokens, models, projects
</td>
<td width="50%" align="center">
<img src="https://raw.githubusercontent.com/suryathakur15/vigil/main/web/screenshots/search-dark.png" alt="Full-text search">
<br><b>Search</b>: everything you or an agent ever wrote
</td>
</tr>
</table>

<img src="https://raw.githubusercontent.com/suryathakur15/vigil/main/docs/assets/divider.svg" width="100%" height="8" alt="">

## 🚀 Fast. Really fast.

<p align="center">
  <img src="https://raw.githubusercontent.com/suryathakur15/vigil/main/docs/assets/stats-dark.svg" alt="Measured: 0.9 ms search over a million messages, 0.2 ms session list, 18,331 records/s backfill, 123 MB idle memory, vault 23% of source size, 60 fps scrolling, zero outbound calls, 480 tests." width="100%">
</p>

|  | |
|---|---|
| 🔒 **Nothing leaves** | No outbound network calls. Listens on `127.0.0.1` only, with a bearer token on every API call. |
| 🧱 **Nothing is lost** | Append-only vault, synced to disk before indexing, zstd-compressed and hash-chained. `vigil verify` proves it. |
| ⚡ **Nothing is slow** | Sub-millisecond search over a million messages. One ~14 MB binary with the UI built in. |
| 💬 **Drive your agents** | Prompt a running Claude Code session from the browser, or launch Claude Code, Codex, Gemini or Copilot in tmux. |
| 📥 **Bring it all** | Import your ChatGPT and Claude.ai history from their official data exports. |

<img src="https://raw.githubusercontent.com/suryathakur15/vigil/main/docs/assets/divider.svg" width="100%" height="8" alt="">

## 🛠️ Keep it running, always

```bash
npm install -g vigil-dashboard
vigil install      # start at login: launchd / Task Scheduler / systemd
```

Vigil now archives in the background, and your dashboard is always one tab away at <http://127.0.0.1:7878>.

| Command | What it does |
|---|---|
| `vigil` | start the dashboard (same as `vigil serve`) and open it in the browser |
| `vigil install` / `vigil uninstall` | start at login / remove that (your data is kept) |
| `vigil doctor` | check sources, data folder and daemon |
| `vigil verify` | check the vault and index for damage |
| `vigil import chatgpt\|claudeai <file>` | import an official data export |

Set `VIGIL_NO_OPEN=1` to stop the browser opening. Data lives in `~/.vigil` (change with `VIGIL_HOME`).

**Supported:** macOS, Windows and Linux on Intel and ARM. The right prebuilt binary installs automatically, with no
runtime dependencies.

<img src="https://raw.githubusercontent.com/suryathakur15/vigil/main/docs/assets/divider.svg" width="100%" height="8" alt="">

<p align="center">
  <b><a href="https://github.com/suryathakur15/vigil">⭐ Star Vigil on GitHub</a></b>
  &nbsp;·&nbsp;
  <a href="https://suryathakur15.github.io/vigil/">Website</a>
  &nbsp;·&nbsp;
  <a href="https://github.com/suryathakur15/vigil#readme">Docs</a>
  &nbsp;·&nbsp;
  <a href="https://github.com/suryathakur15/vigil/issues">Report an issue</a>
  <br><br>
  MIT licensed · made for people who live in their terminals
</p>
