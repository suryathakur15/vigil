package api

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"testing"

	"vigil/internal/awake"
	"vigil/internal/launch"
	"vigil/internal/ops"
	"vigil/internal/store"
	"vigil/internal/update"
)

func sessionCost(t *testing.T, r *rig) int64 {
	t.Helper()
	var out struct {
		Session store.Session `json:"session"`
	}
	res := r.get("/api/v1/sessions/" + url.PathEscape("claudecode:S1"))
	if err := json.Unmarshal(res.Data, &out); err != nil {
		t.Fatalf("decode session: %v", err)
	}
	return out.Session.CostMicros
}

func TestSavingPricesRecomputesStoredCostsAndPersists(t *testing.T) {
	r := newRig(t)
	if got := sessionCost(t, r); got != 33_000 { // 1000 in × $3/M + 2000 out × $15/M
		t.Fatalf("cost before = %d, want 33000", got)
	}
	res := r.do(http.MethodPut, "/api/v1/settings/prices", `{"models":[{"match":"Sonnet","provider":"Anthropic","input":1,"output":2,"cache_read":0,"cache_write":0}]}`, nil)
	if res.status != http.StatusOK {
		t.Fatalf("put status = %d (%+v)", res.status, res.Error)
	}
	var view pricesView
	if err := json.Unmarshal(res.Data, &view); err != nil {
		t.Fatal(err)
	}
	if len(view.Overrides) != 1 || view.Overrides[0].Match != "sonnet" || !view.Editable || len(view.Bundled) == 0 {
		t.Fatalf("view = %+v", view)
	}
	if got := sessionCost(t, r); got != 5_000 { // 1000 × $1/M + 2000 × $2/M
		t.Fatalf("cost after = %d, want 5000", got)
	}
	var msgs []store.Message
	if err := json.Unmarshal(r.get("/api/v1/sessions/"+url.PathEscape("claudecode:S1")+"/messages").Data, &msgs); err != nil {
		t.Fatal(err)
	}
	if len(msgs) != 2 || msgs[0].Usage != nil || msgs[1].Usage == nil || msgs[1].Usage.CostMicros != 5_000 || msgs[1].Usage.Out != 2000 {
		t.Fatalf("message usage = %+v", msgs)
	}
	saved, err := os.ReadFile(filepath.Join(filepath.Dir(r.st.Path()), "..", "prices.json"))
	if err != nil || !json.Valid(saved) {
		t.Fatalf("saved file: %v %q", err, saved)
	}
	// Removing the override returns to the bundled price.
	if res := r.do(http.MethodPut, "/api/v1/settings/prices", `{"models":[]}`, nil); res.status != http.StatusOK {
		t.Fatalf("clear status = %d", res.status)
	}
	if got := sessionCost(t, r); got != 33_000 {
		t.Fatalf("cost after clearing = %d, want 33000", got)
	}
}

func TestBadPricesAreRejectedAndChangeNothing(t *testing.T) {
	r := newRig(t)
	for name, body := range map[string]string{
		"not json":       `{`,
		"missing models": `{}`,
		"unknown field":  `{"models":[],"extra":1}`,
		"empty match":    `{"models":[{"match":" ","input":1,"output":1}]}`,
		"negative price": `{"models":[{"match":"x","input":-1,"output":1}]}`,
		"absurd price":   `{"models":[{"match":"x","input":1e9,"output":1}]}`,
	} {
		if res := r.do(http.MethodPut, "/api/v1/settings/prices", body, nil); res.status != http.StatusBadRequest {
			t.Errorf("%s: status = %d, want 400", name, res.status)
		}
	}
	if got := sessionCost(t, r); got != 33_000 {
		t.Fatalf("cost changed to %d", got)
	}
	if res := r.do(http.MethodPut, "/api/v1/settings/prices", `{"models":[]}`, func(q *http.Request) { q.Header.Del("X-Vigil-Request") }); res.status != http.StatusForbidden {
		t.Fatalf("write without header: status = %d, want 403", res.status)
	}
}

func TestTailReturnsTheLastMessagesOldestFirst(t *testing.T) {
	r := newRig(t)
	base := "/api/v1/sessions/" + url.PathEscape("claudecode:S1") + "/messages"
	var msgs []store.Message
	if err := json.Unmarshal(r.get(base+"?tail=1").Data, &msgs); err != nil {
		t.Fatal(err)
	}
	if len(msgs) != 1 || msgs[0].Role != "assistant" || len(msgs[0].Parts) != 1 {
		t.Fatalf("tail=1 gave %+v", msgs)
	}
	if err := json.Unmarshal(r.get(base+"?tail=50").Data, &msgs); err != nil {
		t.Fatal(err)
	}
	if len(msgs) != 2 || msgs[0].Seq >= msgs[1].Seq {
		t.Fatalf("tail=50 gave %+v", msgs)
	}
	if res := r.get(base + "?tail=1&after=1"); res.status != http.StatusBadRequest {
		t.Fatalf("tail with after: status = %d, want 400", res.status)
	}
}

func TestMachineIsReportedAndCanBeRenamed(t *testing.T) {
	r := newRig(t)
	var health struct {
		Machine ops.Machine   `json:"machine"`
		Update  update.Status `json:"update"`
	}
	if err := json.Unmarshal(r.get("/api/v1/health").Data, &health); err != nil || health.Machine.ID == "" {
		t.Fatalf("health machine = %+v, err %v", health.Machine, err)
	}
	if health.Update.Current != "1.0.2" || health.Update.Enabled {
		t.Fatalf("health update = %+v (the check must start off)", health.Update)
	}
	res := r.do(http.MethodPut, "/api/v1/settings/machine", `{"name":"Home laptop"}`, nil)
	var m ops.Machine
	if err := json.Unmarshal(res.Data, &m); err != nil || res.status != http.StatusOK || m.Name != "Home laptop" || m.ID != health.Machine.ID {
		t.Fatalf("rename: status %d, %+v, err %v", res.status, m, err)
	}
	if err := json.Unmarshal(r.get("/api/v1/settings/machine").Data, &m); err != nil || m.Name != "Home laptop" {
		t.Fatalf("after rename: %+v, err %v", m, err)
	}
	for _, body := range []string{`{}`, `{"name":""}`, `{"name":"a","id":"x"}`, `{"name":"two\nlines"}`} {
		if res := r.do(http.MethodPut, "/api/v1/settings/machine", body, nil); res.status != http.StatusBadRequest {
			t.Errorf("%s: status %d, want 400", body, res.status)
		}
	}
}

type fakeLauncher struct{ got []launch.Request }

func (f *fakeLauncher) Tools(context.Context) []launch.ToolStatus {
	return []launch.ToolStatus{{Tool: launch.Tool{ID: "claudecode", Name: "Claude Code", Prompt: true}, Available: true}}
}

func (f *fakeLauncher) Launch(_ context.Context, req launch.Request) (launch.Result, error) {
	f.got = append(f.got, req)
	if req.Tool != "claudecode" {
		return launch.Result{}, fmt.Errorf("%w: unknown tool %q", launch.ErrInvalid, req.Tool)
	}
	return launch.Result{TmuxSession: "vigil-claude-abc123", AttachCommand: "tmux attach -t vigil-claude-abc123", TerminalOpened: req.OpenTerminal}, nil
}

func TestLaunchNeedsTokenAndWriteHeaderAndReportsBadRequestsPlainly(t *testing.T) {
	r := newRig(t)
	body := `{"tool":"claudecode","cwd":"/work/vigil","prompt":"add tests","open_terminal":true}`
	if res := r.do(http.MethodPost, "/api/v1/launch", body, func(q *http.Request) { q.Header.Del("Authorization") }); res.status != http.StatusUnauthorized {
		t.Fatalf("no token: status %d, want 401", res.status)
	}
	if res := r.do(http.MethodPost, "/api/v1/launch", body, func(q *http.Request) { q.Header.Del("X-Vigil-Request") }); res.status != http.StatusForbidden {
		t.Fatalf("no write header: status %d, want 403", res.status)
	}
	if res := r.do(http.MethodPost, "/api/v1/launch", body, func(q *http.Request) { q.Header.Set("Origin", "http://evil.example") }); res.status != http.StatusForbidden {
		t.Fatalf("foreign origin: status %d, want 403", res.status)
	}
	if len(r.launcher.got) != 0 {
		t.Fatalf("a refused request reached the launcher: %+v", r.launcher.got)
	}
	res := r.do(http.MethodPost, "/api/v1/launch", body, nil)
	var out launch.Result
	if err := json.Unmarshal(res.Data, &out); err != nil || res.status != http.StatusOK || out.TmuxSession != "vigil-claude-abc123" || !out.TerminalOpened {
		t.Fatalf("launch: status %d, %+v, err %v", res.status, out, err)
	}
	if len(r.launcher.got) != 1 || r.launcher.got[0].Prompt != "add tests" || r.launcher.got[0].Cwd != "/work/vigil" {
		t.Fatalf("launcher got %+v", r.launcher.got)
	}
	bad := r.do(http.MethodPost, "/api/v1/launch", `{"tool":"bash","cwd":"/"}`, nil)
	if bad.status != http.StatusBadRequest || bad.Error == nil || bad.Error.Message != `unknown tool "bash"` {
		t.Fatalf("bad tool: status %d, error %+v", bad.status, bad.Error)
	}
	if res := r.do(http.MethodPost, "/api/v1/launch", `{"tool":"claudecode","cwd":"/","command":"rm"}`, nil); res.status != http.StatusBadRequest {
		t.Fatalf("unknown field: status %d, want 400", res.status)
	}
	var tools []launch.ToolStatus
	if err := json.Unmarshal(r.get("/api/v1/launch/tools").Data, &tools); err != nil || len(tools) != 1 || !tools[0].Available {
		t.Fatalf("tools = %+v, err %v", tools, err)
	}
}

type fakeAwake struct{ st awake.Status }

func (f *fakeAwake) Status() awake.Status { return f.st }
func (f *fakeAwake) SetEnabled(on bool) error {
	f.st.Enabled, f.st.Holding = on, on
	return nil
}

func TestKeepAwakeSettingCanBeReadAndChanged(t *testing.T) {
	r := newRig(t)
	var st awake.Status
	if err := json.Unmarshal(r.get("/api/v1/settings/awake").Data, &st); err != nil || st.Enabled || !st.Supported {
		t.Fatalf("initial = %+v, err %v", st, err)
	}
	res := r.do(http.MethodPut, "/api/v1/settings/awake", `{"enabled":true}`, nil)
	if err := json.Unmarshal(res.Data, &st); err != nil || res.status != http.StatusOK || !st.Enabled || !st.Holding {
		t.Fatalf("after enabling: status %d, %+v, err %v", res.status, st, err)
	}
	for _, body := range []string{`{}`, `{"enabled":"yes"}`, `{"enabled":true,"x":1}`} {
		if res := r.do(http.MethodPut, "/api/v1/settings/awake", body, nil); res.status != http.StatusBadRequest {
			t.Errorf("%s: status %d, want 400", body, res.status)
		}
	}
	if res := r.do(http.MethodPut, "/api/v1/settings/awake", `{"enabled":false}`, func(q *http.Request) { q.Header.Del("X-Vigil-Request") }); res.status != http.StatusForbidden {
		t.Fatalf("without the write header: status %d, want 403", res.status)
	}
}

type fakeUpdates struct{ on bool }

func (f *fakeUpdates) Status() update.Status {
	if !f.on {
		return update.Status{Current: "1.0.2"}
	}
	return update.Status{Enabled: true, Current: "1.0.2", Latest: "1.0.3", Available: true, CheckedAt: 1}
}

func (f *fakeUpdates) SetEnabled(on bool) error { f.on = on; return nil }

func TestUpdateCheckIsOptIn(t *testing.T) {
	r := newRig(t)
	var st update.Status
	if err := json.Unmarshal(r.get("/api/v1/settings/updates").Data, &st); err != nil || st.Enabled || st.Available {
		t.Fatalf("default must be off: %+v %v", st, err)
	}
	if res := r.do(http.MethodPut, "/api/v1/settings/updates", `{"on":true}`, nil); res.status != http.StatusBadRequest {
		t.Fatalf("bad body: %d", res.status)
	}
	res := r.do(http.MethodPut, "/api/v1/settings/updates", `{"enabled":true}`, nil)
	if err := json.Unmarshal(res.Data, &st); err != nil || res.status != 200 || !st.Enabled || st.Latest != "1.0.3" {
		t.Fatalf("turn on: %d %+v %v", res.status, st, err)
	}
}
