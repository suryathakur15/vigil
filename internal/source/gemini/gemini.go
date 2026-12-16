// Package gemini reads Gemini CLI chat recordings from ~/.gemini/tmp.
//
// Layout: <root>/<project>/chats/session-<time>-<id8>.jsonl for a session and
// <root>/<project>/chats/<parent-session-id>/<session-id>.jsonl for a subagent it started. <project> is a project
// slug or hash; <root>/<project>/.project_root holds the project's path.
//
// Two formats exist. Current CLIs append to a .jsonl log: a metadata line {sessionId, projectHash, startTime, …},
// then one line per message (a message is appended again, with the same id, whenever it gains tokens or tool calls),
// {"$set": {…}} metadata updates and {"$rewindTo": id} markers. Older CLIs rewrote one .json object holding
// {sessionId, projectHash, startTime, lastUpdated, messages: […]} on every change.
//
// Neither format carries the session id on a message, so Scan wraps what it emits:
// {"sessionId", "projectHash", "projectRoot", "parentSessionId", "message": {…}} for a message and the same with
// "meta" for a session-level line.
//
// The adapter was written from the CLI's own source (chatRecordingService in @google/gemini-cli 0.53) and has not
// been checked against recorded chats, so it reports Verified: false.
package gemini

import (
	"bufio"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"hash/fnv"
	"io"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"sync"

	"vigil/internal/source"
	"vigil/internal/vault"
)

const id = "gemini"

// Source is the Gemini CLI adapter.
type Source struct {
	root string

	mu   sync.Mutex
	seen map[string]fileMark // skips the checkpoint lookup for files that have not changed
}

type fileMark struct {
	size  int64
	mtime int64
}

// New returns an adapter reading the temp directory at root (normally ~/.gemini/tmp).
func New(root string) *Source { return &Source{root: root, seen: map[string]fileMark{}} }

func (s *Source) Info() source.Info {
	return source.Info{ID: id, Name: "Gemini CLI", Provider: "Google", Verified: false}
}

func (s *Source) Root() string { return s.root }

// envelope is what Scan stores for each record: one message or session-level line, plus the session it belongs to.
type envelope struct {
	SessionID   string          `json:"sessionId"`
	ProjectHash string          `json:"projectHash,omitempty"`
	ProjectRoot string          `json:"projectRoot,omitempty"`
	Parent      string          `json:"parentSessionId,omitempty"`
	Message     json.RawMessage `json:"message,omitempty"`
	Meta        json.RawMessage `json:"meta,omitempty"`
}

func (s *Source) Scan(ctx context.Context, cp source.Checkpoints, emit source.Emit) error {
	var files []string
	for _, pattern := range []string{"*/chats/session-*.json", "*/chats/session-*.jsonl", "*/chats/*/*.jsonl"} {
		m, err := filepath.Glob(filepath.Join(s.root, pattern))
		if err != nil {
			return fmt.Errorf("gemini: list chats: %w", err)
		}
		files = append(files, m...)
	}
	var unreadable []error
	for _, f := range files {
		err := s.scanFile(ctx, f, cp, emit)
		var bad *unreadableError
		if errors.As(err, &bad) {
			unreadable = append(unreadable, err) // reported once; the file is looked at again when it changes
			continue
		}
		if err != nil {
			s.reset() // records emitted during the failed scan may not have been saved
			return err
		}
	}
	return errors.Join(unreadable...)
}

func (s *Source) reset() {
	s.mu.Lock()
	s.seen = map[string]fileMark{}
	s.mu.Unlock()
}

// unreadableError marks a chat file whose content cannot be parsed. It does not stop the other files being scanned.
type unreadableError struct {
	path string
	err  error
}

func (e *unreadableError) Error() string { return "gemini: parse " + e.path + ": " + e.err.Error() }
func (e *unreadableError) Unwrap() error { return e.err }

func (s *Source) scanFile(ctx context.Context, path string, cp source.Checkpoints, emit source.Emit) error {
	if err := ctx.Err(); err != nil {
		return err
	}
	fi, err := os.Stat(path)
	if errors.Is(err, os.ErrNotExist) {
		return nil
	}
	if err != nil {
		return fmt.Errorf("gemini: stat %s: %w", path, err)
	}
	mark := fileMark{size: fi.Size(), mtime: fi.ModTime().UnixNano()}
	s.mu.Lock()
	prev, known := s.seen[path]
	s.mu.Unlock()
	if known && prev == mark {
		return nil
	}
	state, err := cp.Get(ctx, path)
	if err != nil {
		return err
	}
	env := envelope{ProjectRoot: projectRoot(path), Parent: parentOf(path)}
	if strings.HasSuffix(path, ".jsonl") {
		err = scanLog(ctx, path, state, env, emit)
	} else {
		err = scanDocument(path, state, env, emit)
	}
	var bad *unreadableError
	if err != nil && !errors.As(err, &bad) {
		return err
	}
	s.mu.Lock()
	s.seen[path] = mark
	s.mu.Unlock()
	return err
}

// projectRoot reads the project path the CLI keeps beside the chats directory; "" when it is not there.
func projectRoot(path string) string {
	dir := filepath.Dir(path)
	for filepath.Base(dir) != "chats" && len(dir) > 1 {
		dir = filepath.Dir(dir)
	}
	b, err := os.ReadFile(filepath.Join(filepath.Dir(dir), ".project_root"))
	if err != nil || len(b) > 4096 {
		return "" // optional: older CLIs name the directory by a hash and do not write the file
	}
	return strings.TrimSpace(string(b))
}

// parentOf returns the parent session id of a subagent recording, which lives in chats/<parent-session-id>/.
func parentOf(path string) string {
	if dir := filepath.Dir(path); filepath.Base(dir) != "chats" {
		return filepath.Base(dir)
	}
	return ""
}

func wrap(env envelope, path, key, cursor string) (vault.Record, error) {
	raw, err := json.Marshal(env)
	if err != nil {
		return vault.Record{}, &unreadableError{path: path, err: err}
	}
	return vault.Record{Source: id, Locator: path, Key: key, Cursor: cursor, Raw: raw}, nil
}

// logState is the checkpoint of a .jsonl log: "l|<offset>|<session id>".
func logState(offset int64, sessionID string) string {
	return "l|" + strconv.FormatInt(offset, 10) + "|" + sessionID
}

func parseLogState(s string) (offset int64, sessionID string) {
	f := strings.SplitN(s, "|", 3)
	if len(f) != 3 || f[0] != "l" {
		return 0, ""
	}
	offset, err := strconv.ParseInt(f[1], 10, 64)
	if err != nil {
		return 0, ""
	}
	return offset, f[2]
}

// scanLog emits each complete line appended to a .jsonl log since the checkpoint. A final line without a newline is
// left for the next call. A log that now starts with another session, or is shorter than the checkpoint, is read
// again from the start.
func scanLog(ctx context.Context, path, state string, env envelope, emit source.Emit) error {
	f, err := os.Open(path)
	if err != nil {
		return fmt.Errorf("gemini: open %s: %w", path, err)
	}
	defer f.Close()
	r := bufio.NewReaderSize(f, 1<<20)
	head, err := r.ReadBytes('\n')
	if errors.Is(err, io.EOF) {
		return nil // the metadata line is not complete yet
	}
	if err != nil {
		return fmt.Errorf("gemini: read %s: %w", path, err)
	}
	var meta struct {
		SessionID   string `json:"sessionId"`
		ProjectHash string `json:"projectHash"`
	}
	if json.Unmarshal(head, &meta) != nil || meta.SessionID == "" {
		// no usable metadata line: the file name still identifies the session
		meta.SessionID = strings.TrimSuffix(filepath.Base(path), ".jsonl")
	}
	env.SessionID, env.ProjectHash = meta.SessionID, meta.ProjectHash

	offset, saved := parseLogState(state)
	size, err := f.Seek(0, io.SeekEnd)
	if err != nil {
		return fmt.Errorf("gemini: seek %s: %w", path, err)
	}
	if saved != env.SessionID || offset > size {
		offset = 0
	}
	if _, err := f.Seek(offset, io.SeekStart); err != nil {
		return fmt.Errorf("gemini: seek %s: %w", path, err)
	}
	r.Reset(f)
	for {
		if err := ctx.Err(); err != nil {
			return err
		}
		line, err := r.ReadBytes('\n')
		if errors.Is(err, io.EOF) {
			return nil
		}
		if err != nil {
			return fmt.Errorf("gemini: read %s: %w", path, err)
		}
		start := offset
		offset += int64(len(line))
		body := []byte(strings.TrimSpace(string(line)))
		if len(body) == 0 {
			continue
		}
		rec := vault.Record{Source: id, Locator: path, Key: strconv.FormatInt(start, 10), Cursor: logState(offset, env.SessionID), Raw: body}
		if json.Valid(body) { // a broken line is kept as it is, and Normalize reports it
			e := env
			if isMessage(body) {
				e.Message = body
			} else {
				e.Meta = body
			}
			if rec, err = wrap(e, path, rec.Key, rec.Cursor); err != nil {
				return err
			}
		}
		if err := emit(rec); err != nil {
			return err
		}
	}
}

// isMessage tells a message line from a session-level one (metadata, $set, $rewindTo).
func isMessage(line []byte) bool {
	var probe struct {
		ID        *string         `json:"id"`
		SessionID *string         `json:"sessionId"`
		Set       json.RawMessage `json:"$set"`
		Rewind    json.RawMessage `json:"$rewindTo"`
	}
	return json.Unmarshal(line, &probe) == nil && probe.ID != nil && probe.SessionID == nil && probe.Set == nil && probe.Rewind == nil
}

// docState is the checkpoint of a rewritten .json document: "j|<messages emitted>|<hash of the last one>|<session id>".
func docState(count int, lastHash, sessionID string) string {
	return "j|" + strconv.Itoa(count) + "|" + lastHash + "|" + sessionID
}

func parseDocState(s string) (count int, lastHash, sessionID string) {
	f := strings.SplitN(s, "|", 4)
	if len(f) != 4 || f[0] != "j" {
		return 0, "", ""
	}
	count, err := strconv.Atoi(f[1])
	if err != nil || count < 0 {
		return 0, "", ""
	}
	return count, f[2], f[3]
}

// stringOf returns the JSON string in raw, or "" when raw is anything else.
func stringOf(raw json.RawMessage) string {
	var s string
	if len(raw) == 0 || raw[0] != '"' || json.Unmarshal(raw, &s) != nil {
		return ""
	}
	return s
}

func hashOf(b []byte) string {
	h := fnv.New64a()
	h.Write(b)
	return strconv.FormatUint(h.Sum64(), 16)
}

// scanDocument emits the messages of a whole-file .json recording that were not emitted before. The CLI keeps
// changing the newest message (tokens and tool calls arrive after the text), so the last emitted message is emitted
// again when its content changed. A document holding another session, or fewer messages than the checkpoint, is read
// again from the start.
func scanDocument(path, state string, env envelope, emit source.Emit) error {
	b, err := os.ReadFile(path)
	if errors.Is(err, os.ErrNotExist) {
		return nil
	}
	if err != nil {
		return fmt.Errorf("gemini: read %s: %w", path, err)
	}
	var doc map[string]json.RawMessage
	if err := json.Unmarshal(b, &doc); err != nil {
		return &unreadableError{path: path, err: err} // possibly caught mid-write; the next change is read again
	}
	var messages []json.RawMessage
	if raw, ok := doc["messages"]; ok && string(raw) != "null" {
		if err := json.Unmarshal(raw, &messages); err != nil {
			return &unreadableError{path: path, err: err}
		}
	}
	delete(doc, "messages")
	env.SessionID, env.ProjectHash = stringOf(doc["sessionId"]), stringOf(doc["projectHash"])
	if env.SessionID == "" {
		env.SessionID = strings.TrimSuffix(filepath.Base(path), ".json")
	}

	count, lastHash, saved := parseDocState(state)
	if saved != env.SessionID {
		count, lastHash, saved = 0, "", ""
	}
	if count > len(messages) {
		count = 0 // the conversation was rewound
	}
	if count > 0 && hashOf(messages[count-1]) != lastHash {
		count-- // the newest message changed since it was emitted
	}
	if saved == "" { // first read of this session: its metadata comes first
		meta, err := json.Marshal(doc)
		if err != nil {
			return &unreadableError{path: path, err: err}
		}
		e := env
		e.Meta = meta
		rec, err := wrap(e, path, "meta", docState(0, "", env.SessionID))
		if err != nil {
			return err
		}
		if err := emit(rec); err != nil {
			return err
		}
	}
	for i := count; i < len(messages); i++ {
		var m map[string]json.RawMessage
		if json.Unmarshal(messages[i], &m) != nil {
			m = nil // not an object: kept in the vault, keyed by its position, and reported by Normalize
		}
		key := stringOf(m["id"])
		if key == "" {
			key = "#" + strconv.Itoa(i)
		}
		e := env
		e.Message = messages[i]
		rec, err := wrap(e, path, key, docState(i+1, hashOf(messages[i]), env.SessionID))
		if err != nil {
			return err
		}
		if err := emit(rec); err != nil {
			return err
		}
	}
	return nil
}
