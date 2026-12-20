package api

import (
	"bufio"
	"context"
	"encoding/json"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"net/url"
	"path/filepath"
	"strings"
	"testing"
	"testing/fstest"
	"time"

	"vigil/internal/awake"
	"vigil/internal/model"
	"vigil/internal/ops"
	"vigil/internal/pricing"
	"vigil/internal/source"
	"vigil/internal/source/claudecode"
	"vigil/internal/source/claudedesktop"
	"vigil/internal/store"
	"vigil/internal/vault"
)

const token = "test-token-0123456789abcdef0123456789abcdef"

type fakeIngest struct{}

func (fakeIngest) Backfilling() bool         { return false }
func (fakeIngest) SourceError(string) string { return "" }
func (fakeIngest) LastBatchAt() int64        { return 42 }

type rig struct {
	t        *testing.T
	launcher *fakeLauncher
	prompter *fakePrompter
	srv      *httptest.Server
	st       *store.Store
	v        *vault.Vault
	hub      *Hub
}

func newRig(t *testing.T) *rig {
	t.Helper()
	dir := t.TempDir()
	v, err := vault.Open(filepath.Join(dir, "vault"), vault.Options{})
	if err != nil {
		t.Fatal(err)
	}
	prices, _ := pricing.Load("")
	st, err := store.Open(filepath.Join(dir, "index", "vigil.db"), prices.Cost)
	if err != nil {
		t.Fatal(err)
	}
	rec := vault.Record{Source: "claudecode", Locator: "/x.jsonl", Key: "0", Raw: []byte(`{"original":"bytes"}`), ObservedAt: time.UnixMilli(5)}
	v.Append(&rec)
	v.Commit()
	const t0 = int64(1_800_000_000_000)
	_, err = st.Apply(context.Background(), store.Batch{LastSeq: 1, Items: []store.Item{{VaultSeq: 1, Muts: []model.Mutation{
		model.SessionUpsert{Source: "claudecode", NativeID: "S1", Title: "Vault work", Cwd: "/work/vigil", At: t0},
		model.MessageAdd{Source: "claudecode", SessionNativeID: "S1", NativeID: "u1", Role: model.RoleUser, At: t0,
			Parts: []model.Part{{Key: "0", Kind: model.KindText, Text: "please checksum every frame"}}},
		model.MessageAdd{Source: "claudecode", SessionNativeID: "S1", NativeID: "a1", Role: model.RoleAssistant, Model: "claude-sonnet-5", At: t0 + 1000,
			Usage: &model.Usage{In: 1000, Out: 2000}, Parts: []model.Part{{Key: "0", Kind: model.KindToolCall, ToolName: "Bash", ToolCallID: "t1", ToolInput: `{"command":"ls"}`}}},
		model.SessionUpsert{Source: "claudecode", NativeID: "S1/agent-a", ParentNativeID: "S1", Relation: model.RelationSubagent, At: t0},
		model.ClientUpdate{Source: "claudecode", NativeID: "S1", Client: "Claude Desktop"},
	}}}})
	if err != nil {
		t.Fatal(err)
	}
	hub := NewHub()
	fl := &fakeLauncher{}
	fp := &fakePrompter{}
	ui := fstest.MapFS{"index.html": {Data: []byte("<html>vigil-ui</html>")}, "assets/app.js": {Data: []byte("console.log(1)")}}
	s := New(Deps{Store: st, Vault: v, Sources: []source.Source{claudecode.New(filepath.Join(dir, "none")), claudedesktop.New(filepath.Join(dir, "none"))}, Ingest: fakeIngest{}, Prices: prices,
		Hub: hub, UI: ui, Version: "test", Token: token, DataDir: dir, PricesPath: filepath.Join(dir, "prices.json"), Launcher: fl, Prompter: fp, Awake: &fakeAwake{st: awake.Status{Supported: true}},
		Updates:       &fakeUpdates{},
		Machine:       func() (ops.Machine, error) { return ops.LoadMachine(dir) },
		RenameMachine: func(name string) (ops.Machine, error) { return ops.RenameMachine(dir, name) }, Log: slog.New(slog.NewTextHandler(io.Discard, nil)),
		Snapshot: func(context.Context) (string, error) { return filepath.Join(dir, "snap.db"), nil }})
	srv := httptest.NewServer(s)
	t.Cleanup(func() { srv.Close(); st.Close(); v.Close() })
	return &rig{t: t, srv: srv, st: st, v: v, hub: hub, launcher: fl, prompter: fp}
}

type resp struct {
	status int
	Data   json.RawMessage `json:"data"`
	Error  *struct {
		Code    string `json:"code"`
		Message string `json:"message"`
	} `json:"error"`
	Meta struct {
		NextCursor string `json:"next_cursor"`
	} `json:"meta"`
}

func (r *rig) do(method, path, body string, mod func(*http.Request)) resp {
	r.t.Helper()
	req, err := http.NewRequest(method, r.srv.URL+path, strings.NewReader(body))
	if err != nil {
		r.t.Fatal(err)
	}
	req.Header.Set("Authorization", "Bearer "+token)
	if method != http.MethodGet {
		req.Header.Set("X-Vigil-Request", "1")
	}
	if mod != nil {
		mod(req)
	}
	res, err := http.DefaultClient.Do(req)
	if err != nil {
		r.t.Fatal(err)
	}
	defer res.Body.Close()
	out := resp{status: res.StatusCode}
	b, _ := io.ReadAll(res.Body)
	if strings.HasPrefix(res.Header.Get("Content-Type"), "application/json") {
		if err := json.Unmarshal(b, &out); err != nil {
			r.t.Fatalf("%s %s: bad json %q: %v", method, path, b, err)
		}
	} else {
		out.Data = b
	}
	return out
}

func (r *rig) get(path string) resp { return r.do(http.MethodGet, path, "", nil) }

func TestRequestsAreRejectedWithoutTokenLoopbackHostOrWriteHeader(t *testing.T) {
	r := newRig(t)
	cases := []struct {
		name   string
		method string
		path   string
		mod    func(*http.Request)
		status int
		code   string
	}{
		{"no token", "GET", "/api/v1/sessions", func(q *http.Request) { q.Header.Del("Authorization") }, 401, "unauthorized"},
		{"wrong token", "GET", "/api/v1/sessions", func(q *http.Request) { q.Header.Set("Authorization", "Bearer nope") }, 401, "unauthorized"},
		{"rebinding host", "GET", "/api/v1/sessions", func(q *http.Request) { q.Host = "evil.example:7878" }, 403, "forbidden"},
		{"cross-site origin", "GET", "/api/v1/bootstrap", func(q *http.Request) { q.Header.Set("Origin", "https://evil.example") }, 403, "forbidden"},
		{"cross-site fetch of token", "GET", "/api/v1/bootstrap", func(q *http.Request) { q.Header.Set("Sec-Fetch-Site", "cross-site") }, 403, "forbidden"},
		{"write without header", "PATCH", "/api/v1/sessions/claudecode:S1", func(q *http.Request) { q.Header.Del("X-Vigil-Request") }, 403, "forbidden"},
		{"unknown route", "GET", "/api/v1/nope", nil, 404, "not_found"},
		{"unknown session", "GET", "/api/v1/sessions/claudecode:missing", nil, 404, "not_found"},
		{"bad number", "GET", "/api/v1/sessions?from=abc", nil, 400, "bad_request"},
		{"bad zone", "GET", "/api/v1/analytics/heatmap?tz=Mars/Olympus", nil, 400, "bad_request"},
		{"search without q", "GET", "/api/v1/search", nil, 400, "bad_request"},
		{"bad dimension", "GET", "/api/v1/analytics/breakdown?dim=secrets", nil, 400, "bad_request"},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			got := r.do(c.method, c.path, `{"archived":true}`, c.mod)
			if got.status != c.status || got.Error == nil || got.Error.Code != c.code || string(got.Data) != "null" {
				t.Fatalf("status %d error %+v data %s", got.status, got.Error, got.Data)
			}
		})
	}
}

func TestBootstrapGivesTokenToSameOriginOnly(t *testing.T) {
	r := newRig(t)
	got := r.do("GET", "/api/v1/bootstrap", "", func(q *http.Request) { q.Header.Del("Authorization") })
	var d struct{ Token, Version string }
	json.Unmarshal(got.Data, &d)
	if got.status != 200 || d.Token != token || d.Version != "test" {
		t.Fatalf("bootstrap: %d %+v", got.status, d)
	}
}

func TestSessionRoutesIncludingIdsWithSlashes(t *testing.T) {
	r := newRig(t)
	var list []store.Session
	got := r.get("/api/v1/sessions")
	json.Unmarshal(got.Data, &list)
	if len(list) != 1 || list[0].ID != "claudecode:S1" || list[0].Title != "Vault work" || list[0].CostMicros != 3000+30000 {
		t.Fatalf("list: %+v", list)
	}
	var one struct {
		Session  store.Session
		Children []store.Session
	}
	json.Unmarshal(r.get("/api/v1/sessions/"+url.PathEscape("claudecode:S1")).Data, &one)
	if one.Session.ID != "claudecode:S1" || len(one.Children) != 1 {
		t.Fatalf("get: %+v", one)
	}
	child := r.get("/api/v1/sessions/" + url.PathEscape("claudecode:S1/agent-a"))
	if child.status != 200 {
		t.Fatalf("subagent id with a slash: status %d %+v", child.status, child.Error)
	}
	var msgs []store.Message
	page := r.get("/api/v1/sessions/" + url.PathEscape("claudecode:S1") + "/messages?limit=1")
	json.Unmarshal(page.Data, &msgs)
	if len(msgs) != 1 || msgs[0].Role != "user" || page.Meta.NextCursor == "" {
		t.Fatalf("messages page 1: %+v cursor %q", msgs, page.Meta.NextCursor)
	}
	json.Unmarshal(r.get("/api/v1/sessions/"+url.PathEscape("claudecode:S1")+"/messages?after="+page.Meta.NextCursor).Data, &msgs)
	if len(msgs) != 1 || msgs[0].Parts[0].ToolName != "Bash" {
		t.Fatalf("messages page 2: %+v", msgs)
	}
	if got := r.get("/api/v1/sessions?limit=999999"); got.status != 200 {
		t.Fatalf("oversized limit must be clamped, got %d", got.status)
	}
}

func TestArchiveHidesButKeepsSession(t *testing.T) {
	r := newRig(t)
	id := url.PathEscape("claudecode:S1")
	if got := r.do("PATCH", "/api/v1/sessions/"+id, `{"archived":true}`, nil); got.status != 200 {
		t.Fatalf("patch: %d %+v", got.status, got.Error)
	}
	var list []store.Session
	json.Unmarshal(r.get("/api/v1/sessions").Data, &list)
	if len(list) != 0 {
		t.Fatal("archived session still listed")
	}
	json.Unmarshal(r.get("/api/v1/sessions?archived=1").Data, &list)
	if len(list) != 1 || !list[0].Archived {
		t.Fatalf("archived session was lost: %+v", list)
	}
	if got := r.do("PATCH", "/api/v1/sessions/"+id, `{"archived":true,"delete":true}`, nil); got.status != 400 {
		t.Fatalf("unknown fields must be rejected: %d", got.status)
	}
}

func TestRawSearchAnalyticsAndVault(t *testing.T) {
	r := newRig(t)
	var raw struct {
		Seq uint64
		Raw string
	}
	json.Unmarshal(r.get("/api/v1/raw/1").Data, &raw)
	if raw.Seq != 1 || raw.Raw != `{"original":"bytes"}` {
		t.Fatalf("raw: %+v", raw)
	}
	if got := r.get("/api/v1/raw/999"); got.status != 404 {
		t.Fatalf("missing raw: %d", got.status)
	}
	var hits []store.Hit
	json.Unmarshal(r.get("/api/v1/search?q=checksum").Data, &hits)
	if len(hits) != 1 || !strings.Contains(hits[0].Snippet, "\x01checksum\x02") {
		t.Fatalf("search: %+v", hits)
	}
	var ov struct{ Current, Previous store.Totals }
	json.Unmarshal(r.get("/api/v1/analytics/overview").Data, &ov)
	if ov.Current.Messages != 2 || ov.Current.TokensOut != 2000 || ov.Current.Sessions != 1 {
		t.Fatalf("overview: %+v", ov)
	}
	for _, p := range []string{"/analytics/timeseries?bucket=hour&group=model", "/analytics/breakdown?dim=model", "/analytics/tools",
		"/analytics/heatmap?tz=Asia/Kolkata", "/analytics/hours", "/facts", "/projects", "/sources", "/models", "/vault/status", "/health"} {
		if got := r.get("/api/v1" + p); got.status != 200 || got.Error != nil || len(got.Data) < 2 {
			t.Fatalf("%s: status %d error %+v data %s", p, got.status, got.Error, got.Data)
		}
	}
	var models []struct {
		ID     string
		Priced bool
	}
	json.Unmarshal(r.get("/api/v1/models").Data, &models)
	if len(models) != 1 || models[0].ID != "claude-sonnet-5" || !models[0].Priced {
		t.Fatalf("models: %+v", models)
	}
	var ver struct {
		OK      bool
		Records uint64
	}
	json.Unmarshal(r.do("POST", "/api/v1/vault/verify", "", nil).Data, &ver)
	if !ver.OK || ver.Records != 1 {
		t.Fatalf("verify: %+v", ver)
	}
	var status struct {
		LastVerify *struct{ OK bool } `json:"last_verify"`
	}
	json.Unmarshal(r.get("/api/v1/vault/status").Data, &status)
	if status.LastVerify == nil || !status.LastVerify.OK {
		t.Fatalf("verify result not remembered: %+v", status)
	}
}

func TestStreamDeliversEventsAndNeedsToken(t *testing.T) {
	r := newRig(t)
	res, err := http.Get(r.srv.URL + "/api/v1/stream")
	if err != nil {
		t.Fatal(err)
	}
	res.Body.Close()
	if res.StatusCode != 401 {
		t.Fatalf("stream without token: %d", res.StatusCode)
	}
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	req, _ := http.NewRequestWithContext(ctx, "GET", r.srv.URL+"/api/v1/stream?token="+token, nil)
	res, err = http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	defer res.Body.Close()
	sc := bufio.NewScanner(res.Body)
	next := func() string {
		for sc.Scan() {
			if strings.HasPrefix(sc.Text(), "event: ") {
				name := strings.TrimPrefix(sc.Text(), "event: ")
				sc.Scan()
				return name + " " + strings.TrimPrefix(sc.Text(), "data: ")
			}
		}
		t.Fatalf("stream ended: %v", sc.Err())
		return ""
	}
	if got := next(); !strings.HasPrefix(got, "hello ") {
		t.Fatalf("first event: %q", got)
	}
	r.hub.Publish(Event{Name: "sessions", Data: map[string]any{"ids": []string{"claudecode:S1"}, "new_messages": 1}})
	if got := next(); got != `sessions {"ids":["claudecode:S1"],"new_messages":1}` {
		t.Fatalf("event: %q", got)
	}
}

func TestSlowSubscriberIsDroppedNotBlocking(t *testing.T) {
	h := NewHub()
	ch := h.subscribe()
	done := make(chan struct{})
	go func() {
		for i := 0; i < 1000; i++ {
			h.Publish(Event{Name: "sessions", Data: i})
		}
		close(done)
	}()
	select {
	case <-done:
	case <-time.After(2 * time.Second):
		t.Fatal("publisher blocked on a subscriber that never reads")
	}
	n := 0
	for range ch { // closed by the hub when it fell behind
		n++
	}
	if n == 0 || n >= 1000 {
		t.Fatalf("subscriber received %d events; expected its buffer then a close", n)
	}
}

func TestUIServesAppShellWithCSPAndFallsBackForClientRoutes(t *testing.T) {
	r := newRig(t)
	for _, p := range []string{"/", "/sessions/claudecode%3AS1", "/analytics"} {
		res, err := http.Get(r.srv.URL + p)
		if err != nil {
			t.Fatal(err)
		}
		b, _ := io.ReadAll(res.Body)
		res.Body.Close()
		if res.StatusCode != 200 || !strings.Contains(string(b), "vigil-ui") || !strings.Contains(res.Header.Get("Content-Security-Policy"), "default-src 'self'") {
			t.Fatalf("%s: %d %q csp=%q", p, res.StatusCode, b, res.Header.Get("Content-Security-Policy"))
		}
	}
	res, _ := http.Get(r.srv.URL + "/assets/app.js")
	b, _ := io.ReadAll(res.Body)
	res.Body.Close()
	if string(b) != "console.log(1)" || !strings.Contains(res.Header.Get("Cache-Control"), "immutable") {
		t.Fatalf("asset: %q %q", b, res.Header.Get("Cache-Control"))
	}
}

func TestSourcesReportWhatAMetadataAdapterTags(t *testing.T) {
	r := newRig(t)
	var got []struct {
		ID       string `json:"id"`
		Name     string `json:"name"`
		Status   string `json:"status"`
		Kind     string `json:"kind"`
		Sessions int64  `json:"sessions"`
		Messages int64  `json:"messages"`
	}
	if err := json.Unmarshal(r.get("/api/v1/sources").Data, &got); err != nil {
		t.Fatal(err)
	}
	by := map[string]int{}
	for i, g := range got {
		by[g.ID] = i
	}
	cc, cd := got[by["claudecode"]], got[by["claudedesktop"]]
	if cc.Kind != "transcripts" || cc.Sessions != 2 || cc.Status != "ok" {
		t.Fatalf("claudecode = %+v", cc)
	}
	// The Desktop adapter reads no transcripts; it reports the sessions it tagged, not "no data".
	if cd.Kind != "metadata" || cd.Name != "Claude Desktop" || cd.Sessions != 1 || cd.Messages != 2 || cd.Status != "ok" {
		t.Fatalf("claudedesktop = %+v", cd)
	}
}

func TestFactsNameSessionsForPeopleAndLinkThem(t *testing.T) {
	r := newRig(t)
	var facts []struct {
		ID        string `json:"id"`
		Value     string `json:"value"`
		Detail    string `json:"detail"`
		SessionID string `json:"session_id"`
	}
	if err := json.Unmarshal(r.get("/api/v1/facts").Data, &facts); err != nil {
		t.Fatal(err)
	}
	by := map[string]int{}
	for i, f := range facts {
		by[f.ID] = i
	}
	i, ok := by["priciest"]
	if !ok {
		t.Fatalf("no priciest fact in %+v", facts)
	}
	f := facts[i]
	if f.SessionID != "claudecode:S1" || f.Detail != "Vault work · vigil" || strings.Contains(f.Detail, "claudecode:") {
		t.Fatalf("priciest = %+v", f)
	}
	if p, ok := by["top_project"]; ok && !strings.Contains(facts[p].Detail, "1 project") {
		t.Fatalf("subagent folders must not count as extra projects: %+v", facts[p])
	}
}

func TestDollars(t *testing.T) {
	for micros, want := range map[int64]string{0: "$0.00", 4_411_420_000: "$4,411.42", 999_990_000: "$999.99", 1_274_040_000: "$1,274.04",
		1_234_567_890_000: "$1,234,567.89", -2_500_000_000: "-$2,500.00"} {
		if got := dollars(micros); got != want {
			t.Errorf("dollars(%d) = %q, want %q", micros, got, want)
		}
	}
}
