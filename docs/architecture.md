# Architecture

Vigil is one Go binary: a daemon that reads other tools' local data, a JSON API, and a web UI embedded in the binary.

```
agent tools' files ──Scan──▶ Vault (append-only, checksummed) ──Normalize──▶ Index (SQLite) ──▶ API + SSE ──▶ UI
   (read only)                  system of record                 derived, rebuildable
```

## The two stores

| | Vault | Index |
|---|---|---|
| Path | `~/.vigil/vault/` | `~/.vigil/index/vigil.db` |
| Holds | Every raw record exactly as the tool wrote it | Sessions, messages, parts, usage, hourly rollups, full-text search |
| Written | Append only; never rewritten, never deleted | Derived from the vault; safe to delete and rebuild |
| Protects against | Tools deleting or rewriting their history, crashes, bit rot | Nothing: it is a cache that makes reads fast |

**Rule:** a record is appended to the vault and synced to disk *before* it is indexed. The index stores the highest
vault sequence it has applied (`last_vault_seq`) and the adapter checkpoints in the same transaction as the data.
After a crash, startup replays vault records above `last_vault_seq` into the index (`Pipeline.Recover`), so nothing is
lost and nothing is counted twice.

## Vault format

- A record is a frame: magic `VGL1`, payload length, CRC32C, payload.
- Frames are appended to an active segment and synced in groups. At 16 MB the segment is sealed: compressed with
  zstd, hashed with SHA-256, and added to `MANIFEST.jsonl`. Each manifest line includes the hash of the previous
  line, so a changed, missing or reordered segment is detected.
- On open, a torn tail (a partial frame from a crash) is cut off; an interrupted seal is finished or undone.
- `vigil verify` checks every frame checksum, every segment hash, the chain and the sequence numbers.

There is no code path that deletes vault data.

## Ingest

One `Source` per tool (see `docs/adapters.md`). The supervisor calls `Scan` for each source about once a second
(slower for sources that ask for it, such as Cursor). Scan emits raw records; the pipeline appends them to the vault,
commits, calls `Normalize`, and applies the resulting mutations to the index in one transaction per batch.

Mutations are idempotent: `SessionUpsert`, `MessageAdd` (keyed parts; `Replace` for tools that rewrite rows while
streaming) and `UsageAdd` (deduplicated by id). Applying the same batch twice changes nothing. Session ids are
`<source>:<native id>`, so a rebuilt index is identical to the original.

## Costs

Token counts come from the tools and are never altered. Costs are estimates: tokens × the price table
(`internal/pricing/prices.json`, overridden by `~/.vigil/prices.json`). Costs are stored for speed, and recomputed
from the stored token counts whenever the price table changes (at startup, or when prices are saved in Settings).

## API and UI

- Listens on loopback only; refuses any other address. Every route needs the local token; requests with a
  non-loopback `Host` or a foreign `Origin` are refused; writes need an extra header. See `docs/api.md`.
- Live updates use Server-Sent Events: the server says which sessions changed and the UI refetches what is on screen.
- The UI is React with TanStack Query and Virtual. Transcript text is always rendered as text or sanitised
  Markdown, never as HTML, under a strict Content-Security-Policy.
- No outbound network calls, except the opt-in update check (`internal/update`, off by default: one GET to the npm
  registry a day once turned on). `e2e/static_test.go` restricts which packages may import networking, and
  `e2e/network_test.go` checks a running daemon's sockets.

## Layout

```
cmd/vigil            command line and daemon wiring
cmd/vigil-gen        synthetic data generator (tests and benchmarks)
internal/vault       frames, segments, sealing, verify
internal/store       index schema, apply, queries, analytics, repricing
internal/source      adapter contract, JSONL tailer, one package per tool
internal/ingest      pipeline, recovery, supervisor
internal/pricing     price table
internal/api         HTTP API, SSE hub, embedded UI
internal/ops         lock, token, snapshots, start-at-login service (launchd / systemd / Task Scheduler)
web/                 React UI
e2e/                 crash loop, network checks, browser suite
```
