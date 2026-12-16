package store

import (
	"testing"

	"vigil/internal/model"
)

func applyAll(t *testing.T, s *Store, muts ...model.Mutation) {
	t.Helper()
	items := make([]Item, len(muts))
	for i, m := range muts {
		items[i] = Item{VaultSeq: uint64(i + 1), Muts: []model.Mutation{m}}
	}
	if _, err := s.Apply(ctx, Batch{LastSeq: uint64(len(muts)), Items: items}); err != nil {
		t.Fatal(err)
	}
}

func session(t *testing.T, s *Store, id string) Session {
	t.Helper()
	ss, err := s.GetSession(ctx, id)
	if err != nil {
		t.Fatal(err)
	}
	return ss
}

func TestClientTitleRule(t *testing.T) {
	tool := func(native, title string) model.Mutation {
		return model.SessionUpsert{Source: "claudecode", NativeID: native, Title: title, At: t0}
	}
	prompt := func(native string) model.Mutation {
		return model.SessionUpsert{Source: "claudecode", NativeID: native, TitleHint: "first prompt", At: t0}
	}
	app := func(native, title string, user bool) model.Mutation {
		return model.ClientUpdate{Source: "claudecode", NativeID: native, Client: "Claude Desktop", Title: title, TitleIsUser: user}
	}
	for name, tc := range map[string]struct {
		muts []model.Mutation
		want string
	}{
		"user title wins over the tool title, whichever comes first": {
			[]model.Mutation{app("a", "Mine", true), tool("a", "Tool title")}, "Mine"},
		"user title wins when the tool title arrives later": {
			[]model.Mutation{tool("a", "Tool title"), app("a", "Mine", true), tool("a", "Newer tool title")}, "Mine"},
		"automatic app title never replaces the tool title": {
			[]model.Mutation{tool("a", "Tool title"), app("a", "Auto", false)}, "Tool title"},
		"automatic app title never replaces the first prompt": {
			[]model.Mutation{prompt("a"), app("a", "Auto", false)}, "first prompt"},
		"automatic app title fills an untitled session": {
			[]model.Mutation{app("a", "Auto", false)}, "Auto"},
		"tool title replaces an automatic app title": {
			[]model.Mutation{app("a", "Auto", false), tool("a", "Tool title")}, "Tool title"},
		"user renames back to automatic: the tool title shows again": {
			[]model.Mutation{tool("a", "Tool title"), app("a", "Mine", true), app("a", "Auto", false)}, "Tool title"},
	} {
		t.Run(name, func(t *testing.T) {
			s := open(t)
			applyAll(t, s, tc.muts...)
			if got := session(t, s, "claudecode:a").Title; got != tc.want {
				t.Fatalf("title = %q, want %q", got, tc.want)
			}
		})
	}
}

func TestClientTagArchivedStateAndFilter(t *testing.T) {
	s := open(t)
	applyAll(t, s,
		model.SessionUpsert{Source: "claudecode", NativeID: "desk", At: t0},
		model.SessionUpsert{Source: "claudecode", NativeID: "cli", At: t0 + 1},
		model.ClientUpdate{Source: "claudecode", NativeID: "desk", Client: "Claude Desktop", Archived: true},
	)
	desk := session(t, s, "claudecode:desk")
	if desk.Client != "Claude Desktop" || !desk.ClientArchived || desk.Archived {
		t.Fatalf("desktop session = %+v; want the client tag and app archive, not a Vigil archive", desk)
	}
	if desk.LastAt != t0 {
		t.Fatalf("last_at = %d; an app record must not move activity times", desk.LastAt)
	}

	ids := func(f SessionFilter) []string {
		t.Helper()
		out, err := s.ListSessions(ctx, f)
		if err != nil {
			t.Fatal(err)
		}
		var got []string
		for _, ss := range out {
			got = append(got, ss.ID)
		}
		return got
	}
	if got := ids(SessionFilter{Client: "Claude Desktop"}); len(got) != 1 || got[0] != "claudecode:desk" {
		t.Fatalf("client filter = %v", got)
	}
	if got := ids(SessionFilter{Client: "none"}); len(got) != 1 || got[0] != "claudecode:cli" {
		t.Fatalf("no-client filter = %v", got)
	}
	if got := ids(SessionFilter{}); len(got) != 2 {
		t.Fatalf("no filter = %v", got)
	}

	// The app's record is the full current state: un-archiving there clears the flag.
	applyAll(t, s, model.ClientUpdate{Source: "claudecode", NativeID: "desk", Client: "Claude Desktop"})
	if session(t, s, "claudecode:desk").ClientArchived {
		t.Fatal("app archive flag not cleared")
	}
}
