# Performance

Measured on 2026-12-13 with `make bench`: 1,000,000 synthetic messages (2,481 sessions, 1.29 million parts, 871 MB of
transcripts in Claude Code's format) on a 14-core Apple-silicon Mac, Go 1.26.4. Query times are median / p95 over
50–200 calls against the store, without HTTP.

| Measure | Target (`prd.md` §7) | Result | Met |
|---|---|---|---|
| Search, word found in a few hundred records | 150 ms p95 | 0.9 / 1.1 ms | yes |
| Search, word found in about half of all records | 150 ms p95 | 94 / 112 ms | yes |
| Search, common word plus a project filter | 150 ms p95 | 124 / 148 ms | yes, with no margin |
| Session list (100 rows) | 50 ms p95 | 0.2 / 0.4 ms | yes |
| Backfill speed | 20,000 records/s | 18,331 records/s (55 s for 1,002,481 records) | **no** (8% short) |
| Daemon idle memory | 150 MB | 123 MB holding 1,000,000 messages (130 MB after queries) | yes |
| Session list and timeline scrolling | 60 fps | 60 fps, 16.7 ms median and p95 frame time (headless Chromium, 30,000 synthetic messages) | yes |

Other numbers from the same run:

| Measure | Result |
|---|---|
| One page of a session (200 messages) | 0.7 / 0.9 ms |
| Last 20 messages of a session | 0.3 / 0.4 ms |
| Analytics overview, all time | 2.0 / 2.0 ms |
| Tool usage and failure rates, all time | 9.2 / 9.3 ms |
| One idle pass over all 2,481 transcript files | 14 ms |
| Vault verify (every checksum, hash and the chain) | 0.64 s |
| Recompute all costs after a price change | 1.1 s |
| Vault size | 200 MB (23% of the source) |
| Index size | 1,779 MB |

## How to read these

- The synthetic text is a worst case for search: 80 common words, so each is in roughly half of all records. Real
  history has far more distinct words.
- Search ranks the 3,000 most recent matches that pass the filters. A query with fewer matches than that is ranked
  in full.
- Filtered search passes with no margin on this machine and may not on a slower one.
- Backfill reached 20,761 records/s in an earlier build. The current build measures 18,331 on a quiet machine; the
  difference appeared with the per-hour tool counters, the kind filter in the search index and the smaller caches,
  and has not been traced to one of them. It is a one-time cost: about a minute per million records.
- 60 fps is the display's limit, so the scroll result shows no dropped frames, not spare capacity.

## Changes made because of this benchmark

| Problem found | Before | After | Change |
|---|---|---|---|
| Search ranked every match | 527 / 793 ms | 94 / 112 ms | Rank only the most recent matches |
| Search with a project filter walked most matches | 493 / 1,127 ms | 127 / 149 ms | Session tokens inside the search index, so the filter needs no join |
| Backfill | 8,199 records/s | 20,761 records/s | Statements prepared once per batch, batches of 4,000, 64 MB writer cache, session row written once per batch |
| Recomputing costs | 153 s | 1.1 s | Index on usage by session |
| Idle memory at 1M messages | 631 MB | 123 MB | Small SQLite caches (a 64 MB cache bought no speed), no file mapping, memory released after backfill, soft heap limit |
| Tool analytics and Facts | about 1 s | 9 ms | Per-hour tool counters kept at ingest |

## Not measured

- Search with a date filter on a very common word. That filter still needs a join per match.
