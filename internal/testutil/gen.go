// Package testutil generates synthetic agent transcripts for benchmarks and end-to-end tests.
// Everything it writes is made up; no real transcript content is involved.
package testutil

import (
	"bufio"
	"encoding/json"
	"fmt"
	"math/rand/v2"
	"os"
	"path/filepath"
	"strings"
	"time"
)

// GenOptions sizes a synthetic Claude Code home.
type GenOptions struct {
	Messages           int // total transcript lines that become messages
	MessagesPerSession int // default 400
	Projects           int // default 12
	Seed               uint64
	Start              time.Time // first timestamp; default 2026-01-01 UTC
}

// GenResult reports what was written.
type GenResult struct {
	Sessions int
	Messages int
	Bytes    int64
}

var vocabulary = strings.Fields(`vault index segment checksum frame record replay ledger adapter cursor rollup
snapshot manifest sequence latency budget retry backoff queue worker shard tenant schema migration handler router
middleware token stream socket buffer flush commit rebase branch merge review deploy canary rollback metric trace
span gauge histogram parser lexer grammar compiler linker kernel driver thread mutex channel select timeout context
widget panel timeline minimap palette theme glass motion gradient orbit signal harbor lantern meadow quartz ember`)

var tools = []string{"Bash", "Read", "Edit", "Grep", "Write", "Glob", "WebFetch", "Agent"}
var models = []string{"claude-opus-5-5", "claude-sonnet-5", "claude-haiku-5-5", "claude-fable-5"}

// RareWords is how many distinct rare identifiers ("kw" + 5 hex digits) the generator uses.
const RareWords = 50_000

func sentence(r *rand.Rand, words int) string {
	var sb strings.Builder
	for i := 0; i < words; i++ {
		if i > 0 {
			sb.WriteByte(' ')
		}
		if r.IntN(8) == 0 { // a rare identifier, so searches can hit a few hundred records as well as half of them
			fmt.Fprintf(&sb, "kw%05x", r.IntN(RareWords))
			continue
		}
		sb.WriteString(vocabulary[r.IntN(len(vocabulary))])
	}
	return sb.String()
}

// GenerateClaudeHome writes synthetic Claude Code transcripts under home/.claude/projects in the real file layout
// and record shapes. The same options always produce the same bytes.
func GenerateClaudeHome(home string, o GenOptions) (GenResult, error) {
	if o.MessagesPerSession <= 0 {
		o.MessagesPerSession = 400
	}
	if o.Projects <= 0 {
		o.Projects = 12
	}
	if o.Start.IsZero() {
		o.Start = time.Date(2026, 1, 1, 8, 0, 0, 0, time.UTC)
	}
	r := rand.New(rand.NewPCG(o.Seed, o.Seed^0x9e3779b97f4a7c15))
	var res GenResult
	at := o.Start
	for res.Messages < o.Messages {
		n := min(o.MessagesPerSession/2+r.IntN(o.MessagesPerSession), o.Messages-res.Messages)
		project := fmt.Sprintf("project-%02d", r.IntN(o.Projects))
		sid := fmt.Sprintf("%08x-0000-4000-8000-%012x", r.Uint32(), res.Sessions)
		path := filepath.Join(home, ".claude", "projects", "-work-"+project, sid+".jsonl")
		written, err := writeSession(path, sid, "/work/"+project, n, r, &at)
		if err != nil {
			return res, err
		}
		res.Sessions++
		res.Messages += n
		res.Bytes += written
		at = at.Add(time.Duration(5+r.IntN(90)) * time.Minute)
	}
	return res, nil
}

func writeSession(path, sid, cwd string, n int, r *rand.Rand, at *time.Time) (int64, error) {
	if err := os.MkdirAll(filepath.Dir(path), 0o700); err != nil {
		return 0, fmt.Errorf("testutil: create %s: %w", filepath.Dir(path), err)
	}
	f, err := os.OpenFile(path, os.O_CREATE|os.O_TRUNC|os.O_WRONLY, 0o600)
	if err != nil {
		return 0, fmt.Errorf("testutil: create %s: %w", path, err)
	}
	w := bufio.NewWriterSize(f, 1<<20)
	var bytes int64
	emit := func(v map[string]any) error {
		b, err := json.Marshal(v)
		if err != nil {
			return fmt.Errorf("testutil: encode line: %w", err)
		}
		bytes += int64(len(b)) + 1
		if _, err := w.Write(append(b, '\n')); err != nil {
			return fmt.Errorf("testutil: write %s: %w", path, err)
		}
		return nil
	}
	model := models[r.IntN(len(models))]
	pendingTool := ""
	for i := 0; i < n; i++ {
		*at = at.Add(time.Duration(200+r.IntN(20_000)) * time.Millisecond)
		ts := at.UTC().Format("2006-01-02T15:04:05.000Z")
		base := map[string]any{"sessionId": sid, "uuid": fmt.Sprintf("%s-%06d", sid[:8], i), "timestamp": ts, "cwd": cwd, "gitBranch": "main", "isSidechain": false}
		switch {
		case pendingTool != "": // the result of the previous tool call
			base["type"] = "user"
			base["message"] = map[string]any{"role": "user", "content": []any{map[string]any{"type": "tool_result", "tool_use_id": pendingTool,
				"content": []any{map[string]any{"type": "text", "text": sentence(r, 20+r.IntN(120))}}, "is_error": r.IntN(25) == 0}}}
			pendingTool = ""
		case i == 0 || r.IntN(6) == 0: // a prompt
			base["type"] = "user"
			base["message"] = map[string]any{"role": "user", "content": sentence(r, 6+r.IntN(30))}
		default: // an assistant turn, sometimes calling a tool
			content := []any{map[string]any{"type": "text", "text": sentence(r, 15+r.IntN(110))}}
			if i < n-1 && r.IntN(2) == 0 {
				pendingTool = fmt.Sprintf("toolu_%s_%06d", sid[:8], i)
				content = append(content, map[string]any{"type": "tool_use", "id": pendingTool, "name": tools[r.IntN(len(tools))],
					"input": map[string]any{"command": sentence(r, 3+r.IntN(8))}})
			}
			base["type"] = "assistant"
			base["message"] = map[string]any{"id": fmt.Sprintf("msg_%s_%06d", sid[:8], i), "model": model, "role": "assistant", "content": content,
				"usage": map[string]any{"input_tokens": 5 + r.IntN(200), "output_tokens": 20 + r.IntN(900),
					"cache_read_input_tokens": r.IntN(60_000), "cache_creation_input_tokens": r.IntN(4_000)}}
		}
		if err := emit(base); err != nil {
			f.Close()
			return bytes, err
		}
	}
	if err := emit(map[string]any{"type": "ai-title", "sessionId": sid, "aiTitle": sentence(r, 4)}); err != nil {
		f.Close()
		return bytes, err
	}
	if err := w.Flush(); err != nil {
		f.Close()
		return bytes, fmt.Errorf("testutil: flush %s: %w", path, err)
	}
	if err := f.Close(); err != nil {
		return bytes, fmt.Errorf("testutil: close %s: %w", path, err)
	}
	return bytes, nil
}
