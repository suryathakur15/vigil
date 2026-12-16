//go:build darwin

package ops

import (
	"errors"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"time"
)

// ServiceKind names the start-at-login mechanism for people.
const ServiceKind = "launchd agent"

func plistPath() (string, error) {
	home, err := os.UserHomeDir()
	if err != nil {
		return "", fmt.Errorf("ops: home directory: %w", err)
	}
	return filepath.Join(home, "Library", "LaunchAgents", LaunchdLabel+".plist"), nil
}

func launchctl(args ...string) (string, error) {
	out, err := exec.Command("/bin/launchctl", args...).CombinedOutput()
	return strings.TrimSpace(string(out)), err
}

// Install writes the launchd agent and starts it. The daemon then starts at login and restarts if it exits.
func Install(binary, dataDir, addr string) (string, error) {
	path, err := plistPath()
	if err != nil {
		return "", err
	}
	if err := os.MkdirAll(filepath.Join(dataDir, "logs"), 0o700); err != nil {
		return "", fmt.Errorf("ops: create log directory: %w", err)
	}
	if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
		return "", fmt.Errorf("ops: create LaunchAgents: %w", err)
	}
	if err := os.WriteFile(path, []byte(Plist(binary, dataDir, addr)), 0o644); err != nil {
		return "", fmt.Errorf("ops: write %s: %w", path, err)
	}
	domain := fmt.Sprintf("gui/%d", os.Getuid())
	_, _ = launchctl("bootout", domain+"/"+LaunchdLabel) // not loaded yet is fine
	// A service that was just booted out takes a moment to leave; bootstrap fails until it has.
	var out string
	for attempt := 0; attempt < 20; attempt++ {
		if out, err = launchctl("bootstrap", domain, path); err == nil {
			return path, nil
		}
		time.Sleep(500 * time.Millisecond)
	}
	return path, fmt.Errorf("ops: launchctl bootstrap: %s: %w", out, err)
}

// Uninstall stops the launchd agent and removes its definition. Data is left untouched.
func Uninstall(string) error {
	path, err := plistPath()
	if err != nil {
		return err
	}
	_, _ = launchctl("bootout", fmt.Sprintf("gui/%d/%s", os.Getuid(), LaunchdLabel)) // not loaded is fine
	if err := os.Remove(path); err != nil && !errors.Is(err, os.ErrNotExist) {
		return fmt.Errorf("ops: remove %s: %w", path, err)
	}
	return nil
}
