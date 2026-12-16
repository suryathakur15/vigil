// Package model holds the canonical types every source is normalised into.
package model

// Part kinds.
const (
	KindText       = "text"
	KindThinking   = "thinking"
	KindToolCall   = "tool_call"
	KindToolResult = "tool_result"
	KindImage      = "image"
)

// Message roles. RoleTool marks a message that only carries tool results, so it does not count as a user turn.
const (
	RoleUser      = "user"
	RoleAssistant = "assistant"
	RoleSystem    = "system"
	RoleTool      = "tool"
)

// Session relations.
const (
	RelationSubagent = "subagent"
	RelationResume   = "resume"
	RelationFork     = "fork"
)

// Usage is a token count for one model response.
type Usage struct {
	In         int64 `json:"in"`
	Out        int64 `json:"out"`
	CacheRead  int64 `json:"cache_read"`
	CacheWrite int64 `json:"cache_write"`
}

// IsZero reports whether no tokens were counted.
func (u Usage) IsZero() bool { return u == Usage{} }

// Part is one piece of a message.
type Part struct {
	Key        string // unique within the message; makes ingest idempotent
	Kind       string
	Text       string
	ToolName   string
	ToolCallID string
	ToolInput  string
	IsError    bool
}

// Mutation is a change to the index produced by a normaliser.
type Mutation interface{ mutation() }

// SessionUpsert creates a session or fills in fields that are now known. Empty fields leave existing values alone.
type SessionUpsert struct {
	Source         string
	NativeID       string
	Title          string // authoritative title from the tool
	TitleHint      string // fallback (first prompt); used only while no title is set
	Cwd            string
	GitBranch      string
	Model          string
	ParentNativeID string
	Relation       string
	SpawnCallID    string // tool call in the parent session that started this session, when the tool records it
	At             int64  // unix milliseconds; 0 if unknown
}

// MessageAdd adds a message, or adds parts to a message that already exists.
type MessageAdd struct {
	Source          string
	SessionNativeID string
	NativeID        string
	Role            string
	Model           string
	At              int64
	Parts           []Part
	Usage           *Usage // counted once per message
	Replace         bool   // parts with a known key are overwritten (for stores that rewrite rows while streaming)
}

// UsageAdd records token usage that a tool reports separately from messages.
type UsageAdd struct {
	Source          string
	SessionNativeID string
	NativeID        string // dedupe key within the session
	Model           string
	At              int64
	Usage           Usage
}

// ClientUpdate records which app a session was run from, when that app keeps its own record of sessions whose
// transcript another adapter reads (Claude Desktop runs Claude Code, whose transcript the claudecode adapter reads).
//
// Unlike SessionUpsert, every field is written as given: the app's record is the full current state, so the latest
// update wins, including an archived flag that is turned off again.
//
// Title rule: a title the user typed in the app (TitleIsUser) is shown in place of the tool's own title, because the
// user chose it. An automatic app title never replaces the tool's title; it only fills in while the session has no
// title and no first-prompt hint at all.
type ClientUpdate struct {
	Source      string // the session's source, e.g. "claudecode"
	NativeID    string
	Client      string // display name of the app, e.g. "Claude Desktop"
	Title       string
	TitleIsUser bool
	Archived    bool // archived in the app; separate from archiving in Vigil
}

func (SessionUpsert) mutation() {}
func (MessageAdd) mutation()    {}
func (UsageAdd) mutation()      {}
func (ClientUpdate) mutation()  {}

// SessionID is the stable index id for a session.
func SessionID(source, nativeID string) string { return source + ":" + nativeID }
