//go:build windows

package awake

import (
	"fmt"
	"runtime"
	"syscall"
)

const (
	esContinuous     = 0x80000000
	esSystemRequired = 0x00000001
)

var setThreadExecutionState = syscall.NewLazyDLL("kernel32.dll").NewProc("SetThreadExecutionState")

func blockerSupported() bool { return setThreadExecutionState.Find() == nil }

// threadBlocker holds the request on one locked OS thread: Windows ties it to the thread that made it, and drops it
// when the thread or the process ends.
type threadBlocker struct{ stop chan struct{} }

func (b threadBlocker) Stop() { close(b.stop) }

func startBlocker() (Process, error) {
	if err := setThreadExecutionState.Find(); err != nil {
		return nil, fmt.Errorf("awake: SetThreadExecutionState: %w", err)
	}
	b := threadBlocker{stop: make(chan struct{})}
	started := make(chan error, 1)
	go func() {
		runtime.LockOSThread()
		defer runtime.UnlockOSThread()
		if r, _, err := setThreadExecutionState.Call(esContinuous | esSystemRequired); r == 0 {
			started <- fmt.Errorf("awake: SetThreadExecutionState: %w", err)
			return
		}
		started <- nil
		<-b.stop
		setThreadExecutionState.Call(esContinuous) // back to normal
	}()
	if err := <-started; err != nil {
		return nil, err
	}
	return b, nil
}
