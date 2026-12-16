// Package cursor reads Cursor chat history from its SQLite key-value store, normally
// ~/Library/Application Support/Cursor/User/globalStorage/state.vscdb.
//
// Layout: table cursorDiskKV(key TEXT UNIQUE ON CONFLICT REPLACE, value BLOB). Two key families matter:
// "composerData:<composerId>" holds one JSON object per conversation and "bubbleId:<composerId>:<bubbleId>" one JSON
// object per message. Cursor rewrites a row by inserting it again; the conflict clause deletes the old row, so the
// rewritten row gets a new, higher rowid. The scan follows rowids: everything above the checkpoint is new or rewritten.
//
// The database is opened read-only and query-only, one short query per page, so Cursor is never blocked for long and
// nothing is written to the database file.
package cursor

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"net/url"
	"os"
	"strconv"
	"strings"
	"time"

	_ "modernc.org/sqlite" // read-only access to Cursor's state database

	"vigil/internal/source"
	"vigil/internal/vault"
)

const (
	id = "cursor"

	composerPrefix = "composerData:"
	bubblePrefix   = "bubbleId:"

	pageRows  = 500     // rows per query, so the first backfill never holds the whole table
	pageBytes = 8 << 20 // a page also ends once it holds this many value bytes
	interval  = 15 * time.Second
)

// Source is the Cursor adapter.
type Source struct {
	path string
}

// New returns an adapter reading the state database at dbPath.
func New(dbPath string) *Source { return &Source{path: dbPath} }

func (s *Source) Info() source.Info {
	return source.Info{ID: id, Name: "Cursor", Provider: "Cursor", Verified: true}
}

func (s *Source) Root() string { return s.path }

// Interval makes the supervisor scan this source less often than files: the database is large.
func (s *Source) Interval() time.Duration { return interval }

type row struct {
	rowid int64
	key   string
	value []byte
}

func (s *Source) Scan(ctx context.Context, cp source.Checkpoints, emit source.Emit) error {
	if _, err := os.Stat(s.path); err != nil {
		if errors.Is(err, os.ErrNotExist) {
			return nil // the tool is not installed
		}
		return fmt.Errorf("cursor: stat database: %w", err)
	}
	state, err := cp.Get(ctx, s.path)
	if err != nil {
		return fmt.Errorf("cursor: read checkpoint: %w", err)
	}
	db, err := sql.Open("sqlite", dsn(s.path))
	if err != nil {
		return fmt.Errorf("cursor: open database: %w", err)
	}
	defer db.Close()
	db.SetMaxOpenConns(1)

	var tables int
	if err := db.QueryRowContext(ctx, `SELECT count(*) FROM sqlite_master WHERE type='table' AND name='cursorDiskKV'`).Scan(&tables); err != nil {
		return fmt.Errorf("cursor: read schema: %w", err)
	}
	if tables == 0 {
		return nil // a profile that has never stored a chat
	}
	since, err := resume(ctx, db, state)
	if err != nil {
		return err
	}
	for {
		if err := ctx.Err(); err != nil {
			return err
		}
		rows, last, err := page(ctx, db, since)
		if err != nil {
			return err
		}
		for _, r := range rows {
			if err := ctx.Err(); err != nil {
				return err
			}
			rec := vault.Record{Source: id, Locator: s.path, Key: r.key, Raw: r.value, Cursor: strconv.FormatInt(r.rowid, 10) + " " + r.key}
			if err := emit(rec); err != nil {
				return err
			}
		}
		if last == since {
			return nil
		}
		since = last
	}
}

// dsn builds a read-only, query-only connection string. The path is escaped because it normally contains a space.
func dsn(path string) string {
	u := url.URL{Scheme: "file", Path: path}
	return u.String() + "?mode=ro&_pragma=query_only(1)&_pragma=busy_timeout(5000)"
}

// resume returns the rowid to continue after. A checkpoint is "<rowid> <key>": the last row emitted.
//
// Rowids only mean something while the table keeps them. SQLite is allowed to renumber them in a VACUUM (the table has
// no INTEGER PRIMARY KEY), a rebuilt table starts again at 1, and a deleted tail lets them be reused. A checkpoint that
// no longer fits is answered by reading the table again from the start: the index is unaffected because every mutation
// is idempotent, the vault gains a second copy of the rows.
func resume(ctx context.Context, db *sql.DB, state string) (int64, error) {
	if state == "" {
		return 0, nil
	}
	num, key, _ := strings.Cut(state, " ")
	since, err := strconv.ParseInt(num, 10, 64)
	if err != nil || since < 0 {
		return 0, nil // an unreadable checkpoint is treated as none
	}
	var highest sql.NullInt64
	if err := db.QueryRowContext(ctx, `SELECT max(rowid) FROM cursorDiskKV`).Scan(&highest); err != nil {
		return 0, fmt.Errorf("cursor: read highest rowid: %w", err)
	}
	if highest.Int64 < since {
		return 0, nil // rowids went backwards
	}
	if key == "" {
		return since, nil
	}
	var now string
	err = db.QueryRowContext(ctx, `SELECT key FROM cursorDiskKV WHERE rowid = ?`, since).Scan(&now)
	switch {
	case errors.Is(err, sql.ErrNoRows):
		return since, nil // the usual case while a reply streams: the row was rewritten and now has a higher rowid
	case err != nil:
		return 0, fmt.Errorf("cursor: read checkpoint row: %w", err)
	case now != key:
		return 0, nil // the rowid belongs to another key now
	}
	return since, nil
}

// page reads up to pageRows chat rows above since, in rowid order. last is the rowid of the final row read, or since
// when there was none. The read transaction ends before the rows are returned, so emitting never holds it open.
func page(ctx context.Context, db *sql.DB, since int64) (out []row, last int64, err error) {
	last = since
	rs, err := db.QueryContext(ctx, `SELECT rowid, key, value FROM cursorDiskKV
		WHERE rowid > ? AND ((key >= 'bubbleId:' AND key < 'bubbleId;') OR (key >= 'composerData:' AND key < 'composerData;'))
		ORDER BY rowid LIMIT ?`, since, pageRows)
	if err != nil {
		return nil, since, fmt.Errorf("cursor: query rows after %d: %w", since, err)
	}
	defer rs.Close()
	size := 0
	for rs.Next() {
		var r row
		if err := rs.Scan(&r.rowid, &r.key, &r.value); err != nil {
			return nil, since, fmt.Errorf("cursor: read row after %d: %w", last, err)
		}
		last = r.rowid
		if len(r.value) == 0 {
			continue // NULL or empty: nothing to archive
		}
		out = append(out, r)
		if size += len(r.value); size >= pageBytes {
			break
		}
	}
	if err := rs.Err(); err != nil {
		return nil, since, fmt.Errorf("cursor: read rows after %d: %w", since, err)
	}
	return out, last, nil
}
