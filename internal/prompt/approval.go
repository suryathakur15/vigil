package prompt

import (
	"encoding/json"
	"fmt"
	"strings"
)

// Approvals: a run asks the user before a tool call, the way Claude Code does in a terminal.
//
// The agent is started with `--permission-prompt-tool stdio`. When a tool call is not already allowed by the user's
// settings and the permission mode, Claude Code writes a `control_request` (subtype `can_use_tool`) to stdout and
// waits; Vigil shows it on the session page and writes the user's answer back on stdin as a `control_response`.
// "Always allow" passes back Claude Code's own rule suggestions, so the rule is saved where Claude Code saves it
// (usually the project's .claude/settings.local.json) and applies to terminal sessions too.

// Decisions a user can make.
const (
	DecisionAllow       = "allow"
	DecisionAllowAlways = "allow_always"
	DecisionDeny        = "deny"
)

// DeniedMessage is what the agent is told when the user refuses a tool call.
const DeniedMessage = "The user denied this tool call in Vigil."

// Approval is a tool call waiting for the user's answer.
type Approval struct {
	ID          string   `json:"id"` // Claude Code's request id
	Tool        string   `json:"tool"`
	Input       string   `json:"input"` // the tool's input as compact JSON (cut when very long)
	Description string   `json:"description,omitempty"`
	BlockedPath string   `json:"blocked_path,omitempty"`
	Rules       []string `json:"rules,omitempty"` // what "always allow" saves, as Claude Code writes rules: Bash(npm test)
	At          int64    `json:"at"`
}

// pending is an Approval with what the answer must carry back.
type pending struct {
	pub   Approval
	input json.RawMessage   // passed back unchanged as updatedInput
	rules []json.RawMessage // Claude Code's "addRules" suggestions, passed back for "always allow"
}

type controlLine struct {
	Type      string `json:"type"`
	RequestID string `json:"request_id"`
	Request   struct {
		Subtype     string            `json:"subtype"`
		ToolName    string            `json:"tool_name"`
		Input       json.RawMessage   `json:"input"`
		Description string            `json:"description"`
		BlockedPath string            `json:"blocked_path"`
		Suggestions []json.RawMessage `json:"permission_suggestions"`
	} `json:"request"`
}

// control is one control message from the agent.
type control struct {
	kind  string // "ask" (a can_use_tool request), "cancel" (a request withdrawn), "other" (needs an error reply)
	id    string
	ask   *pending
	other string // subtype of an unsupported request
}

// parseControl reads a control line. ok is false for ordinary stream lines.
func parseControl(raw []byte) (c control, ok bool) {
	if !strings.Contains(string(raw), `"control_`) {
		return c, false
	}
	var l controlLine
	if err := json.Unmarshal(raw, &l); err != nil || l.RequestID == "" {
		return c, false
	}
	switch l.Type {
	case "control_cancel_request":
		return control{kind: "cancel", id: l.RequestID}, true
	case "control_request":
	default:
		return c, false
	}
	if l.Request.Subtype != "can_use_tool" {
		return control{kind: "other", id: l.RequestID, other: l.Request.Subtype}, true
	}
	p := &pending{input: l.Request.Input, pub: Approval{ID: l.RequestID, Tool: l.Request.ToolName,
		Input: cut(compact(l.Request.Input)), Description: cut(l.Request.Description), BlockedPath: l.Request.BlockedPath}}
	if len(p.input) == 0 || string(p.input) == "null" {
		p.input = json.RawMessage(`{}`)
	}
	for _, s := range l.Request.Suggestions {
		var sug struct {
			Type     string `json:"type"`
			Behavior string `json:"behavior"`
			Rules    []struct {
				ToolName    string `json:"toolName"`
				RuleContent string `json:"ruleContent"`
			} `json:"rules"`
		}
		// Only rules that allow are offered: a suggestion that changes the mode or adds folders for the session is
		// broader than what the user is looking at.
		if json.Unmarshal(s, &sug) != nil || sug.Type != "addRules" || sug.Behavior != "allow" || len(sug.Rules) == 0 {
			continue
		}
		p.rules = append(p.rules, s)
		for _, r := range sug.Rules {
			label := r.ToolName
			if r.RuleContent != "" {
				label += "(" + r.RuleContent + ")"
			}
			p.pub.Rules = append(p.pub.Rules, label)
		}
	}
	return control{kind: "ask", id: l.RequestID, ask: p}, true
}

// answerLine is the control_response for a decision.
func answerLine(p *pending, decision string) ([]byte, error) {
	var body map[string]any
	switch decision {
	case DecisionAllow, DecisionAllowAlways:
		body = map[string]any{"behavior": "allow", "updatedInput": p.input}
		if decision == DecisionAllowAlways {
			if len(p.rules) == 0 {
				return nil, invalid("Claude Code offered no rule to save for this tool call; choose allow or deny")
			}
			body["updatedPermissions"] = p.rules
		}
	case DecisionDeny:
		body = map[string]any{"behavior": "deny", "message": DeniedMessage}
	default:
		return nil, invalid("decision must be one of %s, %s, %s", DecisionAllow, DecisionAllowAlways, DecisionDeny)
	}
	return responseLine(p.pub.ID, body, "")
}

// responseLine encodes a control_response: a success with body, or an error with msg.
func responseLine(id string, body map[string]any, msg string) ([]byte, error) {
	resp := map[string]any{"subtype": "success", "request_id": id, "response": body}
	if msg != "" {
		resp = map[string]any{"subtype": "error", "request_id": id, "error": msg}
	}
	b, err := json.Marshal(map[string]any{"type": "control_response", "response": resp})
	if err != nil {
		return nil, fmt.Errorf("prompt: encode answer: %w", err)
	}
	return append(b, '\n'), nil
}
