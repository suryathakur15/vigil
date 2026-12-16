# Recovery guide

The vault (`~/.vigil/vault`) is the only thing that must survive. Everything else can be rebuilt from it.

| Situation | What to do |
|---|---|
| Daemon was killed, or the machine lost power | Nothing. The next start repairs the vault tail and replays what the index missed |
| The UI shows wrong or missing data but the vault is fine | `vigil uninstall`, `vigil reindex`, `vigil install`. The old index is kept beside the new one as `index.before-reindex-<time>` |
| The index file is damaged or deleted | Same as above; `reindex` builds a new one from the vault |
| You want a fast restore instead of a rebuild | Stop the daemon, copy a file from `~/.vigil/snapshots/` to `~/.vigil/index/vigil.db`, start the daemon. It replays whatever the snapshot lacks |
| `vigil verify` reports a damaged segment | Restore that segment file from your backup of `~/.vigil/vault`. Vigil cannot recreate bytes that are gone; records in other segments are unaffected |
| Moving to a new machine | Copy `~/.vigil/vault` (and `prices.json` if you have one), install Vigil, run `vigil reindex` |
| A tool deleted its own history | Nothing is lost: Vigil's copy is in the vault and stays in the index |

Notes:

- `verify`, `reindex` and `snapshot` on the command line need the daemon stopped (`vigil uninstall`; data is kept).
  While it runs, use the Vault page of the UI.
- `reindex` carries over which sessions you archived, when the previous index can still be read.
- Back up `~/.vigil/vault` like any other important folder. Sealed segments never change, so incremental backup
  tools handle it well.
