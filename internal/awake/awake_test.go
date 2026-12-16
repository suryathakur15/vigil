package awake

import (
	"errors"
	"os"
	"path/filepath"
	"testing"
	"time"
)

type fakeProc struct{ stopped *int }

func (p fakeProc) Stop() { *p.stopped++ }

func rig(t *testing.T) (k *Keeper, last *int64, now *time.Time, started, stopped *int) {
	t.Helper()
	var l int64
	n := time.UnixMilli(1_800_000_000_000)
	var st, sp int
	k, err := New(t.TempDir(), func() int64 { return l })
	if err != nil {
		t.Fatal(err)
	}
	k.supported = true
	k.now = func() time.Time { return n }
	k.Start = func() (Process, error) { st++; return fakeProc{&sp}, nil }
	return k, &l, &n, &st, &sp
}

func TestHoldsOnlyWhileEnabledAndRecentlyActive(t *testing.T) {
	k, last, now, started, stopped := rig(t)
	*last = now.UnixMilli()
	k.Tick()
	if *started != 0 || k.Status().Holding {
		t.Fatal("held sleep while the setting is off")
	}
	if err := k.SetEnabled(true); err != nil {
		t.Fatal(err)
	}
	if *started != 1 || !k.Status().Holding {
		t.Fatalf("enabled with fresh activity: started=%d holding=%v", *started, k.Status().Holding)
	}
	k.Tick()
	k.Tick()
	if *started != 1 {
		t.Fatalf("started %d blockers, want one", *started)
	}
	*now = now.Add(Quiet - time.Second)
	k.Tick()
	if *stopped != 0 {
		t.Fatal("released before the quiet period ended")
	}
	*now = now.Add(2 * time.Second)
	k.Tick()
	if *stopped != 1 || k.Status().Holding {
		t.Fatalf("after the quiet period: stopped=%d holding=%v", *stopped, k.Status().Holding)
	}
	*last = now.UnixMilli() // an agent wakes up again
	k.Tick()
	if *started != 2 {
		t.Fatalf("new activity did not hold again: started=%d", *started)
	}
	if err := k.SetEnabled(false); err != nil {
		t.Fatal(err)
	}
	if *stopped != 2 || k.Status().Holding || k.Status().Enabled {
		t.Fatalf("turning it off: stopped=%d status=%+v", *stopped, k.Status())
	}
}

func TestSettingSurvivesRestartAndNothingIsHeldWithoutActivity(t *testing.T) {
	dir := t.TempDir()
	k, err := New(dir, func() int64 { return 0 })
	if err != nil {
		t.Fatal(err)
	}
	k.supported = true
	starts := 0
	k.Start = func() (Process, error) { starts++; return fakeProc{new(int)}, nil }
	if err := k.SetEnabled(true); err != nil {
		t.Fatal(err)
	}
	if starts != 0 {
		t.Fatal("held sleep with no session activity at all")
	}
	again, err := New(dir, func() int64 { return 0 })
	if err != nil || !again.Status().Enabled {
		t.Fatalf("after restart: %+v, err %v", again.Status(), err)
	}
	if fi, err := os.Stat(filepath.Join(dir, "settings.json")); err != nil || fi.Mode().Perm() != 0o600 {
		t.Fatalf("settings file: %v", err)
	}
}

func TestStartFailureIsReportedAndRetried(t *testing.T) {
	k, last, now, _, _ := rig(t)
	*last = now.UnixMilli()
	fail := true
	k.Start = func() (Process, error) {
		if fail {
			return nil, errors.New("no such file")
		}
		return fakeProc{new(int)}, nil
	}
	if err := k.SetEnabled(true); err != nil {
		t.Fatal(err)
	}
	if st := k.Status(); st.Holding || st.Detail == "" || st.Detail[:5] != "Could" {
		t.Fatalf("status after a failed start = %+v", st)
	}
	fail = false
	k.Tick()
	if !k.Status().Holding {
		t.Fatal("did not retry after the failure")
	}
}

func TestDamagedSettingsFileIsAnError(t *testing.T) {
	dir := t.TempDir()
	if err := os.WriteFile(filepath.Join(dir, "settings.json"), []byte("{"), 0o600); err != nil {
		t.Fatal(err)
	}
	if _, err := New(dir, func() int64 { return 0 }); err == nil {
		t.Fatal("damaged settings accepted")
	}
}
