package prompt

import (
	"context"
	"encoding/base64"
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"
)

const sid = "11111111-2222-3333-4444-555555555555"

// fakeClaude writes a stand-in for the claude program. It echoes its arguments and stdin back as stream-json, so
// tests can see exactly what reached the agent. FAKE_MODE switches behaviour.
func fakeClaude(t *testing.T) string {
	t.Helper()
	path := filepath.Join(t.TempDir(), "claude")
	script := `#!/bin/sh
IFS= read -r prompt
printf '%s\n' "$prompt" > "$PWD/stdin.json"
printf '%s\n' "$@" > "$PWD/args.txt"
case "$FAKE_MODE" in
  ask)
    echo '{"type":"control_request","request_id":"other-1","request":{"subtype":"mcp_message"}}'
    IFS= read -r other; printf '%s\n' "$other" > "$PWD/other.json"
    echo '{"type":"control_request","request_id":"req-1","request":{"subtype":"can_use_tool","tool_name":"Bash","input":{"command":"npm test"},"description":"Run the tests","permission_suggestions":[{"type":"addRules","rules":[{"toolName":"Bash","ruleContent":"npm test"}],"behavior":"allow","destination":"localSettings"},{"type":"setMode","mode":"acceptEdits","destination":"session"}]}}'
    IFS= read -r answer; printf '%s\n' "$answer" > "$PWD/answer.json"
    echo '{"type":"result","is_error":false,"result":"ok","num_turns":1}'
    IFS= read -r rest || echo closed > "$PWD/eof.txt"
    exit 0 ;;
  sleep) echo '{"type":"system","subtype":"init","model":"m"}'; sleep 30 ;;
  fail) echo "fatal: no such session" >&2; exit 1 ;;
  error) echo '{"type":"result","is_error":true,"result":"bad"}'; exit 1 ;;
esac
echo 'shell noise'
echo '{"type":"system","subtype":"init","model":"m"}'
echo '{"type":"assistant","message":{"content":[{"type":"text","text":"working"}]}}'
echo '{"type":"result","is_error":false,"result":"ok","total_cost_usd":0.5,"num_turns":1}'
`
	if err := os.WriteFile(path, []byte(script), 0o755); err != nil {
		t.Fatal(err)
	}
	return path
}

type recorder struct {
	mu      sync.Mutex
	updates []Update
}

func (r *recorder) publish(u Update) {
	r.mu.Lock()
	defer r.mu.Unlock()
	r.updates = append(r.updates, u)
}

func newRunner(t *testing.T, rec *recorder, mut func(*Config)) *Runner {
	bin := fakeClaude(t)
	cfg := Config{Resolve: func(context.Context, string) string { return bin }, Timeout: 10 * time.Second}
	if rec != nil {
		cfg.Publish = rec.publish
	}
	if mut != nil {
		mut(&cfg)
	}
	return New(cfg)
}

func target(t *testing.T) Target {
	return Target{SessionID: "claudecode:" + sid, Source: "claudecode", NativeID: sid, Cwd: t.TempDir()}
}

func wait(t *testing.T, r *Runner, id string) Run {
	t.Helper()
	deadline := time.Now().Add(10 * time.Second)
	for time.Now().Before(deadline) {
		run, err := r.Get(id)
		if err != nil {
			t.Fatal(err)
		}
		if run.Status != StatusRunning {
			return run
		}
		time.Sleep(20 * time.Millisecond)
	}
	t.Fatal("run did not finish")
	return Run{}
}

func TestRunSucceedsAndTracksInputAndOutput(t *testing.T) {
	rec := &recorder{}
	r := newRunner(t, rec, nil)
	tg := target(t)
	png := base64.StdEncoding.EncodeToString(append([]byte("\x89PNG\r\n\x1a\n"), make([]byte, 32)...))
	start, err := r.Start(context.Background(), tg, Request{Prompt: "  $(rm -rf /) ; `x` 'q'  ", PermissionMode: "plan",
		Model: "opus", Effort: "high", BudgetUSD: 2.5, Images: []Image{{MediaType: "image/png", Data: png}}})
	if err != nil {
		t.Fatal(err)
	}
	if start.Status != StatusRunning || start.Prompt != "$(rm -rf /) ; `x` 'q'" || start.Images != 1 || start.Model != "opus" {
		t.Fatalf("unexpected start %+v", start)
	}
	run := wait(t, r, start.ID)
	if run.Status != StatusSucceeded || run.Outcome == nil || run.Outcome.Text != "ok" || run.Outcome.CostUSD != 0.5 {
		t.Fatalf("unexpected run %+v", run)
	}
	var texts []string
	for _, e := range run.Events {
		texts = append(texts, e.Text)
	}
	all := strings.Join(texts, "\n")
	// The prompt arrives verbatim on stdin as one stream-json user message; shell syntax in it is never interpreted.
	raw, err := os.ReadFile(filepath.Join(tg.Cwd, "stdin.json"))
	if err != nil {
		t.Fatal(err)
	}
	var msg struct {
		Type    string `json:"type"`
		Message struct {
			Role    string `json:"role"`
			Content []struct {
				Type   string `json:"type"`
				Text   string `json:"text"`
				Source *struct {
					MediaType string `json:"media_type"`
					Data      string `json:"data"`
				} `json:"source"`
			} `json:"content"`
		} `json:"message"`
	}
	if err := json.Unmarshal(raw, &msg); err != nil || msg.Type != "user" || msg.Message.Role != "user" || len(msg.Message.Content) != 2 {
		t.Fatalf("stdin is not one user message: %s (%v)", raw, err)
	}
	if c := msg.Message.Content; c[0].Type != "image" || c[0].Source.Data != png || c[1].Type != "text" || c[1].Text != "$(rm -rf /) ; `x` 'q'" {
		t.Fatalf("unexpected content: %s", raw)
	}
	args, err := os.ReadFile(filepath.Join(tg.Cwd, "args.txt"))
	if err != nil {
		t.Fatal(err)
	}
	want := strings.Join([]string{"-p", "--resume", sid, "--input-format", "stream-json", "--output-format", "stream-json", "--verbose",
		"--permission-mode", "plan", "--permission-prompt-tool", "stdio", "--model", "opus", "--effort", "high", "--max-budget-usd", "2.50"}, "\n") + "\n"
	if string(args) != want {
		t.Fatalf("arguments:\n%s\nwant:\n%s", args, want)
	}
	if !strings.Contains(all, "working") {
		t.Fatalf("assistant text missing from the feed:\n%s", all)
	}
	if strings.Contains(all, "shell noise") {
		t.Fatal("non-JSON output must not reach the feed")
	}
	rec.mu.Lock()
	defer rec.mu.Unlock()
	first, last := rec.updates[0], rec.updates[len(rec.updates)-1]
	if first.Run.Status != StatusRunning || last.Run.Status != StatusSucceeded || last.Event != nil {
		t.Fatalf("updates should start running and end succeeded: first %+v last %+v", first.Run, last.Run)
	}
	for _, u := range rec.updates {
		if len(u.Run.Events) != 0 {
			t.Fatal("published updates must not carry the whole event list")
		}
	}
}

func TestEveryPermissionModeReachesTheAgent(t *testing.T) {
	for _, mode := range PermissionModes {
		t.Run(mode, func(t *testing.T) {
			r := newRunner(t, &recorder{}, nil)
			tg := target(t)
			start, err := r.Start(context.Background(), tg, Request{Prompt: "x", PermissionMode: mode})
			if err != nil {
				t.Fatal(err)
			}
			if run := wait(t, r, start.ID); run.Status != StatusSucceeded || run.PermissionMode != mode {
				t.Fatalf("unexpected run %+v", run)
			}
			args, err := os.ReadFile(filepath.Join(tg.Cwd, "args.txt"))
			if err != nil {
				t.Fatal(err)
			}
			if !strings.Contains(string(args), "--permission-mode\n"+mode+"\n") {
				t.Fatalf("mode %s missing from the arguments:\n%s", mode, args)
			}
		})
	}
}

func TestRunFailures(t *testing.T) {
	for _, tc := range []struct{ mode, want string }{{"fail", "no such session"}, {"error", "reported an error"}} {
		t.Run(tc.mode, func(t *testing.T) {
			t.Setenv("FAKE_MODE", tc.mode)
			r := newRunner(t, nil, nil)
			start, err := r.Start(context.Background(), target(t), Request{Prompt: "hi"})
			if err != nil {
				t.Fatal(err)
			}
			run := wait(t, r, start.ID)
			if run.Status != StatusFailed || !strings.Contains(run.Error, tc.want) {
				t.Fatalf("got %s %q, want failed containing %q", run.Status, run.Error, tc.want)
			}
		})
	}
}

func TestCancelAndTimeout(t *testing.T) {
	t.Setenv("FAKE_MODE", "sleep")
	r := newRunner(t, nil, nil)
	start, err := r.Start(context.Background(), target(t), Request{Prompt: "hi"})
	if err != nil {
		t.Fatal(err)
	}
	if err := r.Cancel(start.ID); err != nil {
		t.Fatal(err)
	}
	if run := wait(t, r, start.ID); run.Status != StatusCancelled {
		t.Fatalf("got %s: %s", run.Status, run.Error)
	}

	r = newRunner(t, nil, func(c *Config) { c.Timeout = 300 * time.Millisecond })
	start, err = r.Start(context.Background(), target(t), Request{Prompt: "hi"})
	if err != nil {
		t.Fatal(err)
	}
	if run := wait(t, r, start.ID); run.Status != StatusTimedOut {
		t.Fatalf("got %s: %s", run.Status, run.Error)
	}
	if err := r.Cancel("nope"); !errors.Is(err, ErrNoRun) {
		t.Fatalf("got %v", err)
	}
}

func TestStartRejects(t *testing.T) {
	now := time.Now()
	r := newRunner(t, nil, func(c *Config) { c.Now = func() time.Time { return now } })
	good := target(t)
	cases := []struct {
		name string
		t    Target
		req  Request
		want error
	}{
		{"other tool", Target{Source: "codex", NativeID: sid, Cwd: good.Cwd}, Request{Prompt: "x"}, ErrInvalid},
		{"bad id", Target{Source: "claudecode", NativeID: "--help", Cwd: good.Cwd}, Request{Prompt: "x"}, ErrInvalid},
		{"relative cwd", Target{Source: "claudecode", NativeID: sid, Cwd: "tmp"}, Request{Prompt: "x"}, ErrInvalid},
		{"missing cwd", Target{Source: "claudecode", NativeID: sid, Cwd: "/no/such/dir"}, Request{Prompt: "x"}, ErrInvalid},
		{"empty prompt", good, Request{Prompt: "  "}, ErrInvalid},
		{"huge prompt", good, Request{Prompt: strings.Repeat("a", MaxPrompt+1)}, ErrInvalid},
		{"nul", good, Request{Prompt: "a\x00b"}, ErrInvalid},
		{"unknown mode", good, Request{Prompt: "x", PermissionMode: "yolo"}, ErrInvalid},
		{"dontAsk mode", good, Request{Prompt: "x", PermissionMode: "dontAsk"}, ErrInvalid},
		{"recently active", Target{SessionID: "s", Source: "claudecode", NativeID: sid, Cwd: good.Cwd, LastAt: now.Add(-30 * time.Second).UnixMilli()},
			Request{Prompt: "x"}, ErrActive},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			if _, err := r.Start(context.Background(), tc.t, tc.req); !errors.Is(err, tc.want) {
				t.Fatalf("got %v, want %v", err, tc.want)
			}
		})
	}

	missing := New(Config{Resolve: func(context.Context, string) string { return "" }})
	if _, err := missing.Start(context.Background(), good, Request{Prompt: "x"}); !errors.Is(err, ErrInvalid) {
		t.Fatalf("missing tool: got %v", err)
	}
}

func TestForceAndConcurrencyLimits(t *testing.T) {
	t.Setenv("FAKE_MODE", "sleep")
	now := time.Now()
	r := newRunner(t, nil, func(c *Config) { c.Now = func() time.Time { return now }; c.MaxRuns = 2 })
	defer r.Close()
	busy := target(t)
	busy.LastAt = now.Add(-10 * time.Second).UnixMilli()
	first, err := r.Start(context.Background(), busy, Request{Prompt: "x", Force: true})
	if err != nil {
		t.Fatalf("force should override the recent-activity guard: %v", err)
	}
	if _, err := r.Start(context.Background(), busy, Request{Prompt: "y", Force: true}); !errors.Is(err, ErrConflict) {
		t.Fatalf("second run in the same session: got %v", err)
	}
	other := target(t)
	other.SessionID = "claudecode:other"
	if _, err := r.Start(context.Background(), other, Request{Prompt: "x"}); err != nil {
		t.Fatal(err)
	}
	third := target(t)
	third.SessionID = "claudecode:third"
	if _, err := r.Start(context.Background(), third, Request{Prompt: "x"}); !errors.Is(err, ErrConflict) {
		t.Fatalf("over the limit: got %v", err)
	}
	if runs := r.ForSession(busy.SessionID); len(runs) != 1 || runs[0].ID != first.ID {
		t.Fatalf("unexpected session runs %+v", runs)
	}
}

func TestApprovalsArePutToTheUser(t *testing.T) {
	t.Setenv("FAKE_MODE", "ask")
	for _, tc := range []struct {
		decision, behavior string
		saves              bool
	}{{DecisionAllow, "allow", false}, {DecisionAllowAlways, "allow", true}, {DecisionDeny, "deny", false}} {
		t.Run(tc.decision, func(t *testing.T) {
			rec := &recorder{}
			r := newRunner(t, rec, nil)
			tg := target(t)
			start, err := r.Start(context.Background(), tg, Request{Prompt: "test it"})
			if err != nil {
				t.Fatal(err)
			}
			var asked Approval
			deadline := time.Now().Add(5 * time.Second)
			for time.Now().Before(deadline) {
				run, _ := r.Get(start.ID)
				if len(run.Approvals) == 1 {
					asked = run.Approvals[0]
					break
				}
				time.Sleep(10 * time.Millisecond)
			}
			if asked.ID != "req-1" || asked.Tool != "Bash" || asked.Input != `{"command":"npm test"}` || asked.Description != "Run the tests" {
				t.Fatalf("approval not shown as asked: %+v", asked)
			}
			// Only the allow rule is offered; the suggestion to change the session's mode is not.
			if strings.Join(asked.Rules, ",") != "Bash(npm test)" {
				t.Fatalf("rules %v", asked.Rules)
			}
			if err := r.Answer(start.ID, "req-9", Answer{Decision: DecisionAllow}); !errors.Is(err, ErrConflict) {
				t.Fatalf("unknown request: %v", err)
			}
			if err := r.Answer(start.ID, "req-1", Answer{Decision: "maybe"}); !errors.Is(err, ErrInvalid) {
				t.Fatalf("bad decision: %v", err)
			}
			if err := r.Answer(start.ID, "req-1", Answer{Decision: tc.decision}); err != nil {
				t.Fatal(err)
			}
			if err := r.Answer(start.ID, "req-1", Answer{Decision: tc.decision}); !errors.Is(err, ErrConflict) {
				t.Fatalf("second answer: %v", err)
			}
			run := wait(t, r, start.ID)
			if run.Status != StatusSucceeded || len(run.Approvals) != 0 {
				t.Fatalf("run %s with %d approvals left", run.Status, len(run.Approvals))
			}

			var ans struct {
				Type     string `json:"type"`
				Response struct {
					Subtype   string `json:"subtype"`
					RequestID string `json:"request_id"`
					Response  struct {
						Behavior    string            `json:"behavior"`
						Input       json.RawMessage   `json:"updatedInput"`
						Permissions []json.RawMessage `json:"updatedPermissions"`
						Message     string            `json:"message"`
					} `json:"response"`
				} `json:"response"`
			}
			raw, err := os.ReadFile(filepath.Join(tg.Cwd, "answer.json"))
			if err != nil || json.Unmarshal(raw, &ans) != nil {
				t.Fatalf("answer %s: %v", raw, err)
			}
			got := ans.Response.Response
			if ans.Type != "control_response" || ans.Response.Subtype != "success" || ans.Response.RequestID != "req-1" || got.Behavior != tc.behavior {
				t.Fatalf("answer %s", raw)
			}
			if tc.behavior == "allow" && string(got.Input) != `{"command":"npm test"}` {
				t.Fatalf("input not passed back: %s", raw)
			}
			if tc.behavior == "deny" && got.Message != DeniedMessage {
				t.Fatalf("deny message: %s", raw)
			}
			if saves := len(got.Permissions) == 1 && strings.Contains(string(got.Permissions[0]), `"ruleContent":"npm test"`); saves != tc.saves {
				t.Fatalf("saved rules %v, want %v: %s", saves, tc.saves, raw)
			}
			// An unsupported request gets an error reply instead of leaving the agent waiting.
			if other, _ := os.ReadFile(filepath.Join(tg.Cwd, "other.json")); !strings.Contains(string(other), `"subtype":"error"`) ||
				!strings.Contains(string(other), `"request_id":"other-1"`) {
				t.Fatalf("other reply %s", other)
			}
			// Stdin is closed after the result so the agent can exit.
			if _, err := os.Stat(filepath.Join(tg.Cwd, "eof.txt")); err != nil {
				t.Fatal("stdin was not closed after the result")
			}
			args, _ := os.ReadFile(filepath.Join(tg.Cwd, "args.txt"))
			if !strings.Contains(string(args), "--permission-prompt-tool\nstdio\n") {
				t.Fatalf("approvals not routed to Vigil:\n%s", args)
			}
		})
	}
	r := newRunner(t, nil, nil)
	if err := r.Answer("nope", "req-1", Answer{Decision: DecisionAllow}); !errors.Is(err, ErrNoRun) {
		t.Fatalf("unknown run: %v", err)
	}
}

func TestParseControl(t *testing.T) {
	if _, ok := parseControl([]byte(`{"type":"assistant","message":{}}`)); ok {
		t.Fatal("ordinary line read as control")
	}
	c, ok := parseControl([]byte(`{"type":"control_cancel_request","request_id":"r7"}`))
	if !ok || c.kind != "cancel" || c.id != "r7" {
		t.Fatalf("cancel: %+v", c)
	}
	c, ok = parseControl([]byte(`{"type":"control_request","request_id":"r8","request":{"subtype":"can_use_tool","tool_name":"Write"}}`))
	if !ok || c.kind != "ask" || string(c.ask.input) != "{}" || len(c.ask.pub.Rules) != 0 {
		t.Fatalf("ask without input: %+v", c)
	}
	if _, err := answerLine(c.ask, Answer{Decision: DecisionAllowAlways}); !errors.Is(err, ErrInvalid) {
		t.Fatalf("always allow without a rule: %v", err)
	}
}

func TestAlwaysAllowSavesTheEditedRule(t *testing.T) {
	c, _ := parseControl([]byte(`{"type":"control_request","request_id":"r1","request":{"subtype":"can_use_tool","tool_name":"Bash","input":{"command":"git fetch origin"},"permission_suggestions":[{"type":"addRules","rules":[{"toolName":"Bash","ruleContent":"git fetch origin"}],"behavior":"allow","destination":"localSettings"}]}}`))
	perms := func(a Answer) (string, error) {
		line, err := answerLine(c.ask, a)
		if err != nil {
			return "", err
		}
		var v struct {
			Response struct {
				Response struct {
					Permissions json.RawMessage `json:"updatedPermissions"`
				} `json:"response"`
			} `json:"response"`
		}
		if err := json.Unmarshal(line, &v); err != nil {
			t.Fatal(err)
		}
		return string(v.Response.Response.Permissions), nil
	}
	for _, tc := range []struct {
		a    Answer
		want string
	}{
		{Answer{Decision: DecisionAllowAlways}, `"ruleContent":"git fetch origin"`},
		{Answer{Decision: DecisionAllowAlways, Rule: "Bash(git fetch:*)"}, `[{"behavior":"allow","destination":"localSettings","rules":[{"ruleContent":"git fetch:*","toolName":"Bash"}],"type":"addRules"}]`},
		{Answer{Decision: DecisionAllowAlways, Rule: " Bash(git fetch:*) ", Scope: ScopeUser}, `"destination":"userSettings"`},
		{Answer{Decision: DecisionAllowAlways, Scope: ScopeUser}, `"destination":"userSettings"`},
		{Answer{Decision: DecisionAllowAlways, Rule: "Bash"}, `"rules":[{"toolName":"Bash"}]`},
	} {
		got, err := perms(tc.a)
		if err != nil || !strings.Contains(got, tc.want) {
			t.Errorf("%+v: got %s (%v), want %s", tc.a, got, err, tc.want)
		}
	}
	for _, a := range []Answer{
		{Decision: DecisionAllowAlways, Rule: "Write(src/**)"},          // another tool
		{Decision: DecisionAllowAlways, Rule: "Bash(git fetch:*"},       // unbalanced
		{Decision: DecisionAllowAlways, Rule: "Bash()"},                 // empty content
		{Decision: DecisionAllowAlways, Rule: "Bash(ls)\nWrite(x)"},     // more than one line
		{Decision: DecisionAllowAlways, Rule: "Ba sh(ls)"},              // not a tool name
		{Decision: DecisionAllowAlways, Rule: "Bash(ls)", Scope: "all"}, // unknown scope
	} {
		if _, err := perms(a); !errors.Is(err, ErrInvalid) {
			t.Errorf("%+v: want ErrInvalid, got %v", a, err)
		}
	}
}
