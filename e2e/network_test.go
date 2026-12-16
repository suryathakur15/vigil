//go:build e2e

package e2e

import (
	"context"
	"fmt"
	"io"
	"net"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"vigil/internal/testutil"
)

// sockets lists the network endpoints a process has open, as lsof prints them.
func sockets(t *testing.T, pid int) []string {
	t.Helper()
	out, err := exec.Command("lsof", "-nP", "-a", "-p", fmt.Sprint(pid), "-i").Output()
	if err != nil {
		if ee, ok := err.(*exec.ExitError); ok && ee.ExitCode() == 1 && len(out) == 0 {
			return nil // lsof exits 1 when the process has no sockets
		}
		t.Fatalf("lsof: %v", err)
	}
	var names []string
	for _, line := range strings.Split(strings.TrimSpace(string(out)), "\n")[1:] {
		f := strings.Fields(line)
		for i, col := range f {
			if (col == "TCP" || col == "UDP") && i+1 < len(f) {
				names = append(names, f[i+1])
			}
		}
	}
	return names
}

func loopbackOnly(name string) bool {
	for _, end := range strings.Split(name, "->") {
		host, _, err := net.SplitHostPort(end)
		if err != nil {
			return false
		}
		ip := net.ParseIP(strings.Trim(host, "[]"))
		if ip == nil || !ip.IsLoopback() { // "*" (all interfaces) is refused too
			return false
		}
	}
	return true
}

// The daemon must never open a connection to, or listen on, anything but loopback: during backfill, while idle and
// while serving requests.
func TestDaemonOpensOnlyLoopbackSockets(t *testing.T) {
	work := t.TempDir()
	bin := filepath.Join(work, "vigil")
	if out, err := exec.Command("go", "build", "-o", bin, "vigil/cmd/vigil").CombinedOutput(); err != nil {
		t.Fatalf("build: %v\n%s", err, out)
	}
	home, data := filepath.Join(work, "home"), filepath.Join(work, "data")
	if _, err := testutil.GenerateClaudeHome(home, testutil.GenOptions{Messages: 60_000, Seed: 3}); err != nil {
		t.Fatal(err)
	}
	ln, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	addr := ln.Addr().String()
	ln.Close()

	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	cmd := exec.CommandContext(ctx, bin, "serve")
	// Nothing from the developer's environment may point the daemon at real data.
	var env []string
	for _, kv := range os.Environ() {
		k, _, _ := strings.Cut(kv, "=")
		switch strings.ToUpper(k) {
		case "CLAUDE_CONFIG_DIR", "CODEX_HOME", "XDG_CONFIG_HOME", "APPDATA", "LOCALAPPDATA", "USERPROFILE":
			continue
		}
		if !strings.HasPrefix(k, "VIGIL_") {
			env = append(env, kv)
		}
	}
	cmd.Env = append(env, "HOME="+home, "USERPROFILE="+home, "APPDATA="+filepath.Join(home, "AppData", "Roaming"),
		"XDG_CONFIG_HOME="+filepath.Join(home, ".config"), "VIGIL_HOME="+data, "VIGIL_ADDR="+addr)
	logs, err := os.Create(filepath.Join(work, "daemon.log"))
	if err != nil {
		t.Fatal(err)
	}
	defer logs.Close()
	cmd.Stdout, cmd.Stderr = logs, logs
	if err := cmd.Start(); err != nil {
		t.Fatal(err)
	}
	defer func() {
		cancel()
		_ = cmd.Wait() // killed by cancel; its exit status says nothing
	}()

	call := func(path string) (string, error) {
		tok, err := os.ReadFile(filepath.Join(data, "token"))
		if err != nil {
			return "", err
		}
		req, err := http.NewRequest(http.MethodGet, "http://"+addr+"/api/v1"+path, nil)
		if err != nil {
			return "", err
		}
		req.Header.Set("Authorization", "Bearer "+strings.TrimSpace(string(tok)))
		res, err := http.DefaultClient.Do(req)
		if err != nil {
			return "", err
		}
		defer res.Body.Close()
		b, err := io.ReadAll(res.Body)
		if res.StatusCode != http.StatusOK {
			return "", fmt.Errorf("%s: status %d", path, res.StatusCode)
		}
		return string(b), err
	}

	seen := map[string]bool{}
	sawBackfill, samples := false, 0
	deadline := time.Now().Add(3 * time.Minute)
	idleSince := time.Time{}
	for time.Now().Before(deadline) {
		for _, name := range sockets(t, cmd.Process.Pid) {
			seen[name] = true
			if !loopbackOnly(name) {
				t.Fatalf("daemon has a non-loopback socket: %s", name)
			}
		}
		samples++
		if body, err := call("/health"); err == nil {
			if strings.Contains(body, `"backfilling":true`) {
				sawBackfill = true
				idleSince = time.Time{}
			} else if idleSince.IsZero() {
				idleSince = time.Now()
				for _, p := range []string{"/sessions?limit=5", "/search?q=vault", "/analytics/overview", "/facts", "/sources", "/models", "/settings/prices"} {
					if _, err := call(p); err != nil {
						t.Fatal(err)
					}
				}
			} else if time.Since(idleSince) > 3*time.Second {
				break
			}
		}
		time.Sleep(50 * time.Millisecond)
	}
	if !sawBackfill {
		t.Fatal("never observed the daemon backfilling; the test did not cover ingest")
	}
	if len(seen) == 0 {
		t.Fatal("lsof reported no sockets at all; the check is not working")
	}
	t.Logf("%d samples; sockets seen: %d, all loopback", samples, len(seen))
}
