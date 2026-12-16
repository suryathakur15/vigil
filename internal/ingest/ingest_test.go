package ingest

import (
	"context"
	"fmt"
	"io"
	"log/slog"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"vigil/internal/model"
	"vigil/internal/source"
	"vigil/internal/source/claudecode"
	"vigil/internal/source/codex"
	"vigil/internal/store"
	"vigil/internal/vault"
)

var ctx = context.Background()

// Synthetic transcripts in the shapes the real tools write.
const claudeSession = `{"type":"user","uuid":"u1","sessionId":"S1","timestamp":"2026-12-01T10:00:00.000Z","cwd":"/work/demo","gitBranch":"main","isSidechain":false,"message":{"role":"user","content":"add a health endpoint"}}
{"type":"assistant","uuid":"a1","sessionId":"S1","timestamp":"2026-12-01T10:00:02.000Z","message":{"id":"msg_1","model":"claude-opus-5","role":"assistant","content":[{"type":"thinking","thinking":"plan the handler"}],"usage":{"input_tokens":10,"output_tokens":40,"cache_read_input_tokens":500,"cache_creation_input_tokens":20}}}
{"type":"assistant","uuid":"a2","sessionId":"S1","timestamp":"2026-12-01T10:00:03.000Z","message":{"id":"msg_1","model":"claude-opus-5","role":"assistant","content":[{"type":"tool_use","id":"toolu_1","name":"Bash","input":{"command":"go test ./..."}}],"usage":{"input_tokens":10,"output_tokens":40,"cache_read_input_tokens":500,"cache_creation_input_tokens":20}}}
{"type":"user","uuid":"u2","sessionId":"S1","timestamp":"2026-12-01T10:00:05.000Z","cwd":"/work/demo","message":{"role":"user","content":[{"type":"tool_result","tool_use_id":"toolu_1","content":[{"type":"text","text":"exit status 1"}],"is_error":true}]}}
{"type":"ai-title","sessionId":"S1","aiTitle":"Health endpoint"}
{"type":"file-history-snapshot","messageId":"x","snapshot":{}}
`

const claudeSubagent = `{"type":"user","uuid":"su1","sessionId":"S1","agentId":"abc","isSidechain":true,"timestamp":"2026-12-01T10:00:04.000Z","cwd":"/work/demo","message":{"role":"user","content":"find the router file"}}
{"type":"assistant","uuid":"sa1","sessionId":"S1","agentId":"abc","isSidechain":true,"timestamp":"2026-12-01T10:00:04.500Z","message":{"id":"msg_s1","model":"claude-haiku-5","role":"assistant","content":[{"type":"text","text":"router.go"}],"usage":{"input_tokens":5,"output_tokens":3}}}
`

const codexRollout = `{"timestamp":"2026-12-02T09:00:00.000Z","type":"session_meta","payload":{"id":"11111111-2222-3333-4444-555555555555","cwd":"/work/api"}}
{"timestamp":"2026-12-02T09:00:00.100Z","type":"turn_context","payload":{"model":"gpt-6.2-astra","cwd":"/work/api"}}
{"timestamp":"2026-12-02T09:00:00.200Z","type":"response_item","payload":{"type":"message","role":"developer","content":[{"type":"input_text","text":"You are Codex"}]}}
{"timestamp":"2026-12-02T09:00:00.300Z","type":"response_item","payload":{"type":"message","role":"user","content":[{"type":"input_text","text":"<environment_context>zsh</environment_context>"}]}}
{"timestamp":"2026-12-02T09:00:01.000Z","type":"response_item","payload":{"type":"message","role":"user","content":[{"type":"input_text","text":"rename the widget package"}]}}
{"timestamp":"2026-12-02T09:00:02.000Z","type":"response_item","payload":{"type":"function_call","name":"shell","arguments":"{\"cmd\":\"ls\"}","call_id":"call_1"}}
{"timestamp":"2026-12-02T09:00:03.000Z","type":"response_item","payload":{"type":"function_call_output","call_id":"call_1","output":"main.go"}}
{"timestamp":"2026-12-02T09:00:04.000Z","type":"response_item","payload":{"type":"message","role":"assistant","content":[{"type":"output_text","text":"Renamed."}]}}
{"timestamp":"2026-12-02T09:00:04.100Z","type":"event_msg","payload":{"type":"token_count","info":{"last_token_usage":{"input_tokens":1000,"cached_input_tokens":800,"output_tokens":25}}}}
`

type rig struct {
	t       *testing.T
	home    string
	dataDir string
	v       *vault.Vault
	st      *store.Store
	p       *Pipeline
	srcs    []source.Source
}

func write(t *testing.T, path, content string) {
	t.Helper()
	if err := os.MkdirAll(filepath.Dir(path), 0o700); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(path, []byte(content), 0o600); err != nil {
		t.Fatal(err)
	}
}

func newHome(t *testing.T) string {
	home := t.TempDir()
	write(t, filepath.Join(home, "claude", "-work-demo", "S1.jsonl"), claudeSession)
	write(t, filepath.Join(home, "claude", "-work-demo", "S1", "subagents", "agent-abc.jsonl"), claudeSubagent)
	write(t, filepath.Join(home, "codex", "2026", "12", "02", "rollout-2026-12-02T09-00-00-11111111-2222-3333-4444-555555555555.jsonl"), codexRollout)
	return home
}

func open(t *testing.T, home, dataDir string) *rig {
	t.Helper()
	v, err := vault.Open(filepath.Join(dataDir, "vault"), vault.Options{})
	if err != nil {
		t.Fatal(err)
	}
	st, err := store.Open(filepath.Join(dataDir, "index", "vigil.db"), func(_ string, u model.Usage) int64 { return u.In + u.Out })
	if err != nil {
		t.Fatal(err)
	}
	srcs := []source.Source{claudecode.New(filepath.Join(home, "claude")), codex.New(filepath.Join(home, "codex"))}
	r := &rig{t: t, home: home, dataDir: dataDir, v: v, st: st, srcs: srcs}
	r.p = NewPipeline(v, st, srcs, slog.New(slog.NewTextHandler(io.Discard, nil)), nil)
	t.Cleanup(r.close)
	return r
}

func (r *rig) close() { r.st.Close(); r.v.Close() }

func (r *rig) scanAll() {
	r.t.Helper()
	for _, s := range r.srcs {
		if err := r.p.ScanOnce(ctx, s); err != nil {
			r.t.Fatalf("scan %s: %v", s.Info().ID, err)
		}
	}
}

// fingerprint summarises everything observable in the index, so two indexes can be compared.
func (r *rig) fingerprint() string {
	r.t.Helper()
	var sb strings.Builder
	sessions, err := r.st.ListSessions(ctx, store.SessionFilter{Subagents: true, Archived: true, Limit: 500})
	if err != nil {
		r.t.Fatal(err)
	}
	for i := len(sessions) - 1; i >= 0; i-- {
		s := sessions[i]
		fmt.Fprintf(&sb, "%+v\n", s)
		msgs, err := r.st.ListMessages(ctx, s.ID, 0, 500)
		if err != nil {
			r.t.Fatal(err)
		}
		for _, m := range msgs {
			fmt.Fprintf(&sb, "  %s %s %s %d\n", m.ID, m.Role, m.Model, m.TS)
			for _, p := range m.Parts {
				fmt.Fprintf(&sb, "    %s %q %s %s %q %v\n", p.Kind, p.Text, p.ToolName, p.ToolCallID, p.ToolInput, p.IsError)
			}
		}
	}
	ov, _ := r.st.Overview(ctx, store.Range{})
	fmt.Fprintf(&sb, "%+v\n", ov)
	return sb.String()
}

func TestBackfillNormalisesBothTools(t *testing.T) {
	r := open(t, newHome(t), t.TempDir())
	r.scanAll()

	s, err := r.st.GetSession(ctx, "claudecode:S1")
	if err != nil {
		t.Fatal(err)
	}
	if s.Title != "Health endpoint" || s.Cwd != "/work/demo" || s.GitBranch != "main" || s.Model != "claude-opus-5" ||
		s.MessageCount != 3 || s.UserTurns != 1 || s.ToolCalls != 1 || s.Errors != 1 ||
		s.TokensIn != 10 || s.TokensOut != 40 || s.CacheRead != 500 || s.CacheWrite != 20 {
		t.Fatalf("claude session: %+v", s)
	}
	kids, _ := r.st.Children(ctx, "claudecode:S1")
	if len(kids) != 1 || kids[0].ID != "claudecode:S1/agent-abc" || kids[0].Relation != "subagent" || kids[0].Title != "find the router file" {
		t.Fatalf("subagent: %+v", kids)
	}

	c, err := r.st.GetSession(ctx, "codex:11111111-2222-3333-4444-555555555555")
	if err != nil {
		t.Fatal(err)
	}
	if c.Title != "rename the widget package" || c.Cwd != "/work/api" || c.Model != "gpt-6.2-astra" || c.UserTurns != 1 ||
		c.ToolCalls != 1 || c.TokensIn != 200 || c.CacheRead != 800 || c.TokensOut != 25 {
		t.Fatalf("codex session: %+v", c)
	}
	msgs, _ := r.st.ListMessages(ctx, c.ID, 0, 50)
	roles := ""
	for _, m := range msgs {
		roles += m.Role[:1]
	}
	if roles != "ssuata" { // developer, injected context, prompt, tool call, tool result, answer
		t.Fatalf("codex roles = %q", roles)
	}
	if rep, _ := r.v.Verify(); !rep.OK() {
		t.Fatalf("vault verify: %+v", rep)
	}
}

func TestRescanAddsNothingAndAppendsAreFollowed(t *testing.T) {
	home := newHome(t)
	r := open(t, home, t.TempDir())
	r.scanAll()
	before, seq := r.fingerprint(), r.v.LastSeq()
	r.scanAll()
	if r.v.LastSeq() != seq || r.fingerprint() != before {
		t.Fatal("a second scan changed the vault or the index")
	}

	path := filepath.Join(home, "claude", "-work-demo", "S1.jsonl")
	f, _ := os.OpenFile(path, os.O_APPEND|os.O_WRONLY, 0o600)
	f.WriteString(`{"type":"user","uuid":"u3","sessionId":"S1","timestamp":"2026-12-01T10:01:00.000Z","message":{"role":"user","content":"now add tests"}}` + "\n")
	f.WriteString(`{"type":"assistant","uuid":"a3","sessionId":"S1","timestamp":"2026-12-01T10:01:01.000Z","message":{"id":"msg_2","model":"claude-opus-5","content":[{"type":"text","text":"half written`) // no newline yet
	f.Close()
	r.scanAll()
	s, _ := r.st.GetSession(ctx, "claudecode:S1")
	if s.UserTurns != 2 || s.MessageCount != 4 {
		t.Fatalf("after append: %+v (the partial line must wait for its newline)", s)
	}
	f, _ = os.OpenFile(path, os.O_APPEND|os.O_WRONLY, 0o600)
	f.WriteString(`"}]}}` + "\n")
	f.Close()
	r.scanAll()
	if s, _ := r.st.GetSession(ctx, "claudecode:S1"); s.MessageCount != 5 {
		t.Fatalf("completed line not ingested: %+v", s)
	}
}

func TestIndexRebuiltFromVaultIsIdentical(t *testing.T) {
	home, data := newHome(t), t.TempDir()
	r := open(t, home, data)
	r.scanAll()
	want := r.fingerprint()
	r.close()

	for _, f := range []string{"vigil.db", "vigil.db-wal", "vigil.db-shm"} {
		os.Remove(filepath.Join(data, "index", f))
	}
	os.RemoveAll(filepath.Join(home, "claude")) // the agent tool deleted its history; the vault still has it
	os.RemoveAll(filepath.Join(home, "codex"))

	r2 := open(t, home, data)
	n, err := r2.p.Recover(ctx)
	if err != nil || n == 0 {
		t.Fatalf("recover: %d %v", n, err)
	}
	if got := r2.fingerprint(); got != want {
		t.Fatalf("rebuilt index differs:\n--- want\n%s\n--- got\n%s", want, got)
	}
	r2.scanAll()
	if got := r2.fingerprint(); got != want {
		t.Fatal("scanning after the source files were deleted changed the index")
	}
}

func TestCrashBetweenVaultAndIndexLosesNothingAndDuplicatesNothing(t *testing.T) {
	home, data := newHome(t), t.TempDir()
	clean := open(t, home, t.TempDir())
	clean.scanAll()
	want, wantSeq := clean.fingerprint(), clean.v.LastSeq()

	r := open(t, home, data)
	// Records reach the vault and are fsynced, then the process dies before the index transaction.
	for _, s := range r.srcs {
		err := s.Scan(ctx, checkpoints{st: r.st, source: s.Info().ID}, func(rec vault.Record) error { return r.v.Append(&rec) })
		if err != nil {
			t.Fatal(err)
		}
	}
	if err := r.v.Commit(); err != nil {
		t.Fatal(err)
	}
	r.close()

	r2 := open(t, home, data)
	if _, err := r2.p.Recover(ctx); err != nil {
		t.Fatal(err)
	}
	r2.scanAll() // checkpoints were restored from the vault, so nothing is read twice
	if r2.v.LastSeq() != wantSeq {
		t.Fatalf("vault has %d records, want %d (duplicates after crash)", r2.v.LastSeq(), wantSeq)
	}
	if got := r2.fingerprint(); got != want {
		t.Fatalf("index after crash recovery differs:\n--- want\n%s\n--- got\n%s", want, got)
	}
}

func TestMalformedLineIsKeptInVaultAndDoesNotStopIngest(t *testing.T) {
	home := newHome(t)
	write(t, filepath.Join(home, "claude", "-work-demo", "S2.jsonl"),
		"{not json\n"+`{"type":"user","uuid":"u1","sessionId":"S2","timestamp":"2026-12-03T10:00:00.000Z","message":{"role":"user","content":"hello"}}`+"\n")
	r := open(t, home, t.TempDir())
	r.scanAll()
	if r.p.Malformed() != 1 {
		t.Fatalf("malformed = %d", r.p.Malformed())
	}
	if _, err := r.st.GetSession(ctx, "claudecode:S2"); err != nil {
		t.Fatalf("session after malformed line: %v", err)
	}
	found := false
	r.v.Iterate(1, func(rec vault.Record) error {
		if string(rec.Raw) == "{not json" {
			found = true
		}
		return nil
	})
	if !found {
		t.Fatal("malformed line was not preserved in the vault")
	}
}
