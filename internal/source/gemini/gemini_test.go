package gemini

import (
	"context"
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"reflect"
	"strings"
	"testing"

	"vigil/internal/model"
	"vigil/internal/source"
	"vigil/internal/vault"
)

var ctx = context.Background()

const sess = "cccccccc-0000-0000-0000-000000000001"

// Synthetic messages in the shapes Gemini CLI records.
const (
	mUser      = `{"id":"u1","timestamp":"2026-12-05T09:00:01.000Z","type":"user","content":"count the pears\nthanks"}`
	mUserParts = `{"id":"u2","timestamp":"2026-12-05T09:00:01.000Z","type":"user","content":[{"text":"look at "},{"text":"this"},{"inlineData":{"mimeType":"image/png","data":"AAAA"}}]}`
	mToolTurn  = `{"id":"u3","timestamp":"2026-12-05T09:00:03.500Z","type":"user","content":[{"functionResponse":{"id":"call_1","name":"shell","response":{"output":"3"}}}]}`
	mGemini    = `{"id":"g1","timestamp":"2026-12-05T09:00:02.000Z","type":"gemini","content":"There are three.","model":"fake-gemini-1",` +
		`"thoughts":[{"subject":"Counting","description":"list then count","timestamp":"2026-12-05T09:00:01.500Z"},{"subject":"","description":""}],` +
		`"tokens":{"input":1000,"output":40,"cached":600,"thoughts":15,"tool":25,"total":1080},` +
		`"toolCalls":[` +
		`{"id":"call_1","name":"shell","args":{"cmd":"ls pears"},"result":[{"functionResponse":{"id":"call_1","name":"shell","response":{"output":"a\nb\nc"}}}],"status":"success","timestamp":"2026-12-05T09:00:03.000Z","displayName":"Shell"},` +
		`{"id":"call_2","name":"read","args":{"path":"/nope"},"result":[{"functionResponse":{"id":"call_2","name":"read","response":{"error":"not found"}}}],"status":"error","timestamp":"2026-12-05T09:00:03.100Z"},` +
		`{"id":"call_3","name":"wait","args":{},"result":null,"status":"success"},` +
		`{"id":"call_4","name":"edit","args":"{\"f\":1}","result":null,"status":"error","resultDisplay":"refused"},` +
		`{"id":"call_5","name":"legacy","args":{},"result":"plain text","status":"cancelled"}]}`
	mGeminiBare = `{"id":"g2","timestamp":"2026-12-05T09:00:04.000Z","type":"gemini","content":"","thoughts":[],"tokens":null}`
	mInfo       = `{"id":"i1","timestamp":"2026-12-05T09:00:05.000Z","type":"info","content":"Update available"}`
	mError      = `{"id":"x1","timestamp":"2026-12-05T09:00:06.000Z","type":"error","content":"quota exceeded"}`
)

func wrapped(t *testing.T, e envelope) vault.Record {
	t.Helper()
	raw, err := json.Marshal(e)
	if err != nil {
		t.Fatal(err)
	}
	return vault.Record{Source: id, Locator: "/x/tmp/proj/chats/session-2026-12-05T09-00-cccccccc.jsonl", Key: "77", Raw: raw}
}

func TestNormalize(t *testing.T) {
	at := func(s string) int64 { return source.Millis(s) }
	msg := func(native, role, modelID, ts string, parts ...model.Part) model.MessageAdd {
		return model.MessageAdd{Source: id, SessionNativeID: sess, NativeID: native, Role: role, Model: modelID, At: at(ts), Parts: parts, Replace: true}
	}
	result := func(call, ts, text string, isErr bool) model.MessageAdd {
		return msg(call+"/result", model.RoleTool, "", ts, model.Part{Key: "0", Kind: model.KindToolResult, ToolCallID: call, Text: text, IsError: isErr})
	}
	assistant := msg("g1", model.RoleAssistant, "fake-gemini-1", "2026-12-05T09:00:02.000Z",
		model.Part{Key: "th0", Kind: model.KindThinking, Text: "Counting\nlist then count"},
		model.Part{Key: "text", Kind: model.KindText, Text: "There are three."},
		model.Part{Key: "tc/call_1", Kind: model.KindToolCall, ToolName: "shell", ToolCallID: "call_1", ToolInput: `{"cmd":"ls pears"}`},
		model.Part{Key: "tc/call_2", Kind: model.KindToolCall, ToolName: "read", ToolCallID: "call_2", ToolInput: `{"path":"/nope"}`},
		model.Part{Key: "tc/call_3", Kind: model.KindToolCall, ToolName: "wait", ToolCallID: "call_3", ToolInput: `{}`},
		model.Part{Key: "tc/call_4", Kind: model.KindToolCall, ToolName: "edit", ToolCallID: "call_4", ToolInput: `{"f":1}`},
		model.Part{Key: "tc/call_5", Kind: model.KindToolCall, ToolName: "legacy", ToolCallID: "call_5", ToolInput: `{}`})
	// input 1000 includes 600 cached; tool-use prompt tokens are added to input; thinking counts as output
	assistant.Usage = &model.Usage{In: 425, Out: 55, CacheRead: 600}
	user := msg("u1", model.RoleUser, "", "2026-12-05T09:00:01.000Z", model.Part{Key: "text", Kind: model.KindText, Text: "count the pears\nthanks"})
	hint := model.SessionUpsert{Source: id, NativeID: sess, TitleHint: "count the pears"}

	cases := []struct {
		name string
		env  envelope
		want []model.Mutation
	}{
		{"user message", envelope{Message: json.RawMessage(mUser)}, []model.Mutation{user, hint}},
		{"user message made of parts", envelope{Message: json.RawMessage(mUserParts)}, []model.Mutation{
			msg("u2", model.RoleUser, "", "2026-12-05T09:00:01.000Z",
				model.Part{Key: "text", Kind: model.KindText, Text: "look at this"}, model.Part{Key: "img0", Kind: model.KindImage}),
			model.SessionUpsert{Source: id, NativeID: sess, TitleHint: "look at this"}}},
		{"user turn carrying only tool responses", envelope{Message: json.RawMessage(mToolTurn)}, nil},
		{"model message", envelope{Message: json.RawMessage(mGemini)}, []model.Mutation{
			assistant,
			result("call_1", "2026-12-05T09:00:03.000Z", "a\nb\nc", false),
			result("call_2", "2026-12-05T09:00:03.100Z", "not found", true),
			result("call_4", "2026-12-05T09:00:02.000Z", "refused", true),
			result("call_5", "2026-12-05T09:00:02.000Z", "plain text", false)}},
		{"model message with nothing in it", envelope{Message: json.RawMessage(mGeminiBare)}, nil},
		{"info message", envelope{Message: json.RawMessage(mInfo)}, []model.Mutation{
			msg("i1", model.RoleSystem, "", "2026-12-05T09:00:05.000Z", model.Part{Key: "text", Kind: model.KindText, Text: "Update available"})}},
		{"error message", envelope{Message: json.RawMessage(mError)}, []model.Mutation{
			msg("x1", model.RoleSystem, "", "2026-12-05T09:00:06.000Z", model.Part{Key: "text", Kind: model.KindText, Text: "quota exceeded"})}},
		{"unknown message type", envelope{Message: json.RawMessage(`{"id":"z1","type":"something_new","content":"x"}`)}, nil},
		{"message without an id uses the record key", envelope{Message: json.RawMessage(`{"type":"info","content":"hi"}`)}, []model.Mutation{
			model.MessageAdd{Source: id, SessionNativeID: sess, NativeID: "77", Role: model.RoleSystem, Replace: true,
				Parts: []model.Part{{Key: "text", Kind: model.KindText, Text: "hi"}}}}},
		{"metadata header", envelope{ProjectRoot: "/work/orchard", Meta: json.RawMessage(`{"sessionId":"` + sess + `","projectHash":"abc","startTime":"2026-12-05T09:00:00.000Z","lastUpdated":"2026-12-05T09:00:00.000Z"}`)}, []model.Mutation{
			model.SessionUpsert{Source: id, NativeID: sess, Cwd: "/work/orchard", At: at("2026-12-05T09:00:00.000Z")}}},
		{"subagent metadata header", envelope{Parent: "parent-1", Meta: json.RawMessage(`{"sessionId":"` + sess + `","projectHash":"abc","startTime":"2026-12-05T09:00:00.000Z","kind":"subagent","directories":["/work/grove"]}`)}, []model.Mutation{
			model.SessionUpsert{Source: id, NativeID: sess, Cwd: "/work/grove", ParentNativeID: "parent-1", Relation: model.RelationSubagent, At: at("2026-12-05T09:00:00.000Z")}}},
		{"summary becomes the title", envelope{Meta: json.RawMessage(`{"$set":{"summary":"Pear census"}}`)}, []model.Mutation{
			model.SessionUpsert{Source: id, NativeID: sess, Title: "Pear census"}}},
		{"rewritten history", envelope{Meta: json.RawMessage(`{"$set":{"lastUpdated":"2026-12-05T09:10:00.000Z","messages":[` + mUser + `,` + mInfo + `]}}`)}, []model.Mutation{
			user, hint, msg("i1", model.RoleSystem, "", "2026-12-05T09:00:05.000Z", model.Part{Key: "text", Kind: model.KindText, Text: "Update available"})}},
		{"timestamp-only update", envelope{Meta: json.RawMessage(`{"$set":{"lastUpdated":"2026-12-05T09:10:00.000Z"}}`)}, nil},
		{"rewind marker", envelope{Meta: json.RawMessage(`{"$rewindTo":"u1"}`)}, nil},
		{"envelope with nothing in it", envelope{}, nil},
	}
	s := New(t.TempDir())
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			c.env.SessionID = sess
			got, err := s.Normalize(wrapped(t, c.env))
			if err != nil {
				t.Fatal(err)
			}
			if !reflect.DeepEqual(got, c.want) {
				t.Fatalf("got  %+v\nwant %+v", got, c.want)
			}
		})
	}
}

func TestNormalizeUsage(t *testing.T) {
	cases := []struct {
		name   string
		tokens string
		want   *model.Usage
	}{
		{"cached is part of input", `{"input":900,"output":10,"cached":400,"thoughts":0,"tool":0,"total":910}`, &model.Usage{In: 500, Out: 10, CacheRead: 400}},
		{"thinking counts as output", `{"input":50,"output":10,"cached":0,"thoughts":30,"tool":0,"total":90}`, &model.Usage{In: 50, Out: 40}},
		{"cached above input does not go negative", `{"input":5,"output":1,"cached":9}`, &model.Usage{Out: 1, CacheRead: 9}},
		{"all zero is no usage", `{"input":0,"output":0,"cached":0,"thoughts":0,"tool":0,"total":0}`, nil},
		{"missing", `null`, nil},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			raw := `{"id":"g9","type":"gemini","content":"ok","model":"fake-gemini-1","tokens":` + c.tokens + `}`
			got, err := New("").Normalize(wrapped(t, envelope{SessionID: sess, Message: json.RawMessage(raw)}))
			if err != nil || len(got) != 1 {
				t.Fatalf("got %+v, %v", got, err)
			}
			if u := got[0].(model.MessageAdd).Usage; !reflect.DeepEqual(u, c.want) {
				t.Fatalf("usage %+v, want %+v", u, c.want)
			}
		})
	}
}

func TestNormalizeMalformed(t *testing.T) {
	rec := func(raw string) vault.Record {
		return vault.Record{Source: id, Locator: "/x/s.jsonl", Key: "0", Raw: []byte(raw)}
	}
	for _, raw := range []string{
		`{"id":"u1","type":"user","content":"cut off`,
		`not json`,
		`{"sessionId":"s","message":[1,2]}`,
		`{"sessionId":"s","message":{"id":7}}`,
		`{"sessionId":"s","meta":{"$set":"x"}}`,
	} {
		if muts, err := New("").Normalize(rec(raw)); err == nil || muts != nil {
			t.Fatalf("%q: got %+v, %v; want an error", raw, muts, err)
		}
	}
}

func TestInfo(t *testing.T) {
	s := New("/r")
	if got := s.Info(); got != (source.Info{ID: "gemini", Name: "Gemini CLI", Provider: "Google", Verified: false}) || s.Root() != "/r" {
		t.Fatalf("info %+v root %s", got, s.Root())
	}
}

// checkpoints is the saved state per locator, updated from each emitted record like the ingest pipeline does.
type checkpoints map[string]string

func (c checkpoints) Get(_ context.Context, locator string) (string, error) { return c[locator], nil }

func scanErr(s *Source, cp checkpoints) ([]vault.Record, error) {
	var out []vault.Record
	err := s.Scan(ctx, cp, func(r vault.Record) error {
		cp[r.Locator] = r.Cursor
		out = append(out, r)
		return nil
	})
	return out, err
}

func scan(t *testing.T, s *Source, cp checkpoints) []vault.Record {
	t.Helper()
	out, err := scanErr(s, cp)
	if err != nil {
		t.Fatal(err)
	}
	return out
}

func write(t *testing.T, path, content string, appendTo bool) {
	t.Helper()
	if err := os.MkdirAll(filepath.Dir(path), 0o700); err != nil {
		t.Fatal(err)
	}
	flags := os.O_CREATE | os.O_WRONLY | os.O_TRUNC
	if appendTo {
		flags = os.O_CREATE | os.O_WRONLY | os.O_APPEND
	}
	f, err := os.OpenFile(path, flags, 0o600)
	if err != nil {
		t.Fatal(err)
	}
	defer f.Close()
	if _, err := f.WriteString(content); err != nil {
		t.Fatal(err)
	}
}

// open decodes an emitted record and checks the fields every record must carry.
func open(t *testing.T, r vault.Record, locator string) envelope {
	t.Helper()
	var e envelope
	if err := json.Unmarshal(r.Raw, &e); err != nil {
		t.Fatalf("record %s: %v", r.Key, err)
	}
	if r.Source != id || r.Locator != locator || r.Key == "" || r.Cursor == "" {
		t.Fatalf("record %+v", r)
	}
	return e
}

// ids lists what a scan emitted: the id of each message, "meta" for a session-level record.
func ids(t *testing.T, recs []vault.Record, locator string) string {
	t.Helper()
	var out []string
	for _, r := range recs {
		e := open(t, r, locator)
		if len(e.Message) == 0 {
			out = append(out, "meta")
			continue
		}
		var m struct {
			ID string `json:"id"`
		}
		if err := json.Unmarshal(e.Message, &m); err != nil {
			t.Fatal(err)
		}
		out = append(out, m.ID)
	}
	return strings.Join(out, ",")
}

func header(session string) string {
	return `{"sessionId":"` + session + `","projectHash":"hash1","startTime":"2026-12-05T09:00:00.000Z","lastUpdated":"2026-12-05T09:00:00.000Z"}` + "\n"
}

func TestScanLog(t *testing.T) {
	root := t.TempDir()
	log := filepath.Join(root, "orchard", "chats", "session-2026-12-05T09-00-cccccccc.jsonl")
	write(t, filepath.Join(root, "orchard", ".project_root"), "/work/orchard", false)
	write(t, filepath.Join(root, "orchard", "logs.json"), "[]", false)
	write(t, log, header(sess)+mUser+"\n"+mGeminiBare+"\n", false)

	s, cp := New(root), checkpoints{}
	first := scan(t, s, cp)
	if got := ids(t, first, log); got != "meta,u1,g2" {
		t.Fatalf("first scan: %s", got)
	}
	if e := open(t, first[1], log); e.SessionID != sess || e.ProjectHash != "hash1" || e.ProjectRoot != "/work/orchard" || e.Parent != "" || string(e.Message) != mUser {
		t.Fatalf("envelope %+v", e)
	}
	if muts, err := s.Normalize(first[0]); err != nil || len(muts) != 1 || muts[0].(model.SessionUpsert).Cwd != "/work/orchard" {
		t.Fatalf("header: %+v, %v", muts, err)
	}
	if muts, err := s.Normalize(first[1]); err != nil || len(muts) != 2 || muts[0].(model.MessageAdd).SessionNativeID != sess {
		t.Fatalf("message: %+v, %v", muts, err)
	}
	if again := scan(t, s, cp); len(again) != 0 {
		t.Fatalf("second scan: %d records", len(again))
	}

	// the same message is recorded again once it has tokens, then a line is left half written
	write(t, log, mGemini+"\n"+`{"$set":{"summary":"Pear census"}}`+"\n"+mInfo, true)
	if got := ids(t, scan(t, s, cp), log); got != "g1,meta" {
		t.Fatalf("after append: %s", got)
	}
	write(t, log, "\n", true)
	if got := ids(t, scan(t, s, cp), log); got != "i1" {
		t.Fatalf("after the line completed: %s", got)
	}

	// a restart with the saved checkpoints emits nothing; without them, everything
	if got := scan(t, New(root), cp); len(got) != 0 {
		t.Fatalf("restart: %d records", len(got))
	}
	if got := ids(t, scan(t, New(root), checkpoints{}), log); got != "meta,u1,g2,g1,meta,i1" {
		t.Fatalf("fresh checkpoints: %s", got)
	}

	// the file now holds another session: read again from the start
	write(t, log, header("dddddddd-0000-0000-0000-000000000002")+mError+"\n", false)
	replaced := scan(t, s, cp)
	if got := ids(t, replaced, log); got != "meta,x1" {
		t.Fatalf("replaced: %s", got)
	}
	if e := open(t, replaced[1], log); e.SessionID != "dddddddd-0000-0000-0000-000000000002" {
		t.Fatalf("replaced session: %+v", e)
	}
}

func TestScanLogKeepsBrokenLines(t *testing.T) {
	root := t.TempDir()
	log := filepath.Join(root, "orchard", "chats", "session-2026-12-05T09-00-cccccccc.jsonl")
	write(t, log, header(sess)+`{"id":"u1","type":"user","content":"cut`+"\n"+mInfo+"\n", false)
	s, cp := New(root), checkpoints{}
	recs := scan(t, s, cp)
	if len(recs) != 3 {
		t.Fatalf("%d records", len(recs))
	}
	if _, err := s.Normalize(recs[1]); err == nil {
		t.Fatal("broken line: want an error")
	}
	if muts, err := s.Normalize(recs[2]); err != nil || len(muts) != 1 {
		t.Fatalf("line after the broken one: %+v, %v", muts, err)
	}
}

func TestScanSubagentLog(t *testing.T) {
	root := t.TempDir()
	log := filepath.Join(root, "orchard", "chats", sess, "eeeeeeee-0000-0000-0000-000000000003.jsonl")
	write(t, filepath.Join(root, "orchard", ".project_root"), "/work/orchard\n", false)
	write(t, log, `{"sessionId":"eeeeeeee-0000-0000-0000-000000000003","projectHash":"hash1","startTime":"2026-12-05T09:01:00.000Z","kind":"subagent"}`+"\n"+mUser+"\n", false)
	s := New(root)
	recs := scan(t, s, checkpoints{})
	if got := ids(t, recs, log); got != "meta,u1" {
		t.Fatalf("scan: %s", got)
	}
	muts, err := s.Normalize(recs[0])
	if err != nil || len(muts) != 1 {
		t.Fatalf("%+v, %v", muts, err)
	}
	want := model.SessionUpsert{Source: id, NativeID: "eeeeeeee-0000-0000-0000-000000000003", Cwd: "/work/orchard",
		ParentNativeID: sess, Relation: model.RelationSubagent, At: source.Millis("2026-12-05T09:01:00.000Z")}
	if muts[0] != want {
		t.Fatalf("got %+v\nwant %+v", muts[0], want)
	}
}

func document(session string, messages ...string) string {
	return `{"sessionId":"` + session + `","projectHash":"hash1","startTime":"2026-12-05T09:00:00.000Z","lastUpdated":"2026-12-05T09:00:09.000Z","messages":[` + strings.Join(messages, ",") + `]}`
}

func TestScanDocument(t *testing.T) {
	root := t.TempDir()
	doc := filepath.Join(root, "0123abcd", "chats", "session-2026-12-05T09-00-cccccccc.json")
	write(t, doc, document(sess, mUser, mGeminiBare), false)

	s, cp := New(root), checkpoints{}
	first := scan(t, s, cp)
	if got := ids(t, first, doc); got != "meta,u1,g2" {
		t.Fatalf("first scan: %s", got)
	}
	if first[1].Key != "u1" || first[2].Key != "g2" {
		t.Fatalf("keys %s %s", first[1].Key, first[2].Key)
	}
	if e := open(t, first[1], doc); e.SessionID != sess || e.ProjectHash != "hash1" || e.ProjectRoot != "" || string(e.Message) != mUser {
		t.Fatalf("envelope %+v", e)
	}
	if muts, err := s.Normalize(first[0]); err != nil || len(muts) != 1 || muts[0].(model.SessionUpsert).At != source.Millis("2026-12-05T09:00:00.000Z") {
		t.Fatalf("metadata: %+v, %v", muts, err)
	}
	if again := scan(t, s, cp); len(again) != 0 {
		t.Fatalf("second scan: %d records", len(again))
	}

	// rewritten with more messages: only the new ones
	write(t, doc, document(sess, mUser, mGeminiBare, mInfo, mError), false)
	if got := ids(t, scan(t, s, cp), doc); got != "i1,x1" {
		t.Fatalf("after growth: %s", got)
	}
	// rewritten with the newest message changed and one more after it: the changed one again, then the new one
	changed := strings.Replace(mError, "quota exceeded", "quota exceeded twice", 1)
	write(t, doc, document(sess, mUser, mGeminiBare, mInfo, changed, mGemini), false)
	if got := ids(t, scan(t, s, cp), doc); got != "x1,g1" {
		t.Fatalf("after the newest message changed: %s", got)
	}
	// touched without a change in content: nothing
	write(t, doc, document(sess, mUser, mGeminiBare, mInfo, changed, mGemini)+"\n", false)
	if got := scan(t, s, cp); len(got) != 0 {
		t.Fatalf("after a rewrite with the same messages: %d records", len(got))
	}
	// a restart with the saved checkpoints emits nothing
	if got := scan(t, New(root), cp); len(got) != 0 {
		t.Fatalf("restart: %d records", len(got))
	}

	// replaced by another session: read again from the start
	write(t, doc, document("dddddddd-0000-0000-0000-000000000002", mInfo), false)
	replaced := scan(t, s, cp)
	if got := ids(t, replaced, doc); got != "meta,i1" {
		t.Fatalf("replaced: %s", got)
	}
	if e := open(t, replaced[1], doc); e.SessionID != "dddddddd-0000-0000-0000-000000000002" {
		t.Fatalf("replaced session: %+v", e)
	}
	// the same session with fewer messages than were emitted (a rewind): read again from the start
	write(t, doc, document("dddddddd-0000-0000-0000-000000000002"), false)
	if got := scan(t, s, cp); len(got) != 0 {
		t.Fatalf("emptied: %d records", len(got))
	}
	write(t, doc, document("dddddddd-0000-0000-0000-000000000002", mUser), false)
	if got := ids(t, scan(t, s, cp), doc); got != "u1" {
		t.Fatalf("after a rewind: %s", got)
	}
}

func TestScanDocumentKeysMessagesWithoutID(t *testing.T) {
	root := t.TempDir()
	doc := filepath.Join(root, "0123abcd", "chats", "session-2026-12-05T09-00-cccccccc.json")
	write(t, doc, document(sess, mUser, `{"type":"info","content":"no id here"}`), false)
	s := New(root)
	recs := scan(t, s, checkpoints{})
	if len(recs) != 3 || recs[2].Key != "#1" {
		t.Fatalf("records %+v", recs)
	}
	if muts, err := s.Normalize(recs[2]); err != nil || len(muts) != 1 || muts[0].(model.MessageAdd).NativeID != "#1" {
		t.Fatalf("got %+v, %v", muts, err)
	}
}

func TestScanReportsUnreadableDocumentAndCarriesOn(t *testing.T) {
	root := t.TempDir()
	bad := filepath.Join(root, "0123abcd", "chats", "session-2026-12-05T08-00-aaaaaaaa.json")
	good := filepath.Join(root, "0123abcd", "chats", "session-2026-12-05T09-00-cccccccc.json")
	write(t, bad, `{"sessionId":"s","messages":[{"id":"u1"`, false)
	write(t, good, document(sess, mUser), false)

	s, cp := New(root), checkpoints{}
	recs, err := scanErr(s, cp)
	var unreadable *unreadableError
	if !errors.As(err, &unreadable) || !strings.Contains(err.Error(), bad) {
		t.Fatalf("error %v", err)
	}
	if got := ids(t, recs, good); got != "meta,u1" {
		t.Fatalf("the readable file: %s", got)
	}
	if recs, err := scanErr(s, cp); err != nil || len(recs) != 0 {
		t.Fatalf("unchanged files: %d records, %v", len(recs), err)
	}
	write(t, bad, document("ffffffff-0000-0000-0000-000000000004", mInfo), false)
	if got := ids(t, scan(t, s, cp), bad); got != "meta,i1" {
		t.Fatalf("once the file is whole: %s", got)
	}
}

func TestScanRetriesAfterEmitFails(t *testing.T) {
	root := t.TempDir()
	doc := filepath.Join(root, "0123abcd", "chats", "session-2026-12-05T09-00-cccccccc.json")
	write(t, doc, document(sess, mUser, mInfo), false)
	s, cp, boom := New(root), checkpoints{}, errors.New("vault full")
	if err := s.Scan(ctx, cp, func(vault.Record) error { return boom }); !errors.Is(err, boom) {
		t.Fatalf("error %v", err)
	}
	if got := ids(t, scan(t, s, cp), doc); got != "meta,u1,i1" {
		t.Fatalf("retry: %s", got)
	}
}

func TestScanMissingRoot(t *testing.T) {
	if got := scan(t, New(filepath.Join(t.TempDir(), "absent")), checkpoints{}); len(got) != 0 {
		t.Fatalf("got %d records", len(got))
	}
}

// Shape seen in a real Gemini CLI 0.53 chat file: the session opens with a context block in the user slot.
func TestSessionContextBlockIsNotTreatedAsThePersonsPrompt(t *testing.T) {
	muts, err := messageMuts(envelope{SessionID: sess},
		json.RawMessage(`{"id":"c1","timestamp":"2026-12-13T11:38:58.708Z","type":"user","content":[{"text":"<session_context>\nThis is the Gemini CLI.\n</session_context>"}]}`), "#0")
	if err != nil {
		t.Fatal(err)
	}
	if len(muts) != 1 {
		t.Fatalf("got %d mutations (%+v), want only the message: no title from the context block", len(muts), muts)
	}
	if m, ok := muts[0].(model.MessageAdd); !ok || m.Role != model.RoleSystem || len(m.Parts) != 1 {
		t.Fatalf("mutation = %+v, want a system message", muts[0])
	}
	// A real prompt still titles the session.
	muts, err = messageMuts(envelope{SessionID: sess}, json.RawMessage(mUser), "#1")
	if err != nil || len(muts) != 2 {
		t.Fatalf("prompt: %d mutations, err %v", len(muts), err)
	}
	if up, ok := muts[1].(model.SessionUpsert); !ok || up.TitleHint != "count the pears" {
		t.Fatalf("prompt title = %+v", muts[1])
	}
}
