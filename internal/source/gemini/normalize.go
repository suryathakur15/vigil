package gemini

import (
	"encoding/json"
	"fmt"
	"path/filepath"
	"strconv"
	"strings"

	"vigil/internal/model"
	"vigil/internal/source"
	"vigil/internal/vault"
)

type message struct {
	ID        string          `json:"id"`
	Timestamp string          `json:"timestamp"`
	Type      string          `json:"type"`
	Content   json.RawMessage `json:"content"` // a string, or a list of parts
	Model     string          `json:"model"`
	Thoughts  []struct {
		Subject     string `json:"subject"`
		Description string `json:"description"`
	} `json:"thoughts"`
	Tokens    *tokens    `json:"tokens"`
	ToolCalls []toolCall `json:"toolCalls"`
}

// tokens is the API's usage metadata for one response: input is the whole prompt including the cached part
// (promptTokenCount), output excludes thinking (candidatesTokenCount), and tool is the prompt tokens of tool-use
// results, which the API counts outside input.
type tokens struct {
	Input    int64 `json:"input"`
	Output   int64 `json:"output"`
	Cached   int64 `json:"cached"`
	Thoughts int64 `json:"thoughts"`
	Tool     int64 `json:"tool"`
}

type toolCall struct {
	ID            string          `json:"id"`
	Name          string          `json:"name"`
	Args          json.RawMessage `json:"args"`
	Result        json.RawMessage `json:"result"` // a string, or a list of functionResponse parts
	ResultDisplay json.RawMessage `json:"resultDisplay"`
	Status        string          `json:"status"`
	Timestamp     string          `json:"timestamp"`
}

// meta is a session-level line: the metadata header, or a {"$set": …} update of it.
type meta struct {
	SessionID   string    `json:"sessionId"`
	StartTime   string    `json:"startTime"`
	Summary     string    `json:"summary"`
	Directories []string  `json:"directories"`
	Set         *metaEdit `json:"$set"`
}

type metaEdit struct {
	Summary  string            `json:"summary"`
	Messages []json.RawMessage `json:"messages"` // the whole history, rewritten
}

// part is one element of a content or tool result list.
type part struct {
	Text       string `json:"text"`
	Thought    bool   `json:"thought"`
	InlineData *struct {
		MimeType string `json:"mimeType"`
	} `json:"inlineData"`
	FunctionResponse *struct {
		Response json.RawMessage `json:"response"`
	} `json:"functionResponse"`
}

func (s *Source) Normalize(rec vault.Record) ([]model.Mutation, error) {
	fail := func(err error) ([]model.Mutation, error) {
		return nil, fmt.Errorf("gemini: %s@%s: %w", filepath.Base(rec.Locator), rec.Key, err)
	}
	var e envelope
	if err := json.Unmarshal(rec.Raw, &e); err != nil {
		return fail(err)
	}
	if e.SessionID == "" {
		return nil, nil
	}
	switch {
	case len(e.Message) > 0:
		out, err := messageMuts(e, e.Message, rec.Key)
		if err != nil {
			return fail(err)
		}
		return out, nil
	case len(e.Meta) > 0:
		out, err := metaMuts(e)
		if err != nil {
			return fail(err)
		}
		return out, nil
	}
	return nil, nil
}

func metaMuts(e envelope) ([]model.Mutation, error) {
	var m meta
	if err := json.Unmarshal(e.Meta, &m); err != nil {
		return nil, err
	}
	up := model.SessionUpsert{Source: id, NativeID: e.SessionID, Title: m.Summary}
	if m.SessionID != "" { // the metadata header
		up.At, up.Cwd = source.Millis(m.StartTime), e.ProjectRoot
		if up.Cwd == "" && len(m.Directories) > 0 {
			up.Cwd = m.Directories[0]
		}
		if e.Parent != "" {
			up.ParentNativeID, up.Relation = e.Parent, model.RelationSubagent
		}
	}
	var out []model.Mutation
	if m.Set != nil {
		if up.Title == "" {
			up.Title = m.Set.Summary
		}
		for i, raw := range m.Set.Messages {
			muts, err := messageMuts(e, raw, "#"+strconv.Itoa(i))
			if err != nil {
				return nil, err
			}
			out = append(out, muts...)
		}
	}
	if m.SessionID != "" || up.Title != "" {
		out = append([]model.Mutation{up}, out...)
	}
	return out, nil
}

// messageMuts converts one message. fallbackID names a message that has no id of its own.
func messageMuts(e envelope, raw json.RawMessage, fallbackID string) ([]model.Mutation, error) {
	var m message
	if err := json.Unmarshal(raw, &m); err != nil {
		return nil, err
	}
	native := m.ID
	if native == "" {
		native = fallbackID
	}
	at := source.Millis(m.Timestamp)
	text, images := contentOf(m.Content)
	// Replace: the CLI records a message again, under the same id, as it gains tool calls and results.
	msg := model.MessageAdd{Source: id, SessionNativeID: e.SessionID, NativeID: native, At: at, Replace: true}
	var body []model.Part // the visible content: text, then a marker per image
	if text != "" {
		body = append(body, model.Part{Key: "text", Kind: model.KindText, Text: text})
	}
	for i := 0; i < images; i++ {
		body = append(body, model.Part{Key: "img" + strconv.Itoa(i), Kind: model.KindImage})
	}
	switch m.Type {
	case "user":
		msg.Role, msg.Parts = model.RoleUser, body
		if len(msg.Parts) == 0 {
			return nil, nil // a turn that only carries tool responses; those are read from the tool calls
		}
		if strings.HasPrefix(strings.TrimSpace(text), "<session_context>") {
			// The CLI opens every session with a context block in the user slot; the person did not type it.
			msg.Role = model.RoleSystem
			return []model.Mutation{msg}, nil
		}
		out := []model.Mutation{msg}
		if text != "" {
			out = append(out, model.SessionUpsert{Source: id, NativeID: e.SessionID, TitleHint: source.FirstLine(text, 120)})
		}
		return out, nil
	case "info", "error", "warning":
		msg.Role, msg.Parts = model.RoleSystem, body
		if len(msg.Parts) == 0 {
			return nil, nil
		}
		return []model.Mutation{msg}, nil
	case "gemini":
		return assistantMuts(e, m, msg, body), nil
	}
	return nil, nil
}

// assistantMuts builds a model message from msg (ids and time already set) and its visible content.
func assistantMuts(e envelope, m message, msg model.MessageAdd, body []model.Part) []model.Mutation {
	msg.Role, msg.Model = model.RoleAssistant, m.Model
	for i, t := range m.Thoughts {
		if th := strings.TrimSpace(t.Subject + "\n" + t.Description); th != "" {
			msg.Parts = append(msg.Parts, model.Part{Key: "th" + strconv.Itoa(i), Kind: model.KindThinking, Text: th})
		}
	}
	msg.Parts = append(msg.Parts, body...)
	var results []model.Mutation
	for i, tc := range m.ToolCalls {
		callID := tc.ID
		if callID == "" {
			callID = msg.NativeID + "#" + strconv.Itoa(i)
		}
		msg.Parts = append(msg.Parts, model.Part{Key: "tc/" + callID, Kind: model.KindToolCall, ToolName: tc.Name, ToolCallID: callID, ToolInput: rawOrString(tc.Args)})
		failed := isFailure(tc.Status)
		out := resultText(tc.Result)
		if out == "" {
			out = stringOf(tc.ResultDisplay)
		}
		if out == "" && !failed {
			continue // still running, or nothing was returned
		}
		at := source.Millis(tc.Timestamp)
		if at == 0 {
			at = msg.At
		}
		results = append(results, model.MessageAdd{Source: id, SessionNativeID: e.SessionID, NativeID: callID + "/result", Role: model.RoleTool, At: at, Replace: true,
			Parts: []model.Part{{Key: "0", Kind: model.KindToolResult, ToolCallID: callID, Text: out, IsError: failed}}})
	}
	if t := m.Tokens; t != nil {
		in := t.Input - t.Cached
		if in < 0 {
			in = 0
		}
		if u := (model.Usage{In: in + t.Tool, Out: t.Output + t.Thoughts, CacheRead: t.Cached}); !u.IsZero() {
			msg.Usage = &u
		}
	}
	if len(msg.Parts) == 0 && msg.Usage == nil {
		return results
	}
	return append([]model.Mutation{msg}, results...)
}

func isFailure(status string) bool {
	switch strings.ToLower(status) {
	case "error", "failed", "failure":
		return true
	}
	return false
}

// partsOf reads a value that is one part or a list of parts; a bare string counts as a text part.
func partsOf(raw json.RawMessage) []part {
	if len(raw) == 0 {
		return nil
	}
	switch raw[0] {
	case '"':
		return []part{{Text: stringOf(raw)}}
	case '{':
		var p part
		if json.Unmarshal(raw, &p) != nil {
			return nil
		}
		return []part{p}
	case '[':
		var items []json.RawMessage
		if json.Unmarshal(raw, &items) != nil {
			return nil
		}
		var out []part
		for _, it := range items {
			out = append(out, partsOf(it)...)
		}
		return out
	}
	return nil
}

// contentOf flattens message content to its visible text and counts the images in it.
func contentOf(raw json.RawMessage) (text string, images int) {
	var sb strings.Builder
	for _, p := range partsOf(raw) {
		if p.InlineData != nil && strings.HasPrefix(p.InlineData.MimeType, "image/") {
			images++
		}
		if !p.Thought {
			sb.WriteString(p.Text)
		}
	}
	return sb.String(), images
}

// resultText flattens a tool result: the output (or error) of each function response, or plain text.
func resultText(raw json.RawMessage) string {
	var out []string
	for _, p := range partsOf(raw) {
		switch {
		case p.FunctionResponse != nil:
			var r map[string]json.RawMessage
			if json.Unmarshal(p.FunctionResponse.Response, &r) != nil {
				continue
			}
			if s := stringOf(r["output"]); s != "" {
				out = append(out, s)
			} else if s := stringOf(r["error"]); s != "" {
				out = append(out, s)
			} else if len(r) > 0 {
				out = append(out, string(p.FunctionResponse.Response))
			}
		case p.Text != "":
			out = append(out, p.Text)
		}
	}
	return strings.Join(out, "\n")
}

func rawOrString(raw json.RawMessage) string {
	if len(raw) == 0 || string(raw) == "null" {
		return ""
	}
	if raw[0] == '"' {
		return stringOf(raw)
	}
	return string(raw)
}
