// Package claudedesktop reads Claude Desktop's own records of the Claude Code sessions it runs.
//
// Layout: <root>/<account>/<org>/local_<id>.json, one JSON object per session; deleted_<id> files are tombstones.
// Claude Desktop runs Claude Code, so each session's transcript is an ordinary Claude Code transcript (named by the
// record's cliSessionId) that the claudecode adapter already reads. This adapter therefore adds no messages: it tags
// those sessions as run from Claude Desktop and carries the title the user gave them there and whether they are
// archived there.
//
// A record file is mostly tool configuration (hundreds of kilobytes). Only the few fields Vigil uses are copied into
// the vault, as a small JSON object, and only when one of them changes.
package claudedesktop

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"regexp"
	"sync"
	"time"

	"vigil/internal/model"
	"vigil/internal/source"
	"vigil/internal/vault"
)

const (
	id       = "claudedesktop"
	interval = 30 * time.Second
	// maxFile caps how much of one record file is read; real files are a few hundred kilobytes.
	maxFile = 16 << 20
	// clientName is the app name stored on the sessions.
	clientName = "Claude Desktop"
)

// Source is the Claude Desktop adapter.
type Source struct {
	root string

	mu   sync.Mutex
	seen map[string]stamp // file -> size and modification time at the last read, to skip unchanged files
}

type stamp struct {
	size  int64
	mtime time.Time
}

// New returns an adapter reading the sessions directory at root
// (normally ~/Library/Application Support/Claude/claude-code-sessions).
func New(root string) *Source { return &Source{root: root, seen: map[string]stamp{}} }

// Client is the app name this adapter tags Claude Code sessions with.
func (s *Source) Client() string { return clientName }

func (s *Source) Info() source.Info {
	return source.Info{ID: id, Name: clientName, Provider: "Anthropic", Verified: true}
}

func (s *Source) Root() string { return s.root }

// Interval paces scans: the records change when a session is focused or renamed, not on every message.
func (s *Source) Interval() time.Duration { return interval }

// record is the part of a Claude Desktop session file that Vigil keeps. It is also the raw record stored in the vault.
type record struct {
	SessionID    string `json:"sessionId"`
	CliSessionID string `json:"cliSessionId"`
	Cwd          string `json:"cwd,omitempty"`
	CreatedAt    int64  `json:"createdAt,omitempty"`
	Model        string `json:"model,omitempty"`
	Title        string `json:"title,omitempty"`
	TitleSource  string `json:"titleSource,omitempty"`
	IsArchived   bool   `json:"isArchived"`
}

// Scan emits a record for each session file whose kept fields changed since they were last stored. A file that
// cannot be read or parsed is skipped and reported after the other files are scanned; it is tried again next scan.
func (s *Source) Scan(ctx context.Context, cp source.Checkpoints, emit source.Emit) error {
	files, err := filepath.Glob(filepath.Join(s.root, "*", "*", "local_*.json"))
	if err != nil {
		return fmt.Errorf("claudedesktop: list session files: %w", err)
	}
	var errs []error
	for _, f := range files {
		if err := ctx.Err(); err != nil {
			return err
		}
		if err := s.scanFile(ctx, f, cp, emit); err != nil {
			if errors.Is(err, errEmit) {
				return err
			}
			errs = append(errs, err)
		}
	}
	return errors.Join(errs...)
}

var errEmit = errors.New("claudedesktop: emit")

func (s *Source) scanFile(ctx context.Context, path string, cp source.Checkpoints, emit source.Emit) error {
	fi, err := os.Stat(path)
	if err != nil {
		return fmt.Errorf("claudedesktop: stat %s: %w", path, err)
	}
	st := stamp{size: fi.Size(), mtime: fi.ModTime()}
	s.mu.Lock()
	unchanged := s.seen[path] == st
	s.mu.Unlock()
	if unchanged {
		return nil
	}
	if fi.Size() > maxFile {
		return fmt.Errorf("claudedesktop: %s is %d bytes, larger than the %d byte limit", path, fi.Size(), maxFile)
	}
	data, err := os.ReadFile(path)
	if err != nil {
		return fmt.Errorf("claudedesktop: read %s: %w", path, err)
	}
	var r record
	if err := json.Unmarshal(data, &r); err != nil {
		return fmt.Errorf("claudedesktop: parse %s: %w", path, err)
	}
	raw, err := json.Marshal(r)
	if err != nil {
		return fmt.Errorf("claudedesktop: encode %s: %w", path, err)
	}
	sum := sha256.Sum256(raw)
	hash := hex.EncodeToString(sum[:8])
	prev, err := cp.Get(ctx, path)
	if err != nil {
		return fmt.Errorf("claudedesktop: read checkpoint %s: %w", path, err)
	}
	if prev != hash {
		if err := emit(vault.Record{Source: id, Locator: path, Key: hash, Cursor: hash, Raw: raw}); err != nil {
			return fmt.Errorf("%w: %s: %w", errEmit, path, err)
		}
	}
	s.mu.Lock()
	s.seen[path] = st
	s.mu.Unlock()
	return nil
}

var cliID = regexp.MustCompile(`^[A-Za-z0-9-]{1,64}$`)

// Normalize turns a stored record into a client update for the Claude Code session it describes.
//
// The model is not carried over: it is the model selected in the app, while the transcript records the model each
// reply actually used, which stays authoritative. Times are not carried over either; the transcript has them.
func (s *Source) Normalize(rec vault.Record) ([]model.Mutation, error) {
	var r record
	if err := json.Unmarshal(rec.Raw, &r); err != nil {
		return nil, fmt.Errorf("claudedesktop: parse record: %w", err)
	}
	if !cliID.MatchString(r.CliSessionID) {
		return nil, nil // a session that never started Claude Code has no transcript to tag
	}
	return []model.Mutation{model.ClientUpdate{
		Source:      "claudecode",
		NativeID:    r.CliSessionID,
		Client:      clientName,
		Title:       source.FirstLine(r.Title, 300),
		TitleIsUser: r.TitleSource == "user", // "auto" titles are generated; "user" means the user renamed it
		Archived:    r.IsArchived,
	}}, nil
}
