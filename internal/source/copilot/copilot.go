// Package copilot reads GitHub Copilot CLI sessions from ~/.copilot/session-state.
//
// Layout: <root>/<session-id>/events.jsonl, an append-only event log. Every line is
// {id, parentId, timestamp, type, data}; the session id is the directory name.
package copilot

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

const id = "copilot"

// Source is the GitHub Copilot CLI adapter.
type Source struct {
	root   string
	tailer *source.Tailer
}

// New returns an adapter reading the session directory at root (normally ~/.copilot/session-state).
func New(root string) *Source { return &Source{root: root, tailer: source.NewTailer(id)} }

func (s *Source) Info() source.Info {
	return source.Info{ID: id, Name: "GitHub Copilot", Provider: "GitHub", Verified: true}
}

func (s *Source) Root() string { return s.root }

func (s *Source) Scan(ctx context.Context, cp source.Checkpoints, emit source.Emit) error {
	files, err := filepath.Glob(filepath.Join(s.root, "*", "events.jsonl"))
	if err != nil {
		return fmt.Errorf("copilot: list sessions: %w", err)
	}
	for _, f := range files {
		if err := s.tailer.Tail(ctx, f, cp, emit); err != nil {
			s.tailer.Reset()
			return err
		}
	}
	return nil
}

type event struct {
	ID        string          `json:"id"`
	Timestamp string          `json:"timestamp"`
	Type      string          `json:"type"`
	Data      json.RawMessage `json:"data"`
}

type sessionStart struct {
	StartTime     string `json:"startTime"`
	SelectedModel string `json:"selectedModel"`
	Context       *struct {
		Cwd    string `json:"cwd"`
		Branch string `json:"branch"`
	} `json:"context"`
}

type message struct {
	Content       string `json:"content"`
	Model         string `json:"model"`
	ReasoningText string `json:"reasoningText"`
	ToolRequests  []struct {
		ToolCallID string          `json:"toolCallId"`
		Name       string          `json:"name"`
		Arguments  json.RawMessage `json:"arguments"`
	} `json:"toolRequests"`
	Attachments []struct {
		MimeType string `json:"mimeType"`
	} `json:"attachments"`
}

type toolComplete struct {
	ToolCallID string `json:"toolCallId"`
	Success    *bool  `json:"success"`
	Result     *struct {
		Content         string `json:"content"`
		DetailedContent string `json:"detailedContent"`
	} `json:"result"`
	Error json.RawMessage `json:"error"`
}

// usageRecord is one model API call. inputTokens is the whole prompt: it includes the tokens read from and
// written to the prompt cache. outputTokens includes reasoningTokens.
type usageRecord struct {
	Usage *struct {
		Model      string `json:"model"`
		Input      int64  `json:"inputTokens"`
		Output     int64  `json:"outputTokens"`
		CacheRead  int64  `json:"cacheReadTokens"`
		CacheWrite int64  `json:"cacheWriteTokens"`
	} `json:"usage"`
}

func (s *Source) Normalize(rec vault.Record) ([]model.Mutation, error) {
	var e event
	if err := json.Unmarshal(rec.Raw, &e); err != nil {
		return nil, fmt.Errorf("copilot: %s@%s: %w", sessionID(rec.Locator), rec.Key, err)
	}
	sess, at, native := sessionID(rec.Locator), source.Millis(e.Timestamp), e.ID
	if native == "" {
		native = "o" + rec.Key
	}
	msg := func(role, modelID string, parts []model.Part) []model.Mutation {
		if len(parts) == 0 {
			return nil
		}
		return []model.Mutation{model.MessageAdd{Source: id, SessionNativeID: sess, NativeID: native, Role: role, Model: modelID, At: at, Parts: parts}}
	}
	// data shapes vary by event type and CLI version; one we cannot read is skipped, not fatal
	switch e.Type {
	case "session.start":
		var d sessionStart
		if json.Unmarshal(e.Data, &d) != nil {
			return nil, nil
		}
		up := model.SessionUpsert{Source: id, NativeID: sess, At: at}
		if t := source.Millis(d.StartTime); t != 0 {
			up.At = t
		}
		if d.SelectedModel != "auto" { // "auto" is a routing mode; the model actually used is on each assistant message
			up.Model = d.SelectedModel
		}
		if d.Context != nil {
			up.Cwd, up.GitBranch = d.Context.Cwd, d.Context.Branch
		}
		return []model.Mutation{up}, nil
	case "user.message":
		var d message
		if json.Unmarshal(e.Data, &d) != nil {
			return nil, nil
		}
		var parts []model.Part
		if d.Content != "" {
			parts = append(parts, model.Part{Key: "text", Kind: model.KindText, Text: d.Content})
		}
		for i, a := range d.Attachments {
			if strings.HasPrefix(a.MimeType, "image/") {
				parts = append(parts, model.Part{Key: "a" + strconv.Itoa(i), Kind: model.KindImage})
			}
		}
		out := msg(model.RoleUser, "", parts)
		if d.Content != "" {
			out = append(out, model.SessionUpsert{Source: id, NativeID: sess, TitleHint: source.FirstLine(d.Content, 120)})
		}
		return out, nil
	case "assistant.message":
		var d message
		if json.Unmarshal(e.Data, &d) != nil {
			return nil, nil
		}
		var parts []model.Part
		if d.ReasoningText != "" {
			parts = append(parts, model.Part{Key: "thinking", Kind: model.KindThinking, Text: d.ReasoningText})
		}
		if d.Content != "" {
			parts = append(parts, model.Part{Key: "text", Kind: model.KindText, Text: d.Content})
		}
		for i, t := range d.ToolRequests {
			parts = append(parts, model.Part{Key: "c" + strconv.Itoa(i), Kind: model.KindToolCall, ToolName: t.Name, ToolCallID: t.ToolCallID, ToolInput: rawOrString(t.Arguments)})
		}
		return msg(model.RoleAssistant, d.Model, parts), nil // a streamed chunk with nothing readable in it adds nothing
	case "tool.execution_complete":
		var d toolComplete
		if json.Unmarshal(e.Data, &d) != nil || d.ToolCallID == "" {
			return nil, nil
		}
		p := model.Part{Key: "0", Kind: model.KindToolResult, ToolCallID: d.ToolCallID, IsError: d.Success != nil && !*d.Success}
		if d.Result != nil {
			p.Text = firstNonEmpty(d.Result.Content, d.Result.DetailedContent)
		}
		if p.Text == "" {
			p.Text = errorText(d.Error)
		}
		return msg(model.RoleTool, "", []model.Part{p}), nil
	case "system.message":
		var d message
		if json.Unmarshal(e.Data, &d) != nil || d.Content == "" {
			return nil, nil
		}
		return msg(model.RoleSystem, "", []model.Part{{Key: "text", Kind: model.KindText, Text: d.Content}}), nil
	case "session.usage_record":
		// The only usage source: session.shutdown repeats the same numbers as session totals.
		var d usageRecord
		if json.Unmarshal(e.Data, &d) != nil || d.Usage == nil {
			return nil, nil
		}
		u := d.Usage
		in := u.Input - u.CacheRead - u.CacheWrite
		if in < 0 {
			in = 0
		}
		usage := model.Usage{In: in, Out: u.Output, CacheRead: u.CacheRead, CacheWrite: u.CacheWrite}
		if usage.IsZero() {
			return nil, nil
		}
		return []model.Mutation{model.UsageAdd{Source: id, SessionNativeID: sess, NativeID: native, Model: u.Model, At: at, Usage: usage}}, nil
	}
	return nil, nil
}

// sessionID is the name of the directory holding the event log.
func sessionID(locator string) string { return filepath.Base(filepath.Dir(locator)) }

// errorText reads a failure that is either a string or an object with a message.
func errorText(raw json.RawMessage) string {
	if len(raw) == 0 || string(raw) == "null" {
		return ""
	}
	var obj struct {
		Message string `json:"message"`
	}
	if raw[0] == '{' && json.Unmarshal(raw, &obj) == nil && obj.Message != "" {
		return obj.Message
	}
	return rawOrString(raw)
}

func rawOrString(raw json.RawMessage) string {
	var str string
	if len(raw) > 0 && raw[0] == '"' && json.Unmarshal(raw, &str) == nil {
		return str
	}
	if string(raw) == "null" {
		return ""
	}
	return string(raw)
}

func firstNonEmpty(v ...string) string {
	for _, s := range v {
		if s != "" {
			return s
		}
	}
	return ""
}
