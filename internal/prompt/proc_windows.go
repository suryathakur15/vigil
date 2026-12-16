//go:build windows

package prompt

import (
	"os"
	"os/exec"
	"path/filepath"
	"strconv"
	"syscall"
)

const createNoWindow = 0x08000000 // CREATE_NO_WINDOW

// ownProcessGroup starts cmd in its own process group, and makes cancelling stop the whole process tree, so that
// tools the agent started stop with it.
func ownProcessGroup(cmd *exec.Cmd) {
	// The daemon has no console when run as a service; without CREATE_NO_WINDOW each child would open one.
	cmd.SysProcAttr = &syscall.SysProcAttr{CreationFlags: syscall.CREATE_NEW_PROCESS_GROUP | createNoWindow, HideWindow: true}
	cmd.Cancel = func() error {
		// taskkill /T stops the children too; if it cannot run, at least stop the agent itself.
		kill := exec.Command(filepath.Join(os.Getenv("SystemRoot"), "System32", "taskkill.exe"), "/T", "/F", "/PID", strconv.Itoa(cmd.Process.Pid))
		kill.SysProcAttr = &syscall.SysProcAttr{CreationFlags: createNoWindow, HideWindow: true}
		if err := kill.Run(); err != nil {
			return cmd.Process.Kill()
		}
		return nil
	}
}
