package store

import (
	"testing"

	"vigil/internal/model"
)

// A title search matches the title people see; a first prompt hidden behind a real title does not match.
func TestTitleFilterMatchesTheShownTitle(t *testing.T) {
	s := open(t)
	_, err := s.Apply(ctx, Batch{LastSeq: 1, Items: []Item{{VaultSeq: 1, Muts: []model.Mutation{
		model.SessionUpsert{Source: "claudecode", NativeID: "a", Title: "MCP server config", TitleHint: "set up desktop sync", At: t0},
		model.SessionUpsert{Source: "claudecode", NativeID: "b", TitleHint: "desktop build broke", At: t0},
		model.SessionUpsert{Source: "claudecode", NativeID: "c", Title: "Notes", At: t0},
		model.ClientUpdate{Source: "claudecode", NativeID: "c", Client: "Claude Desktop", Title: "Desk cleanup", TitleIsUser: true},
	}}}})
	if err != nil {
		t.Fatal(err)
	}
	list, err := s.ListSessions(ctx, SessionFilter{Title: "desk", Limit: 10})
	if err != nil {
		t.Fatal(err)
	}
	got := map[string]bool{}
	for _, x := range list {
		got[x.ID] = true
	}
	if got["claudecode:a"] || !got["claudecode:b"] || !got["claudecode:c"] || len(got) != 2 {
		t.Fatalf("matched %v; want b (no title, hint matches) and c (Desktop title) only", got)
	}
}

// Sessions indexed before harness wrappers were recognised keep the wrapper as their title hint; it is never shown.
func TestWrapperTitleHintsAreNotShown(t *testing.T) {
	s := open(t)
	_, err := s.Apply(ctx, Batch{LastSeq: 1, Items: []Item{{VaultSeq: 1, Muts: []model.Mutation{
		model.SessionUpsert{Source: "claudecode", NativeID: "w", TitleHint: "<fork-boilerplate>", At: t0},
		model.SessionUpsert{Source: "claudecode", NativeID: "ok", TitleHint: "fix the flaky test", At: t0},
	}}}})
	if err != nil {
		t.Fatal(err)
	}
	for id, want := range map[string]string{"claudecode:w": "", "claudecode:ok": "fix the flaky test"} {
		got, err := s.GetSession(ctx, id)
		if err != nil {
			t.Fatal(err)
		}
		if got.Title != want {
			t.Errorf("%s title = %q, want %q", id, got.Title, want)
		}
	}
}
