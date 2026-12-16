//go:build darwin

package awake

import "os/exec"

// cmdProcess is a helper program that blocks sleep for as long as it runs.
type cmdProcess struct{ cmd *exec.Cmd }

func (p cmdProcess) Stop() {
	if p.cmd.Process != nil {
		_ = p.cmd.Process.Kill() // already gone is fine
		_ = p.cmd.Wait()         // reap it; its exit status says nothing
	}
}
