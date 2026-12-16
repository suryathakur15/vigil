//go:build linux

package ops

import (
	"errors"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
)

// ServiceKind names the start-at-login mechanism for people.
const ServiceKind = "systemd user service"

func unitPath() (string, error) {
	dir, err := os.UserConfigDir() // $XDG_CONFIG_HOME or ~/.config
	if err != nil {
		return "", fmt.Errorf("ops: config directory: %w", err)
	}
	return filepath.Join(dir, "systemd", "user", SystemdUnitName), nil
}

func systemctl(args ...string) (string, error) {
	bin, err := exec.LookPath("systemctl")
	if err != nil {
		return "", errors.New("ops: systemctl not found; this system does not use systemd, so start `vigil serve` from your own start-up script")
	}
	out, err := exec.Command(bin, append([]string{"--user"}, args...)...).CombinedOutput()
	return strings.TrimSpace(string(out)), err
}

// Install writes the systemd user unit, enables it and (re)starts it. The daemon then starts at login and restarts
// if it exits.
func Install(binary, dataDir, addr string) (string, error) {
	path, err := unitPath()
	if err != nil {
		return "", err
	}
	if err := os.MkdirAll(filepath.Join(dataDir, "logs"), 0o700); err != nil {
		return "", fmt.Errorf("ops: create log directory: %w", err)
	}
	if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
		return "", fmt.Errorf("ops: create %s: %w", filepath.Dir(path), err)
	}
	if err := os.WriteFile(path, []byte(SystemdUnit(binary, dataDir, addr)), 0o644); err != nil {
		return "", fmt.Errorf("ops: write %s: %w", path, err)
	}
	for _, args := range [][]string{{"daemon-reload"}, {"enable", SystemdUnitName}, {"restart", SystemdUnitName}} {
		if out, err := systemctl(args...); err != nil {
			return path, fmt.Errorf("ops: systemctl --user %s: %s: %w", strings.Join(args, " "), out, err)
		}
	}
	return path, nil
}

// Uninstall stops and disables the unit and removes its file. Data is left untouched.
func Uninstall(string) error {
	path, err := unitPath()
	if err != nil {
		return err
	}
	_, _ = systemctl("disable", "--now", SystemdUnitName) // not installed is fine
	if err := os.Remove(path); err != nil && !errors.Is(err, os.ErrNotExist) {
		return fmt.Errorf("ops: remove %s: %w", path, err)
	}
	_, _ = systemctl("daemon-reload")
	return nil
}
