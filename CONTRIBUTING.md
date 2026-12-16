# Contributing to Vigil

Thanks for wanting to help! Vigil is a small, focused project: a local-first archive and dashboard for AI coding
sessions. Bug reports, ideas, docs fixes, new tool adapters and code are all welcome.

By taking part you agree to follow our [Code of Conduct](CODE_OF_CONDUCT.md).

## Ways to help

| You want to… | Go here |
|---|---|
| Ask a question or get help | [Discussions → Q&A](https://github.com/suryathakur15/vigil/discussions/categories/q-a) |
| Suggest a feature or share an idea | [Discussions → Ideas](https://github.com/suryathakur15/vigil/discussions/categories/ideas) |
| Show what you built or how you use Vigil | [Discussions → Show and tell](https://github.com/suryathakur15/vigil/discussions/categories/show-and-tell) |
| Report a bug | [New issue → Bug report](https://github.com/suryathakur15/vigil/issues/new/choose) |
| Report a security problem | **Privately**, see [SECURITY.md](SECURITY.md). Never in a public issue. |
| Write code or docs | Read on |

Not sure whether something is a bug or an idea? Start a discussion. It's easy to turn it into an issue later.

## Your first contribution

1. Look for issues labelled
   [`good first issue`](https://github.com/suryathakur15/vigil/labels/good%20first%20issue) or
   [`help wanted`](https://github.com/suryathakur15/vigil/labels/help%20wanted).
2. Comment on the issue to say you're picking it up, so two people don't do the same work.
3. For anything bigger than a small fix, open an issue or discussion first and describe your plan. A quick agreement on
   the approach saves you from rewriting a finished pull request.

## Set up your computer

You need:

| Tool | Version |
|---|---|
| Git | any |
| Go | 1.26 or newer |
| Node.js | 24 or newer (see `.nvmrc`) |
| pnpm | 10 or newer (`corepack enable` gives you the right one) |
| tmux | optional, only for the "New session" feature on macOS and Linux |

Then:

```bash
# 1. Fork the repo on GitHub, then clone your fork
git clone https://github.com/<your-account>/vigil.git
cd vigil
git remote add upstream https://github.com/suryathakur15/vigil.git

# 2. Build and run
make build        # builds the web UI, then bin/vigil
./bin/vigil       # dashboard at http://127.0.0.1:7878
```

Working on the UI? Run it with hot reload:

```bash
cd web
pnpm install
pnpm dev          # talks to a running daemon on 127.0.0.1:7878
pnpm dev:mock     # synthetic data, no daemon needed
```

## Make your change

1. Create a branch from an up-to-date `main`:

   ```bash
   git fetch upstream
   git switch -c fix/short-description upstream/main
   ```

2. Keep the change focused: one fix or feature per pull request.
3. Add or update tests for what you changed.
4. Update the docs (README, `docs/`) if behaviour or commands change, and add a line to
   [CHANGELOG.md](CHANGELOG.md) under an "Unreleased" heading.
5. Run the checks before you push:

   ```bash
   make check    # gofmt, go vet, Go tests, web lint, typecheck and unit tests
   make test     # Go tests with the race detector
   make e2e      # browser suite (first run: cd web && pnpm exec playwright install)
   ```

CI does not run automatically on every push or pull request (it costs Actions minutes). A maintainer runs it on your
pull request before merging, so please run `make check` locally first.

## Open a pull request

1. Push your branch to your fork and open a pull request against `main`.
2. Fill in the pull request template: what changed, why, and how you tested it. Add screenshots for UI changes (light
   and dark theme if you touched styling).
3. Link the issue it fixes, e.g. `Fixes #123`.
4. A maintainer will review it. Expect questions and small change requests. That's normal and not a rejection.
5. Once approved, a maintainer merges it (usually squash-merged into one commit).

### Commit messages

Write the subject as a short sentence in the imperative: what the commit does.

```
Add a Gemini CLI token counter
Fix the session list scrolling to the top on refresh
```

## Project rules that matter

These are the promises Vigil makes to its users. Pull requests that break them can't be merged:

- **Nothing leaves the computer.** No outbound network calls, no telemetry, no analytics. The server listens on
  loopback only.
- **Never write to another tool's files.** Adapters only read the agent tools' folders.
- **The vault is append-only.** Records are never rewritten or deleted.
- **Transcripts are untrusted input.** Never render raw HTML from a transcript, and never pass prompts through a shell.
- **Tests use synthetic data only.** Never commit real transcripts, tokens or personal paths.

## Adding support for another tool

Adapters are the most valuable contributions. Read [docs/adapters.md](docs/adapters.md) for how an adapter works and
what it must handle, and [docs/architecture.md](docs/architecture.md) for how the pieces fit together.

## Releases

Releases are made by maintainers: create the GitHub release and tag `vX.Y.Z`, then run the **Release** workflow
from the Actions tab. It builds the binaries, attaches them to the release and publishes to npm.

## License

Vigil is MIT licensed. By contributing, you agree that your contributions are licensed under the same
[MIT License](LICENSE).
