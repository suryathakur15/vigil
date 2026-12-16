// Package exports imports the official data export archives of chat products whose local stores cannot be read:
// ChatGPT (chatgpt.com → Settings → Data controls → Export) and Claude.ai (Settings → Privacy → Export data).
//
// The user drops the export (.zip, or the conversations.json inside it) into an inbox directory. Each message of
// each conversation becomes one vault record. Vigil never deletes or changes the dropped file.
package exports

import (
	"archive/zip"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"sync"

	"vigil/internal/model"
	"vigil/internal/source"
	"vigil/internal/vault"
)

// format knows one product's export layout.
type format interface {
	// split turns one conversation object into per-message records (key, raw JSON).
	split(conv json.RawMessage) ([]item, error)
	normalize(sourceID string, raw []byte) ([]model.Mutation, error)
}

type item struct {
	key string
	raw []byte
}

// Source imports one product's exports from one inbox directory.
type Source struct {
	info source.Info
	dir  string
	f    format

	mu   sync.Mutex
	seen map[string]string // path -> "size:mtime" already imported this run
}

// NewChatGPT imports ChatGPT exports dropped into dir.
func NewChatGPT(dir string) *Source {
	return &Source{info: source.Info{ID: "chatgpt", Name: "ChatGPT (export)", Provider: "OpenAI"}, dir: dir, f: chatGPT{}, seen: map[string]string{}}
}

// NewClaudeAI imports Claude.ai exports dropped into dir.
func NewClaudeAI(dir string) *Source {
	return &Source{info: source.Info{ID: "claudeai", Name: "Claude.ai (export)", Provider: "Anthropic"}, dir: dir, f: claudeAI{}, seen: map[string]string{}}
}

func (s *Source) Info() source.Info { return s.info }
func (s *Source) Root() string      { return s.dir }

func (s *Source) Scan(ctx context.Context, cp source.Checkpoints, emit source.Emit) error {
	var files []string
	for _, pat := range []string{"*.zip", "*.json"} {
		m, err := filepath.Glob(filepath.Join(s.dir, pat))
		if err != nil {
			return fmt.Errorf("%s: list inbox: %w", s.info.ID, err)
		}
		files = append(files, m...)
	}
	sort.Strings(files)
	for _, path := range files {
		fi, err := os.Stat(path)
		if err != nil {
			continue // removed between listing and reading
		}
		mark := fmt.Sprintf("%d:%d", fi.Size(), fi.ModTime().UnixNano())
		s.mu.Lock()
		done := s.seen[path] == mark
		s.mu.Unlock()
		if done {
			continue
		}
		state, err := cp.Get(ctx, path)
		if err != nil {
			return err
		}
		if state != mark {
			if err := s.importFile(ctx, path, mark, emit); err != nil {
				return fmt.Errorf("%s: import %s: %w", s.info.ID, filepath.Base(path), err)
			}
		}
		s.mu.Lock()
		s.seen[path] = mark
		s.mu.Unlock()
	}
	return nil
}

// openConversations returns a reader over conversations.json, whether path is that file or a zip containing it.
func openConversations(path string) (io.ReadCloser, error) {
	if !strings.HasSuffix(strings.ToLower(path), ".zip") {
		return os.Open(path)
	}
	zr, err := zip.OpenReader(path)
	if err != nil {
		return nil, err
	}
	for _, f := range zr.File {
		if filepath.Base(f.Name) == "conversations.json" {
			rc, err := f.Open()
			if err != nil {
				zr.Close()
				return nil, err
			}
			return struct {
				io.Reader
				io.Closer
			}{rc, closers{rc, zr}}, nil
		}
	}
	zr.Close()
	return nil, errors.New("no conversations.json in archive")
}

type closers []io.Closer

func (c closers) Close() error {
	var first error
	for _, x := range c {
		if err := x.Close(); err != nil && first == nil {
			first = err
		}
	}
	return first
}

// importFile streams the conversation array so a large export never has to fit in memory at once.
func (s *Source) importFile(ctx context.Context, path, mark string, emit source.Emit) error {
	rc, err := openConversations(path)
	if err != nil {
		return err
	}
	defer rc.Close()
	dec := json.NewDecoder(rc)
	if tok, err := dec.Token(); err != nil || tok != json.Delim('[') {
		return errors.New("conversations.json is not a JSON array")
	}
	var last *vault.Record
	flush := func(final bool) error {
		if last == nil {
			return nil
		}
		if final {
			last.Cursor = mark // the checkpoint is saved only once the whole file is in
		}
		err := emit(*last)
		last = nil
		return err
	}
	for dec.More() {
		if err := ctx.Err(); err != nil {
			return err
		}
		var conv json.RawMessage
		if err := dec.Decode(&conv); err != nil {
			return fmt.Errorf("read conversation: %w", err)
		}
		items, err := s.f.split(conv)
		if err != nil {
			continue // one unreadable conversation must not block the rest
		}
		for _, it := range items {
			if err := flush(false); err != nil {
				return err
			}
			last = &vault.Record{Source: s.info.ID, Locator: path, Key: it.key, Raw: it.raw}
		}
	}
	return flush(true)
}

func (s *Source) Normalize(rec vault.Record) ([]model.Mutation, error) {
	return s.f.normalize(s.info.ID, rec.Raw)
}

func joinStrings(parts []json.RawMessage) string {
	var sb strings.Builder
	for _, p := range parts {
		var str string
		if len(p) > 0 && p[0] == '"' && json.Unmarshal(p, &str) == nil && str != "" {
			if sb.Len() > 0 {
				sb.WriteByte('\n')
			}
			sb.WriteString(str)
		}
	}
	return sb.String()
}
