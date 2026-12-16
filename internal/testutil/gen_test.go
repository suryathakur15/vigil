package testutil

import (
	"context"
	"io"
	"log/slog"
	"os"
	"path/filepath"
	"testing"

	"vigil/internal/ingest"
	"vigil/internal/source"
	"vigil/internal/source/claudecode"
	"vigil/internal/store"
	"vigil/internal/vault"
)

func tree(t *testing.T, root string) map[string]int64 {
	t.Helper()
	out := map[string]int64{}
	err := filepath.Walk(root, func(p string, fi os.FileInfo, err error) error {
		if err == nil && !fi.IsDir() {
			rel, _ := filepath.Rel(root, p)
			out[rel] = fi.Size()
		}
		return err
	})
	if err != nil {
		t.Fatal(err)
	}
	return out
}

func TestGeneratedHomeIsDeterministicAndIngestsToTheStatedCounts(t *testing.T) {
	a, b := t.TempDir(), t.TempDir()
	opts := GenOptions{Messages: 3000, MessagesPerSession: 150, Seed: 7}
	ra, err := GenerateClaudeHome(a, opts)
	if err != nil {
		t.Fatal(err)
	}
	rb, err := GenerateClaudeHome(b, opts)
	if err != nil {
		t.Fatal(err)
	}
	if ra != rb || ra.Messages != 3000 || ra.Sessions < 5 {
		t.Fatalf("results differ or are wrong: %+v %+v", ra, rb)
	}
	ta, tb := tree(t, a), tree(t, b)
	if len(ta) != ra.Sessions || len(ta) != len(tb) {
		t.Fatalf("files: %d and %d, sessions %d", len(ta), len(tb), ra.Sessions)
	}
	for name, size := range ta {
		if tb[name] != size {
			t.Fatalf("%s differs between runs", name)
		}
	}

	data := t.TempDir()
	v, err := vault.Open(filepath.Join(data, "vault"), vault.Options{})
	if err != nil {
		t.Fatal(err)
	}
	defer v.Close()
	st, err := store.Open(filepath.Join(data, "index", "vigil.db"), nil)
	if err != nil {
		t.Fatal(err)
	}
	defer st.Close()
	src := claudecode.New(filepath.Join(a, ".claude", "projects"))
	p := ingest.NewPipeline(v, st, []source.Source{src}, slog.New(slog.NewTextHandler(io.Discard, nil)), nil)
	ctx := context.Background()
	if err := p.ScanOnce(ctx, src); err != nil {
		t.Fatal(err)
	}
	if err := p.Flush(ctx); err != nil {
		t.Fatal(err)
	}
	sessions, messages, _, err := st.Counts(ctx)
	if err != nil {
		t.Fatal(err)
	}
	if int(sessions) != ra.Sessions || int(messages) != ra.Messages {
		t.Fatalf("index has %d sessions and %d messages, generator said %d and %d", sessions, messages, ra.Sessions, ra.Messages)
	}
	if p.Malformed() != 0 {
		t.Fatalf("%d malformed records", p.Malformed())
	}
}
