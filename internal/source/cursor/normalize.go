package cursor

import (
	"encoding/json"
	"fmt"
	"net/url"
	"strconv"
	"strings"

	"vigil/internal/model"
	"vigil/internal/source"
	"vigil/internal/vault"
)

// Bubble types.
const (
	bubbleUser      = 1
	bubbleAssistant = 2
)

type composer struct {
	ComposerID  string            `json:"composerId"`
	Name        string            `json:"name"`
	CreatedAt   json.RawMessage   `json:"createdAt"` // epoch milliseconds
	Headers     []json.RawMessage `json:"fullConversationHeadersOnly"`
	SubIDs      []json.RawMessage `json:"subComposerIds"`
	SubagentIDs []json.RawMessage `json:"subagentComposerIds"`
	ModelConfig *struct {
		ModelName string `json:"modelName"`
	} `json:"modelConfig"`
	SubagentInfo *struct {
		ParentComposerID string `json:"parentComposerId"`
	} `json:"subagentInfo"`
	Workspace *struct {
		URI json.RawMessage `json:"uri"`
	} `json:"workspaceIdentifier"`
	Repos []struct {
		RepoPath string `json:"repoPath"`
		Branches []struct {
			BranchName        string `json:"branchName"`
			LastInteractionAt int64  `json:"lastInteractionAt"`
		} `json:"branches"`
	} `json:"trackedGitRepos"`
}

type bubble struct {
	Type       int               `json:"type"`
	Text       string            `json:"text"`
	CreatedAt  json.RawMessage   `json:"createdAt"` // RFC 3339 string
	Thinking   json.RawMessage   `json:"thinking"`  // {"text": …} or a plain string
	Blocks     []json.RawMessage `json:"allThinkingBlocks"`
	Tool       *toolData         `json:"toolFormerData"`
	Simulated  bool              `json:"isSimulatedMsg"` // text Cursor put in the user slot itself
	TokenCount *struct {
		In  int64 `json:"inputTokens"`
		Out int64 `json:"outputTokens"`
	} `json:"tokenCount"`
	ModelInfo *struct {
		ModelName string `json:"modelName"`
	} `json:"modelInfo"`
}

type toolData struct {
	Name       string          `json:"name"`
	Status     string          `json:"status"` // loading, completed, error, cancelled
	ToolCallID string          `json:"toolCallId"`
	Params     json.RawMessage `json:"params"`  // JSON text of the arguments as Cursor parsed them
	RawArgs    json.RawMessage `json:"rawArgs"` // the arguments as the model sent them; not always valid JSON
	Result     json.RawMessage `json:"result"`  // JSON text, sometimes an object
	Error      json.RawMessage `json:"error"`
}

func (s *Source) Normalize(rec vault.Record) ([]model.Mutation, error) {
	switch {
	case strings.HasPrefix(rec.Key, composerPrefix):
		var c composer
		if err := json.Unmarshal(rec.Raw, &c); err != nil {
			return nil, fmt.Errorf("cursor: %s: %w", rec.Key, err)
		}
		return composerRow(c, strings.TrimPrefix(rec.Key, composerPrefix)), nil
	case strings.HasPrefix(rec.Key, bubblePrefix):
		sess, native, ok := strings.Cut(strings.TrimPrefix(rec.Key, bubblePrefix), ":")
		if !ok || sess == "" || native == "" {
			return nil, nil
		}
		var b bubble
		if err := json.Unmarshal(rec.Raw, &b); err != nil {
			return nil, fmt.Errorf("cursor: %s: %w", rec.Key, err)
		}
		return bubbleRow(b, sess, native), nil
	}
	return nil, nil
}

func composerRow(c composer, keyID string) []model.Mutation {
	native := firstNonEmpty(c.ComposerID, keyID)
	children := append(stringsOf(c.SubagentIDs), stringsOf(c.SubIDs)...)
	parent := ""
	if c.SubagentInfo != nil {
		parent = c.SubagentInfo.ParentComposerID
	}
	if len(c.Headers) == 0 && c.Name == "" && parent == "" && len(children) == 0 {
		return nil // Cursor keeps a row for every empty tab and draft; they are not sessions
	}
	up := model.SessionUpsert{Source: id, NativeID: native, Title: c.Name, At: millis(c.CreatedAt)}
	if c.ModelConfig != nil {
		up.Model = modelName(c.ModelConfig.ModelName)
	}
	if c.Workspace != nil {
		up.Cwd = uriPath(c.Workspace.URI)
	}
	if len(c.Repos) > 0 {
		if up.Cwd == "" {
			up.Cwd = c.Repos[0].RepoPath
		}
		var latest int64 = -1
		for _, br := range c.Repos[0].Branches {
			if br.BranchName != "" && br.LastInteractionAt > latest {
				up.GitBranch, latest = br.BranchName, br.LastInteractionAt
			}
		}
	}
	if parent != "" {
		up.ParentNativeID, up.Relation = parent, model.RelationSubagent
	}
	out := []model.Mutation{up}
	for _, child := range children {
		if child != native {
			out = append(out, model.SessionUpsert{Source: id, NativeID: child, ParentNativeID: native, Relation: model.RelationSubagent})
		}
	}
	return out
}

func bubbleRow(b bubble, sess, native string) []model.Mutation {
	at := millis(b.CreatedAt)
	msg := model.MessageAdd{Source: id, SessionNativeID: sess, NativeID: native, At: at, Replace: true}
	switch b.Type {
	case bubbleUser:
		msg.Role = model.RoleUser
	case bubbleAssistant:
		msg.Role = model.RoleAssistant
	default:
		return nil
	}
	if b.Text != "" {
		msg.Parts = append(msg.Parts, model.Part{Key: "text", Kind: model.KindText, Text: b.Text})
	}
	for i, text := range thinkingOf(b) {
		if text != "" {
			msg.Parts = append(msg.Parts, model.Part{Key: "think:" + strconv.Itoa(i), Kind: model.KindThinking, Text: text})
		}
	}
	msg.Parts = append(msg.Parts, toolParts(b.Tool)...)
	if len(msg.Parts) == 0 {
		return nil // a placeholder written before the reply starts; the row is emitted again once it has content
	}
	// Counted once, the first time a message carries it. Zero counts are left out so that a later rewrite of the row
	// with real numbers can still be counted.
	if t := b.TokenCount; t != nil && (t.In > 0 || t.Out > 0) {
		msg.Usage = &model.Usage{In: t.In, Out: t.Out}
	}
	if b.Type != bubbleUser {
		return []model.Mutation{msg}
	}
	up := model.SessionUpsert{Source: id, NativeID: sess}
	if b.ModelInfo != nil {
		up.Model = modelName(b.ModelInfo.ModelName)
	}
	if b.Simulated {
		msg.Role = model.RoleSystem
	} else {
		up.TitleHint = source.FirstLine(b.Text, 120)
	}
	if up.Model == "" && up.TitleHint == "" {
		return []model.Mutation{msg}
	}
	return []model.Mutation{msg, up}
}

// toolParts returns the call and, once Cursor has stored one, its result.
func toolParts(t *toolData) []model.Part {
	if t == nil || (t.Name == "" && t.ToolCallID == "") {
		return nil
	}
	input := rawOrString(t.Params)
	if input == "" {
		input = rawOrString(t.RawArgs)
	}
	// The index never updates the input of a call it already has. While a call is still loading its arguments may be
	// half streamed, so it is held back until they parse or the call has finished.
	if t.Status == "loading" && !json.Valid([]byte(input)) {
		return nil
	}
	parts := []model.Part{{Key: "tool", Kind: model.KindToolCall, ToolName: t.Name, ToolCallID: t.ToolCallID, ToolInput: input}}
	failed := t.Status == "error"
	text := rawOrString(t.Result)
	if text == "" {
		text = rawOrString(t.Error)
	}
	if text != "" || failed {
		parts = append(parts, model.Part{Key: "tool:result", Kind: model.KindToolResult, ToolCallID: t.ToolCallID, Text: text, IsError: failed})
	}
	return parts
}

// thinkingOf returns the thinking texts of a bubble: the block list when Cursor filled it, else the single field.
func thinkingOf(b bubble) []string {
	blocks := b.Blocks
	if len(blocks) == 0 && len(b.Thinking) > 0 {
		blocks = []json.RawMessage{b.Thinking}
	}
	out := make([]string, 0, len(blocks))
	for _, raw := range blocks {
		if s, ok := asString(raw); ok {
			out = append(out, s)
			continue
		}
		var obj struct {
			Text     string `json:"text"`
			Thinking string `json:"thinking"`
		}
		if json.Unmarshal(raw, &obj) != nil {
			out = append(out, "") // keep the position so the keys of later blocks stay stable
			continue
		}
		out = append(out, firstNonEmpty(obj.Text, obj.Thinking))
	}
	return out
}

// modelName drops the placeholder Cursor stores when the person has not picked a model.
func modelName(s string) string {
	if s == "default" {
		return ""
	}
	return s
}

// millis reads a timestamp that is an RFC 3339 string or a number of unix milliseconds.
func millis(raw json.RawMessage) int64 {
	if len(raw) == 0 {
		return 0
	}
	if s, ok := asString(raw); ok {
		if ms := source.Millis(s); ms != 0 {
			return ms
		}
		raw = json.RawMessage(s) // some versions quote the number
	}
	f, err := strconv.ParseFloat(string(raw), 64)
	if err != nil || f <= 0 {
		return 0
	}
	return int64(f)
}

// uriPath returns the local path of a workspace URI given as a VS Code URI object or as a string.
func uriPath(raw json.RawMessage) string {
	str, ok := asString(raw)
	if !ok {
		var obj struct {
			Scheme   string `json:"scheme"`
			FsPath   string `json:"fsPath"`
			Path     string `json:"path"`
			External string `json:"external"`
		}
		if json.Unmarshal(raw, &obj) != nil {
			return ""
		}
		if p := firstNonEmpty(obj.FsPath, obj.Path); p != "" && (obj.Scheme == "" || obj.Scheme == "file") {
			return p
		}
		str = obj.External
	}
	if strings.HasPrefix(str, "/") {
		return str
	}
	u, err := url.Parse(str)
	if err != nil || u.Scheme != "file" {
		return "" // a remote or virtual workspace has no path on this machine
	}
	return u.Path
}

func stringsOf(raws []json.RawMessage) []string {
	var out []string
	for _, raw := range raws {
		if s, ok := asString(raw); ok && s != "" {
			out = append(out, s)
		}
	}
	return out
}

func asString(raw json.RawMessage) (string, bool) {
	var s string
	if len(raw) == 0 || raw[0] != '"' || json.Unmarshal(raw, &s) != nil {
		return "", false
	}
	return s, true
}

// rawOrString returns the text of a JSON string, or the JSON itself for any other value; null is empty.
func rawOrString(raw json.RawMessage) string {
	if len(raw) == 0 || string(raw) == "null" {
		return ""
	}
	if s, ok := asString(raw); ok {
		return s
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
