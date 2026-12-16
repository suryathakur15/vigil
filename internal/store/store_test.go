package store

import (
	"context"
	"fmt"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"vigil/internal/model"
)

var ctx = context.Background()

func open(t *testing.T) *Store {
	t.Helper()
	s, err := Open(filepath.Join(t.TempDir(), "index", "vigil.db"), func(_ string, u model.Usage) int64 { return u.In + 2*u.Out })
	if err != nil {
		t.Fatalf("open: %v", err)
	}
	t.Cleanup(func() { s.Close() })
	return s
}

const t0 = int64(1_800_000_000_000) // a fixed instant, unix ms

func sampleBatch() Batch {
	return Batch{LastSeq: 4, Checkpoints: map[[2]string]string{{"claudecode", "/a.jsonl"}: "1:900"}, Items: []Item{
		{VaultSeq: 1, Muts: []model.Mutation{
			model.SessionUpsert{Source: "claudecode", NativeID: "s1", Cwd: "/work/vigil", GitBranch: "main", TitleHint: "build the vault", At: t0},
			model.MessageAdd{Source: "claudecode", SessionNativeID: "s1", NativeID: "u1", Role: model.RoleUser, At: t0,
				Parts: []model.Part{{Key: "0", Kind: model.KindText, Text: "build the vault with checksums"}}},
		}},
		{VaultSeq: 2, Muts: []model.Mutation{
			model.MessageAdd{Source: "claudecode", SessionNativeID: "s1", NativeID: "a1", Role: model.RoleAssistant, Model: "claude-opus-5", At: t0 + 1000,
				Usage: &model.Usage{In: 100, Out: 50, CacheRead: 1000, CacheWrite: 10},
				Parts: []model.Part{{Key: "l1:0", Kind: model.KindThinking, Text: "considering frame layout"}}},
		}},
		{VaultSeq: 3, Muts: []model.Mutation{ // same API message, second transcript line: must not double count usage
			model.MessageAdd{Source: "claudecode", SessionNativeID: "s1", NativeID: "a1", Role: model.RoleAssistant, Model: "claude-opus-5", At: t0 + 1500,
				Usage: &model.Usage{In: 100, Out: 50, CacheRead: 1000, CacheWrite: 10},
				Parts: []model.Part{{Key: "l2:0", Kind: model.KindToolCall, ToolName: "Bash", ToolCallID: "t1", ToolInput: `{"command":"go test"}`}}},
		}},
		{VaultSeq: 4, Muts: []model.Mutation{
			model.MessageAdd{Source: "claudecode", SessionNativeID: "s1", NativeID: "u2", Role: model.RoleTool, At: t0 + 2000,
				Parts: []model.Part{{Key: "0", Kind: model.KindToolResult, ToolCallID: "t1", Text: "FAIL: exit 1", IsError: true}}},
		}},
	}}
}

func TestApplyBuildsSessionWithCounters(t *testing.T) {
	s := open(t)
	res, err := s.Apply(ctx, sampleBatch())
	if err != nil {
		t.Fatal(err)
	}
	if res.NewMessages != 3 || len(res.Sessions) != 1 {
		t.Fatalf("result = %+v", res)
	}
	ss, err := s.GetSession(ctx, "claudecode:s1")
	if err != nil {
		t.Fatal(err)
	}
	want := Session{ID: "claudecode:s1", Source: "claudecode", NativeID: "s1", Title: "build the vault", Cwd: "/work/vigil",
		GitBranch: "main", Model: "claude-opus-5", StartedAt: t0, LastAt: t0 + 2000, MessageCount: 3, UserTurns: 1,
		ToolCalls: 1, Errors: 1, TokensIn: 100, TokensOut: 50, CacheRead: 1000, CacheWrite: 10, CostMicros: 200}
	if ss != want {
		t.Fatalf("session:\n got %+v\nwant %+v", ss, want)
	}
	if seq, _ := s.LastVaultSeq(ctx); seq != 4 {
		t.Fatalf("last vault seq = %d", seq)
	}
	if cp, _ := s.Checkpoint(ctx, "claudecode", "/a.jsonl"); cp != "1:900" {
		t.Fatalf("checkpoint = %q", cp)
	}
}

func TestApplyingTheSameBatchTwiceChangesNothing(t *testing.T) {
	s := open(t)
	if _, err := s.Apply(ctx, sampleBatch()); err != nil {
		t.Fatal(err)
	}
	before, _ := s.GetSession(ctx, "claudecode:s1")
	ovBefore, _ := s.Overview(ctx, Range{})
	res, err := s.Apply(ctx, sampleBatch())
	if err != nil {
		t.Fatal(err)
	}
	after, _ := s.GetSession(ctx, "claudecode:s1")
	ovAfter, _ := s.Overview(ctx, Range{})
	if before != after || ovBefore != ovAfter || res.NewMessages != 0 {
		t.Fatalf("second apply changed state:\n%+v\n%+v\n%+v\n%+v", before, after, ovBefore, ovAfter)
	}
}

func TestRollupsMatchSessionCounters(t *testing.T) {
	s := open(t)
	s.Apply(ctx, sampleBatch())
	ov, err := s.Overview(ctx, Range{})
	if err != nil {
		t.Fatal(err)
	}
	want := Totals{Sessions: 1, Messages: 3, UserTurns: 1, ToolCalls: 1, Errors: 1, TokensIn: 100, TokensOut: 50, CacheRead: 1000, CacheWrite: 10, CostMicros: 200}
	if ov != want {
		t.Fatalf("overview:\n got %+v\nwant %+v", ov, want)
	}
	if ov, _ := s.Overview(ctx, Range{From: t0 + 10*hourMillis}); ov.Messages != 0 {
		t.Fatalf("range filter ignored: %+v", ov)
	}
	bd, err := s.Breakdown(ctx, Range{}, "model", 10)
	if err != nil || len(bd) == 0 || bd[0].Key != "claude-opus-5" || bd[0].TokensOut != 50 {
		t.Fatalf("breakdown: %+v %v", bd, err)
	}
	ts, err := s.Timeseries(ctx, Range{}, "day", "source", time.UTC)
	if err != nil || len(ts) != 1 || ts[0].Group != "claudecode" || ts[0].Messages != 3 {
		t.Fatalf("timeseries: %+v %v", ts, err)
	}
}

func TestTimelineReturnsMessagesWithPartsInOrder(t *testing.T) {
	s := open(t)
	s.Apply(ctx, sampleBatch())
	msgs, err := s.ListMessages(ctx, "claudecode:s1", 0, 10)
	if err != nil {
		t.Fatal(err)
	}
	if len(msgs) != 3 || msgs[0].Role != "user" || len(msgs[1].Parts) != 2 || msgs[1].Parts[1].ToolName != "Bash" || !msgs[2].Parts[0].IsError {
		t.Fatalf("timeline: %+v", msgs)
	}
	page, _ := s.ListMessages(ctx, "claudecode:s1", msgs[0].Seq, 1)
	if len(page) != 1 || page[0].ID != msgs[1].ID {
		t.Fatalf("pagination: %+v", page)
	}
}

func TestSearchFindsTextAndHonoursFilters(t *testing.T) {
	s := open(t)
	s.Apply(ctx, sampleBatch())
	hits, err := s.Search(ctx, "checksum", SearchFilter{})
	if err != nil {
		t.Fatal(err)
	}
	if len(hits) != 1 || hits[0].SessionID != "claudecode:s1" || !strings.Contains(hits[0].Snippet, "\x01checksums\x02") {
		t.Fatalf("hits: %+v", hits)
	}
	if hits, _ := s.Search(ctx, "checksum", SearchFilter{Source: "codex"}); len(hits) != 0 {
		t.Fatalf("source filter ignored: %+v", hits)
	}
	for _, q := range []string{`"`, `a AND (`, `*`, `NEAR(`, `col:x`} { // hostile syntax must not error
		if _, err := s.Search(ctx, q, SearchFilter{}); err != nil {
			t.Fatalf("query %q: %v", q, err)
		}
	}
}

func TestReplaceOverwritesPartAndSearchFollows(t *testing.T) {
	s := open(t)
	add := func(text string) {
		_, err := s.Apply(ctx, Batch{Items: []Item{{VaultSeq: 1, Muts: []model.Mutation{model.MessageAdd{Source: "cursor", SessionNativeID: "c1",
			NativeID: "b1", Role: model.RoleAssistant, At: t0, Replace: true, Parts: []model.Part{{Key: "0", Kind: model.KindText, Text: text}}}}}}})
		if err != nil {
			t.Fatal(err)
		}
	}
	add("streaming partial")
	add("streaming complete answer")
	msgs, _ := s.ListMessages(ctx, "cursor:c1", 0, 10)
	if len(msgs) != 1 || len(msgs[0].Parts) != 1 || msgs[0].Parts[0].Text != "streaming complete answer" {
		t.Fatalf("parts: %+v", msgs)
	}
	if h, _ := s.Search(ctx, "partial", SearchFilter{}); len(h) != 0 {
		t.Fatalf("stale text still searchable: %+v", h)
	}
	if h, _ := s.Search(ctx, "complete", SearchFilter{}); len(h) != 1 {
		t.Fatalf("new text not searchable: %+v", h)
	}
}

func TestListSessionsKeysetPaginationAndFilters(t *testing.T) {
	s := open(t)
	var items []Item
	for i := 0; i < 25; i++ {
		src := "claudecode"
		if i%5 == 0 {
			src = "codex"
		}
		items = append(items, Item{VaultSeq: uint64(i + 1), Muts: []model.Mutation{
			model.SessionUpsert{Source: src, NativeID: fmt.Sprintf("s%02d", i), TitleHint: fmt.Sprintf("task %d", i), At: t0 + int64(i)*1000}}})
	}
	items = append(items, Item{VaultSeq: 99, Muts: []model.Mutation{
		model.SessionUpsert{Source: "claudecode", NativeID: "s01/agent-x", ParentNativeID: "s01", Relation: model.RelationSubagent, At: t0}}})
	if _, err := s.Apply(ctx, Batch{Items: items}); err != nil {
		t.Fatal(err)
	}
	seen := map[string]bool{}
	f := SessionFilter{Limit: 10}
	for page := 0; page < 5; page++ {
		got, err := s.ListSessions(ctx, f)
		if err != nil {
			t.Fatal(err)
		}
		if len(got) == 0 {
			break
		}
		for _, ss := range got {
			if seen[ss.ID] {
				t.Fatalf("session %s returned twice", ss.ID)
			}
			seen[ss.ID] = true
		}
		last := got[len(got)-1]
		f.BeforeLastAt, f.BeforeID = last.LastAt, last.ID
	}
	if len(seen) != 25 {
		t.Fatalf("paged through %d sessions, want 25 (subagents hidden by default)", len(seen))
	}
	if got, _ := s.ListSessions(ctx, SessionFilter{Source: "codex"}); len(got) != 5 {
		t.Fatalf("source filter: %d", len(got))
	}
	if got, _ := s.ListSessions(ctx, SessionFilter{Title: "task 2"}); len(got) != 6 { // task 2, 20..24
		t.Fatalf("title filter: %d", len(got))
	}
	kids, _ := s.Children(ctx, "claudecode:s01")
	if len(kids) != 1 || kids[0].Relation != "subagent" {
		t.Fatalf("children: %+v", kids)
	}
	if err := s.SetArchived(ctx, "claudecode:s02", true); err != nil {
		t.Fatal(err)
	}
	if got, _ := s.ListSessions(ctx, SessionFilter{Limit: 500}); len(got) != 24 {
		t.Fatalf("archived session still listed: %d", len(got))
	}
}

func TestLongTextIsClippedButSizeIsKept(t *testing.T) {
	s := open(t)
	long := strings.Repeat("é", 40_000) // 80 KB of two-byte runes
	s.Apply(ctx, Batch{Items: []Item{{VaultSeq: 7, Muts: []model.Mutation{model.MessageAdd{Source: "x", SessionNativeID: "s", NativeID: "m",
		Role: model.RoleTool, At: t0, Parts: []model.Part{{Key: "0", Kind: model.KindToolResult, Text: long}}}}}}})
	msgs, _ := s.ListMessages(ctx, "x:s", 0, 1)
	p := msgs[0].Parts[0]
	if !p.Clipped || p.Bytes != int64(len(long)) || len(p.Text) > maxTextBytes || !strings.HasSuffix(p.Text, "é") {
		t.Fatalf("clip: clipped=%v bytes=%d len=%d", p.Clipped, p.Bytes, len(p.Text))
	}
	if seq, err := s.PartVaultSeq(ctx, p.ID); err != nil || seq != 7 {
		t.Fatalf("part vault seq: %d %v", seq, err)
	}
}

func TestToolsReportsCallsAndFailures(t *testing.T) {
	s := open(t)
	s.Apply(ctx, sampleBatch())
	tools, err := s.Tools(ctx, Range{}, 10)
	if err != nil || len(tools) != 1 || tools[0] != (ToolStat{Name: "Bash", Calls: 1, Errors: 1}) {
		t.Fatalf("tools: %+v %v", tools, err)
	}
}

func TestSnapshotIsAHealthyCopy(t *testing.T) {
	s := open(t)
	s.Apply(ctx, sampleBatch())
	dst := filepath.Join(t.TempDir(), "snap.db")
	if err := s.Snapshot(ctx, dst); err != nil {
		t.Fatal(err)
	}
	c, err := Open(dst, nil)
	if err != nil {
		t.Fatal(err)
	}
	defer c.Close()
	if ok, _ := c.IntegrityCheck(ctx); ok != "ok" {
		t.Fatalf("integrity: %s", ok)
	}
	if _, err := c.GetSession(ctx, "claudecode:s1"); err != nil {
		t.Fatalf("snapshot missing session: %v", err)
	}
}

func TestReplaceUpdatesToolInputAndErrorFlagWhenTextIsUnchanged(t *testing.T) {
	s := open(t)
	add := func(input string, isErr bool, text string) {
		t.Helper()
		_, err := s.Apply(ctx, Batch{Items: []Item{{VaultSeq: 1, Muts: []model.Mutation{model.MessageAdd{Source: "cursor", SessionNativeID: "c1",
			NativeID: "b1", Role: model.RoleAssistant, At: t0, Replace: true, Parts: []model.Part{
				{Key: "tool", Kind: model.KindToolCall, ToolName: "run", ToolCallID: "t1", ToolInput: input},
				{Key: "tool:result", Kind: model.KindToolResult, ToolCallID: "t1", Text: text, IsError: isErr}}}}}}})
		if err != nil {
			t.Fatal(err)
		}
	}
	add(`{"cmd":"l`, false, "")                    // arguments still streaming, no result yet
	add(`{"cmd":"ls"}`, true, "")                  // arguments complete, call failed, still no text
	add(`{"cmd":"ls"}`, true, "no such directory") // result text arrives
	msgs, _ := s.ListMessages(ctx, "cursor:c1", 0, 10)
	if len(msgs) != 1 || len(msgs[0].Parts) != 2 {
		t.Fatalf("parts: %+v", msgs)
	}
	call, res := msgs[0].Parts[0], msgs[0].Parts[1]
	if call.ToolInput != `{"cmd":"ls"}` || !res.IsError || res.Text != "no such directory" {
		t.Fatalf("call=%+v result=%+v", call, res)
	}
	if h, _ := s.Search(ctx, "directory", SearchFilter{}); len(h) != 1 {
		t.Fatalf("text that arrived late is not searchable: %+v", h)
	}
	if check, _ := s.IntegrityCheck(ctx); check != "ok" {
		t.Fatalf("integrity: %s", check)
	}
}

func TestSearchRanksWithinRecentWindowOfMatchesThatPassTheFilters(t *testing.T) {
	s := open(t)
	old := searchWindow
	searchWindow = 3
	t.Cleanup(func() { searchWindow = old })
	var items []Item
	for i := 0; i < 10; i++ {
		native, cwd := "new", "/work/new"
		if i < 4 {
			native, cwd = "old", "/work/old"
		}
		items = append(items, Item{VaultSeq: uint64(i + 1), Muts: []model.Mutation{
			model.SessionUpsert{Source: "claudecode", NativeID: native, Cwd: cwd, At: t0},
			model.MessageAdd{Source: "claudecode", SessionNativeID: native, NativeID: "m" + string(rune('a'+i)), Role: model.RoleUser, At: t0 + int64(i),
				Parts: []model.Part{{Key: "0", Kind: model.KindText, Text: "lantern record"}}},
		}})
	}
	if _, err := s.Apply(ctx, Batch{LastSeq: 10, Items: items}); err != nil {
		t.Fatal(err)
	}
	hits, err := s.Search(ctx, "lantern", SearchFilter{})
	if err != nil {
		t.Fatal(err)
	}
	if len(hits) != 3 {
		t.Fatalf("got %d hits, want the 3 most recent matches", len(hits))
	}
	for _, h := range hits {
		if h.TS < t0+7 {
			t.Fatalf("hit at %d is older than the recent window", h.TS-t0)
		}
	}
	// A filter that only old records satisfy must still find them.
	hits, err = s.Search(ctx, "lantern", SearchFilter{Project: "/work/old"})
	if err != nil {
		t.Fatal(err)
	}
	if len(hits) != 3 {
		t.Fatalf("filtered search found %d, want the 3 most recent old records", len(hits))
	}
	for _, h := range hits {
		if h.Cwd != "/work/old" || h.TS < t0+1 {
			t.Fatalf("unexpected hit %+v", h)
		}
	}
}
