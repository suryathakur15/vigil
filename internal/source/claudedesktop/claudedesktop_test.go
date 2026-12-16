package claudedesktop

import (
	"context"
	"encoding/json"
	"os"
	"path/filepath"
	"reflect"
	"strings"
	"testing"
	"time"

	"vigil/internal/model"
	"vigil/internal/source"
	"vigil/internal/vault"
)

var ctx = context.Background()

// memCheckpoints stores the cursor of every emitted record, as the ingest pipeline does once a record is durable.
type memCheckpoints map[string]string

func (m memCheckpoints) Get(_ context.Context, locator string) (string, error) {
	return m[locator], nil
}

// scan runs one scan and returns the emitted records, saving their checkpoints.
func scan(t *testing.T, s *Source, cp memCheckpoints) ([]vault.Record, error) {
	t.Helper()
	var out []vault.Record
	err := s.Scan(ctx, cp, func(r vault.Record) error {
		out = append(out, r)
		cp[r.Locator] = r.Cursor
		return nil
	})
	return out, err
}

// write puts a synthetic session file under root, padded with tool configuration like the real files.
func write(t *testing.T, root, name string, fields map[string]any) string {
	t.Helper()
	path := filepath.Join(root, "acct", "org", name)
	if err := os.MkdirAll(filepath.Dir(path), 0o700); err != nil {
		t.Fatal(err)
	}
	doc := map[string]any{"remoteMcpServersConfig": []any{map[string]any{"name": "synthetic", "tools": strings.Repeat("x", 4096)}}}
	for k, v := range fields {
		doc[k] = v
	}
	b, err := json.Marshal(doc)
	if err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(path, b, 0o600); err != nil {
		t.Fatal(err)
	}
	return path
}

func session(cli, title, titleSource string, archived bool) map[string]any {
	return map[string]any{"recordKind": "ccd", "sessionId": "local_" + cli, "cliSessionId": cli, "cwd": "/work/demo",
		"createdAt": 1796119200000, "lastActivityAt": 1796119300000, "model": "claude-test", "title": title,
		"titleSource": titleSource, "isArchived": archived, "completedTurns": 3}
}

func TestInfoRootAndPacing(t *testing.T) {
	s := New("/somewhere")
	if got := s.Info(); got.ID != "claudedesktop" || got.Name != "Claude Desktop" || got.Provider != "Anthropic" || !got.Verified {
		t.Fatalf("info = %+v", got)
	}
	if s.Root() != "/somewhere" {
		t.Fatalf("root = %q", s.Root())
	}
	var paced source.Paced = s
	if paced.Interval() != 30*time.Second {
		t.Fatalf("interval = %v", paced.Interval())
	}
}

func TestScanKeepsOnlyTheNeededFieldsAndSkipsTombstones(t *testing.T) {
	root := t.TempDir()
	write(t, root, "local_a.json", session("cli-a", "Fix login", "auto", false))
	write(t, root, "deleted_b", map[string]any{"cliSessionId": "cli-b"})
	write(t, root, "account-plugins-sent.json", map[string]any{"cliSessionId": "cli-c"})

	recs, err := scan(t, New(root), memCheckpoints{})
	if err != nil {
		t.Fatal(err)
	}
	if len(recs) != 1 || recs[0].Source != "claudedesktop" || !strings.HasSuffix(recs[0].Locator, "local_a.json") {
		t.Fatalf("records = %+v", recs)
	}
	raw := string(recs[0].Raw)
	if len(raw) > 512 || strings.Contains(raw, "remoteMcpServersConfig") || strings.Contains(raw, "lastActivityAt") {
		t.Fatalf("raw record holds more than the kept fields: %s", raw)
	}
}

func TestUnchangedFileIsNotEmittedAgain(t *testing.T) {
	root := t.TempDir()
	path := write(t, root, "local_a.json", session("cli-a", "Fix login", "auto", false))
	s, cp := New(root), memCheckpoints{}
	if recs, err := scan(t, s, cp); err != nil || len(recs) != 1 {
		t.Fatalf("first scan: %d records, err %v", len(recs), err)
	}
	if recs, err := scan(t, s, cp); err != nil || len(recs) != 0 {
		t.Fatalf("second scan: %d records, err %v", len(recs), err)
	}

	// Focusing a session rewrites the file but changes no kept field: nothing new is stored, even after a restart.
	doc := session("cli-a", "Fix login", "auto", false)
	doc["lastActivityAt"] = 1796119999000
	write(t, root, "local_a.json", doc)
	if err := os.Chtimes(path, time.Now(), time.Now().Add(time.Minute)); err != nil {
		t.Fatal(err)
	}
	if recs, err := scan(t, New(root), cp); err != nil || len(recs) != 0 {
		t.Fatalf("after focus and restart: %d records, err %v", len(recs), err)
	}

	// Renaming does change a kept field.
	write(t, root, "local_a.json", session("cli-a", "Fix login flow", "user", false))
	if err := os.Chtimes(path, time.Now(), time.Now().Add(2*time.Minute)); err != nil {
		t.Fatal(err)
	}
	if recs, err := scan(t, s, cp); err != nil || len(recs) != 1 {
		t.Fatalf("after rename: %d records, err %v", len(recs), err)
	}
}

func TestMalformedFileIsReportedWithoutStoppingTheScan(t *testing.T) {
	root := t.TempDir()
	bad := filepath.Join(root, "acct", "org", "local_bad.json")
	write(t, root, "local_good.json", session("cli-good", "Good", "auto", false))
	if err := os.WriteFile(bad, []byte(`{"cliSessionId": "cli-bad", "title": "cut o`), 0o600); err != nil {
		t.Fatal(err)
	}
	s, cp := New(root), memCheckpoints{}
	recs, err := scan(t, s, cp)
	if err == nil || !strings.Contains(err.Error(), "local_bad.json") {
		t.Fatalf("err = %v, want a parse error naming the file", err)
	}
	if len(recs) != 1 || !strings.HasSuffix(recs[0].Locator, "local_good.json") {
		t.Fatalf("records = %+v, want the good file", recs)
	}

	// Once the app finishes writing the file, the next scan picks it up.
	write(t, root, "local_bad.json", session("cli-bad", "Fixed", "auto", false))
	recs, err = scan(t, s, cp)
	if err != nil || len(recs) != 1 || !strings.HasSuffix(recs[0].Locator, "local_bad.json") {
		t.Fatalf("after repair: %+v, err %v", recs, err)
	}
}

func TestNormalizeTagsTheClaudeCodeSession(t *testing.T) {
	s := New("/root")
	norm := func(fields map[string]any) []model.Mutation {
		t.Helper()
		raw, err := json.Marshal(fields)
		if err != nil {
			t.Fatal(err)
		}
		muts, err := s.Normalize(vault.Record{Source: "claudedesktop", Raw: raw})
		if err != nil {
			t.Fatal(err)
		}
		return muts
	}
	for name, tc := range map[string]struct {
		fields map[string]any
		want   []model.Mutation
	}{
		"automatic title": {session("cli-1", "Fix login", "auto", false), []model.Mutation{
			model.ClientUpdate{Source: "claudecode", NativeID: "cli-1", Client: "Claude Desktop", Title: "Fix login"}}},
		"title the user typed": {session("cli-2", "My rename", "user", false), []model.Mutation{
			model.ClientUpdate{Source: "claudecode", NativeID: "cli-2", Client: "Claude Desktop", Title: "My rename", TitleIsUser: true}}},
		"archived in the app": {session("cli-3", "", "auto", true), []model.Mutation{
			model.ClientUpdate{Source: "claudecode", NativeID: "cli-3", Client: "Claude Desktop", Archived: true}}},
		"no Claude Code session yet": {map[string]any{"sessionId": "local_x", "title": "Draft"}, nil},
		"unexpected session id":      {session("../escape", "x", "auto", false), nil},
	} {
		if got := norm(tc.fields); !reflect.DeepEqual(got, tc.want) {
			t.Errorf("%s: got %+v, want %+v", name, got, tc.want)
		}
	}
	if _, err := s.Normalize(vault.Record{Raw: []byte(`{"cliSessionId":`)}); err == nil {
		t.Fatal("malformed record: want an error")
	}
}
