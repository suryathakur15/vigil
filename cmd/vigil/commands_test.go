package main

import (
	"context"
	"path/filepath"
	"testing"

	"vigil/internal/model"
	"vigil/internal/store"
)

func seeded(t *testing.T, path string, natives ...string) *store.Store {
	t.Helper()
	st, err := store.Open(path, nil)
	if err != nil {
		t.Fatal(err)
	}
	var muts []model.Mutation
	for _, n := range natives {
		muts = append(muts, model.SessionUpsert{Source: "claudecode", NativeID: n, At: 1_800_000_000_000})
	}
	if _, err := st.Apply(context.Background(), store.Batch{LastSeq: 1, Items: []store.Item{{VaultSeq: 1, Muts: muts}}}); err != nil {
		t.Fatal(err)
	}
	return st
}

func TestReindexCarriesArchivedSessionsOver(t *testing.T) {
	ctx := context.Background()
	dir := t.TempDir()
	oldPath := filepath.Join(dir, "old", "vigil.db")
	old := seeded(t, oldPath, "a", "b", "gone")
	for _, id := range []string{"claudecode:a", "claudecode:gone"} {
		if err := old.SetArchived(ctx, id, true); err != nil {
			t.Fatal(err)
		}
	}
	old.Close()
	fresh := seeded(t, filepath.Join(dir, "new", "vigil.db"), "a", "b") // "gone" is not in the rebuilt index
	defer fresh.Close()

	n, err := carryArchived(ctx, oldPath, fresh)
	if err != nil || n != 1 {
		t.Fatalf("carried %d, err %v; want 1", n, err)
	}
	a, _ := fresh.GetSession(ctx, "claudecode:a")
	b, _ := fresh.GetSession(ctx, "claudecode:b")
	if !a.Archived || b.Archived {
		t.Fatalf("archived: a=%v b=%v, want true false", a.Archived, b.Archived)
	}
	if n, err := carryArchived(ctx, filepath.Join(dir, "missing", "vigil.db"), fresh); err != nil || n != 0 {
		t.Fatalf("missing old index: %d, %v", n, err)
	}
}
