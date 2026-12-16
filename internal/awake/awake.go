// Package awake keeps the computer from idle-sleeping while agent sessions are active.
//
// It holds the operating system's own idle-sleep blocker (macOS `caffeinate -i`, Linux `systemd-inhibit`, Windows
// SetThreadExecutionState) only while records have arrived recently, and lets go once things go quiet. It cannot stop
// the sleep that closing a laptop lid on battery causes; nothing can.
package awake

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"sync"
	"time"
)

// Quiet is how long after the last new record the computer is still kept awake. Agents pause between steps, and a
// machine that sleeps mid-task loses the work in flight.
const Quiet = 10 * time.Minute

// Status is what the UI shows.
type Status struct {
	Enabled   bool   `json:"enabled"`   // the user's setting
	Holding   bool   `json:"holding"`   // sleep is being prevented right now
	Supported bool   `json:"supported"` // false when this system has no sleep blocker Vigil can use
	Detail    string `json:"detail"`    // one sentence for people
}

// Process is a running sleep blocker. Tests replace Start.
type Process interface{ Stop() }

// Keeper holds the setting and the blocker.
type Keeper struct {
	path      string
	lastAt    func() int64 // unix ms of the last ingested batch; 0 when none
	now       func() time.Time
	Start     func() (Process, error)
	supported bool

	mu      sync.Mutex
	enabled bool
	proc    Process
	lastErr string
}

type settings struct {
	KeepAwake bool `json:"keep_awake"`
}

// New loads the setting from dataDir. lastAt reports when records last arrived.
func New(dataDir string, lastAt func() int64) (*Keeper, error) {
	k := &Keeper{path: filepath.Join(dataDir, "settings.json"), lastAt: lastAt, now: time.Now, Start: startBlocker,
		supported: blockerSupported()}
	b, err := os.ReadFile(k.path)
	if errors.Is(err, os.ErrNotExist) {
		return k, nil
	}
	if err != nil {
		return nil, fmt.Errorf("awake: read settings: %w", err)
	}
	var s settings
	if err := json.Unmarshal(b, &s); err != nil {
		return nil, fmt.Errorf("awake: %s is not valid JSON: %w", k.path, err)
	}
	k.enabled = s.KeepAwake
	return k, nil
}

// SetEnabled saves the setting and applies it at once.
func (k *Keeper) SetEnabled(on bool) error {
	b, err := json.MarshalIndent(settings{KeepAwake: on}, "", "  ")
	if err != nil {
		return fmt.Errorf("awake: encode settings: %w", err)
	}
	tmp := k.path + ".tmp"
	if err := os.WriteFile(tmp, append(b, '\n'), 0o600); err != nil {
		return fmt.Errorf("awake: write settings: %w", err)
	}
	if err := os.Rename(tmp, k.path); err != nil {
		return fmt.Errorf("awake: save settings: %w", err)
	}
	k.mu.Lock()
	k.enabled = on
	k.mu.Unlock()
	k.Tick()
	return nil
}

// Tick starts or stops the blocker to match the setting and recent activity. Safe to call often.
func (k *Keeper) Tick() {
	k.mu.Lock()
	defer k.mu.Unlock()
	last := k.lastAt()
	active := last > 0 && k.now().Sub(time.UnixMilli(last)) < Quiet
	want := k.enabled && k.supported && active
	switch {
	case want && k.proc == nil:
		p, err := k.Start()
		if err != nil {
			k.lastErr = err.Error()
			return
		}
		k.proc, k.lastErr = p, ""
	case !want && k.proc != nil:
		k.proc.Stop()
		k.proc = nil
	}
}

// Run ticks until ctx is done, then releases the blocker.
func (k *Keeper) Run(ctx context.Context) {
	t := time.NewTicker(20 * time.Second)
	defer t.Stop()
	for {
		k.Tick()
		select {
		case <-ctx.Done():
			k.mu.Lock()
			if k.proc != nil {
				k.proc.Stop()
				k.proc = nil
			}
			k.mu.Unlock()
			return
		case <-t.C:
		}
	}
}

// Status reports the current state.
func (k *Keeper) Status() Status {
	k.mu.Lock()
	defer k.mu.Unlock()
	st := Status{Enabled: k.enabled, Holding: k.proc != nil, Supported: k.supported}
	switch {
	case !k.supported:
		st.Detail = "Not available on this system."
	case k.lastErr != "":
		st.Detail = "Could not prevent sleep: " + k.lastErr
	case st.Holding:
		st.Detail = "Agents are working: this computer will not go to sleep on its own."
	case k.enabled:
		st.Detail = "No agent has been active for 10 minutes: this computer may sleep as usual."
	default:
		st.Detail = "Off: this computer sleeps as usual, even while agents are working."
	}
	return st
}
