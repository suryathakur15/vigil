package exports

import (
	"archive/zip"
	"context"
	"os"
	"path/filepath"
	"testing"

	"vigil/internal/model"
	"vigil/internal/source"
	"vigil/internal/vault"
)

// Synthetic exports in the published shapes.
const chatgptExport = `[
 {"id":"conv-1","title":"Trip planning","create_time":1796000000.5,"current_node":"n4","mapping":{
   "root":{"parent":null,"message":null},
   "n0":{"parent":"root","message":{"id":"m0","author":{"role":"system"},"content":{"content_type":"text","parts":[""]},"metadata":{"is_visually_hidden_from_conversation":true}}},
   "n1":{"parent":"n0","message":{"id":"m1","author":{"role":"user"},"create_time":1796000001,"content":{"content_type":"text","parts":["plan three days in Lisbon"]},"metadata":{}}},
   "n2":{"parent":"n1","message":{"id":"m2","author":{"role":"assistant"},"create_time":1796000002,"content":{"content_type":"thoughts","thoughts":[{"summary":"Plan","content":"group sights by district"}]},"metadata":{"model_slug":"gpt-6"}}},
   "nX":{"parent":"n1","message":{"id":"mX","author":{"role":"assistant"},"create_time":1796000002,"content":{"content_type":"text","parts":["an abandoned regenerated answer"]},"metadata":{"model_slug":"gpt-6"}}},
   "n3":{"parent":"n2","message":{"id":"m3","author":{"role":"tool","name":"web.search"},"create_time":1796000003,"content":{"content_type":"text","parts":["tram 28 timetable"]},"metadata":{}}},
   "n4":{"parent":"n3","message":{"id":"m4","author":{"role":"assistant"},"create_time":1796000004,"content":{"content_type":"multimodal_text","parts":["Day 1: Alfama.",{"asset_pointer":"file-service://x"},"Day 2: Belem."]},"metadata":{"model_slug":"gpt-6"}}}
 }},
 {"title":"broken, has no id","mapping":{}},
 {"conversation_id":"conv-2","title":"Empty","create_time":1796100000,"current_node":"a","mapping":{"a":{"parent":null,"message":null}}}
]`

const claudeExport = `[
 {"uuid":"c-1","name":"Sourdough","created_at":"2026-11-01T08:00:00.000000Z","chat_messages":[
   {"uuid":"h1","sender":"human","text":"why is my starter flat","created_at":"2026-11-01T08:00:01.000000Z","content":[{"type":"text","text":"why is my starter flat"}]},
   {"uuid":"a1","sender":"assistant","text":"Feed it.","created_at":"2026-11-01T08:00:05.000000Z","content":[
      {"type":"thinking","thinking":"likely underfed"},
      {"type":"tool_use","id":"tu1","name":"web_search","input":{"query":"starter feeding ratio"}},
      {"type":"tool_result","name":"web_search","content":[{"type":"text","text":"1:5:5"}],"is_error":false},
      {"type":"text","text":"Feed it at 1:5:5."}]},
   {"uuid":"h2","sender":"human","text":"thanks","created_at":"2026-11-01T08:01:00.000000Z","content":[]}
 ]}
]`

type memCP map[string]string

func (m memCP) Get(_ context.Context, locator string) (string, error) { return m[locator], nil }

func scan(t *testing.T, s *Source, cp memCP) []vault.Record {
	t.Helper()
	var out []vault.Record
	err := s.Scan(context.Background(), cp, func(r vault.Record) error {
		out = append(out, r)
		if r.Cursor != "" {
			cp[r.Locator] = r.Cursor
		}
		return nil
	})
	if err != nil {
		t.Fatalf("scan: %v", err)
	}
	return out
}

func normalizeAll(t *testing.T, s *Source, recs []vault.Record) (ups []model.SessionUpsert, msgs []model.MessageAdd) {
	t.Helper()
	for _, r := range recs {
		muts, err := s.Normalize(r)
		if err != nil {
			t.Fatalf("normalize %s: %v", r.Key, err)
		}
		for _, m := range muts {
			switch m := m.(type) {
			case model.SessionUpsert:
				ups = append(ups, m)
			case model.MessageAdd:
				msgs = append(msgs, m)
			}
		}
	}
	return
}

func TestChatGPTExportFollowsTheVisibleBranch(t *testing.T) {
	dir := t.TempDir()
	os.WriteFile(filepath.Join(dir, "conversations.json"), []byte(chatgptExport), 0o600)
	s := NewChatGPT(dir)
	cp := memCP{}
	recs := scan(t, s, cp)
	ups, msgs := normalizeAll(t, s, recs)

	want := []struct {
		id, role, kind, text, model, tool string
	}{
		{"m1", model.RoleUser, model.KindText, "plan three days in Lisbon", "", ""},
		{"m2", model.RoleAssistant, model.KindThinking, "group sights by district", "gpt-6", ""},
		{"m3", model.RoleTool, model.KindToolResult, "tram 28 timetable", "", "web.search"},
		{"m4", model.RoleAssistant, model.KindText, "Day 1: Alfama.\nDay 2: Belem.", "gpt-6", ""},
	}
	if len(msgs) != len(want) {
		t.Fatalf("got %d messages, want %d (hidden system message and the abandoned branch must be left out): %+v", len(msgs), len(want), msgs)
	}
	for i, w := range want {
		m := msgs[i]
		if m.NativeID != w.id || m.Role != w.role || m.Model != w.model || m.SessionNativeID != "conv-1" || len(m.Parts) != 1 ||
			m.Parts[0].Kind != w.kind || m.Parts[0].Text != w.text || m.Parts[0].ToolName != w.tool {
			t.Errorf("message %d: %+v", i, m)
		}
	}
	if msgs[0].At != 1796000001000 {
		t.Errorf("timestamp = %d", msgs[0].At)
	}
	if len(ups) == 0 || ups[0].Title != "Trip planning" || ups[0].At != 1796000000500 {
		t.Errorf("session: %+v", ups)
	}

	if again := scan(t, s, cp); len(again) != 0 {
		t.Fatalf("second scan emitted %d records", len(again))
	}
	if again := scan(t, NewChatGPT(dir), cp); len(again) != 0 { // after a restart the saved checkpoint must hold
		t.Fatalf("scan after restart emitted %d records", len(again))
	}
}

func TestClaudeExportInsideZip(t *testing.T) {
	dir := t.TempDir()
	zf, _ := os.Create(filepath.Join(dir, "data-2026-12-01.zip"))
	zw := zip.NewWriter(zf)
	w, _ := zw.Create("users.json")
	w.Write([]byte("[]"))
	w, _ = zw.Create("conversations.json")
	w.Write([]byte(claudeExport))
	zw.Close()
	zf.Close()

	s := NewClaudeAI(dir)
	recs := scan(t, s, memCP{})
	ups, msgs := normalizeAll(t, s, recs)
	if len(recs) != 3 || len(msgs) != 3 {
		t.Fatalf("records=%d messages=%d", len(recs), len(msgs))
	}
	if msgs[2].Role != model.RoleUser || msgs[2].Parts[0].Text != "thanks" {
		t.Errorf("a message with only flat text must fall back to it: %+v", msgs[2])
	}
	if msgs[0].Role != model.RoleUser || msgs[0].Parts[0].Text != "why is my starter flat" || msgs[0].At != source.Millis("2026-11-01T08:00:01Z") {
		t.Errorf("human message: %+v", msgs[0])
	}
	a := msgs[1]
	kinds := ""
	for _, p := range a.Parts {
		kinds += p.Kind + " "
	}
	if a.Role != model.RoleAssistant || kinds != "thinking tool_call tool_result text " || a.Parts[1].ToolName != "web_search" ||
		a.Parts[1].ToolInput != `{"query":"starter feeding ratio"}` || a.Parts[2].Text != "1:5:5" {
		t.Errorf("assistant message: %+v", a)
	}
	if ups[0].Title != "Sourdough" || ups[0].TitleHint != "why is my starter flat" {
		t.Errorf("session: %+v", ups[0])
	}
}

func TestBadFilesAreReportedAndEmptyInboxIsFine(t *testing.T) {
	if recs := scan(t, NewChatGPT(filepath.Join(t.TempDir(), "missing")), memCP{}); len(recs) != 0 {
		t.Fatal("missing inbox emitted records")
	}
	dir := t.TempDir()
	os.WriteFile(filepath.Join(dir, "notes.json"), []byte(`{"not":"an array"}`), 0o600)
	err := NewChatGPT(dir).Scan(context.Background(), memCP{}, func(vault.Record) error { return nil })
	if err == nil {
		t.Fatal("a file that is not an export must be reported")
	}
	if _, err := NewChatGPT(dir).Normalize(vault.Record{Raw: []byte("{bad")}); err == nil {
		t.Fatal("malformed record must be an error")
	}
}

func TestReplacedExportIsImportedAgain(t *testing.T) {
	dir := t.TempDir()
	path := filepath.Join(dir, "conversations.json")
	os.WriteFile(path, []byte(claudeExport), 0o600)
	s := NewClaudeAI(dir)
	cp := memCP{}
	first := scan(t, s, cp)
	os.WriteFile(path, []byte(claudeExport+" "), 0o600) // a newer export: size changes
	second := scan(t, s, cp)
	if len(first) != 3 || len(second) != 3 {
		t.Fatalf("first=%d second=%d", len(first), len(second))
	}
}
