// Package codex reads Codex CLI rollout files from ~/.codex/sessions/YYYY/MM/DD/rollout-<time>-<session-id>.jsonl.
package codex

import (
	"context"
	"encoding/json"
	"fmt"
	"io/fs"
	"path/filepath"
	"strings"
	"sync"

	"vigil/internal/model"
	"vigil/internal/source"
	"vigil/internal/vault"
)

const id = "codex"

// Source is the Codex CLI adapter.
type Source struct {
	root   string
	tailer *source.Tailer

	mu     sync.Mutex
	models map[string]string // locator -> model of the current turn; rollout items do not carry it themselves
}

// New returns an adapter reading the sessions directory at root (normally ~/.codex/sessions).
func New(root string) *Source {
	return &Source{root: root, tailer: source.NewTailer(id), models: map[string]string{}}
}

func (s *Source) Info() source.Info {
	return source.Info{ID: id, Name: "Codex", Provider: "OpenAI", Verified: true}
}

func (s *Source) Root() string { return s.root }

func (s *Source) Scan(ctx context.Context, cp source.Checkpoints, emit source.Emit) error {
	var files []string
	err := filepath.WalkDir(s.root, func(path string, d fs.DirEntry, err error) error {
		if err != nil {
			if path == s.root {
				return fs.SkipAll // the tool is not installed
			}
			return nil
		}
		if !d.IsDir() && strings.HasPrefix(d.Name(), "rollout-") && strings.HasSuffix(d.Name(), ".jsonl") {
			files = append(files, path)
		}
		return nil
	})
	if err != nil {
		return fmt.Errorf("codex: list rollouts: %w", err)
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
	Timestamp string          `json:"timestamp"`
	Type      string          `json:"type"`
	Payload   json.RawMessage `json:"payload"`
}

type payload struct {
	Type      string          `json:"type"`
	Role      string          `json:"role"`
	Content   json.RawMessage `json:"content"`
	Summary   json.RawMessage `json:"summary"`
	Name      string          `json:"name"`
	Arguments string          `json:"arguments"`
	Input     json.RawMessage `json:"input"`
	CallID    string          `json:"call_id"`
	Output    json.RawMessage `json:"output"`
	Cwd       string          `json:"cwd"`
	Model     string          `json:"model"`
	Git       *struct {
		Branch string `json:"branch"`
	} `json:"git"`
	Info *struct {
		Last *usage `json:"last_token_usage"`
	} `json:"info"`
}

type usage struct {
	Input      int64 `json:"input_tokens"`
	Cached     int64 `json:"cached_input_tokens"`
	CacheWrite int64 `json:"cache_write_input_tokens"`
	Output     int64 `json:"output_tokens"`
}

type textBlock struct {
	Type string `json:"type"`
	Text string `json:"text"`
}

// sessionID extracts the trailing UUID from a rollout file name.
func sessionID(locator string) string {
	name := strings.TrimSuffix(filepath.Base(locator), ".jsonl")
	if len(name) >= 36 {
		return name[len(name)-36:]
	}
	return name
}

func (s *Source) Normalize(rec vault.Record) ([]model.Mutation, error) {
	var l line
	if err := json.Unmarshal(rec.Raw, &l); err != nil {
		return nil, fmt.Errorf("codex: %s@%s: %w", filepath.Base(rec.Locator), rec.Key, err)
	}
	var p payload
	if len(l.Payload) > 0 {
		if err := json.Unmarshal(l.Payload, &p); err != nil {
			return nil, nil // payload shapes vary by record type; one we cannot read is skipped, not fatal
		}
	}
	sess, at, key := sessionID(rec.Locator), source.Millis(l.Timestamp), "o"+rec.Key
	msg := func(role string, parts ...model.Part) []model.Mutation {
		return []model.Mutation{model.MessageAdd{Source: id, SessionNativeID: sess, NativeID: key, Role: role, Model: s.model(rec.Locator, role), At: at, Parts: parts}}
	}
	switch l.Type {
	case "session_meta":
		up := model.SessionUpsert{Source: id, NativeID: sess, Cwd: p.Cwd, At: at}
		if p.Git != nil {
			up.GitBranch = p.Git.Branch
		}
		return []model.Mutation{up}, nil
	case "turn_context":
		if p.Model == "" {
			return nil, nil
		}
		s.mu.Lock()
		s.models[rec.Locator] = p.Model
		s.mu.Unlock()
		return []model.Mutation{model.SessionUpsert{Source: id, NativeID: sess, Model: p.Model, Cwd: p.Cwd}}, nil
	case "event_msg":
		if p.Type != "token_count" || p.Info == nil || p.Info.Last == nil {
			return nil, nil
		}
		u := p.Info.Last
		in := u.Input - u.Cached // input_tokens includes the cached portion
		if in < 0 {
			in = 0
		}
		return []model.Mutation{model.UsageAdd{Source: id, SessionNativeID: sess, NativeID: key, Model: s.model(rec.Locator, model.RoleAssistant), At: at,
			Usage: model.Usage{In: in, Out: u.Output, CacheRead: u.Cached, CacheWrite: u.CacheWrite}}}, nil
	case "response_item":
		switch p.Type {
		case "message":
			text := joinText(p.Content)
			if text == "" {
				return nil, nil
			}
			role := model.RoleAssistant
			switch p.Role {
			case "user":
				role = model.RoleUser
				if isInjected(text) {
					role = model.RoleSystem
				}
			case "developer", "system":
				role = model.RoleSystem
			}
			out := msg(role, model.Part{Key: "0", Kind: model.KindText, Text: text})
			if role == model.RoleUser {
				out = append(out, model.SessionUpsert{Source: id, NativeID: sess, TitleHint: source.FirstLine(text, 120)})
			}
			return out, nil
		case "agent_message":
			if text := joinText(p.Content); text != "" {
				return msg(model.RoleAssistant, model.Part{Key: "0", Kind: model.KindText, Text: text}), nil
			}
		case "reasoning":
			text := joinText(p.Summary)
			if text == "" {
				text = joinText(p.Content)
			}
			if text != "" {
				return msg(model.RoleAssistant, model.Part{Key: "0", Kind: model.KindThinking, Text: text}), nil
			}
		case "function_call":
			return msg(model.RoleAssistant, model.Part{Key: "0", Kind: model.KindToolCall, ToolName: p.Name, ToolCallID: p.CallID, ToolInput: p.Arguments}), nil
		case "custom_tool_call":
			return msg(model.RoleAssistant, model.Part{Key: "0", Kind: model.KindToolCall, ToolName: p.Name, ToolCallID: p.CallID, ToolInput: rawOrString(p.Input)}), nil
		case "function_call_output", "custom_tool_call_output":
			return msg(model.RoleTool, model.Part{Key: "0", Kind: model.KindToolResult, ToolCallID: p.CallID, Text: outputText(p.Output)}), nil
		}
	}
	return nil, nil
}

func (s *Source) model(locator, role string) string {
	if role != model.RoleAssistant {
		return ""
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.models[locator]
}

// isInjected reports context that Codex places in the user slot before the person's own prompt.
func isInjected(s string) bool {
	s = strings.TrimSpace(s)
	return strings.HasPrefix(s, "<") || strings.HasPrefix(s, "# AGENTS.md instructions")
}

// joinText flattens a string or a list of text blocks.
func joinText(raw json.RawMessage) string {
	if len(raw) == 0 || string(raw) == "null" {
		return ""
	}
	var str string
	if raw[0] == '"' && json.Unmarshal(raw, &str) == nil {
		return str
	}
	var blocks []textBlock
	if json.Unmarshal(raw, &blocks) != nil {
		return ""
	}
	var sb strings.Builder
	for _, b := range blocks {
		if b.Text == "" {
			continue
		}
		if sb.Len() > 0 {
			sb.WriteByte('\n')
		}
		sb.WriteString(b.Text)
	}
	return sb.String()
}

func outputText(raw json.RawMessage) string {
	if t := joinText(raw); t != "" {
		return t
	}
	var obj struct {
		Output string `json:"output"`
	}
	if json.Unmarshal(raw, &obj) == nil && obj.Output != "" {
		return obj.Output
	}
	return ""
}

func rawOrString(raw json.RawMessage) string {
	var str string
	if len(raw) > 0 && raw[0] == '"' && json.Unmarshal(raw, &str) == nil {
		return str
	}
	return string(raw)
}
