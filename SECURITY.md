# Security policy

Vigil stores your AI coding sessions, which can contain source code, file paths and secrets that appeared in a
transcript. We take its security seriously.

## Supported versions

Security fixes go into the latest release. Please update with `npm install -g vigil-dashboard@latest` (or download the
latest binary) before reporting.

| Version | Supported |
|---|---|
| 1.x (latest) | ✅ |
| older | ❌ |

## Reporting a vulnerability

**Please do not open a public issue or discussion for security problems.**

Report it privately instead:

1. Go to the [Security tab](https://github.com/suryathakur15/vigil/security) of the repository.
2. Click **Report a vulnerability**.
3. Describe the problem, the version and operating system, and the steps to reproduce it. A proof of concept helps.

You'll get a reply as soon as possible, usually within a few days. We'll keep you updated while we work on a fix and
credit you in the release notes if you'd like.

## What counts

Examples of what we want to hear about:

- Anything that lets a web page, another user or another program on the computer read the archive or drive the Vigil
  API without the local token.
- Any outbound network call Vigil makes other than the opt-in update check (one GET to
  `registry.npmjs.org/vigil-dashboard/latest` a day, only when turned on), or any way to make the server listen beyond
  loopback.
- Script injection through transcript content in the UI.
- A way to make Vigil run a command or write to another tool's files.
- Loss or silent corruption of vault data.
