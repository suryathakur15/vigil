package exports

import (
	"encoding/json"
	"fmt"

	"vigil/internal/model"
	"vigil/internal/source"
)

// chatGPT reads the ChatGPT export: an array of conversations, each with a "mapping" tree of message nodes and a
// "current_node" pointing at the leaf of the branch the user last saw.
type chatGPT struct{}

type gptConversation struct {
	ID          string  `json:"id"`
	ConvID      string  `json:"conversation_id"`
	Title       string  `json:"title"`
	CreateTime  float64 `json:"create_time"`
	CurrentNode string  `json:"current_node"`
	Mapping     map[string]struct {
		Parent  string          `json:"parent"`
		Message json.RawMessage `json:"message"`
	} `json:"mapping"`
}

type gptRecord struct {
	ConversationID string          `json:"conversation_id"`
	Title          string          `json:"title"`
	CreateTime     float64         `json:"create_time"`
	Message        json.RawMessage `json:"message"`
}

type gptMessage struct {
	ID     string `json:"id"`
	Author struct {
		Role string `json:"role"`
		Name string `json:"name"`
	} `json:"author"`
	CreateTime float64 `json:"create_time"`
	Content    struct {
		Type     string            `json:"content_type"`
		Parts    []json.RawMessage `json:"parts"`
		Text     string            `json:"text"`
		Thoughts []struct {
			Summary string `json:"summary"`
			Content string `json:"content"`
		} `json:"thoughts"`
	} `json:"content"`
	Metadata struct {
		ModelSlug string `json:"model_slug"`
		Hidden    bool   `json:"is_visually_hidden_from_conversation"`
	} `json:"metadata"`
}

func (chatGPT) split(raw json.RawMessage) ([]item, error) {
	var c gptConversation
	if err := json.Unmarshal(raw, &c); err != nil {
		return nil, err
	}
	id := c.ConvID
	if id == "" {
		id = c.ID
	}
	if id == "" {
		return nil, fmt.Errorf("conversation without an id")
	}
	// Walk from the current leaf to the root, then reverse: the branch the user actually saw, in order.
	var chain []json.RawMessage
	seen := map[string]bool{}
	for node := c.CurrentNode; node != "" && !seen[node]; {
		seen[node] = true
		n, ok := c.Mapping[node]
		if !ok {
			break
		}
		if len(n.Message) > 0 && string(n.Message) != "null" {
			chain = append(chain, n.Message)
		}
		node = n.Parent
	}
	items := make([]item, 0, len(chain))
	for i := len(chain) - 1; i >= 0; i-- {
		var m struct {
			ID string `json:"id"`
		}
		if json.Unmarshal(chain[i], &m) != nil || m.ID == "" {
			continue
		}
		b, err := json.Marshal(gptRecord{ConversationID: id, Title: c.Title, CreateTime: c.CreateTime, Message: chain[i]})
		if err != nil {
			return nil, err
		}
		items = append(items, item{key: id + "/" + m.ID, raw: b})
	}
	return items, nil
}

func secondsToMillis(s float64) int64 { return int64(s * 1000) }

func (chatGPT) normalize(sourceID string, raw []byte) ([]model.Mutation, error) {
	var r gptRecord
	if err := json.Unmarshal(raw, &r); err != nil {
		return nil, fmt.Errorf("%s: %w", sourceID, err)
	}
	var m gptMessage
	if err := json.Unmarshal(r.Message, &m); err != nil {
		return nil, fmt.Errorf("%s: message: %w", sourceID, err)
	}
	if r.ConversationID == "" || m.ID == "" || m.Metadata.Hidden {
		return nil, nil
	}
	at := secondsToMillis(m.CreateTime)
	if at == 0 {
		at = secondsToMillis(r.CreateTime)
	}
	up := model.SessionUpsert{Source: sourceID, NativeID: r.ConversationID, Title: r.Title, At: secondsToMillis(r.CreateTime)}

	var parts []model.Part
	switch m.Content.Type {
	case "thoughts":
		for i, t := range m.Content.Thoughts {
			text := t.Content
			if text == "" {
				text = t.Summary
			}
			if text != "" {
				parts = append(parts, model.Part{Key: fmt.Sprintf("think:%d", i), Kind: model.KindThinking, Text: text})
			}
		}
	case "reasoning_recap", "model_editable_context", "user_editable_context":
		return []model.Mutation{up}, nil
	default: // text, code, multimodal_text, execution_output, tether_quote, …
		text := joinStrings(m.Content.Parts)
		if text == "" {
			text = m.Content.Text
		}
		if text != "" {
			parts = append(parts, model.Part{Key: "0", Kind: model.KindText, Text: text})
		}
	}
	if len(parts) == 0 {
		return []model.Mutation{up}, nil
	}
	msg := model.MessageAdd{Source: sourceID, SessionNativeID: r.ConversationID, NativeID: m.ID, At: at, Parts: parts}
	switch m.Author.Role {
	case "user":
		msg.Role = model.RoleUser
		up.TitleHint = source.FirstLine(parts[0].Text, 120)
	case "assistant":
		msg.Role, msg.Model = model.RoleAssistant, m.Metadata.ModelSlug
		up.Model = m.Metadata.ModelSlug
	case "tool":
		msg.Role = model.RoleTool
		for i := range parts {
			parts[i].Kind, parts[i].ToolName = model.KindToolResult, m.Author.Name
		}
	default:
		msg.Role = model.RoleSystem
	}
	return []model.Mutation{up, msg}, nil
}
