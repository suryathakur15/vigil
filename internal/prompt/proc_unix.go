//go:build !windows

package prompt

import (
	"os/exec"
	"syscall"
)

// ownProcessGroup starts cmd in its own process group, and makes cancelling stop the whole group, so that tools the
// agent started stop with it.
func ownProcessGroup(cmd *exec.Cmd) {
	cmd.SysProcAttr = &syscall.SysProcAttr{Setpgid: true}
	cmd.Cancel = func() error { return syscall.Kill(-cmd.Process.Pid, syscall.SIGTERM) }
}
