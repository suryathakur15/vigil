package ops

import (
	"os"
	"path/filepath"
	"testing"
)

func TestMachineIdentityIsCreatedOnceAndCanBeRenamed(t *testing.T) {
	dir := t.TempDir()
	first, err := LoadMachine(dir)
	if err != nil {
		t.Fatal(err)
	}
	if len(first.ID) != 16 || first.Name == "" {
		t.Fatalf("new identity = %+v", first)
	}
	again, err := LoadMachine(dir)
	if err != nil || again != first {
		t.Fatalf("second load = %+v, err %v; want %+v", again, err, first)
	}
	renamed, err := RenameMachine(dir, "  Work laptop  ")
	if err != nil || renamed.Name != "Work laptop" || renamed.ID != first.ID {
		t.Fatalf("renamed = %+v, err %v", renamed, err)
	}
	if got, _ := LoadMachine(dir); got != renamed {
		t.Fatalf("after rename, load = %+v", got)
	}
	for _, bad := range []string{"", "   ", "two\nlines", string(make([]byte, 61))} {
		if _, err := RenameMachine(dir, bad); err == nil {
			t.Errorf("name %q accepted", bad)
		}
	}
	if fi, err := os.Stat(filepath.Join(dir, "machine.json")); err != nil || fi.Mode().Perm() != 0o600 {
		t.Fatalf("machine.json: %v, mode %v", err, fi.Mode().Perm())
	}
}

func TestDamagedMachineFileIsReportedNotReplaced(t *testing.T) {
	dir := t.TempDir()
	if err := os.WriteFile(filepath.Join(dir, "machine.json"), []byte("{"), 0o600); err != nil {
		t.Fatal(err)
	}
	if _, err := LoadMachine(dir); err == nil {
		t.Fatal("damaged file accepted; a silent new id would split this machine's history in two")
	}
}
