// Package store is the SQLite index: a derived, rebuildable view of the vault.
package store

import (
	"context"
	"database/sql"
	"fmt"
	"net/url"
	"os"
	"path/filepath"
	"strconv"

	"vigil/internal/model"

	_ "modernc.org/sqlite"
)

// Pricer returns the estimated cost of a usage in micro-dollars.
type Pricer func(modelID string, u model.Usage) int64

// Store owns the index database.
type Store struct {
	w     *sql.DB // single writer
	r     *sql.DB // readers
	path  string
	price Pricer
}

const schema = `
CREATE TABLE IF NOT EXISTS sessions (
  id TEXT PRIMARY KEY, source TEXT NOT NULL, native_id TEXT NOT NULL,
  title TEXT NOT NULL DEFAULT '', title_hint TEXT NOT NULL DEFAULT '',
  cwd TEXT NOT NULL DEFAULT '', git_branch TEXT NOT NULL DEFAULT '', model TEXT NOT NULL DEFAULT '',
  parent_id TEXT NOT NULL DEFAULT '', relation TEXT NOT NULL DEFAULT '', spawn_call_id TEXT NOT NULL DEFAULT '',
  started_at INTEGER NOT NULL DEFAULT 0, last_at INTEGER NOT NULL DEFAULT 0,
  message_count INTEGER NOT NULL DEFAULT 0, user_turns INTEGER NOT NULL DEFAULT 0,
  tool_calls INTEGER NOT NULL DEFAULT 0, errors INTEGER NOT NULL DEFAULT 0,
  tokens_in INTEGER NOT NULL DEFAULT 0, tokens_out INTEGER NOT NULL DEFAULT 0,
  cache_read INTEGER NOT NULL DEFAULT 0, cache_write INTEGER NOT NULL DEFAULT 0,
  cost_micros INTEGER NOT NULL DEFAULT 0, archived INTEGER NOT NULL DEFAULT 0,
  client TEXT NOT NULL DEFAULT '', client_title TEXT NOT NULL DEFAULT '', client_archived INTEGER NOT NULL DEFAULT 0);
CREATE INDEX IF NOT EXISTS sessions_last ON sessions(last_at DESC, id);
CREATE INDEX IF NOT EXISTS sessions_source ON sessions(source, last_at DESC);
CREATE INDEX IF NOT EXISTS sessions_cwd ON sessions(cwd, last_at DESC);
CREATE INDEX IF NOT EXISTS sessions_parent ON sessions(parent_id);

CREATE TABLE IF NOT EXISTS messages (
  seq INTEGER PRIMARY KEY AUTOINCREMENT, id TEXT NOT NULL UNIQUE, session_id TEXT NOT NULL,
  role TEXT NOT NULL, model TEXT NOT NULL DEFAULT '', ts INTEGER NOT NULL DEFAULT 0, vault_seq INTEGER NOT NULL DEFAULT 0);
CREATE INDEX IF NOT EXISTS messages_session ON messages(session_id, seq);

CREATE TABLE IF NOT EXISTS parts (
  id INTEGER PRIMARY KEY AUTOINCREMENT, key TEXT NOT NULL UNIQUE, message_seq INTEGER NOT NULL, session_id TEXT NOT NULL,
  kind TEXT NOT NULL, text TEXT NOT NULL DEFAULT '', tool_name TEXT NOT NULL DEFAULT '',
  tool_call_id TEXT NOT NULL DEFAULT '', tool_input TEXT NOT NULL DEFAULT '',
  is_error INTEGER NOT NULL DEFAULT 0, bytes INTEGER NOT NULL DEFAULT 0, ts INTEGER NOT NULL DEFAULT 0,
  scope TEXT NOT NULL DEFAULT ''); -- "s<session rowid> k<kind>": lets full-text search filter by session and kind without a join
CREATE INDEX IF NOT EXISTS parts_message ON parts(message_seq, id);
CREATE INDEX IF NOT EXISTS parts_tool ON parts(tool_name) WHERE tool_name <> '';
CREATE INDEX IF NOT EXISTS parts_call ON parts(session_id, tool_call_id);

CREATE VIRTUAL TABLE IF NOT EXISTS parts_fts USING fts5(text, scope, content='parts', content_rowid='id', tokenize='unicode61');

CREATE TABLE IF NOT EXISTS usage_events (
  id TEXT PRIMARY KEY, session_id TEXT NOT NULL, model TEXT NOT NULL DEFAULT '', ts INTEGER NOT NULL DEFAULT 0,
  tokens_in INTEGER NOT NULL, tokens_out INTEGER NOT NULL, cache_read INTEGER NOT NULL, cache_write INTEGER NOT NULL,
  cost_micros INTEGER NOT NULL,
  message_seq INTEGER NOT NULL DEFAULT 0); -- the message this usage belongs to; 0 when none is known
CREATE INDEX IF NOT EXISTS usage_message ON usage_events(session_id, message_seq);
CREATE INDEX IF NOT EXISTS usage_model ON usage_events(model);

CREATE TABLE IF NOT EXISTS rollup_hourly (
  hour INTEGER NOT NULL, source TEXT NOT NULL, model TEXT NOT NULL, project TEXT NOT NULL,
  messages INTEGER NOT NULL DEFAULT 0, user_turns INTEGER NOT NULL DEFAULT 0,
  tool_calls INTEGER NOT NULL DEFAULT 0, errors INTEGER NOT NULL DEFAULT 0,
  tokens_in INTEGER NOT NULL DEFAULT 0, tokens_out INTEGER NOT NULL DEFAULT 0,
  cache_read INTEGER NOT NULL DEFAULT 0, cache_write INTEGER NOT NULL DEFAULT 0,
  cost_micros INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (hour, source, model, project)) WITHOUT ROWID;

CREATE TABLE IF NOT EXISTS tool_hourly (hour INTEGER NOT NULL, tool_name TEXT NOT NULL,
  calls INTEGER NOT NULL DEFAULT 0, errors INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (hour, tool_name)) WITHOUT ROWID;

CREATE TABLE IF NOT EXISTS checkpoints (source TEXT NOT NULL, locator TEXT NOT NULL, state TEXT NOT NULL,
  PRIMARY KEY (source, locator)) WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL) WITHOUT ROWID;
`

const schemaVersion = 5

// migrateV2 upgrades an index written by schema version 1 in place, straight to the current schema: session scope tokens for search, the message
// each usage belongs to, and the column that links a subagent to the tool call that started it (filled on reindex).
const migrateV2 = `
ALTER TABLE parts ADD COLUMN scope TEXT NOT NULL DEFAULT '';
ALTER TABLE sessions ADD COLUMN spawn_call_id TEXT NOT NULL DEFAULT '';
ALTER TABLE usage_events ADD COLUMN message_seq INTEGER NOT NULL DEFAULT 0;
DROP INDEX IF EXISTS usage_session;
UPDATE parts SET scope = 's' || (SELECT rowid FROM sessions WHERE sessions.id = parts.session_id) || ' k' || replace(kind, '_', '');
UPDATE usage_events SET message_seq = COALESCE((SELECT m.seq FROM messages m
    WHERE m.id = usage_events.session_id || '/' || substr(usage_events.id, length(usage_events.session_id) + 6)), 0)
  WHERE substr(id, length(session_id) + 1, 5) = '/msg/';
UPDATE usage_events SET message_seq = COALESCE((SELECT m.seq FROM messages m
    WHERE m.session_id = usage_events.session_id AND m.role = 'assistant' AND m.ts <= usage_events.ts
    ORDER BY m.seq DESC LIMIT 1), 0)
  WHERE message_seq = 0;
DROP TABLE parts_fts;
CREATE VIRTUAL TABLE parts_fts USING fts5(text, scope, content='parts', content_rowid='id', tokenize='unicode61');
INSERT INTO parts_fts(parts_fts) VALUES('rebuild');
INSERT INTO meta(key,value) VALUES('schema_version','3') ON CONFLICT(key) DO UPDATE SET value=excluded.value;
`

// migrateV3 adds the kind token to the search scope of an index written by schema version 2.
const migrateV3 = `
UPDATE parts SET scope = scope || ' k' || replace(kind, '_', '') WHERE scope NOT LIKE '% k%';
INSERT INTO parts_fts(parts_fts) VALUES('rebuild');
INSERT INTO meta(key,value) VALUES('schema_version','3') ON CONFLICT(key) DO UPDATE SET value=excluded.value;
`

// migrateV4 adds the per-hour tool counters and fills them from the parts already indexed.
const migrateV4 = `
CREATE TABLE IF NOT EXISTS tool_hourly (hour INTEGER NOT NULL, tool_name TEXT NOT NULL,
  calls INTEGER NOT NULL DEFAULT 0, errors INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (hour, tool_name)) WITHOUT ROWID;
DELETE FROM tool_hourly;
INSERT INTO tool_hourly(hour, tool_name, calls, errors)
  SELECT c.ts / 3600000 * 3600000, c.tool_name, COUNT(*),
    COALESCE(SUM((SELECT MAX(e.is_error) FROM parts e WHERE e.session_id = c.session_id AND e.kind = 'tool_result'
      AND e.tool_call_id = c.tool_call_id AND c.tool_call_id <> '')), 0)
  FROM parts c WHERE c.kind = 'tool_call' AND c.tool_name <> '' GROUP BY 1, 2;
INSERT INTO meta(key,value) VALUES('schema_version','4') ON CONFLICT(key) DO UPDATE SET value=excluded.value;
`

// migrateV5 adds the app a session was run from (for example Claude Desktop), the title the user gave it there, and
// whether it is archived there. They are filled in as the app's records are read. SQLite has no "ADD COLUMN IF NOT
// EXISTS", so only missing columns are added: an index can carry a lower version number than its table layout (the
// upgrade tests build one that way), and the step must not fail on it.
func migrateV5(tx *sql.Tx) error {
	have := map[string]bool{}
	rows, err := tx.Query(`SELECT name FROM pragma_table_info('sessions')`)
	if err != nil {
		return fmt.Errorf("list session columns: %w", err)
	}
	for rows.Next() {
		var name string
		if err := rows.Scan(&name); err != nil {
			rows.Close()
			return fmt.Errorf("read session column: %w", err)
		}
		have[name] = true
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return fmt.Errorf("list session columns: %w", err)
	}
	for _, c := range [][2]string{{"client", "TEXT NOT NULL DEFAULT ''"}, {"client_title", "TEXT NOT NULL DEFAULT ''"},
		{"client_archived", "INTEGER NOT NULL DEFAULT 0"}} {
		if have[c[0]] {
			continue
		}
		if _, err := tx.Exec(`ALTER TABLE sessions ADD COLUMN ` + c[0] + ` ` + c[1]); err != nil {
			return fmt.Errorf("add column %s: %w", c[0], err)
		}
	}
	_, err = tx.Exec(`INSERT INTO meta(key,value) VALUES('schema_version','5') ON CONFLICT(key) DO UPDATE SET value=excluded.value`)
	return err
}

func script(q string) func(*sql.Tx) error {
	return func(tx *sql.Tx) error { _, err := tx.Exec(q); return err }
}

// migrate brings an existing index up to the current schema. A new, empty database needs nothing.
func migrate(w *sql.DB) error {
	steps := map[string]func(*sql.Tx) error{"1": script(migrateV2), "2": script(migrateV3), "3": script(migrateV4), "4": migrateV5} // each step leaves a later version
	for range len(steps) + 1 {
		var v string
		if err := w.QueryRow(`SELECT value FROM meta WHERE key='schema_version'`).Scan(&v); err != nil {
			return nil //nolint:nilerr // no meta table or no version yet: a new database
		}
		step, ok := steps[v]
		if !ok {
			return nil
		}
		tx, err := w.Begin()
		if err != nil {
			return fmt.Errorf("begin: %w", err)
		}
		if err := step(tx); err != nil {
			tx.Rollback() //nolint:errcheck // the upgrade error is the one to report
			return fmt.Errorf("upgrade from schema %s: %w", v, err)
		}
		if err := tx.Commit(); err != nil {
			return fmt.Errorf("commit upgrade from schema %s: %w", v, err)
		}
	}
	return nil
}

// Open opens or creates the index at path.
func Open(path string, price Pricer) (*Store, error) {
	if err := os.MkdirAll(filepath.Dir(path), 0o700); err != nil {
		return nil, fmt.Errorf("store: create directory: %w", err)
	}
	if price == nil {
		price = func(string, model.Usage) int64 { return 0 }
	}
	// Page caches are kept small (8 MB for the writer, 2 MB per reader): SQLite does not hand cache memory back to
	// the system, and measured at one million messages a larger cache bought no ingest speed but tripled idle memory.
	// The operating system's file cache does the rest.
	dsn := func(extra ...string) string {
		q := url.Values{}
		for _, p := range append([]string{"journal_mode(WAL)", "synchronous(NORMAL)", "busy_timeout(5000)", "foreign_keys(ON)", "temp_store(MEMORY)"}, extra...) {
			q.Add("_pragma", p)
		}
		return "file:" + path + "?" + q.Encode()
	}
	w, err := sql.Open("sqlite", dsn("cache_size(-8192)", "wal_autocheckpoint(16000)"))
	if err != nil {
		return nil, fmt.Errorf("store: open %s: %w", path, err)
	}
	w.SetMaxOpenConns(1)
	r, err := sql.Open("sqlite", dsn("cache_size(-2048)"))
	if err != nil {
		w.Close()
		return nil, fmt.Errorf("store: open %s for reading: %w", path, err)
	}
	r.SetMaxOpenConns(8)
	s := &Store{w: w, r: r, path: path, price: price}
	if err := migrate(w); err != nil {
		s.Close()
		return nil, fmt.Errorf("store: migrate %s: %w", path, err)
	}
	if _, err := w.Exec(schema); err != nil {
		s.Close()
		return nil, fmt.Errorf("store: apply schema: %w", err)
	}
	// Only the text column counts towards relevance; scope tokens are filters.
	if _, err := w.Exec(`INSERT INTO parts_fts(parts_fts, rank) VALUES('rank', 'bm25(1.0, 0.0)')`); err != nil {
		s.Close()
		return nil, fmt.Errorf("store: configure search ranking: %w", err)
	}
	if err := os.Chmod(path, 0o600); err != nil {
		s.Close()
		return nil, fmt.Errorf("store: set permissions: %w", err)
	}
	if v, err := s.Meta(context.Background(), "schema_version"); err != nil {
		s.Close()
		return nil, err
	} else if v == "" {
		if err := s.SetMeta(context.Background(), "schema_version", strconv.Itoa(schemaVersion)); err != nil {
			s.Close()
			return nil, err
		}
	}
	return s, nil
}

// Relax is called when bulk ingest ends: SQLite frees what it can and the write-ahead log is folded into the
// database file, so the log does not sit at its backfill size.
func (s *Store) Relax(ctx context.Context) error {
	for _, q := range []string{`PRAGMA shrink_memory`, `PRAGMA wal_checkpoint(TRUNCATE)`} {
		if _, err := s.w.ExecContext(ctx, q); err != nil {
			return fmt.Errorf("store: %s: %w", q, err)
		}
	}
	return nil
}

// Path returns the database file path.
func (s *Store) Path() string { return s.path }

// Close closes both handles.
func (s *Store) Close() error {
	rerr := s.r.Close()
	if err := s.w.Close(); err != nil {
		return err
	}
	return rerr
}

// Meta reads a metadata value; a missing key returns "".
func (s *Store) Meta(ctx context.Context, key string) (string, error) {
	var v string
	err := s.w.QueryRowContext(ctx, `SELECT value FROM meta WHERE key=?`, key).Scan(&v)
	if err == sql.ErrNoRows {
		return "", nil
	}
	if err != nil {
		return "", fmt.Errorf("store: read meta %s: %w", key, err)
	}
	return v, nil
}

// SetMeta writes a metadata value.
func (s *Store) SetMeta(ctx context.Context, key, value string) error {
	_, err := s.w.ExecContext(ctx, `INSERT INTO meta(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value`, key, value)
	if err != nil {
		return fmt.Errorf("store: write meta %s: %w", key, err)
	}
	return nil
}

// LastVaultSeq returns the highest vault sequence already applied to the index.
func (s *Store) LastVaultSeq(ctx context.Context) (uint64, error) {
	v, err := s.Meta(ctx, "last_vault_seq")
	if err != nil || v == "" {
		return 0, err
	}
	n, err := strconv.ParseUint(v, 10, 64)
	if err != nil {
		return 0, fmt.Errorf("store: bad last_vault_seq %q: %w", v, err)
	}
	return n, nil
}

// Checkpoint returns the saved adapter state for a locator, or "".
func (s *Store) Checkpoint(ctx context.Context, source, locator string) (string, error) {
	var v string
	err := s.w.QueryRowContext(ctx, `SELECT state FROM checkpoints WHERE source=? AND locator=?`, source, locator).Scan(&v)
	if err == sql.ErrNoRows {
		return "", nil
	}
	if err != nil {
		return "", fmt.Errorf("store: read checkpoint: %w", err)
	}
	return v, nil
}

// Snapshot writes a consistent copy of the index to dst.
func (s *Store) Snapshot(ctx context.Context, dst string) error {
	if _, err := s.w.ExecContext(ctx, `VACUUM INTO ?`, dst); err != nil {
		return fmt.Errorf("store: snapshot to %s: %w", dst, err)
	}
	return os.Chmod(dst, 0o600)
}

// IntegrityCheck runs SQLite's integrity check and returns its findings ("ok" when healthy).
func (s *Store) IntegrityCheck(ctx context.Context) (string, error) {
	var v string
	if err := s.r.QueryRowContext(ctx, `PRAGMA integrity_check`).Scan(&v); err != nil {
		return "", fmt.Errorf("store: integrity check: %w", err)
	}
	return v, nil
}
