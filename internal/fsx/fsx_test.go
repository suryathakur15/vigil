package fsx

import (
	"io"
	"os"
	"path/filepath"
	"testing"
)

func TestOpenReadsAndFileIDTellsReplacedFilesApart(t *testing.T) {
	dir := t.TempDir()
	path := filepath.Join(dir, "a.jsonl")
	if err := os.WriteFile(path, []byte("one\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	f, err := Open(path)
	if err != nil {
		t.Fatal(err)
	}
	b, err := io.ReadAll(f)
	if err != nil || string(b) != "one\n" {
		t.Fatalf("read %q, %v", b, err)
	}
	first := FileID(f)
	f.Close()

	// Replace the file the way editors and agents do: write a new one and rename it over the old.
	tmp := filepath.Join(dir, "a.tmp")
	if err := os.WriteFile(tmp, []byte("two\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	keep, err := Open(filepath.Join(dir, "a.tmp")) // a file held open must not block the rename
	if err != nil {
		t.Fatal(err)
	}
	if err := os.Rename(tmp, path); err != nil {
		t.Fatalf("rename while open: %v", err)
	}
	keep.Close()
	g, err := Open(path)
	if err != nil {
		t.Fatal(err)
	}
	defer g.Close()
	if second := FileID(g); first == 0 || second == 0 || first == second {
		t.Fatalf("file ids %d and %d", first, second)
	}
	if err := SyncDir(dir); err != nil {
		t.Fatal(err)
	}
}
