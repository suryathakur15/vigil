package cursor

import (
	"context"
	"crypto/sha256"
	"database/sql"
	"encoding/hex"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"testing"
	"time"

	"vigil/internal/source"
	"vigil/internal/vault"
)

var ctx = context.Background()

// fakeDB is a synthetic state database with the table definition Cursor uses.
type fakeDB struct {
	t    *testing.T
	path string
	db   *sql.DB
}

func newFakeDB(t *testing.T) *fakeDB {
	t.Helper()
	// The directory name has a space, like "Application Support" in the real path.
	path := filepath.Join(t.TempDir(), "global storage", "state.vscdb")
	if err := os.MkdirAll(filepath.Dir(path), 0o700); err != nil {
		t.Fatal(err)
	}
	f := &fakeDB{t: t, path: path}
	f.reopen()
	f.exec(`CREATE TABLE ItemTable (key TEXT UNIQUE ON CONFLICT REPLACE, value BLOB)`)
	f.exec(`CREATE TABLE cursorDiskKV (key TEXT UNIQUE ON CONFLICT REPLACE, value BLOB)`)
	t.Cleanup(f.close)
	return f
}

func (f *fakeDB) reopen() {
	f.t.Helper()
	db, err := sql.Open("sqlite", f.path)
	if err != nil {
		f.t.Fatal(err)
	}
	f.db = db
}

func (f *fakeDB) close() {
	if f.db != nil {
		f.db.Close()
		f.db = nil
	}
}

func (f *fakeDB) exec(query string, args ...any) {
	f.t.Helper()
	if _, err := f.db.Exec(query, args...); err != nil {
		f.t.Fatalf("%s: %v", query, err)
	}
}

// put writes a row the way Cursor does: a plain INSERT that the table's conflict clause turns into a replace.
func (f *fakeDB) put(key string, value any) {
	f.t.Helper()
	f.exec(`INSERT INTO cursorDiskKV(key, value) VALUES(?, ?)`, key, value)
}

func (f *fakeDB) rowid(key string) int64 {
	f.t.Helper()
	var n int64
	if err := f.db.QueryRow(`SELECT rowid FROM cursorDiskKV WHERE key = ?`, key).Scan(&n); err != nil {
		f.t.Fatal(err)
	}
	return n
}

// memCheckpoints is the checkpoint store of the test: it remembers the Cursor of the last emitted record.
type memCheckpoints map[string]string

func (m memCheckpoints) Get(_ context.Context, locator string) (string, error) {
	return m[locator], nil
}

func scan(t *testing.T, s *Source, cp memCheckpoints) []vault.Record {
	t.Helper()
	var got []vault.Record
	err := s.Scan(ctx, cp, func(rec vault.Record) error {
		got = append(got, rec)
		cp[rec.Locator] = rec.Cursor
		return nil
	})
	if err != nil {
		t.Fatalf("scan: %v", err)
	}
	return got
}

func keys(recs []vault.Record) []string {
	out := make([]string, len(recs))
	for i, r := range recs {
		out[i] = r.Key
	}
	return out
}

func equal(a, b []string) bool {
	if len(a) != len(b) {
		return false
	}
	for i := range a {
		if a[i] != b[i] {
			return false
		}
	}
	return true
}

func fileHash(t *testing.T, path string) string {
	t.Helper()
	b, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	sum := sha256.Sum256(b)
	return hex.EncodeToString(sum[:])
}

func TestInfoRootAndPacing(t *testing.T) {
	s := New("/somewhere/state.vscdb")
	if got := s.Info(); got.ID != "cursor" || got.Name != "Cursor" || got.Provider != "Cursor" {
		t.Fatalf("info = %+v", got)
	}
	if s.Root() != "/somewhere/state.vscdb" {
		t.Fatalf("root = %q", s.Root())
	}
	var paced source.Paced = s
	if paced.Interval() != 15*time.Second {
		t.Fatalf("interval = %v", paced.Interval())
	}
}

func TestScanEmitsChatRowsOnceInRowidOrder(t *testing.T) {
	f := newFakeDB(t)
	f.put("composerData:c1", `{"composerId":"c1"}`)
	f.put("agentKv:blob:1", `not a chat row`)
	f.put("bubbleId:c1:b1", `{"type":1,"text":"hello"}`)
	f.put("checkpointId:c1:x", `{}`)
	f.put("bubbleId:c1:b2", `{"type":2,"text":"hi"}`)
	f.put("bubbleId:c1:empty", ``)
	f.put("bubbleId:c1:null", nil)
	f.put("bubbleIdx:c1:b9", `{"type":2}`) // a neighbouring prefix that must not match
	f.exec(`INSERT INTO ItemTable(key, value) VALUES('bubbleId:c1:other-table', '{}')`)

	s, cp := New(f.path), memCheckpoints{}
	got := scan(t, s, cp)
	if want := []string{"composerData:c1", "bubbleId:c1:b1", "bubbleId:c1:b2"}; !equal(keys(got), want) {
		t.Fatalf("keys = %v, want %v", keys(got), want)
	}
	first := got[1]
	if first.Source != "cursor" || first.Locator != f.path || string(first.Raw) != `{"type":1,"text":"hello"}` {
		t.Fatalf("record = %+v", first)
	}
	if want := fmt.Sprintf("%d bubbleId:c1:b2", f.rowid("bubbleId:c1:b2")); cp[f.path] != want {
		t.Fatalf("checkpoint = %q, want %q", cp[f.path], want)
	}
	if again := scan(t, s, cp); len(again) != 0 {
		t.Fatalf("second scan emitted %v", keys(again))
	}
}

func TestScanFollowsNewAndReplacedRows(t *testing.T) {
	f := newFakeDB(t)
	f.put("bubbleId:c1:b1", `{"type":1,"text":"question"}`)
	f.put("bubbleId:c1:b2", `{"type":2,"text":"par"}`)
	s, cp := New(f.path), memCheckpoints{}
	scan(t, s, cp)

	before := f.rowid("bubbleId:c1:b2")
	f.put("bubbleId:c1:b2", `{"type":2,"text":"partial answer, now complete"}`) // the reply streamed on
	if after := f.rowid("bubbleId:c1:b2"); after <= before {
		t.Fatalf("a replaced row kept rowid %d (was %d): the scan relies on it growing", after, before)
	}
	f.put("agentKv:blob:2", `noise`)
	f.put("bubbleId:c1:b3", `{"type":1,"text":"thanks"}`)

	got := scan(t, s, cp)
	if want := []string{"bubbleId:c1:b2", "bubbleId:c1:b3"}; !equal(keys(got), want) {
		t.Fatalf("keys = %v, want %v", keys(got), want)
	}
	if string(got[0].Raw) != `{"type":2,"text":"partial answer, now complete"}` {
		t.Fatalf("replaced row raw = %s", got[0].Raw)
	}
	if again := scan(t, s, cp); len(again) != 0 {
		t.Fatalf("third scan emitted %v", keys(again))
	}
}

func TestScanPagesThroughMoreRowsThanOnePage(t *testing.T) {
	f := newFakeDB(t)
	const n = 2*pageRows + 137
	tx, err := f.db.Begin()
	if err != nil {
		t.Fatal(err)
	}
	for i := 0; i < n; i++ {
		if _, err := tx.Exec(`INSERT INTO cursorDiskKV(key, value) VALUES(?, ?)`, fmt.Sprintf("bubbleId:c1:b%05d", i), `{"type":2,"text":"x"}`); err != nil {
			t.Fatal(err)
		}
		if _, err := tx.Exec(`INSERT INTO cursorDiskKV(key, value) VALUES(?, 'noise')`, fmt.Sprintf("agentKv:%d", i)); err != nil {
			t.Fatal(err)
		}
	}
	if err := tx.Commit(); err != nil {
		t.Fatal(err)
	}
	s, cp := New(f.path), memCheckpoints{}
	got := scan(t, s, cp)
	if len(got) != n {
		t.Fatalf("emitted %d rows, want %d", len(got), n)
	}
	seen := map[string]bool{}
	for i, r := range got {
		if want := fmt.Sprintf("bubbleId:c1:b%05d", i); r.Key != want {
			t.Fatalf("row %d = %s, want %s (rows must arrive in rowid order)", i, r.Key, want)
		}
		seen[r.Key] = true
	}
	if len(seen) != n {
		t.Fatalf("%d distinct rows, want %d", len(seen), n)
	}
	if again := scan(t, s, cp); len(again) != 0 {
		t.Fatalf("second scan emitted %d rows", len(again))
	}
}

func TestScanResumesMidwayAfterAnEmitFailure(t *testing.T) {
	f := newFakeDB(t)
	for i := 0; i < 10; i++ {
		f.put(fmt.Sprintf("bubbleId:c1:b%d", i), `{"type":2,"text":"x"}`)
	}
	s, cp := New(f.path), memCheckpoints{}
	boom := errors.New("vault is full")
	n := 0
	err := s.Scan(ctx, cp, func(rec vault.Record) error {
		if n == 4 {
			return boom
		}
		n++
		cp[rec.Locator] = rec.Cursor
		return nil
	})
	if !errors.Is(err, boom) {
		t.Fatalf("scan error = %v, want the emit error", err)
	}
	if rest := scan(t, s, cp); len(rest) != 6 || rest[0].Key != "bubbleId:c1:b4" {
		t.Fatalf("resumed with %v", keys(rest))
	}
}

func TestScanStopsWhenContextIsCancelled(t *testing.T) {
	f := newFakeDB(t)
	f.put("bubbleId:c1:b1", `{"type":2,"text":"x"}`)
	cancelled, cancel := context.WithCancel(ctx)
	cancel()
	err := New(f.path).Scan(cancelled, memCheckpoints{}, func(vault.Record) error {
		t.Fatal("emitted after cancellation")
		return nil
	})
	if !errors.Is(err, context.Canceled) {
		t.Fatalf("err = %v, want context.Canceled", err)
	}
}

func TestScanWithoutCursorInstalledIsNotAnError(t *testing.T) {
	missing := New(filepath.Join(t.TempDir(), "nope", "state.vscdb"))
	if got := scan(t, missing, memCheckpoints{}); len(got) != 0 {
		t.Fatalf("emitted %v", keys(got))
	}
	// A profile whose database has no chat table yet.
	path := filepath.Join(t.TempDir(), "state.vscdb")
	db, err := sql.Open("sqlite", path)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := db.Exec(`CREATE TABLE ItemTable (key TEXT UNIQUE ON CONFLICT REPLACE, value BLOB)`); err != nil {
		t.Fatal(err)
	}
	db.Close()
	if got := scan(t, New(path), memCheckpoints{}); len(got) != 0 {
		t.Fatalf("emitted %v", keys(got))
	}
}

func TestScanStartsOverWhenRowidsNoLongerMatchTheCheckpoint(t *testing.T) {
	tests := []struct {
		name   string
		change func(f *fakeDB)
		want   []string
	}{
		{
			name: "table rebuilt with lower rowids",
			change: func(f *fakeDB) {
				f.exec(`DELETE FROM cursorDiskKV`)
				f.put("bubbleId:c1:b1", `{"type":1,"text":"one"}`)
				f.put("bubbleId:c1:b2", `{"type":2,"text":"two"}`)
			},
			want: []string{"bubbleId:c1:b1", "bubbleId:c1:b2"},
		},
		{
			name: "tail deleted and its rowid reused by another key",
			change: func(f *fakeDB) {
				f.exec(`DELETE FROM cursorDiskKV WHERE key = 'bubbleId:c1:b2'`)
				f.put("bubbleId:c1:b3", `{"type":2,"text":"three"}`)
			},
			want: []string{"bubbleId:c1:b1", "bubbleId:c1:b3"},
		},
	}
	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			f := newFakeDB(t)
			f.put("agentKv:1", `noise`)
			f.put("agentKv:2", `noise`)
			f.put("bubbleId:c1:b1", `{"type":1,"text":"one"}`)
			f.put("agentKv:3", `noise`)
			f.put("bubbleId:c1:b2", `{"type":2,"text":"two"}`)
			s, cp := New(f.path), memCheckpoints{}
			scan(t, s, cp)
			tc.change(f)
			if got := keys(scan(t, s, cp)); !equal(got, tc.want) {
				t.Fatalf("keys = %v, want %v", got, tc.want)
			}
			if again := scan(t, s, cp); len(again) != 0 {
				t.Fatalf("scan after recovery emitted %v", keys(again))
			}
		})
	}
}

func TestScanAcceptsAPlainRowidCheckpoint(t *testing.T) {
	f := newFakeDB(t)
	f.put("bubbleId:c1:b1", `{"type":1,"text":"one"}`)
	f.put("bubbleId:c1:b2", `{"type":2,"text":"two"}`)
	cp := memCheckpoints{f.path: fmt.Sprint(f.rowid("bubbleId:c1:b1"))}
	if got := keys(scan(t, New(f.path), cp)); !equal(got, []string{"bubbleId:c1:b2"}) {
		t.Fatalf("keys = %v", got)
	}
}

func TestScanDoesNotModifyTheDatabase(t *testing.T) {
	for _, mode := range []string{"delete", "wal"} {
		t.Run(mode, func(t *testing.T) {
			f := newFakeDB(t)
			var got string
			if err := f.db.QueryRow(`PRAGMA journal_mode = ` + mode).Scan(&got); err != nil || got != mode {
				t.Fatalf("journal mode = %q, %v", got, err)
			}
			for i := 0; i < 50; i++ {
				f.put(fmt.Sprintf("bubbleId:c1:b%d", i), `{"type":2,"text":"x"}`)
			}
			f.put("composerData:c1", `{"composerId":"c1","name":"t"}`)
			f.close() // settle the file: with the writer gone nothing but the scan can touch it
			hash := fileHash(t, f.path)
			info, err := os.Stat(f.path)
			if err != nil {
				t.Fatal(err)
			}

			s, cp := New(f.path), memCheckpoints{}
			if n := len(scan(t, s, cp)); n != 51 {
				t.Fatalf("emitted %d rows, want 51", n)
			}
			scan(t, s, cp)

			after, err := os.Stat(f.path)
			if err != nil {
				t.Fatal(err)
			}
			if fileHash(t, f.path) != hash || after.Size() != info.Size() || !after.ModTime().Equal(info.ModTime()) {
				t.Fatal("scanning changed the database file")
			}
			f.reopen()
			var rows int
			if err := f.db.QueryRow(`SELECT count(*) FROM cursorDiskKV`).Scan(&rows); err != nil || rows != 51 {
				t.Fatalf("rows after scan = %d, %v", rows, err)
			}
		})
	}
}

func TestScanReadsWhileCursorHoldsTheDatabaseOpen(t *testing.T) {
	f := newFakeDB(t)
	var mode string
	if err := f.db.QueryRow(`PRAGMA journal_mode = wal`).Scan(&mode); err != nil || mode != "wal" {
		t.Fatalf("journal mode = %q, %v", mode, err)
	}
	f.put("bubbleId:c1:b1", `{"type":1,"text":"one"}`)
	s, cp := New(f.path), memCheckpoints{}
	if got := keys(scan(t, s, cp)); !equal(got, []string{"bubbleId:c1:b1"}) {
		t.Fatalf("keys = %v", got)
	}
	f.put("bubbleId:c1:b2", `{"type":2,"text":"still in the write-ahead log"}`)
	if got := keys(scan(t, s, cp)); !equal(got, []string{"bubbleId:c1:b2"}) {
		t.Fatalf("keys = %v", got)
	}
	f.put("bubbleId:c1:b3", `{"type":2,"text":"the writer is not blocked"}`)
}
