package update

import (
	"context"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"
)

func TestNewerAndRelease(t *testing.T) {
	for _, tc := range []struct {
		a, b string
		want bool
	}{
		{"1.0.3", "1.0.2", true}, {"1.1.0", "1.0.9", true}, {"2.0.0", "1.99.99", true}, {"v1.0.10", "1.0.9", true},
		{"1.0.2", "1.0.2", false}, {"1.0.1", "1.0.2", false}, {"1.0.3-beta.1", "1.0.2", false}, {"x", "1.0.0", false},
	} {
		if got := Newer(tc.a, tc.b); got != tc.want {
			t.Errorf("Newer(%q, %q) = %v", tc.a, tc.b, got)
		}
	}
	for _, v := range []string{"v1.0.1-5-gabc123", "0.1.0-dev", "1.0", "01.0.0", ""} {
		if Release(v) {
			t.Errorf("Release(%q) = true", v)
		}
	}
}

func TestDevelopmentBuildsAndOptOutNeverCheck(t *testing.T) {
	if New("v1.0.1-5-gabc123", Options{}) != nil || New("0.1.0-dev", Options{}) != nil {
		t.Fatal("a development build must not check")
	}
	t.Setenv("VIGIL_NO_UPDATE_CHECK", "1")
	if New("1.0.2", Options{}) != nil {
		t.Fatal("VIGIL_NO_UPDATE_CHECK must turn the check off")
	}
	var nilChecker *Checker
	if st := nilChecker.Status(); st.Available {
		t.Fatal("a nil checker reports nothing")
	}
}

func TestCheckRemembersTheAnswer(t *testing.T) {
	var ua string
	latest := "1.0.3"
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		ua = r.Header.Get("User-Agent")
		_, _ = w.Write([]byte(`{"name":"vigil-dashboard","version":"` + latest + `"}`))
	}))
	defer srv.Close()
	dir := t.TempDir()
	now := time.UnixMilli(1_800_000_000_000)
	c := New("1.0.2", Options{URL: srv.URL, DataDir: dir, Now: func() time.Time { return now }})
	if st := c.Status(); st.Enabled || st.Available || st.Latest != "" || st.Current != "1.0.2" {
		t.Fatalf("before any check: %+v", st)
	}
	if err := c.SetEnabled(true); err != nil {
		t.Fatal(err)
	}
	if err := c.Check(context.Background()); err != nil {
		t.Fatal(err)
	}
	if st := c.Status(); !st.Available || st.Latest != "1.0.3" || st.CheckedAt != now.UnixMilli() {
		t.Fatalf("after check: %+v", st)
	}
	if ua != "vigil/1.0.2" {
		t.Fatalf("user agent %q: only the version may be sent", ua)
	}
	// A restart remembers the answer without asking again.
	again := New("1.0.2", Options{URL: "http://127.0.0.1:1", DataDir: dir})
	if st := again.Status(); !st.Enabled || !st.Available || st.Latest != "1.0.3" {
		t.Fatalf("after restart: %+v", st)
	}
	// Turned off, nothing is shown, and the choice survives a restart.
	if err := again.SetEnabled(false); err != nil {
		t.Fatal(err)
	}
	if st := New("1.0.2", Options{DataDir: dir}).Status(); st.Enabled || st.Available {
		t.Fatalf("after turning off: %+v", st)
	}
	_ = again.SetEnabled(true)
	// Once updated, nothing is offered.
	if st := New("1.0.3", Options{DataDir: dir}).Status(); st.Available {
		t.Fatalf("up to date: %+v", st)
	}
	latest = "nonsense"
	if err := c.Check(context.Background()); err == nil {
		t.Fatal("a bad answer must be an error")
	}
	if st := c.Status(); st.Latest != "1.0.3" {
		t.Fatal("a bad answer must not replace a good one")
	}
}

func TestRunMakesNoCallsUntilTurnedOn(t *testing.T) {
	calls := make(chan struct{}, 4)
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		calls <- struct{}{}
		_, _ = w.Write([]byte(`{"version":"1.0.3"}`))
	}))
	defer srv.Close()
	c := New("1.0.2", Options{URL: srv.URL, DataDir: t.TempDir()})
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	go c.Run(ctx)
	select {
	case <-calls:
		t.Fatal("checked while the setting is off")
	case <-time.After(200 * time.Millisecond):
	}
	if err := c.SetEnabled(true); err != nil {
		t.Fatal(err)
	}
	select {
	case <-calls:
	case <-time.After(5 * time.Second):
		t.Fatal("turning the check on did not check")
	}
}
