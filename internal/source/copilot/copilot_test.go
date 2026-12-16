package copilot

import (
	"context"
	"os"
	"path/filepath"
	"reflect"
	"testing"

	"vigil/internal/model"
	"vigil/internal/source"
	"vigil/internal/vault"
)

var ctx = context.Background()

const sess = "aaaaaaaa-0000-0000-0000-000000000001"

// Synthetic events in the shapes Copilot CLI writes.
const (
	evStart       = `{"id":"e-start","parentId":null,"timestamp":"2026-12-03T08:00:00.050Z","type":"session.start","data":{"sessionId":"aaaaaaaa-0000-0000-0000-000000000001","version":1,"producer":"copilot-agent","startTime":"2026-12-03T08:00:00.000Z","selectedModel":"auto","context":{"cwd":"/work/shop"}}}`
	evStartModel  = `{"id":"e-start2","parentId":null,"timestamp":"2026-12-03T08:00:00.050Z","type":"session.start","data":{"selectedModel":"fake-model-1","context":{"cwd":"/work/shop","branch":"main"}}}`
	evUser        = `{"id":"e-user","parentId":"e-start","timestamp":"2026-12-03T08:00:01.000Z","type":"user.message","data":{"content":"\nlist the fruit\nplease","transformedContent":"<ctx/>list the fruit","attachments":[{"type":"blob","mimeType":"image/png","data":"AAAA","displayName":"pic"},{"type":"blob","mimeType":"text/plain","data":"x"}],"messageId":"m-user","delivery":"idle","turnId":"0"}}`
	evSystem      = `{"id":"e-sys","parentId":"e-user","timestamp":"2026-12-03T08:00:01.100Z","type":"system.message","data":{"role":"system","content":"You are a test fixture.","metadata":{"variables":{}}}}`
	evAssistant   = `{"id":"e-asst","parentId":"e-sys","timestamp":"2026-12-03T08:00:02.000Z","type":"assistant.message","data":{"messageId":"m-1","model":"fake-model-1","providerId":"copilot","content":"Looking now.","reasoningText":"need a listing","reasoningOpaque":"zzz","toolRequests":[{"toolCallId":"call_a","name":"bash","arguments":{"command":"ls fruit"},"type":"function","intentionSummary":"list"},{"toolCallId":"call_b","name":"view","arguments":"{\"path\":\"/tmp/x\"}","type":"function"}],"turnId":"0","apiCallId":"api-1"}}`
	evEmptyChunk  = `{"id":"e-chunk","parentId":"e-asst","timestamp":"2026-12-03T08:00:02.100Z","type":"assistant.message","data":{"messageId":"m-2","model":"fake-model-1","content":"","reasoningOpaque":"zzz","toolRequests":[],"chunkIndex":0,"chunkCount":2,"apiCallId":"api-2"}}`
	evToolOK      = `{"id":"e-tool-a","parentId":"e-asst","timestamp":"2026-12-03T08:00:03.000Z","type":"tool.execution_complete","data":{"toolCallId":"call_a","model":"fake-model-1","success":true,"result":{"content":"apple\npear","detailedContent":"apple\npear\n<exited with exit code 0>"},"toolTelemetry":{}}}`
	evToolFail    = `{"id":"e-tool-b","parentId":"e-tool-a","timestamp":"2026-12-03T08:00:03.500Z","type":"tool.execution_complete","data":{"toolCallId":"call_b","success":false,"error":{"message":"no such file","code":"failure"}}}`
	evToolFailStr = `{"id":"e-tool-c","parentId":"e-tool-b","timestamp":"2026-12-03T08:00:03.600Z","type":"tool.execution_complete","data":{"toolCallId":"call_c","success":false,"error":"denied"}}`
	evUsage       = `{"id":"e-usage","parentId":"e-tool-b","timestamp":"2026-12-03T08:00:04.000Z","type":"session.usage_record","data":{"apiCallIdFromUsageId":true,"usage":{"model":"fake-model-1","inputTokens":1000,"outputTokens":50,"cacheReadTokens":700,"cacheWriteTokens":290,"reasoningTokens":20,"cost":1}}}`
	evShutdown    = `{"id":"e-down","parentId":"e-usage","timestamp":"2026-12-03T08:00:09.000Z","type":"session.shutdown","data":{"shutdownType":"routine","currentModel":"fake-model-1","modelMetrics":{"fake-model-1":{"usage":{"inputTokens":1000,"outputTokens":50,"cacheReadTokens":700,"cacheWriteTokens":290}}}}}`
)

func rec(raw string) vault.Record {
	return vault.Record{Source: id, Locator: "/x/session-state/" + sess + "/events.jsonl", Key: "42", Raw: []byte(raw)}
}

func TestNormalize(t *testing.T) {
	at := func(s string) int64 { return source.Millis(s) }
	msg := func(native, role, modelID, ts string, parts ...model.Part) model.MessageAdd {
		return model.MessageAdd{Source: id, SessionNativeID: sess, NativeID: native, Role: role, Model: modelID, At: at(ts), Parts: parts}
	}
	cases := []struct {
		name string
		raw  string
		want []model.Mutation
	}{
		{"session start with auto model", evStart, []model.Mutation{
			model.SessionUpsert{Source: id, NativeID: sess, Cwd: "/work/shop", At: at("2026-12-03T08:00:00.000Z")}}},
		{"session start with a chosen model", evStartModel, []model.Mutation{
			model.SessionUpsert{Source: id, NativeID: sess, Cwd: "/work/shop", GitBranch: "main", Model: "fake-model-1", At: at("2026-12-03T08:00:00.050Z")}}},
		{"user message", evUser, []model.Mutation{
			msg("e-user", model.RoleUser, "", "2026-12-03T08:00:01.000Z",
				model.Part{Key: "text", Kind: model.KindText, Text: "\nlist the fruit\nplease"},
				model.Part{Key: "a0", Kind: model.KindImage}),
			model.SessionUpsert{Source: id, NativeID: sess, TitleHint: "list the fruit"}}},
		{"system message", evSystem, []model.Mutation{
			msg("e-sys", model.RoleSystem, "", "2026-12-03T08:00:01.100Z", model.Part{Key: "text", Kind: model.KindText, Text: "You are a test fixture."})}},
		{"assistant message", evAssistant, []model.Mutation{
			msg("e-asst", model.RoleAssistant, "fake-model-1", "2026-12-03T08:00:02.000Z",
				model.Part{Key: "thinking", Kind: model.KindThinking, Text: "need a listing"},
				model.Part{Key: "text", Kind: model.KindText, Text: "Looking now."},
				model.Part{Key: "c0", Kind: model.KindToolCall, ToolName: "bash", ToolCallID: "call_a", ToolInput: `{"command":"ls fruit"}`},
				model.Part{Key: "c1", Kind: model.KindToolCall, ToolName: "view", ToolCallID: "call_b", ToolInput: `{"path":"/tmp/x"}`})}},
		{"assistant chunk with nothing readable", evEmptyChunk, nil},
		{"tool result", evToolOK, []model.Mutation{
			msg("e-tool-a", model.RoleTool, "", "2026-12-03T08:00:03.000Z", model.Part{Key: "0", Kind: model.KindToolResult, ToolCallID: "call_a", Text: "apple\npear"})}},
		{"failed tool result", evToolFail, []model.Mutation{
			msg("e-tool-b", model.RoleTool, "", "2026-12-03T08:00:03.500Z", model.Part{Key: "0", Kind: model.KindToolResult, ToolCallID: "call_b", Text: "no such file", IsError: true})}},
		{"failed tool result with a plain error", evToolFailStr, []model.Mutation{
			msg("e-tool-c", model.RoleTool, "", "2026-12-03T08:00:03.600Z", model.Part{Key: "0", Kind: model.KindToolResult, ToolCallID: "call_c", Text: "denied", IsError: true})}},
		{"usage record", evUsage, []model.Mutation{
			model.UsageAdd{Source: id, SessionNativeID: sess, NativeID: "e-usage", Model: "fake-model-1", At: at("2026-12-03T08:00:04.000Z"),
				Usage: model.Usage{In: 10, Out: 50, CacheRead: 700, CacheWrite: 290}}}},
		{"shutdown summary is not counted", evShutdown, nil},
		{"tool start duplicates the request", `{"id":"e1","timestamp":"2026-12-03T08:00:02.500Z","type":"tool.execution_start","data":{"toolCallId":"call_a","toolName":"bash","arguments":{"command":"ls fruit"}}}`, nil},
		{"hook event", `{"id":"e2","timestamp":"2026-12-03T08:00:02.500Z","type":"hook.start","data":{"hookInvocationId":"h","hookType":"preToolUse","input":{}}}`, nil},
		{"permission event", `{"id":"e3","timestamp":"2026-12-03T08:00:02.500Z","type":"permission.requested","data":{"requestId":"r"}}`, nil},
		{"skill event", `{"id":"e4","timestamp":"2026-12-03T08:00:02.500Z","type":"skill.invoked","data":{"name":"demo","content":"body"}}`, nil},
		{"unknown event", `{"id":"e5","timestamp":"2026-12-03T08:00:02.500Z","type":"something.new","data":{"content":"x"}}`, nil},
		{"known event with unreadable data", `{"id":"e6","timestamp":"2026-12-03T08:00:02.500Z","type":"assistant.message","data":"oops"}`, nil},
		{"usage record without usage", `{"id":"e7","type":"session.usage_record","data":{}}`, nil},
	}
	s := New(t.TempDir())
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			got, err := s.Normalize(rec(c.raw))
			if err != nil {
				t.Fatal(err)
			}
			if !reflect.DeepEqual(got, c.want) {
				t.Fatalf("got  %+v\nwant %+v", got, c.want)
			}
		})
	}
}

func TestNormalizeFallsBackToRecordKey(t *testing.T) {
	got, err := New("").Normalize(rec(`{"timestamp":"2026-12-03T08:00:01.000Z","type":"system.message","data":{"content":"hi"}}`))
	if err != nil || len(got) != 1 || got[0].(model.MessageAdd).NativeID != "o42" {
		t.Fatalf("got %+v, %v", got, err)
	}
}

func TestNormalizeMalformed(t *testing.T) {
	for _, raw := range []string{`{"id":"e1","type":"user.message","data":{"content":"cut off`, `not json`, `[1,2]`} {
		if muts, err := New("").Normalize(rec(raw)); err == nil || muts != nil {
			t.Fatalf("%q: got %+v, %v; want an error", raw, muts, err)
		}
	}
}

func TestInfo(t *testing.T) {
	s := New("/r")
	if got := s.Info(); got != (source.Info{ID: "copilot", Name: "GitHub Copilot", Provider: "GitHub", Verified: true}) || s.Root() != "/r" {
		t.Fatalf("info %+v root %s", got, s.Root())
	}
}

// checkpoints is the saved state per locator, updated from each emitted record like the ingest pipeline does.
type checkpoints map[string]string

func (c checkpoints) Get(_ context.Context, locator string) (string, error) { return c[locator], nil }

func scan(t *testing.T, s *Source, cp checkpoints) []vault.Record {
	t.Helper()
	var out []vault.Record
	err := s.Scan(ctx, cp, func(r vault.Record) error {
		cp[r.Locator] = r.Cursor
		out = append(out, r)
		return nil
	})
	if err != nil {
		t.Fatal(err)
	}
	return out
}

func appendFile(t *testing.T, path, content string) {
	t.Helper()
	if err := os.MkdirAll(filepath.Dir(path), 0o700); err != nil {
		t.Fatal(err)
	}
	f, err := os.OpenFile(path, os.O_APPEND|os.O_CREATE|os.O_WRONLY, 0o600)
	if err != nil {
		t.Fatal(err)
	}
	defer f.Close()
	if _, err := f.WriteString(content); err != nil {
		t.Fatal(err)
	}
}

func TestScan(t *testing.T) {
	root := t.TempDir()
	log := filepath.Join(root, sess, "events.jsonl")
	appendFile(t, log, evStart+"\n"+evUser+"\n"+evAssistant+"\n")
	appendFile(t, filepath.Join(root, sess, "workspace.yaml"), "id: "+sess+"\n")
	appendFile(t, filepath.Join(root, "bbbbbbbb-0000-0000-0000-000000000002", "workspace.yaml"), "id: empty\n") // a session with no events yet

	s, cp := New(root), checkpoints{}
	first := scan(t, s, cp)
	if len(first) != 3 {
		t.Fatalf("first scan: %d records", len(first))
	}
	for i, want := range []string{evStart, evUser, evAssistant} {
		if r := first[i]; string(r.Raw) != want || r.Source != id || r.Locator != log || r.Key == "" || r.Cursor == "" {
			t.Fatalf("record %d: %+v", i, r)
		}
	}
	if muts, err := s.Normalize(first[1]); err != nil || len(muts) != 2 || muts[0].(model.MessageAdd).SessionNativeID != sess {
		t.Fatalf("session id from the directory name: %+v, %v", muts, err)
	}
	if again := scan(t, s, cp); len(again) != 0 {
		t.Fatalf("second scan: %d records", len(again))
	}

	appendFile(t, log, evToolOK+"\n"+evUsage) // the last line has no newline yet
	if got := scan(t, s, cp); len(got) != 1 || string(got[0].Raw) != evToolOK {
		t.Fatalf("after append: %+v", got)
	}
	appendFile(t, log, "\n")
	if got := scan(t, s, cp); len(got) != 1 || string(got[0].Raw) != evUsage {
		t.Fatalf("after the line completed: %+v", got)
	}

	// a new adapter with the saved checkpoints (a restart) emits nothing; one without them emits everything
	if got := scan(t, New(root), cp); len(got) != 0 {
		t.Fatalf("restart: %d records", len(got))
	}
	if got := scan(t, New(root), checkpoints{}); len(got) != 5 {
		t.Fatalf("fresh checkpoints: %d records", len(got))
	}
}

func TestScanMissingRoot(t *testing.T) {
	if got := scan(t, New(filepath.Join(t.TempDir(), "absent")), checkpoints{}); len(got) != 0 {
		t.Fatalf("got %d records", len(got))
	}
}
