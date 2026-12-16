// Package pricing estimates the cost of token usage from a price table.
package pricing

import (
	"crypto/sha256"
	_ "embed"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"math"
	"os"
	"path/filepath"
	"strings"
	"sync"

	"vigil/internal/model"
)

//go:embed prices.json
var bundled []byte

// Entry is the price of one model family in US dollars per million tokens.
type Entry struct {
	Match      string  `json:"match"` // case-insensitive substring of the model id
	Provider   string  `json:"provider"`
	Input      float64 `json:"input"`
	Output     float64 `json:"output"`
	CacheRead  float64 `json:"cache_read"`
	CacheWrite float64 `json:"cache_write"`
}

type file struct {
	Version int     `json:"version"`
	Models  []Entry `json:"models"`
}

// Table is an ordered price list; the first matching entry wins. User overrides are checked before bundled entries.
// It is safe for concurrent use; overrides can be replaced while the daemon runs.
type Table struct {
	mu   sync.RWMutex
	user []Entry
	base []Entry
}

// Limits on a price list, so a bad file or request cannot produce absurd costs.
const (
	MaxEntries = 200
	maxMatch   = 100
	maxPrice   = 100_000 // dollars per million tokens
)

// Normalize validates entries and returns a cleaned copy (match lower-cased and trimmed).
func Normalize(in []Entry) ([]Entry, error) {
	if len(in) > MaxEntries {
		return nil, fmt.Errorf("too many entries (%d, limit %d)", len(in), MaxEntries)
	}
	out := make([]Entry, len(in))
	for i, e := range in {
		e.Match = strings.ToLower(strings.TrimSpace(e.Match))
		e.Provider = strings.TrimSpace(e.Provider)
		if e.Match == "" {
			return nil, fmt.Errorf("entry %d has an empty match", i+1)
		}
		if len(e.Match) > maxMatch || len(e.Provider) > maxMatch {
			return nil, fmt.Errorf("entry %q is too long", e.Match[:min(len(e.Match), 20)])
		}
		for _, p := range []float64{e.Input, e.Output, e.CacheRead, e.CacheWrite} {
			if p < 0 || p > maxPrice || p != p {
				return nil, fmt.Errorf("entry %q has a price outside 0–%d", e.Match, maxPrice)
			}
		}
		out[i] = e
	}
	return out, nil
}

func parse(b []byte) ([]Entry, error) {
	var f file
	if err := json.Unmarshal(b, &f); err != nil {
		return nil, err
	}
	return Normalize(f.Models)
}

// Load returns the bundled table with the user's overrides (if the file exists) placed first.
func Load(overridePath string) (*Table, error) {
	base, err := parse(bundled)
	if err != nil {
		return nil, fmt.Errorf("pricing: bundled table: %w", err)
	}
	t := &Table{base: base}
	if overridePath == "" {
		return t, nil
	}
	b, err := os.ReadFile(overridePath)
	if errors.Is(err, os.ErrNotExist) {
		return t, nil
	}
	if err != nil {
		return nil, fmt.Errorf("pricing: read %s: %w", overridePath, err)
	}
	user, err := parse(b)
	if err != nil {
		return nil, fmt.Errorf("pricing: %s: %w", overridePath, err)
	}
	t.user = user
	return t, nil
}

// Bundled returns the built-in entries.
func (t *Table) Bundled() []Entry {
	t.mu.RLock()
	defer t.mu.RUnlock()
	return append([]Entry{}, t.base...)
}

// Overrides returns the user's entries.
func (t *Table) Overrides() []Entry {
	t.mu.RLock()
	defer t.mu.RUnlock()
	return append([]Entry{}, t.user...)
}

// SetOverrides replaces the user's entries after validating them.
func (t *Table) SetOverrides(entries []Entry) error {
	clean, err := Normalize(entries)
	if err != nil {
		return fmt.Errorf("pricing: %w", err)
	}
	t.mu.Lock()
	t.user = clean
	t.mu.Unlock()
	return nil
}

// Fingerprint identifies the current prices; it changes whenever any price that affects costs changes.
func (t *Table) Fingerprint() string {
	t.mu.RLock()
	defer t.mu.RUnlock()
	b, err := json.Marshal([][]Entry{t.user, t.base})
	if err != nil {
		return "" // cannot happen: entries hold only strings and finite floats
	}
	sum := sha256.Sum256(b)
	return hex.EncodeToString(sum[:8])
}

// Save writes entries as the user's override file, replacing it atomically.
func Save(path string, entries []Entry) error {
	clean, err := Normalize(entries)
	if err != nil {
		return fmt.Errorf("pricing: %w", err)
	}
	b, err := json.MarshalIndent(file{Version: 1, Models: clean}, "", "  ")
	if err != nil {
		return fmt.Errorf("pricing: encode: %w", err)
	}
	tmp, err := os.CreateTemp(filepath.Dir(path), ".prices-*.json")
	if err != nil {
		return fmt.Errorf("pricing: create temporary file: %w", err)
	}
	defer os.Remove(tmp.Name()) //nolint:errcheck // gone after a successful rename
	if _, err := tmp.Write(append(b, '\n')); err != nil {
		tmp.Close()
		return fmt.Errorf("pricing: write %s: %w", tmp.Name(), err)
	}
	if err := tmp.Sync(); err != nil {
		tmp.Close()
		return fmt.Errorf("pricing: sync %s: %w", tmp.Name(), err)
	}
	if err := tmp.Close(); err != nil {
		return fmt.Errorf("pricing: close %s: %w", tmp.Name(), err)
	}
	if err := os.Chmod(tmp.Name(), 0o600); err != nil {
		return fmt.Errorf("pricing: set permissions: %w", err)
	}
	if err := os.Rename(tmp.Name(), path); err != nil {
		return fmt.Errorf("pricing: replace %s: %w", path, err)
	}
	return nil
}

// Lookup finds the entry for a model id.
func (t *Table) Lookup(modelID string) (Entry, bool) {
	id := strings.ToLower(modelID)
	if id == "" {
		return Entry{}, false
	}
	t.mu.RLock()
	defer t.mu.RUnlock()
	for _, list := range [][]Entry{t.user, t.base} {
		for _, e := range list {
			if strings.Contains(id, e.Match) {
				return e, true
			}
		}
	}
	return Entry{}, false
}

// Cost returns the estimated cost in micro-dollars; unknown models cost 0.
func (t *Table) Cost(modelID string, u model.Usage) int64 {
	e, ok := t.Lookup(modelID)
	if !ok {
		return 0
	}
	// dollars per million tokens × tokens = micro-dollars
	return int64(math.Round(float64(u.In)*e.Input + float64(u.Out)*e.Output + float64(u.CacheRead)*e.CacheRead + float64(u.CacheWrite)*e.CacheWrite))
}

// Provider guesses the provider of a model id, for display.
func (t *Table) Provider(modelID string) string {
	if e, ok := t.Lookup(modelID); ok && e.Provider != "" {
		return e.Provider
	}
	id := strings.ToLower(modelID)
	switch {
	case strings.Contains(id, "claude"):
		return "Anthropic"
	case strings.Contains(id, "gpt"), strings.HasPrefix(id, "o1"), strings.HasPrefix(id, "o3"), strings.HasPrefix(id, "o4"), strings.Contains(id, "codex"):
		return "OpenAI"
	case strings.Contains(id, "gemini"):
		return "Google"
	case strings.Contains(id, "grok"):
		return "xAI"
	case strings.Contains(id, "llama"), strings.Contains(id, "qwen"), strings.Contains(id, "mistral"), strings.Contains(id, "deepseek"):
		return "Open weights"
	}
	return ""
}
