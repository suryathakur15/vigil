//go:build darwin

package awake

import (
	"fmt"
	"os"
	"os/exec"
	"strconv"
)

const caffeinate = "/usr/bin/caffeinate"

func blockerSupported() bool {
	fi, err := os.Stat(caffeinate)
	return err == nil && !fi.IsDir()
}

func startBlocker() (Process, error) {
	// -i: no idle sleep. -w: release on its own if this process dies without cleaning up.
	cmd := exec.Command(caffeinate, "-i", "-w", strconv.Itoa(os.Getpid()))
	if err := cmd.Start(); err != nil {
		return nil, fmt.Errorf("awake: start caffeinate: %w", err)
	}
	return cmdProcess{cmd}, nil
}
