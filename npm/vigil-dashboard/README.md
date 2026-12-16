<p align="center">
  <a href="https://github.com/suryathakur15/vigil">
    <img src="https://raw.githubusercontent.com/suryathakur15/vigil/main/docs/assets/hero-dark.svg" alt="Vigil: every AI coding session you ever ran, kept forever, searchable in a second." width="100%">
  </a>
</p>

# vigil-dashboard

**A local-first dashboard and permanent archive for your AI coding sessions.**
Vigil copies every Claude Code, Codex, Cursor, Gemini CLI and GitHub Copilot CLI session into a checksummed vault
the moment it appears, and gives you one fast web UI to browse, search and analyse all of it, with token counts and
estimated cost. Agent tools delete old transcripts; Vigil keeps them.

- **Nothing leaves your computer.** No outbound network calls; it listens on `127.0.0.1` only.
- **macOS, Windows and Linux**, Intel and ARM. One self-contained binary, no runtime dependencies.

## Try it

```bash
npx vigil-dashboard
```

The dashboard opens in your browser at <http://127.0.0.1:7878>. Press `Ctrl+C` to stop it.

## Keep it running

```bash
npm install -g vigil-dashboard
vigil install      # start at login, keep running (launchd / Task Scheduler / systemd)
```

After that, Vigil archives in the background and the dashboard is always at <http://127.0.0.1:7878>.

| Command | What it does |
|---|---|
| `vigil` | start the dashboard (same as `vigil serve`) and open it in the browser |
| `vigil install` / `vigil uninstall` | start at login / remove that (your data is kept) |
| `vigil doctor` | check sources, data folder and daemon |
| `vigil verify` | check the vault and index for damage |
| `vigil import chatgpt\|claudeai <file>` | import an official data export |

Set `VIGIL_NO_OPEN=1` to stop the browser opening. Data lives in `~/.vigil` (change with `VIGIL_HOME`).

Screenshots, configuration and everything else: **[github.com/suryathakur15/vigil](https://github.com/suryathakur15/vigil)**

MIT licensed.
