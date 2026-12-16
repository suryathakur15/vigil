package exports

import (
	"encoding/json"
	"fmt"
	"strconv"

	"vigil/internal/model"
	"vigil/internal/source"
)

// claudeAI reads the Claude.ai export: an array of conversations, each with a flat "chat_messages" list.
type claudeAI struct{}

type claudeConversation struct {
	UUID      string            `json:"uuid"`
	Name      string            `json:"name"`
	CreatedAt string            `json:"created_at"`
	Messages  []json.RawMessage `json:"chat_messages"`
}

type claudeRecord struct {
	ConversationUUID string          `json:"conversation_uuid"`
	Name             string          `json:"name"`
	CreatedAt        string          `json:"created_at"`
	Message          json.RawMessage `json:"message"`
}

type claudeMessage struct {
	UUID      string `json:"uuid"`
	Sender    string `json:"sender"`
	Text      string `json:"text"`
	CreatedAt string `json:"created_at"`
	Content   []struct {
		Type     string          `json:"type"`
		Text     string          `json:"text"`
		Thinking string          `json:"thinking"`
		ID       string          `json:"id"`
		Name     string          `json:"name"`
		Input    json.RawMessage `json:"input"`
		Content  json.RawMessage `json:"content"`
		IsError  bool            `json:"is_error"`
	} `json:"content"`
}

func (claudeAI) split(raw json.RawMessage) ([]item, error) {
	var c claudeConversation
	if err := json.Unmarshal(raw, &c); err != nil {
		return nil, err
	}
	if c.UUID == "" {
		return nil, fmt.Errorf("conversation without a uuid")
	}
	items := make([]item, 0, len(c.Messages))
	for _, m := range c.Messages {
		var head struct {
			UUID string `json:"uuid"`
		}
		if json.Unmarshal(m, &head) != nil || head.UUID == "" {
			continue
		}
		b, err := json.Marshal(claudeRecord{ConversationUUID: c.UUID, Name: c.Name, CreatedAt: c.CreatedAt, Message: m})
		if err != nil {
			return nil, err
		}
		items = append(items, item{key: c.UUID + "/" + head.UUID, raw: b})
	}
	return items, nil
}

func (claudeAI) normalize(sourceID string, raw []byte) ([]model.Mutation, error) {
	var r claudeRecord
	if err := json.Unmarshal(raw, &r); err != nil {
		return nil, fmt.Errorf("%s: %w", sourceID, err)
	}
	var m claudeMessage
	if err := json.Unmarshal(r.Message, &m); err != nil {
		return nil, fmt.Errorf("%s: message: %w", sourceID, err)
	}
	if r.ConversationUUID == "" || m.UUID == "" {
		return nil, nil
	}
	up := model.SessionUpsert{Source: sourceID, NativeID: r.ConversationUUID, Title: r.Name, At: source.Millis(r.CreatedAt)}
	var parts []model.Part
	for i, b := range m.Content {
		key := strconv.Itoa(i)
		switch b.Type {
		case "text":
			if b.Text != "" {
				parts = append(parts, model.Part{Key: key, Kind: model.KindText, Text: b.Text})
			}
		case "thinking":
			if b.Thinking != "" {
				parts = append(parts, model.Part{Key: key, Kind: model.KindThinking, Text: b.Thinking})
			}
		case "tool_use":
			parts = append(parts, model.Part{Key: key, Kind: model.KindToolCall, ToolName: b.Name, ToolCallID: b.ID, ToolInput: string(b.Input)})
		case "tool_result":
			parts = append(parts, model.Part{Key: key, Kind: model.KindToolResult, ToolName: b.Name, Text: blockText(b.Content), IsError: b.IsError})
		}
	}
	if len(parts) == 0 && m.Text != "" { // older exports carry only the flat text
		parts = append(parts, model.Part{Key: "0", Kind: model.KindText, Text: m.Text})
	}
	if len(parts) == 0 {
		return []model.Mutation{up}, nil
	}
	msg := model.MessageAdd{Source: sourceID, SessionNativeID: r.ConversationUUID, NativeID: m.UUID, Role: model.RoleAssistant,
		At: source.Millis(m.CreatedAt), Parts: parts}
	if m.Sender == "human" {
		msg.Role = model.RoleUser
		for _, p := range parts {
			if p.Kind == model.KindText {
				up.TitleHint = source.FirstLine(p.Text, 120)
				break
			}
		}
	}
	return []model.Mutation{up, msg}, nil
}

// blockText flattens a tool result body that is a string or a list of text blocks.
func blockText(raw json.RawMessage) string {
	var s string
	if len(raw) > 0 && raw[0] == '"' && json.Unmarshal(raw, &s) == nil {
		return s
	}
	var blocks []struct {
		Text string `json:"text"`
	}
	if json.Unmarshal(raw, &blocks) != nil {
		return ""
	}
	out := ""
	for _, b := range blocks {
		if b.Text == "" {
			continue
		}
		if out != "" {
			out += "\n"
		}
		out += b.Text
	}
	return out
}
