package store

import (
	"database/sql"
	"path/filepath"
	"testing"

	"vigil/internal/model"
)

// schemaV1 is the index schema as first released, kept here so the upgrade path stays tested.
const schemaV1 = `
CREATE TABLE sessions (
  id TEXT PRIMARY KEY, source TEXT NOT NULL, native_id TEXT NOT NULL,
  title TEXT NOT NULL DEFAULT '', title_hint TEXT NOT NULL DEFAULT '',
  cwd TEXT NOT NULL DEFAULT '', git_branch TEXT NOT NULL DEFAULT '', model TEXT NOT NULL DEFAULT '',
  parent_id TEXT NOT NULL DEFAULT '', relation TEXT NOT NULL DEFAULT '',
  started_at INTEGER NOT NULL DEFAULT 0, last_at INTEGER NOT NULL DEFAULT 0,
  message_count INTEGER NOT NULL DEFAULT 0, user_turns INTEGER NOT NULL DEFAULT 0,
  tool_calls INTEGER NOT NULL DEFAULT 0, errors INTEGER NOT NULL DEFAULT 0,
  tokens_in INTEGER NOT NULL DEFAULT 0, tokens_out INTEGER NOT NULL DEFAULT 0,
  cache_read INTEGER NOT NULL DEFAULT 0, cache_write INTEGER NOT NULL DEFAULT 0,
  cost_micros INTEGER NOT NULL DEFAULT 0, archived INTEGER NOT NULL DEFAULT 0);
CREATE TABLE messages (
  seq INTEGER PRIMARY KEY AUTOINCREMENT, id TEXT NOT NULL UNIQUE, session_id TEXT NOT NULL,
  role TEXT NOT NULL, model TEXT NOT NULL DEFAULT '', ts INTEGER NOT NULL DEFAULT 0, vault_seq INTEGER NOT NULL DEFAULT 0);
CREATE INDEX messages_session ON messages(session_id, seq);
CREATE TABLE parts (
  id INTEGER PRIMARY KEY AUTOINCREMENT, key TEXT NOT NULL UNIQUE, message_seq INTEGER NOT NULL, session_id TEXT NOT NULL,
  kind TEXT NOT NULL, text TEXT NOT NULL DEFAULT '', tool_name TEXT NOT NULL DEFAULT '',
  tool_call_id TEXT NOT NULL DEFAULT '', tool_input TEXT NOT NULL DEFAULT '',
  is_error INTEGER NOT NULL DEFAULT 0, bytes INTEGER NOT NULL DEFAULT 0, ts INTEGER NOT NULL DEFAULT 0);
CREATE VIRTUAL TABLE parts_fts USING fts5(text, content='parts', content_rowid='id', tokenize='unicode61');
CREATE TABLE usage_events (
  id TEXT PRIMARY KEY, session_id TEXT NOT NULL, model TEXT NOT NULL DEFAULT '', ts INTEGER NOT NULL DEFAULT 0,
  tokens_in INTEGER NOT NULL, tokens_out INTEGER NOT NULL, cache_read INTEGER NOT NULL, cache_write INTEGER NOT NULL,
  cost_micros INTEGER NOT NULL);
CREATE INDEX usage_session ON usage_events(session_id);
CREATE TABLE rollup_hourly (
  hour INTEGER NOT NULL, source TEXT NOT NULL, model TEXT NOT NULL, project TEXT NOT NULL,
  messages INTEGER NOT NULL DEFAULT 0, user_turns INTEGER NOT NULL DEFAULT 0,
  tool_calls INTEGER NOT NULL DEFAULT 0, errors INTEGER NOT NULL DEFAULT 0,
  tokens_in INTEGER NOT NULL DEFAULT 0, tokens_out INTEGER NOT NULL DEFAULT 0,
  cache_read INTEGER NOT NULL DEFAULT 0, cache_write INTEGER NOT NULL DEFAULT 0,
  cost_micros INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (hour, source, model, project)) WITHOUT ROWID;
CREATE TABLE checkpoints (source TEXT NOT NULL, locator TEXT NOT NULL, state TEXT NOT NULL, PRIMARY KEY (source, locator)) WITHOUT ROWID;
CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT NOT NULL) WITHOUT ROWID;
INSERT INTO meta VALUES('schema_version','1');

INSERT INTO sessions(id,source,native_id,cwd) VALUES('claudecode:a','claudecode','a','/work/a'),('codex:b','codex','b','/work/b');
INSERT INTO messages(id,session_id,role,ts) VALUES('claudecode:a/m1','claudecode:a','assistant',10),('codex:b/m1','codex:b','user',10),
  ('codex:b/m2','codex:b','assistant',20);
INSERT INTO parts(key,message_seq,session_id,kind,text,ts) VALUES('k1',1,'claudecode:a','text','lantern in project a',10),
  ('k2',2,'codex:b','text','lantern in project b',10),('k3',3,'codex:b','text','quartz reply',20);
INSERT INTO parts_fts(rowid,text) SELECT id,text FROM parts;
INSERT INTO usage_events VALUES('claudecode:a/msg/m1','claudecode:a','claude-opus-5',10,100,50,0,0,7),
  ('codex:b/tok1','codex:b','gpt-5.5',25,300,20,0,0,9);
`

func TestIndexFromVersion1IsUpgradedInPlace(t *testing.T) {
	path := filepath.Join(t.TempDir(), "vigil.db")
	raw, err := sql.Open("sqlite", "file:"+path)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := raw.Exec(schemaV1); err != nil {
		t.Fatalf("build v1 index: %v", err)
	}
	raw.Close()

	s, err := Open(path, nil)
	if err != nil {
		t.Fatalf("open v1 index: %v", err)
	}
	defer s.Close()
	if v, _ := s.Meta(ctx, "schema_version"); v != "5" {
		t.Fatalf("schema_version = %q, want 5", v)
	}
	if hits, err := s.Search(ctx, "lantern", SearchFilter{Kind: model.KindText}); err != nil || len(hits) != 2 {
		t.Fatalf("search by kind on upgraded rows: %d hits, err %v", len(hits), err)
	}
	if hits, err := s.Search(ctx, "lantern", SearchFilter{Kind: model.KindThinking}); err != nil || len(hits) != 0 {
		t.Fatalf("search by another kind: %d hits, err %v", len(hits), err)
	}
	// Old text is still searchable, and the project filter works on upgraded rows.
	hits, err := s.Search(ctx, "lantern", SearchFilter{})
	if err != nil || len(hits) != 2 {
		t.Fatalf("search all: %d hits, err %v", len(hits), err)
	}
	hits, err = s.Search(ctx, "lantern", SearchFilter{Project: "/work/b"})
	if err != nil || len(hits) != 1 || hits[0].SessionID != "codex:b" {
		t.Fatalf("search project b: %+v, err %v", hits, err)
	}
	// Usage is attached to messages: by id for Claude Code, to the latest earlier assistant message for Codex.
	a, err := s.ListMessages(ctx, "claudecode:a", 0, 10)
	if err != nil || len(a) != 1 || a[0].Usage == nil || a[0].Usage.In != 100 {
		t.Fatalf("claude usage: %+v, err %v", a, err)
	}
	b, err := s.ListMessages(ctx, "codex:b", 0, 10)
	if err != nil || len(b) != 2 || b[0].Usage != nil || b[1].Usage == nil || b[1].Usage.In != 300 {
		t.Fatalf("codex usage: %+v, err %v", b, err)
	}
	// New records can be added to the upgraded index.
	if _, err := s.Apply(ctx, Batch{LastSeq: 9, Items: []Item{{VaultSeq: 9, Muts: []model.Mutation{
		model.MessageAdd{Source: "codex", SessionNativeID: "b", NativeID: "m3", Role: model.RoleUser, At: 30,
			Parts: []model.Part{{Key: "0", Kind: model.KindText, Text: "another lantern"}}}}}}}); err != nil {
		t.Fatal(err)
	}
	if hits, _ := s.Search(ctx, "lantern", SearchFilter{Source: "codex"}); len(hits) != 2 {
		t.Fatalf("after apply: %d codex hits, want 2", len(hits))
	}
}

func TestSearchFiltersBySessionScopeAndNeverMatchesScopeTokens(t *testing.T) {
	s := open(t)
	var items []Item
	for i, sess := range []struct{ source, native, cwd string }{{"claudecode", "one", "/work/one"}, {"claudecode", "two", "/work/two"}, {"codex", "three", "/work/one"}} {
		items = append(items, Item{VaultSeq: uint64(i + 1), Muts: []model.Mutation{
			model.SessionUpsert{Source: sess.source, NativeID: sess.native, Cwd: sess.cwd, At: t0},
			model.MessageAdd{Source: sess.source, SessionNativeID: sess.native, NativeID: "m", Role: model.RoleUser, At: t0,
				Parts: []model.Part{{Key: "0", Kind: model.KindText, Text: "meadow s1 s2 s3"}}},
		}})
	}
	if _, err := s.Apply(ctx, Batch{LastSeq: 3, Items: items}); err != nil {
		t.Fatal(err)
	}
	count := func(q string, f SearchFilter) int {
		t.Helper()
		hits, err := s.Search(ctx, q, f)
		if err != nil {
			t.Fatal(err)
		}
		return len(hits)
	}
	for name, tc := range map[string]struct {
		q    string
		f    SearchFilter
		want int
	}{
		"no filter":                {"meadow", SearchFilter{}, 3},
		"project":                  {"meadow", SearchFilter{Project: "/work/one"}, 2},
		"source":                   {"meadow", SearchFilter{Source: "codex"}, 1},
		"source and project":       {"meadow", SearchFilter{Source: "claudecode", Project: "/work/one"}, 1},
		"project with no sessions": {"meadow", SearchFilter{Project: "/nowhere"}, 0},
		"project and kind":         {"meadow", SearchFilter{Project: "/work/two", Kind: model.KindText}, 1},
		"project and wrong kind":   {"meadow", SearchFilter{Project: "/work/two", Kind: model.KindThinking}, 0},
		"text that looks like a scope token matches text only": {"s2", SearchFilter{Project: "/work/two"}, 1},
	} {
		if got := count(tc.q, tc.f); got != tc.want {
			t.Errorf("%s: %d hits, want %d", name, got, tc.want)
		}
	}
}

func TestUsageReportedOnItsOwnIsShownOnTheLatestAssistantMessage(t *testing.T) {
	s := open(t)
	if _, err := s.Apply(ctx, Batch{LastSeq: 1, Items: []Item{{VaultSeq: 1, Muts: []model.Mutation{
		model.MessageAdd{Source: "codex", SessionNativeID: "c", NativeID: "u", Role: model.RoleUser, At: t0, Parts: []model.Part{{Key: "0", Kind: model.KindText, Text: "hi"}}},
		model.MessageAdd{Source: "codex", SessionNativeID: "c", NativeID: "a", Role: model.RoleAssistant, At: t0 + 1, Parts: []model.Part{{Key: "0", Kind: model.KindText, Text: "hello"}}},
		model.UsageAdd{Source: "codex", SessionNativeID: "c", NativeID: "t1", Model: "m", At: t0 + 2, Usage: model.Usage{In: 10, Out: 5}},
		model.UsageAdd{Source: "codex", SessionNativeID: "c", NativeID: "t2", Model: "m", At: t0 + 3, Usage: model.Usage{In: 1, Out: 1}},
	}}}}); err != nil {
		t.Fatal(err)
	}
	msgs, err := s.ListMessages(ctx, "codex:c", 0, 10)
	if err != nil {
		t.Fatal(err)
	}
	if len(msgs) != 2 || msgs[0].Usage != nil {
		t.Fatalf("messages = %+v", msgs)
	}
	if u := msgs[1].Usage; u == nil || u.In != 11 || u.Out != 6 || u.CostMicros != 11+2*6 {
		t.Fatalf("assistant usage = %+v, want the two reports summed", msgs[1].Usage)
	}
}

func TestSubagentKeepsTheToolCallThatStartedIt(t *testing.T) {
	s := open(t)
	if _, err := s.Apply(ctx, Batch{LastSeq: 1, Items: []Item{{VaultSeq: 1, Muts: []model.Mutation{
		model.SessionUpsert{Source: "claudecode", NativeID: "p", At: t0},
		model.SessionUpsert{Source: "claudecode", NativeID: "p/agent-x", ParentNativeID: "p", Relation: model.RelationSubagent, SpawnCallID: "toolu_9"},
		model.SessionUpsert{Source: "claudecode", NativeID: "p/agent-x", ParentNativeID: "p", Relation: model.RelationSubagent, At: t0 + 5}, // the child's own lines know nothing of the call
	}}}}); err != nil {
		t.Fatal(err)
	}
	kids, err := s.Children(ctx, "claudecode:p")
	if err != nil || len(kids) != 1 || kids[0].SpawnCallID != "toolu_9" || kids[0].StartedAt != t0+5 {
		t.Fatalf("children = %+v, err %v", kids, err)
	}
}

func TestIndexFromVersion2GainsKindFilter(t *testing.T) {
	path := filepath.Join(t.TempDir(), "vigil.db")
	s, err := Open(path, nil)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := s.Apply(ctx, sampleBatch()); err != nil {
		t.Fatal(err)
	}
	// Put the index back into the version 2 shape: scope holds the session token only.
	for _, q := range []string{
		`UPDATE parts SET scope = substr(scope, 1, instr(scope, ' ') - 1)`,
		`INSERT INTO parts_fts(parts_fts) VALUES('rebuild')`,
		`UPDATE meta SET value = '2' WHERE key = 'schema_version'`,
	} {
		if _, err := s.w.Exec(q); err != nil {
			t.Fatalf("%s: %v", q, err)
		}
	}
	s.Close()

	s, err = Open(path, nil)
	if err != nil {
		t.Fatalf("open v2 index: %v", err)
	}
	defer s.Close()
	if v, _ := s.Meta(ctx, "schema_version"); v != "5" {
		t.Fatalf("schema_version = %q, want 5", v)
	}
	for kind, want := range map[string]int{model.KindText: 1, model.KindThinking: 0, model.KindToolResult: 0, "nonsense!": 0} {
		hits, err := s.Search(ctx, "vault", SearchFilter{Kind: kind})
		if err != nil || len(hits) != want {
			t.Errorf("kind %q: %d hits, err %v; want %d", kind, len(hits), err, want)
		}
	}
	// Tool counters are rebuilt from the parts by the upgrade, not doubled.
	tools, err := s.Tools(ctx, Range{}, 10)
	if err != nil || len(tools) != 1 || tools[0].Name != "Bash" || tools[0].Calls != 1 || tools[0].Errors != 1 {
		t.Fatalf("tools after upgrade = %+v, err %v", tools, err)
	}
	if hits, _ := s.Search(ctx, "FAIL", SearchFilter{Kind: model.KindToolResult}); len(hits) != 1 {
		t.Errorf("tool result search: %d hits, want 1", len(hits))
	}
}
