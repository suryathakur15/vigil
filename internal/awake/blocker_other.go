//go:build !darwin && !linux && !windows

package awake

import "errors"

func blockerSupported() bool { return false }

func startBlocker() (Process, error) { return nil, errors.New("awake: not supported on this system") }
