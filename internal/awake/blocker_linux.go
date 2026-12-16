//go:build linux

package awake

import (
	"bytes"
	"fmt"
	"os/exec"
	"strings"
	"syscall"
	"time"
)

func inhibitor() string {
	p, err := exec.LookPath("systemd-inhibit")
	if err != nil {
		return ""
	}
	return p
}

func blockerSupported() bool { return inhibitor() != "" }

// inhibitProcess is a running systemd-inhibit; done closes when it exits.
type inhibitProcess struct {
	cmd  *exec.Cmd
	done chan struct{}
}

func (p inhibitProcess) Stop() {
	_ = p.cmd.Process.Kill() // already gone is fine
	<-p.done
}

// settle is how long systemd-inhibit must keep running to count as holding. Without logind (containers, WSL) it
// starts, fails to take the lock and exits at once.
const settle = 300 * time.Millisecond

func startBlocker() (Process, error) {
	bin := inhibitor()
	if bin == "" {
		return nil, fmt.Errorf("awake: systemd-inhibit not found")
	}
	cmd := exec.Command(bin, "--what=idle", "--who=Vigil", "--why=AI agents are working", "--mode=block", "sleep", "infinity")
	cmd.SysProcAttr = &syscall.SysProcAttr{Pdeathsig: syscall.SIGKILL} // released if Vigil dies without cleaning up
	var stderr bytes.Buffer
	cmd.Stderr = &stderr
	if err := cmd.Start(); err != nil {
		return nil, fmt.Errorf("awake: start systemd-inhibit: %w", err)
	}
	p := inhibitProcess{cmd: cmd, done: make(chan struct{})}
	go func() {
		_ = cmd.Wait() // its exit status says nothing beyond "it stopped"
		close(p.done)
	}()
	select {
	case <-p.done:
		return nil, fmt.Errorf("awake: systemd-inhibit could not hold the lock: %s", strings.TrimSpace(stderr.String()))
	case <-time.After(settle):
		return p, nil
	}
}
