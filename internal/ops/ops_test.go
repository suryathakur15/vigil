package ops

import (
	"context"
	"errors"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"vigil/internal/store"
)

func TestLockAllowsOneOwner(t *testing.T) {
	dir := t.TempDir()
	release, err := Lock(dir)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := Lock(dir); !errors.Is(err, ErrLocked) {
		t.Fatalf("second lock: %v", err)
	}
	release()
	release2, err := Lock(dir)
	if err != nil {
		t.Fatalf("lock after release: %v", err)
	}
	release2()
}

func TestTokenIsStableAndPrivate(t *testing.T) {
	dir := t.TempDir()
	a, err := Token(dir)
	if err != nil || len(a) != 64 {
		t.Fatalf("token: %q %v", a, err)
	}
	b, _ := Token(dir)
	if a != b {
		t.Fatal("token changed between calls")
	}
	fi, _ := os.Stat(filepath.Join(dir, "token"))
	if fi.Mode().Perm() != 0o600 {
		t.Fatalf("token mode = %v", fi.Mode().Perm())
	}
}

func TestSnapshotWritesPrunesAndRecords(t *testing.T) {
	ctx := context.Background()
	st, err := store.Open(filepath.Join(t.TempDir(), "vigil.db"), nil)
	if err != nil {
		t.Fatal(err)
	}
	defer st.Close()
	dir := t.TempDir()
	base := time.Date(2026, 12, 1, 0, 0, 0, 0, time.UTC)
	var last string
	for i := 0; i < snapshotKeep+3; i++ {
		if last, err = Snapshot(ctx, st, dir, base.Add(time.Duration(i)*time.Hour)); err != nil {
			t.Fatal(err)
		}
	}
	files, _ := filepath.Glob(filepath.Join(dir, "vigil-*.db"))
	if len(files) != snapshotKeep {
		t.Fatalf("kept %d snapshots, want %d", len(files), snapshotKeep)
	}
	if _, err := os.Stat(last); err != nil {
		t.Fatalf("newest snapshot was pruned: %v", err)
	}
	if v, _ := st.Meta(ctx, "last_snapshot"); !strings.Contains(v, filepath.Base(last)) {
		t.Fatalf("last_snapshot meta = %q", v)
	}
}

func TestPlistEscapesPathsAndKeepsDaemonAlive(t *testing.T) {
	p := Plist("/Apps/R&D/vigil", "/Users/x/.vigil", "127.0.0.1:7878")
	for _, want := range []string{"/Apps/R&amp;D/vigil", "<string>serve</string>", "<key>KeepAlive</key><true/>", "<key>RunAtLoad</key><true/>", "/Users/x/.vigil/logs/vigil.log", LaunchdLabel} {
		if !strings.Contains(p, want) {
			t.Fatalf("plist missing %q", want)
		}
	}
}

func TestSystemdUnitQuotesEveryWordAndRestarts(t *testing.T) {
	u := SystemdUnit("/opt/my apps/vigil", `/home/a"b/.vigil 100%$HOME`, "127.0.0.1:7878")
	for _, want := range []string{
		`ExecStart="/opt/my apps/vigil" "serve" "--background" "--home" "/home/a\"b/.vigil 100%%$$HOME" "--addr" "127.0.0.1:7878"`,
		"Restart=always",
		"WantedBy=default.target",
	} {
		if !strings.Contains(u, want) {
			t.Errorf("unit lacks %q:\n%s", want, u)
		}
	}
}

func TestWindowsArgRoundTripsThroughTheWindowsRules(t *testing.T) {
	for in, want := range map[string]string{
		"":                       `""`,
		"serve":                  "serve",
		`C:\Users\Ada\.vigil`:    `C:\Users\Ada\.vigil`,
		`C:\Users\Ada Lee\vigil`: `"C:\Users\Ada Lee\vigil"`,
		`a "quoted" b`:           `"a \"quoted\" b"`,
		`C:\dir with space\`:     `"C:\dir with space\\"`,
	} {
		if got := WindowsArg(in); got != want {
			t.Errorf("WindowsArg(%q) = %s, want %s", in, got, want)
		}
	}
}

func TestTaskXMLRunsOnBatteryForeverAndEscapesValues(t *testing.T) {
	x := TaskXML(`C:\Program Files\Vigil & Co\vigil.exe`, `C:\Users\Ada Lee\.vigil`, "127.0.0.1:7878", `PC\Ada`)
	for _, want := range []string{
		`<Command>C:\Program Files\Vigil &amp; Co\vigil.exe</Command>`,
		`<Arguments>serve --background --home &quot;C:\Users\Ada Lee\.vigil&quot; --addr 127.0.0.1:7878</Arguments>`,
		"<UserId>PC\\Ada</UserId>",
		"<DisallowStartIfOnBatteries>false</DisallowStartIfOnBatteries>",
		"<StopIfGoingOnBatteries>false</StopIfGoingOnBatteries>",
		"<ExecutionTimeLimit>PT0S</ExecutionTimeLimit>",
		"<RestartOnFailure>",
	} {
		if !strings.Contains(x, want) {
			t.Errorf("task lacks %q:\n%s", want, x)
		}
	}
	if strings.Contains(TaskXML("v.exe", "d", "a", ""), "<UserId>") {
		t.Error("an unknown user must leave UserId out")
	}
}
