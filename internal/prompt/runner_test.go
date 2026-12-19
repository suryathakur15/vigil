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
cat > "$PWD/stdin.json"
printf '%s\n' "$@" > "$PWD/args.txt"
case "$FAKE_MODE" in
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
		"--permission-mode", "plan", "--model", "opus", "--effort", "high", "--max-budget-usd", "2.50"}, "\n") + "\n"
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
