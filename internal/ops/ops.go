// Package ops holds maintenance operations: the process lock, snapshots and the start-at-login service.
package ops

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"time"

	"vigil/internal/store"
)

// ErrLocked reports that another Vigil process owns the data directory.
var ErrLocked = errors.New("another vigil process is using this data directory")

// Lock takes an exclusive lock on the data directory. The vault must have exactly one writer.
func Lock(dataDir string) (release func(), err error) {
	if err := os.MkdirAll(dataDir, 0o700); err != nil {
		return nil, fmt.Errorf("ops: create %s: %w", dataDir, err)
	}
	f, err := os.OpenFile(filepath.Join(dataDir, "LOCK"), os.O_CREATE|os.O_RDWR, 0o600)
	if err != nil {
		return nil, fmt.Errorf("ops: open lock: %w", err)
	}
	if err := lockFile(f); err != nil {
		f.Close()
		return nil, err
	}
	return func() { f.Close() }, nil
}

// Token returns the local API token, creating it on first use.
func Token(dataDir string) (string, error) {
	path := filepath.Join(dataDir, "token")
	if b, err := os.ReadFile(path); err == nil && len(strings.TrimSpace(string(b))) >= 32 {
		return strings.TrimSpace(string(b)), nil
	} else if err != nil && !errors.Is(err, os.ErrNotExist) {
		return "", fmt.Errorf("ops: read token: %w", err)
	}
	buf := make([]byte, 32)
	if _, err := rand.Read(buf); err != nil {
		return "", fmt.Errorf("ops: generate token: %w", err)
	}
	tok := hex.EncodeToString(buf)
	if err := os.WriteFile(path, []byte(tok+"\n"), 0o600); err != nil {
		return "", fmt.Errorf("ops: write token: %w", err)
	}
	return tok, nil
}

// Machine identifies this computer. The id never changes; the name is for people and can be edited.
type Machine struct {
	ID   string `json:"id"`
	Name string `json:"name"`
}

const maxMachineName = 60

func machinePath(dataDir string) string { return filepath.Join(dataDir, "machine.json") }

// LoadMachine returns this machine's identity, creating it on first use from a random id and the host name.
func LoadMachine(dataDir string) (Machine, error) {
	var m Machine
	b, err := os.ReadFile(machinePath(dataDir))
	if err == nil {
		if jerr := json.Unmarshal(b, &m); jerr == nil && m.ID != "" {
			return m, nil
		}
		return m, fmt.Errorf("ops: %s is damaged; delete it to get a new machine id", machinePath(dataDir))
	}
	if !errors.Is(err, os.ErrNotExist) {
		return m, fmt.Errorf("ops: read machine identity: %w", err)
	}
	buf := make([]byte, 8)
	if _, err := rand.Read(buf); err != nil {
		return m, fmt.Errorf("ops: generate machine id: %w", err)
	}
	host, herr := os.Hostname()
	if herr != nil || host == "" {
		host = "this machine"
	}
	m = Machine{ID: hex.EncodeToString(buf), Name: strings.TrimSuffix(host, ".local")}
	return m, saveMachine(dataDir, m)
}

// RenameMachine changes the display name and returns the updated identity.
func RenameMachine(dataDir, name string) (Machine, error) {
	name = strings.TrimSpace(name)
	if name == "" || len(name) > maxMachineName || strings.ContainsAny(name, "\n\r\t") {
		return Machine{}, fmt.Errorf("ops: machine name must be 1 to %d characters on one line", maxMachineName)
	}
	m, err := LoadMachine(dataDir)
	if err != nil {
		return m, err
	}
	m.Name = name
	return m, saveMachine(dataDir, m)
}

func saveMachine(dataDir string, m Machine) error {
	b, err := json.MarshalIndent(m, "", "  ")
	if err != nil {
		return fmt.Errorf("ops: encode machine identity: %w", err)
	}
	tmp := machinePath(dataDir) + ".tmp"
	if err := os.WriteFile(tmp, append(b, '\n'), 0o600); err != nil {
		return fmt.Errorf("ops: write machine identity: %w", err)
	}
	if err := os.Rename(tmp, machinePath(dataDir)); err != nil {
		return fmt.Errorf("ops: save machine identity: %w", err)
	}
	return nil
}

const snapshotKeep = 14

// Snapshot writes an index snapshot into dir, records it in the index metadata and prunes old snapshots.
// Snapshots are a convenience for fast recovery; the vault alone is enough to rebuild the index.
func Snapshot(ctx context.Context, st *store.Store, dir string, now time.Time) (string, error) {
	if err := os.MkdirAll(dir, 0o700); err != nil {
		return "", fmt.Errorf("ops: create %s: %w", dir, err)
	}
	path := filepath.Join(dir, "vigil-"+now.UTC().Format("20060102T150405Z")+".db")
	if err := st.Snapshot(ctx, path); err != nil {
		return "", err
	}
	rec, err := json.Marshal(map[string]any{"at": now.UnixMilli(), "path": path})
	if err != nil {
		return "", fmt.Errorf("ops: encode snapshot record: %w", err)
	}
	if err := st.SetMeta(ctx, "last_snapshot", string(rec)); err != nil {
		return "", err
	}
	old, err := filepath.Glob(filepath.Join(dir, "vigil-*.db"))
	if err != nil {
		return "", fmt.Errorf("ops: list snapshots: %w", err)
	}
	sort.Strings(old)
	for len(old) > snapshotKeep {
		if err := os.Remove(old[0]); err != nil {
			return "", fmt.Errorf("ops: prune snapshot: %w", err)
		}
		old = old[1:]
	}
	return path, nil
}
