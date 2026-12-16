package store

import (
	"strings"
	"testing"

	"vigil/internal/model"
)

func TestSearchPrefersWordsOverRepetitiveToolOutputAndCanSortByTime(t *testing.T) {
	s := open(t)
	listing := strings.Repeat("valkey-node-1 valkey-node-2 valkey ", 40)
	_, err := s.Apply(ctx, Batch{LastSeq: 1, Items: []Item{{VaultSeq: 1, Muts: []model.Mutation{
		model.SessionUpsert{Source: "claudecode", NativeID: "old", Title: "Old listing", At: t0},
		model.MessageAdd{Source: "claudecode", SessionNativeID: "old", NativeID: "r1", Role: model.RoleTool, At: t0 + 1000,
			Parts: []model.Part{{Key: "0", Kind: model.KindToolResult, ToolCallID: "t1", Text: listing}}},
		model.SessionUpsert{Source: "claudecode", NativeID: "talk", Title: "Migration plan", At: t0 + 5000},
		model.MessageAdd{Source: "claudecode", SessionNativeID: "talk", NativeID: "u1", Role: model.RoleUser, At: t0 + 5000,
			Parts: []model.Part{{Key: "0", Kind: model.KindText, Text: "plan the valkey to dragonfly migration for the billing cluster and its replicas"}}},
		model.SessionUpsert{Source: "claudecode", NativeID: "new", Title: "Newest", At: t0 + 9000},
		model.MessageAdd{Source: "claudecode", SessionNativeID: "new", NativeID: "r2", Role: model.RoleTool, At: t0 + 9000,
			Parts: []model.Part{{Key: "0", Kind: model.KindToolResult, ToolCallID: "t2", Text: "connected to valkey"}}},
	}}}})
	if err != nil {
		t.Fatal(err)
	}
	best, err := s.Search(ctx, "valkey", SearchFilter{Limit: 10})
	if err != nil {
		t.Fatal(err)
	}
	if len(best) != 3 || best[0].SessionID != "claudecode:talk" {
		t.Fatalf("best match first = %+v, want the person's words before tool output", ids(best))
	}
	newest, err := s.Search(ctx, "valkey", SearchFilter{Limit: 10, Sort: SortNewest})
	if err != nil {
		t.Fatal(err)
	}
	if got := ids(newest); strings.Join(got, ",") != "claudecode:new,claudecode:talk,claudecode:old" {
		t.Fatalf("newest first = %v", got)
	}
}

func ids(hits []Hit) []string {
	out := make([]string, len(hits))
	for i, h := range hits {
		out[i] = h.SessionID
	}
	return out
}
