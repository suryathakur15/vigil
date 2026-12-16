// Package source defines the adapter contract: how Vigil reads one agent tool's local data.
//
// An adapter does two things. Scan reads whatever is new on disk and emits raw records. Normalize turns one raw
// record into index mutations. Adapters only ever read the agent tool's data; they never write to it.
package source

import (
	"context"
	"time"

	"vigil/internal/model"
	"vigil/internal/vault"
)

// Info describes an adapter.
type Info struct {
	ID       string // stable id, also the session id prefix: "claudecode"
	Name     string // display name: "Claude Code"
	Provider string // "Anthropic", "OpenAI", "Google", "GitHub", "Cursor", …
	Verified bool   // true once checked against real data; false when built from documentation only
}

// Emit hands one raw record to the ingest pipeline. The adapter fills Source, Locator, Key, Cursor and Raw.
// Cursor is the checkpoint state to save once this record is durable.
type Emit func(rec vault.Record) error

// Checkpoints returns the saved state for a locator, or "" if it was never read.
type Checkpoints interface {
	Get(ctx context.Context, locator string) (string, error)
}

// Source is one adapter.
type Source interface {
	Info() Info
	// Root is the path this adapter watches, for status display.
	Root() string
	// Scan emits every record that is new since the saved checkpoints, then returns.
	Scan(ctx context.Context, cp Checkpoints, emit Emit) error
	// Normalize converts one raw record. A record the adapter does not understand returns no mutations and no error;
	// an error means the record is malformed. Records of one locator always arrive in order.
	Normalize(rec vault.Record) ([]model.Mutation, error)
}

// Tagger is implemented by metadata adapters: they add facts to sessions another adapter reads (for example the app a
// session was run from) instead of reading transcripts of their own. Client is the app name they tag sessions with.
type Tagger interface {
	Client() string
}

// Paced is implemented by adapters that should be scanned less often than the default interval.
type Paced interface {
	Interval() time.Duration
}

// Millis parses an RFC 3339 timestamp to unix milliseconds; it returns 0 when s is not a timestamp.
func Millis(s string) int64 {
	if s == "" {
		return 0
	}
	t, err := time.Parse(time.RFC3339Nano, s)
	if err != nil {
		return 0
	}
	return t.UnixMilli()
}

// FirstLine returns the first non-empty line of s, cut to max bytes on a rune boundary.
func FirstLine(s string, max int) string {
	start := 0
	for start < len(s) && (s[start] == '\n' || s[start] == '\r' || s[start] == ' ' || s[start] == '\t') {
		start++
	}
	s = s[start:]
	for i := 0; i < len(s); i++ {
		if s[i] == '\n' || s[i] == '\r' {
			s = s[:i]
			break
		}
	}
	if len(s) > max {
		n := max
		for n > 0 && s[n]&0xC0 == 0x80 {
			n--
		}
		s = s[:n] + "…"
	}
	return s
}
