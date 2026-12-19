package prompt

import (
	"encoding/json"
	"strings"
)

// Event kinds shown in a run's live feed.
const (
	KindStatus     = "status"      // the run started, the model is known, the run ended
	KindText       = "text"        // assistant text
	KindThinking   = "thinking"    // the assistant is thinking; the text itself is not shown
	KindToolCall   = "tool_call"   // the assistant called a tool
	KindToolResult = "tool_result" // a tool answered
	KindResult     = "result"      // the final answer of the turn
	KindError      = "error"       // the agent reported a failure
)

// MaxEventText is the longest text kept per event. The full transcript is archived by the normal ingest path, so
// the live feed only needs enough to follow progress.
const MaxEventText = 4 << 10

// Event is one step of a run's progress.
type Event struct {
	Seq     int    `json:"seq"`
	At      int64  `json:"at"` // unix milliseconds
	Kind    string `json:"kind"`
	Text    string `json:"text,omitempty"`
	Tool    string `json:"tool,omitempty"`
	IsError bool   `json:"is_error,omitempty"`
}

// Outcome is what the final `result` line of a turn reports.
type Outcome struct {
	Text    string  `json:"text"`
	IsError bool    `json:"is_error"`
	CostUSD float64 `json:"cost_usd"`
	Turns   int     `json:"turns"`
	Denials int     `json:"permission_denials"` // tool calls refused because they needed approval
	// DeniedTools names each refused call's tool, in order (a tool refused twice appears twice), so the UI can say
	// what was blocked rather than only how many.
	DeniedTools []string `json:"denied_tools"`
	DurationMs  int64    `json:"duration_ms"`
	StopReason  string   `json:"stop_reason"`
	ResultFound bool     `json:"-"`
}

type streamLine struct {
	Type    string `json:"type"`
	Subtype string `json:"subtype"`
	Model   string `json:"model"`
	Message *struct {
		Content json.RawMessage `json:"content"`
	} `json:"message"`
	// result lines
	Result     string          `json:"result"`
	IsError    bool            `json:"is_error"`
	CostUSD    float64         `json:"total_cost_usd"`
	NumTurns   int             `json:"num_turns"`
	DurationMs int64           `json:"duration_ms"`
	StopReason string          `json:"stop_reason"`
	Denials    json.RawMessage `json:"permission_denials"`
}

type contentBlock struct {
	Type    string          `json:"type"`
	Text    string          `json:"text"`
	Name    string          `json:"name"`
	Input   json.RawMessage `json:"input"`
	Content json.RawMessage `json:"content"`
	IsError bool            `json:"is_error"`
}

// Parse turns one line of `claude --output-format stream-json` into feed events. Lines it does not understand
// (hooks, rate-limit notices, shell start-up noise) give no events. When the line is the final result, out reports it.
func Parse(raw []byte) (events []Event, out Outcome) {
	var l streamLine
	if err := json.Unmarshal(raw, &l); err != nil {
		return nil, out
	}
	switch l.Type {
	case "system":
		if l.Subtype == "init" {
			text := "session resumed"
			if l.Model != "" {
				text += " · " + l.Model
			}
			return []Event{{Kind: KindStatus, Text: text}}, out
		}
	case "assistant":
		if l.Message == nil {
			return nil, out
		}
		for _, b := range blocks(l.Message.Content) {
			switch b.Type {
			case "text":
				if t := strings.TrimSpace(b.Text); t != "" {
					events = append(events, Event{Kind: KindText, Text: cut(t)})
				}
			case "thinking", "redacted_thinking":
				events = append(events, Event{Kind: KindThinking})
			case "tool_use", "server_tool_use":
				events = append(events, Event{Kind: KindToolCall, Tool: b.Name, Text: cut(compact(b.Input))})
			}
		}
	case "user":
		if l.Message == nil {
			return nil, out
		}
		for _, b := range blocks(l.Message.Content) {
			if b.Type == "tool_result" {
				events = append(events, Event{Kind: KindToolResult, Text: cut(resultText(b.Content)), IsError: b.IsError})
			}
		}
	case "result":
		var denials []struct {
			Tool string `json:"tool_name"`
		}
		_ = json.Unmarshal(l.Denials, &denials) // absent or null means none
		denied := make([]string, 0, len(denials))
		for _, d := range denials {
			denied = append(denied, d.Tool)
		}
		out = Outcome{Text: l.Result, IsError: l.IsError, CostUSD: l.CostUSD, Turns: l.NumTurns, Denials: len(denials),
			DeniedTools: denied, DurationMs: l.DurationMs, StopReason: l.StopReason, ResultFound: true}
		kind := KindResult
		if l.IsError {
			kind = KindError
		}
		return []Event{{Kind: kind, Text: cut(strings.TrimSpace(l.Result)), IsError: l.IsError}}, out
	}
	return events, out
}

// blocks reads message content, which is either a string or a list of blocks.
func blocks(raw json.RawMessage) []contentBlock {
	var list []contentBlock
	if err := json.Unmarshal(raw, &list); err == nil {
		return list
	}
	var s string
	if err := json.Unmarshal(raw, &s); err == nil && s != "" {
		return []contentBlock{{Type: "text", Text: s}}
	}
	return nil
}

func resultText(raw json.RawMessage) string {
	var s string
	if err := json.Unmarshal(raw, &s); err == nil {
		return s
	}
	var parts []string
	for _, b := range blocks(raw) {
		if b.Type == "text" {
			parts = append(parts, b.Text)
		}
	}
	return strings.Join(parts, "\n")
}

func compact(raw json.RawMessage) string {
	if len(raw) == 0 {
		return ""
	}
	var v any
	if err := json.Unmarshal(raw, &v); err != nil {
		return string(raw)
	}
	b, err := json.Marshal(v)
	if err != nil {
		return string(raw)
	}
	return string(b)
}

// cut shortens s to MaxEventText bytes on a rune boundary.
func cut(s string) string {
	if len(s) <= MaxEventText {
		return s
	}
	n := MaxEventText
	for n > 0 && s[n]&0xC0 == 0x80 {
		n--
	}
	return s[:n] + "…"
}
