# Writing a source adapter

An adapter teaches Vigil to read one agent tool's local data. The contract is `internal/source/source.go`;
`internal/source/claudecode` is the reference implementation, and `internal/source/cursor` shows a database-backed one.

## The contract

```go
type Source interface {
    Info() Info                 // id, display name, provider, Verified
    Root() string               // the path watched, shown in the UI
    Scan(ctx, checkpoints, emit) error
    Normalize(rec vault.Record) ([]model.Mutation, error)
}
```

**Scan** reads what is new and calls `emit` once per raw record, oldest first. For each record set:

| Field | Meaning |
|---|---|
| `Locator` | Where it came from: a file path, or a database path |
| `Key` | Position within the locator: a byte offset, a row id |
| `Raw` | The record exactly as the tool wrote it |
| `Cursor` | The checkpoint to save once this record is durable |

Scan asks `checkpoints.Get(locator)` where it stopped last time. For append-only JSONL files use `source.Tailer`,
which handles offsets, partial last lines and truncated files.

**Normalize** turns one raw record into mutations (`model.SessionUpsert`, `MessageAdd`, `UsageAdd`). It must be a
pure function of the record: the index is rebuilt by replaying the vault through it. Return no mutations for records
you do not need; return an error only for a malformed record (it is kept in the vault and counted, and ingest goes on).

## Rules

1. **Read only.** Never write to the tool's files. Open databases read-only and tolerate the tool writing at the
   same time.
2. **Idempotent.** Give every message a stable `NativeID` and every part a stable `Key`. The same record normalised
   twice must change nothing. Usage must be counted once (attach it to the message, or use `UsageAdd` with a stable id).
3. **Emit raw, normalise later.** Do not filter in Scan beyond skipping what is certainly not a record. What is not
   in the vault cannot be recovered when the tool deletes it.
4. **Tests use synthetic data** in the tool's real record shapes. Never copy real transcripts into the repository.
5. **`Verified: false`** until the adapter has been run against real data from the tool. The UI shows this.
6. Slow or expensive sources implement `source.Paced` to be scanned less often.
7. **Metadata-only sources** (an app's own record of sessions whose transcript another adapter reads, such as Claude
   Desktop running Claude Code) emit `model.ClientUpdate` for the other source's session instead of messages. Their
   record files are mostly configuration and are rewritten on every focus, so they are the one exception to rule 3:
   store only the fields used, as a small JSON object, and only when one of them changes.

## Steps

1. Create `internal/source/<tool>/` with the adapter and a test file.
2. Tests to write: a backfill produces the expected sessions, messages, tool calls and usage; a second scan emits
   nothing; an appended record is picked up; a malformed record returns an error and does not stop the scan.
3. Register it in `cmd/vigil/sources.go` (slow sources last).
4. Add it to the table in `README.md`, and a display colour in `web/src/lib/sources.ts`.
5. Run `make check`, then run the daemon against real data and confirm the counts by hand before setting
   `Verified: true`.
