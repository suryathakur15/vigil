// Package claudecode reads Claude Code transcripts from ~/.claude/projects.
//
// Layout: <root>/<project-dir>/<session-id>.jsonl for a session, and
// <root>/<project-dir>/<session-id>/subagents/agent-<id>.jsonl for each subagent it started.
package claudecode

import (
	"context"
	"encoding/json"
	"fmt"
	"path/filepath"
	"strconv"
	"strings"

	"vigil/internal/model"
	"vigil/internal/source"
	"vigil/internal/vault"
)

const id = "claudecode"

// Source is the Claude Code adapter.
type Source struct {
	root   string
	tailer *source.Tailer
}

// New returns an adapter reading the projects directory at root (normally ~/.claude/projects).
func New(root string) *Source { return &Source{root: root, tailer: source.NewTailer(id)} }

func (s *Source) Info() source.Info {
	return source.Info{ID: id, Name: "Claude Code", Provider: "Anthropic", Verified: true}
}

func (s *Source) Root() string { return s.root }

func (s *Source) Scan(ctx context.Context, cp source.Checkpoints, emit source.Emit) error {
	var files []string
	for _, pattern := range []string{"*/*.jsonl", "*/*/subagents/*.jsonl"} {
		m, err := filepath.Glob(filepath.Join(s.root, pattern))
		if err != nil {
			return fmt.Errorf("claudecode: list transcripts: %w", err)
		}
		files = append(files, m...)
	}
	for _, f := range files {
		if err := s.tailer.Tail(ctx, f, cp, emit); err != nil {
			s.tailer.Reset()
			return err
		}
	}
	return nil
}

type line struct {
	Type        string          `json:"type"`
	UUID        string          `json:"uuid"`
	SessionID   string          `json:"sessionId"`
	AgentID     string          `json:"agentId"`
	IsSidechain bool            `json:"isSidechain"`
	IsMeta      bool            `json:"isMeta"`
	Timestamp   string          `json:"timestamp"`
	Cwd         string          `json:"cwd"`
	GitBranch   string          `json:"gitBranch"`
	AITitle     string          `json:"aiTitle"`
	CustomTitle string          `json:"customTitle"`
	Summary     string          `json:"summary"`
	Content     json.RawMessage `json:"content"` // system lines
	// ToolUseResult is set on the line that carries the result of a tool call; for the agent tool it names the subagent.
	ToolUseResult json.RawMessage `json:"toolUseResult"`
	Message       *struct {
		ID      string          `json:"id"`
		Model   string          `json:"model"`
		Content json.RawMessage `json:"content"`
		Usage   *struct {
			In         int64 `json:"input_tokens"`
			Out        int64 `json:"output_tokens"`
			CacheRead  int64 `json:"cache_read_input_tokens"`
			CacheWrite int64 `json:"cache_creation_input_tokens"`
		} `json:"usage"`
	} `json:"message"`
}

type block struct {
	Type      string          `json:"type"`
	Text      string          `json:"text"`
	Thinking  string          `json:"thinking"`
	ID        string          `json:"id"`
	Name      string          `json:"name"`
	Input     json.RawMessage `json:"input"`
	ToolUseID string          `json:"tool_use_id"`
	Content   json.RawMessage `json:"content"`
	IsError   bool            `json:"is_error"`
}

func (s *Source) Normalize(rec vault.Record) ([]model.Mutation, error) {
	var l line
	if err := json.Unmarshal(rec.Raw, &l); err != nil {
		return nil, fmt.Errorf("claudecode: %s@%s: %w", filepath.Base(rec.Locator), rec.Key, err)
	}
	sess, parent := sessionOf(l, rec.Locator)
	if sess == "" {
		return nil, nil
	}
	at := source.Millis(l.Timestamp)
	switch l.Type {
	case "ai-title", "custom-title", "summary":
		title := firstNonEmpty(l.CustomTitle, l.AITitle, l.Summary)
		if title == "" {
			return nil, nil
		}
		return []model.Mutation{model.SessionUpsert{Source: id, NativeID: sess, Title: title}}, nil
	case "user":
		return userLine(l, sess, parent, at), nil
	case "assistant":
		return assistantLine(l, sess, at), nil
	case "system":
		text := textOf(l.Content)
		if text == "" || l.UUID == "" {
			return nil, nil
		}
		return []model.Mutation{model.MessageAdd{Source: id, SessionNativeID: sess, NativeID: l.UUID, Role: model.RoleSystem, At: at,
			Parts: []model.Part{{Key: "0", Kind: model.KindText, Text: text}}}}, nil
	}
	return nil, nil
}

// sessionOf returns the session id for a line and, for subagent transcripts, the parent session id.
func sessionOf(l line, locator string) (sess, parent string) {
	base := l.SessionID
	if base == "" && !strings.Contains(locator, "/subagents/") {
		base = strings.TrimSuffix(filepath.Base(locator), ".jsonl")
	}
	if base == "" {
		return "", ""
	}
	if strings.Contains(locator, "/subagents/") {
		agent := l.AgentID
		if agent == "" {
			agent = strings.TrimPrefix(strings.TrimSuffix(filepath.Base(locator), ".jsonl"), "agent-")
		}
		return base + "/agent-" + agent, base
	}
	return base, ""
}

func userLine(l line, sess, parent string, at int64) []model.Mutation {
	if l.Message == nil || l.UUID == "" {
		return nil
	}
	up := model.SessionUpsert{Source: id, NativeID: sess, Cwd: l.Cwd, GitBranch: l.GitBranch, At: at}
	if parent != "" {
		up.ParentNativeID, up.Relation = parent, model.RelationSubagent
	}
	msg := model.MessageAdd{Source: id, SessionNativeID: sess, NativeID: l.UUID, At: at, Role: model.RoleTool}
	var prompt string
	if text, ok := asString(l.Message.Content); ok {
		msg.Parts = append(msg.Parts, model.Part{Key: "0", Kind: model.KindText, Text: text})
		prompt = text
	} else {
		var blocks []block
		if err := json.Unmarshal(l.Message.Content, &blocks); err != nil {
			return []model.Mutation{up}
		}
		for i, b := range blocks {
			key := strconv.Itoa(i)
			switch b.Type {
			case "text":
				msg.Parts = append(msg.Parts, model.Part{Key: key, Kind: model.KindText, Text: b.Text})
				if prompt == "" {
					prompt = b.Text
				}
			case "tool_result":
				msg.Parts = append(msg.Parts, model.Part{Key: key, Kind: model.KindToolResult, ToolCallID: b.ToolUseID, Text: textOf(b.Content), IsError: b.IsError})
			case "image":
				msg.Parts = append(msg.Parts, model.Part{Key: key, Kind: model.KindImage})
			}
		}
	}
	if prompt != "" {
		msg.Role = model.RoleUser
		if l.IsMeta || isInjected(prompt) {
			msg.Role = model.RoleSystem
		} else {
			up.TitleHint = source.FirstLine(prompt, 120)
		}
	}
	muts := []model.Mutation{up}
	if len(msg.Parts) > 0 {
		muts = append(muts, msg)
	}
	if spawn, ok := spawnOf(l, msg.Parts); ok {
		muts = append(muts, spawn)
	}
	return muts
}

// spawnOf links a subagent to the tool call that started it. The line carrying the agent tool's result names the
// subagent in toolUseResult.agentId; the tool call is the one this result answers.
func spawnOf(l line, parts []model.Part) (model.SessionUpsert, bool) {
	if len(l.ToolUseResult) == 0 || l.SessionID == "" {
		return model.SessionUpsert{}, false
	}
	var r struct {
		AgentID string `json:"agentId"`
	}
	if err := json.Unmarshal(l.ToolUseResult, &r); err != nil || r.AgentID == "" { // other tools put other shapes here
		return model.SessionUpsert{}, false
	}
	for _, p := range parts {
		if p.Kind == model.KindToolResult && p.ToolCallID != "" {
			return model.SessionUpsert{Source: id, NativeID: l.SessionID + "/agent-" + r.AgentID, ParentNativeID: l.SessionID,
				Relation: model.RelationSubagent, SpawnCallID: p.ToolCallID}, true
		}
	}
	return model.SessionUpsert{}, false
}

// isInjected reports text that the harness put in the user slot rather than something the person typed.
func isInjected(s string) bool {
	s = strings.TrimSpace(s)
	if model.IsHarnessText(s) {
		return true
	}
	for _, p := range []string{"<command-name>", "<command-message>", "<local-command-", "<system-reminder>", "<task-notification>", "Caveat: The messages below"} {
		if strings.HasPrefix(s, p) {
			return true
		}
	}
	return false
}

func assistantLine(l line, sess string, at int64) []model.Mutation {
	if l.Message == nil {
		return nil
	}
	native := firstNonEmpty(l.Message.ID, l.UUID)
	if native == "" {
		return nil
	}
	modelID := l.Message.Model
	if modelID == "<synthetic>" {
		modelID = ""
	}
	msg := model.MessageAdd{Source: id, SessionNativeID: sess, NativeID: native, Role: model.RoleAssistant, Model: modelID, At: at}
	if u := l.Message.Usage; u != nil && modelID != "" {
		msg.Usage = &model.Usage{In: u.In, Out: u.Out, CacheRead: u.CacheRead, CacheWrite: u.CacheWrite}
	}
	var blocks []block
	if err := json.Unmarshal(l.Message.Content, &blocks); err != nil {
		return nil
	}
	for i, b := range blocks {
		key := l.UUID + ":" + strconv.Itoa(i) // one API message spans several lines; the line id keeps parts distinct
		switch b.Type {
		case "text":
			msg.Parts = append(msg.Parts, model.Part{Key: key, Kind: model.KindText, Text: b.Text})
		case "thinking":
			msg.Parts = append(msg.Parts, model.Part{Key: key, Kind: model.KindThinking, Text: b.Thinking})
		case "tool_use", "server_tool_use":
			msg.Parts = append(msg.Parts, model.Part{Key: key, Kind: model.KindToolCall, ToolName: b.Name, ToolCallID: b.ID, ToolInput: string(b.Input)})
		}
	}
	return []model.Mutation{msg}
}

func asString(raw json.RawMessage) (string, bool) {
	var s string
	if len(raw) == 0 || raw[0] != '"' || json.Unmarshal(raw, &s) != nil {
		return "", false
	}
	return s, true
}

// textOf flattens a content value that is either a string or a list of text blocks.
func textOf(raw json.RawMessage) string {
	if s, ok := asString(raw); ok {
		return s
	}
	var blocks []block
	if json.Unmarshal(raw, &blocks) != nil {
		return ""
	}
	var sb strings.Builder
	for _, b := range blocks {
		if b.Type == "text" {
			if sb.Len() > 0 {
				sb.WriteByte('\n')
			}
			sb.WriteString(b.Text)
		}
	}
	return sb.String()
}

func firstNonEmpty(v ...string) string {
	for _, s := range v {
		if s != "" {
			return s
		}
	}
	return ""
}
