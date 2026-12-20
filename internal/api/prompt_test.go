package api

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/url"
	"strings"
	"testing"

	"vigil/internal/prompt"
)

type fakePrompter struct {
	targets []prompt.Target
	reqs    []prompt.Request
	answers []string
}

func (f *fakePrompter) Start(_ context.Context, t prompt.Target, req prompt.Request) (prompt.Run, error) {
	f.targets, f.reqs = append(f.targets, t), append(f.reqs, req)
	switch req.Prompt {
	case "busy":
		return prompt.Run{}, fmt.Errorf("%w: a prompt is already running in this session", prompt.ErrConflict)
	case "active":
		return prompt.Run{}, fmt.Errorf("%w: this session was active 5s ago", prompt.ErrActive)
	case "bad":
		return prompt.Run{}, fmt.Errorf("%w: the prompt is empty", prompt.ErrInvalid)
	}
	return prompt.Run{ID: "r1", SessionID: t.SessionID, Prompt: req.Prompt, Status: prompt.StatusRunning}, nil
}

func (f *fakePrompter) Get(id string) (prompt.Run, error) {
	if id != "r1" {
		return prompt.Run{}, prompt.ErrNoRun
	}
	return prompt.Run{ID: "r1", Status: prompt.StatusCancelled, Events: []prompt.Event{{Seq: 1, Kind: prompt.KindText, Text: "hi"}}}, nil
}

func (f *fakePrompter) ForSession(id string) []prompt.Run {
	return []prompt.Run{{ID: "r1", SessionID: id}}
}

func (f *fakePrompter) List() []prompt.Run {
	return []prompt.Run{{ID: "r1", SessionID: "claudecode:S1", Status: prompt.StatusRunning, Approvals: []prompt.Approval{{ID: "q1", Tool: "Bash"}}}}
}

func (f *fakePrompter) Answer(runID, requestID string, a prompt.Answer) error {
	decision := a.Decision
	switch {
	case runID != "r1":
		return prompt.ErrNoRun
	case requestID != "q1":
		return fmt.Errorf("%w: that request is no longer waiting for an answer", prompt.ErrConflict)
	case decision != prompt.DecisionAllow:
		return fmt.Errorf("%w: decision must be one of allow, allow_always, deny", prompt.ErrInvalid)
	}
	f.answers = append(f.answers, requestID+"="+decision+a.Rule+a.Scope)
	return nil
}

func (f *fakePrompter) Cancel(id string) error {
	if id != "r1" {
		return prompt.ErrNoRun
	}
	return nil
}

func TestSendPrompt(t *testing.T) {
	r := newRig(t)
	path := "/api/v1/sessions/" + url.PathEscape("claudecode:S1")

	res := r.do(http.MethodPost, path+"/prompt", `{"prompt":"continue","permission_mode":"plan","force":true}`, nil)
	if res.status != 200 {
		t.Fatalf("status %d %+v", res.status, res.Error)
	}
	var run prompt.Run
	if err := json.Unmarshal(res.Data, &run); err != nil || run.ID != "r1" {
		t.Fatalf("bad run %s: %v", res.Data, err)
	}
	// The folder and native id come from the index, not from the request.
	got := r.prompter.targets[0]
	if got.SessionID != "claudecode:S1" || got.NativeID != "S1" || got.Cwd != "/work/vigil" || got.Source != "claudecode" {
		t.Fatalf("unexpected target %+v", got)
	}
	if req := r.prompter.reqs[0]; req.PermissionMode != "plan" || !req.Force {
		t.Fatalf("unexpected request %+v", req)
	}

	cases := []struct {
		name, method, path, body string
		mod                      func(*http.Request)
		status                   int
		code                     string
	}{
		{"unknown field", "POST", path + "/prompt", `{"prompt":"x","cwd":"/etc"}`, nil, 400, "bad_request"},
		{"invalid", "POST", path + "/prompt", `{"prompt":"bad"}`, nil, 400, "bad_request"},
		{"conflict", "POST", path + "/prompt", `{"prompt":"busy"}`, nil, 409, "conflict"},
		{"active", "POST", path + "/prompt", `{"prompt":"active"}`, nil, 409, "session_active"},
		{"unknown session", "POST", "/api/v1/sessions/claudecode:missing/prompt", `{"prompt":"x"}`, nil, 404, "not_found"},
		{"no write header", "POST", path + "/prompt", `{"prompt":"x"}`, func(q *http.Request) { q.Header.Del("X-Vigil-Request") }, 403, "forbidden"},
		{"cross origin", "POST", path + "/prompt", `{"prompt":"x"}`, func(q *http.Request) { q.Header.Set("Origin", "https://evil.example") }, 403, "forbidden"},
		{"unknown run", "GET", "/api/v1/prompt-runs/nope", "", nil, 404, "not_found"},
		{"cancel unknown run", "POST", "/api/v1/prompt-runs/nope/cancel", "", nil, 404, "not_found"},
		{"approve unknown run", "POST", "/api/v1/prompt-runs/nope/approve", `{"request_id":"q1","decision":"allow"}`, nil, 404, "not_found"},
		{"approve answered request", "POST", "/api/v1/prompt-runs/r1/approve", `{"request_id":"q9","decision":"allow"}`, nil, 409, "conflict"},
		{"approve bad decision", "POST", "/api/v1/prompt-runs/r1/approve", `{"request_id":"q1","decision":"maybe"}`, nil, 400, "bad_request"},
		{"approve bad body", "POST", "/api/v1/prompt-runs/r1/approve", `{"decision":"allow"}`, nil, 400, "bad_request"},
		{"approve without write header", "POST", "/api/v1/prompt-runs/r1/approve", `{"request_id":"q1","decision":"allow"}`, func(q *http.Request) { q.Header.Del("X-Vigil-Request") }, 403, "forbidden"},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			res := r.do(tc.method, tc.path, tc.body, tc.mod)
			if res.status != tc.status || res.Error == nil || res.Error.Code != tc.code {
				t.Fatalf("got %d %+v, want %d %s", res.status, res.Error, tc.status, tc.code)
			}
		})
	}
	if n := len(r.prompter.targets); n != 4 { // ok + invalid + conflict + active reached the prompter; nothing else did
		t.Fatalf("prompter called %d times", n)
	}

	res = r.get("/api/v1/prompt-runs/r1")
	if err := json.Unmarshal(res.Data, &run); err != nil || len(run.Events) != 1 {
		t.Fatalf("run with events: %s %v", res.Data, err)
	}
	if res = r.do(http.MethodPost, "/api/v1/prompt-runs/r1/cancel", "", nil); res.status != 200 {
		t.Fatalf("cancel: %d", res.status)
	}
	if res = r.do(http.MethodPost, "/api/v1/prompt-runs/r1/approve", `{"request_id":"q1","decision":"allow","rule":"Bash(x:*)","scope":"user"}`, nil); res.status != 200 ||
		strings.Join(r.prompter.answers, ",") != "q1=allowBash(x:*)user" {
		t.Fatalf("approve: %d %v", res.status, r.prompter.answers)
	}
	var all []prompt.Run
	if err := json.Unmarshal(r.get("/api/v1/prompt-runs").Data, &all); err != nil || len(all) != 1 || len(all[0].Approvals) != 1 {
		t.Fatalf("all runs: %v %v", all, err)
	}
	var runs []prompt.Run
	if err := json.Unmarshal(r.get(path+"/prompt-runs").Data, &runs); err != nil || len(runs) != 1 {
		t.Fatalf("session runs: %v %v", runs, err)
	}
}
