//go:build windows

package ops

import (
	"encoding/binary"
	"fmt"
	"os"
	"os/exec"
	"os/user"
	"path/filepath"
	"strings"
	"unicode/utf16"
)

// ServiceKind names the start-at-login mechanism for people.
const ServiceKind = "Task Scheduler task"

func schtasks(args ...string) (string, error) {
	bin := filepath.Join(os.Getenv("SystemRoot"), "System32", "schtasks.exe")
	out, err := exec.Command(bin, args...).CombinedOutput()
	return strings.TrimSpace(string(out)), err
}

// utf16File encodes s as UTF-16 little endian with a byte-order mark, the encoding schtasks expects for /XML.
func utf16File(s string) []byte {
	units := utf16.Encode([]rune(s))
	b := make([]byte, 2+2*len(units))
	b[0], b[1] = 0xFF, 0xFE
	for i, u := range units {
		binary.LittleEndian.PutUint16(b[2+2*i:], u)
	}
	return b
}

// Install registers the task and starts it. The daemon then starts at logon and restarts if it fails. The task
// definition is kept in the data directory for reference.
func Install(binary, dataDir, addr string) (string, error) {
	if err := os.MkdirAll(filepath.Join(dataDir, "logs"), 0o700); err != nil {
		return "", fmt.Errorf("ops: create log directory: %w", err)
	}
	name := ""
	if u, err := user.Current(); err == nil {
		name = u.Username
	}
	path := filepath.Join(dataDir, "vigil-task.xml")
	if err := os.WriteFile(path, utf16File(TaskXML(binary, dataDir, addr, name)), 0o600); err != nil {
		return "", fmt.Errorf("ops: write %s: %w", path, err)
	}
	_, _ = schtasks("/End", "/TN", TaskName) // a running copy from an earlier install; none is fine
	if out, err := schtasks("/Create", "/TN", TaskName, "/XML", path, "/F"); err != nil {
		return path, fmt.Errorf("ops: schtasks /Create: %s: %w", out, err)
	}
	if out, err := schtasks("/Run", "/TN", TaskName); err != nil {
		return path, fmt.Errorf("ops: schtasks /Run: %s: %w", out, err)
	}
	return path, nil
}

// Uninstall stops the task and removes it. Data is left untouched.
func Uninstall(dataDir string) error {
	_, _ = schtasks("/End", "/TN", TaskName) // not running is fine
	if out, err := schtasks("/Delete", "/TN", TaskName, "/F"); err != nil {
		if _, qerr := schtasks("/Query", "/TN", TaskName); qerr != nil {
			return nil // it was not installed
		}
		return fmt.Errorf("ops: schtasks /Delete: %s: %w", out, err)
	}
	_ = os.Remove(filepath.Join(dataDir, "vigil-task.xml")) // only a copy for reference
	return nil
}
