package cursor

import (
	"path/filepath"
	"reflect"
	"strings"
	"testing"

	"vigil/internal/model"
	"vigil/internal/store"
	"vigil/internal/vault"
)

// Synthetic rows in the shapes Cursor writes. All content is made up.
const (
	composerRowJSON = `{"_v":16,"composerId":"c1","name":"Health endpoint","createdAt":1796000000000,"lastUpdatedAt":1796000060000,
		"modelConfig":{"modelName":"claude-sonnet-5","maxMode":false},"status":"completed","unifiedMode":"agent","isAgentic":true,
		"fullConversationHeadersOnly":[{"bubbleId":"u1","type":1},{"bubbleId":"a1","type":2}],
		"subComposerIds":[],"subagentComposerIds":["child-1","child-2"],
		"workspaceIdentifier":{"id":"w1","uri":{"$mid":1,"fsPath":"/work/demo app","external":"file:///work/demo%20app","path":"/work/demo app","scheme":"file"}},
		"trackedGitRepos":[{"repoPath":"/work/demo app","branches":[{"branchName":"main","lastInteractionAt":10},{"branchName":"feature/health","lastInteractionAt":20}]}],
		"usageData":{},"context":{"fileSelections":[]},"text":"","richText":""}`

	userBubbleJSON = `{"_v":3,"type":1,"bubbleId":"u1","text":"add a health endpoint\nwith tests","richText":"{}","createdAt":"2026-12-01T10:00:00.000Z",
		"tokenCount":{"inputTokens":0,"outputTokens":0},"modelInfo":{"modelName":"claude-sonnet-5"},"requestId":"r1","allThinkingBlocks":[],"toolResults":[],"workspaceUris":[]}`

	thinkingBubbleJSON = `{"_v":3,"type":2,"bubbleId":"a1","text":"","createdAt":"2026-12-01T10:00:01.500Z","tokenCount":{"inputTokens":0,"outputTokens":0},
		"thinking":{"text":"plan the handler","signature":"sig"},"thinkingDurationMs":900,"allThinkingBlocks":[]}`

	toolBubbleJSON = `{"_v":3,"type":2,"bubbleId":"a2","text":"","createdAt":"2026-12-01T10:00:02.000Z","tokenCount":{"inputTokens":0,"outputTokens":0},
		"toolFormerData":{"tool":15,"toolIndex":0,"modelCallId":"m1","toolCallId":"call_1","name":"run_terminal_command_v2","status":"completed",
		"rawArgs":"{\"command\": \"go test ./...\"}","params":"{\"command\":\"go test ./...\"}","result":"{\"output\":\"ok\"}","additionalData":{}}}`

	textBubbleJSON = `{"_v":3,"type":2,"bubbleId":"a3","text":"Added /healthz.","createdAt":"2026-12-01T10:00:05.000Z","tokenCount":{"inputTokens":1200,"outputTokens":40}}`
)

func normalize(t *testing.T, key, raw string) []model.Mutation {
	t.Helper()
	muts, err := New("/db").Normalize(vault.Record{Source: "cursor", Locator: "/db", Key: key, Raw: []byte(raw)})
	if err != nil {
		t.Fatalf("normalize %s: %v", key, err)
	}
	return muts
}

func expect(t *testing.T, got, want []model.Mutation) {
	t.Helper()
	if !reflect.DeepEqual(got, want) {
		t.Fatalf("mutations:\n got %#v\nwant %#v", got, want)
	}
}

func TestComposerRowBecomesSessionWithChildren(t *testing.T) {
	expect(t, normalize(t, "composerData:c1", composerRowJSON), []model.Mutation{
		model.SessionUpsert{Source: "cursor", NativeID: "c1", Title: "Health endpoint", Cwd: "/work/demo app", GitBranch: "feature/health",
			Model: "claude-sonnet-5", At: 1796000000000},
		model.SessionUpsert{Source: "cursor", NativeID: "child-1", ParentNativeID: "c1", Relation: model.RelationSubagent},
		model.SessionUpsert{Source: "cursor", NativeID: "child-2", ParentNativeID: "c1", Relation: model.RelationSubagent},
	})
}

func TestComposerRowVariants(t *testing.T) {
	tests := []struct {
		name string
		key  string
		raw  string
		want []model.Mutation
	}{
		{
			name: "subagent composer points at its parent",
			key:  "composerData:child-1",
			raw:  `{"composerId":"child-1","createdAt":1796000001000,"modelConfig":{"modelName":"default"},"fullConversationHeadersOnly":[{"bubbleId":"x","type":1}],"subagentInfo":{"parentComposerId":"c1","subagentTypeName":"explore"}}`,
			want: []model.Mutation{model.SessionUpsert{Source: "cursor", NativeID: "child-1", ParentNativeID: "c1", Relation: model.RelationSubagent, At: 1796000001000}},
		},
		{
			name: "workspace given as a file URI string",
			key:  "composerData:c2",
			raw:  `{"composerId":"c2","name":"t","createdAt":1796000002000,"workspaceIdentifier":{"uri":"file:///work/my%20api"}}`,
			want: []model.Mutation{model.SessionUpsert{Source: "cursor", NativeID: "c2", Title: "t", Cwd: "/work/my api", At: 1796000002000}},
		},
		{
			name: "no workspace: the tracked repository is the working directory",
			key:  "composerData:c3",
			raw:  `{"composerId":"c3","name":"t","createdAt":1796000003000,"trackedGitRepos":[{"repoPath":"/work/repo","branches":[]}]}`,
			want: []model.Mutation{model.SessionUpsert{Source: "cursor", NativeID: "c3", Title: "t", Cwd: "/work/repo", At: 1796000003000}},
		},
		{
			name: "remote workspace has no local path",
			key:  "composerData:c4",
			raw:  `{"composerId":"c4","name":"t","workspaceIdentifier":{"uri":{"scheme":"vscode-remote","path":"/srv/app","external":"vscode-remote://ssh-remote%2Bbox/srv/app"}}}`,
			want: []model.Mutation{model.SessionUpsert{Source: "cursor", NativeID: "c4", Title: "t"}},
		},
		{
			name: "id falls back to the key",
			key:  "composerData:c5",
			raw:  `{"name":"from key"}`,
			want: []model.Mutation{model.SessionUpsert{Source: "cursor", NativeID: "c5", Title: "from key"}},
		},
		{
			name: "empty tab is not a session",
			key:  "composerData:empty-state-draft",
			raw:  `{"composerId":"empty-state-draft","createdAt":1796000004000,"modelConfig":{"modelName":"default"},"fullConversationHeadersOnly":[],"subComposerIds":[],"subagentComposerIds":[],"isDraft":true}`,
			want: nil,
		},
	}
	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) { expect(t, normalize(t, tc.key, tc.raw), tc.want) })
	}
}

func TestUserBubbleBecomesUserMessageAndTitleHint(t *testing.T) {
	expect(t, normalize(t, "bubbleId:c1:u1", userBubbleJSON), []model.Mutation{
		model.MessageAdd{Source: "cursor", SessionNativeID: "c1", NativeID: "u1", Role: model.RoleUser, At: 1796119200000, Replace: true,
			Parts: []model.Part{{Key: "text", Kind: model.KindText, Text: "add a health endpoint\nwith tests"}}},
		model.SessionUpsert{Source: "cursor", NativeID: "c1", TitleHint: "add a health endpoint", Model: "claude-sonnet-5"},
	})
}

func TestAssistantBubbles(t *testing.T) {
	msg := func(native string, at int64, parts ...model.Part) model.MessageAdd {
		return model.MessageAdd{Source: "cursor", SessionNativeID: "c1", NativeID: native, Role: model.RoleAssistant, At: at, Replace: true, Parts: parts}
	}
	withUsage := msg("a3", 1796119205000, model.Part{Key: "text", Kind: model.KindText, Text: "Added /healthz."})
	withUsage.Usage = &model.Usage{In: 1200, Out: 40}

	tests := []struct {
		name string
		key  string
		raw  string
		want []model.Mutation
	}{
		{
			name: "thinking",
			key:  "bubbleId:c1:a1",
			raw:  thinkingBubbleJSON,
			want: []model.Mutation{msg("a1", 1796119201500, model.Part{Key: "think:0", Kind: model.KindThinking, Text: "plan the handler"})},
		},
		{
			name: "thinking block list",
			key:  "bubbleId:c1:a1",
			raw:  `{"type":2,"createdAt":"2026-12-01T10:00:01.500Z","allThinkingBlocks":[{"text":"first"},{"text":""},"third"]}`,
			want: []model.Mutation{msg("a1", 1796119201500,
				model.Part{Key: "think:0", Kind: model.KindThinking, Text: "first"},
				model.Part{Key: "think:2", Kind: model.KindThinking, Text: "third"})},
		},
		{
			name: "tool call with its result",
			key:  "bubbleId:c1:a2",
			raw:  toolBubbleJSON,
			want: []model.Mutation{msg("a2", 1796119202000,
				model.Part{Key: "tool", Kind: model.KindToolCall, ToolName: "run_terminal_command_v2", ToolCallID: "call_1", ToolInput: `{"command":"go test ./..."}`},
				model.Part{Key: "tool:result", Kind: model.KindToolResult, ToolCallID: "call_1", Text: `{"output":"ok"}`})},
		},
		{
			name: "failed tool call",
			key:  "bubbleId:c1:a2",
			raw:  `{"type":2,"createdAt":"2026-12-01T10:00:02.000Z","toolFormerData":{"toolCallId":"call_2","name":"read_file_v2","status":"error","rawArgs":"{\"path\":\"/nope\"}","error":"{\"clientVisibleErrorMessage\":\"File not found\"}"}}`,
			want: []model.Mutation{msg("a2", 1796119202000,
				model.Part{Key: "tool", Kind: model.KindToolCall, ToolName: "read_file_v2", ToolCallID: "call_2", ToolInput: `{"path":"/nope"}`},
				model.Part{Key: "tool:result", Kind: model.KindToolResult, ToolCallID: "call_2", Text: `{"clientVisibleErrorMessage":"File not found"}`, IsError: true})},
		},
		{
			name: "cancelled tool call has no result and is not an error",
			key:  "bubbleId:c1:a2",
			raw:  `{"type":2,"createdAt":"2026-12-01T10:00:02.000Z","toolFormerData":{"toolCallId":"call_3","name":"edit_file_v2","status":"cancelled","params":"{\"path\":\"a.go\"}"}}`,
			want: []model.Mutation{msg("a2", 1796119202000,
				model.Part{Key: "tool", Kind: model.KindToolCall, ToolName: "edit_file_v2", ToolCallID: "call_3", ToolInput: `{"path":"a.go"}`})},
		},
		{
			name: "result stored as an object",
			key:  "bubbleId:c1:a2",
			raw:  `{"type":2,"createdAt":"2026-12-01T10:00:02.000Z","toolFormerData":{"toolCallId":"call_4","name":"todo_write","status":"completed","params":"{}","result":{"success":true}}}`,
			want: []model.Mutation{msg("a2", 1796119202000,
				model.Part{Key: "tool", Kind: model.KindToolCall, ToolName: "todo_write", ToolCallID: "call_4", ToolInput: `{}`},
				model.Part{Key: "tool:result", Kind: model.KindToolResult, ToolCallID: "call_4", Text: `{"success":true}`})},
		},
		{
			name: "call still streaming its arguments is held back",
			key:  "bubbleId:c1:a2",
			raw:  `{"type":2,"createdAt":"2026-12-01T10:00:02.000Z","toolFormerData":{"toolCallId":"call_5","name":"edit_file_v2","status":"loading","rawArgs":"{\"path\":\"a.g"}}`,
			want: nil,
		},
		{
			name: "loading call with complete arguments",
			key:  "bubbleId:c1:a2",
			raw:  `{"type":2,"createdAt":"2026-12-01T10:00:02.000Z","toolFormerData":{"toolCallId":"call_6","name":"await","status":"loading","params":"{\"seconds\":5}"}}`,
			want: []model.Mutation{msg("a2", 1796119202000,
				model.Part{Key: "tool", Kind: model.KindToolCall, ToolName: "await", ToolCallID: "call_6", ToolInput: `{"seconds":5}`})},
		},
		{
			name: "text with final token counts",
			key:  "bubbleId:c1:a3",
			raw:  textBubbleJSON,
			want: []model.Mutation{withUsage},
		},
		{
			name: "placeholder written before the reply starts",
			key:  "bubbleId:c1:a4",
			raw:  `{"type":2,"bubbleId":"a4","text":"","createdAt":"2026-12-01T10:00:06.000Z","tokenCount":{"inputTokens":0,"outputTokens":0}}`,
			want: nil,
		},
	}
	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) { expect(t, normalize(t, tc.key, tc.raw), tc.want) })
	}
}

func TestBubbleEdgeCases(t *testing.T) {
	tests := []struct {
		name string
		key  string
		raw  string
		want []model.Mutation
	}{
		{
			name: "message Cursor wrote into the user slot is a system message without a title hint",
			key:  "bubbleId:c1:u2",
			raw:  `{"type":1,"text":"continue with the plan","createdAt":"2026-12-01T10:00:00.000Z","isSimulatedMsg":true,"simulatedMsgReason":2}`,
			want: []model.Mutation{model.MessageAdd{Source: "cursor", SessionNativeID: "c1", NativeID: "u2", Role: model.RoleSystem, At: 1796119200000, Replace: true,
				Parts: []model.Part{{Key: "text", Kind: model.KindText, Text: "continue with the plan"}}}},
		},
		{
			name: "bubble id may itself contain separators",
			key:  "bubbleId:c1:b7/t:3_tool_abc",
			raw:  `{"type":2,"text":"ok","createdAt":1796119200000}`,
			want: []model.Mutation{model.MessageAdd{Source: "cursor", SessionNativeID: "c1", NativeID: "b7/t:3_tool_abc", Role: model.RoleAssistant, At: 1796119200000, Replace: true,
				Parts: []model.Part{{Key: "text", Kind: model.KindText, Text: "ok"}}}},
		},
		{name: "unknown bubble type", key: "bubbleId:c1:x", raw: `{"type":7,"text":"?"}`},
		{name: "bubble without a type", key: "bubbleId:c1:x", raw: `{"checkpointId":"k"}`},
		{name: "key without a bubble id", key: "bubbleId:c1", raw: `{"type":1,"text":"hi"}`},
		{name: "another key family", key: "checkpointId:c1:x", raw: `{"type":1,"text":"hi"}`},
		{name: "another key family that is not JSON", key: "agentKv:blob:1", raw: `\x00\x01`},
	}
	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) { expect(t, normalize(t, tc.key, tc.raw), tc.want) })
	}
}

func TestMalformedJSONIsAnError(t *testing.T) {
	for _, key := range []string{"composerData:c1", "bubbleId:c1:b1"} {
		muts, err := New("/db").Normalize(vault.Record{Key: key, Raw: []byte(`{"type":1,"text":"cut o`)})
		if err == nil || muts != nil {
			t.Fatalf("%s: muts=%v err=%v, want an error", key, muts, err)
		}
		if !strings.Contains(err.Error(), key) {
			t.Fatalf("error %q does not name the row", err)
		}
	}
}

// The whole path: synthetic database -> Scan -> Normalize -> index. A reply that is rewritten while it streams must
// end up as one message carrying the final text.
func TestStreamedReplyEndsAsOneMessageInTheIndex(t *testing.T) {
	st, err := store.Open(filepath.Join(t.TempDir(), "index", "vigil.db"), func(_ string, u model.Usage) int64 { return u.In + u.Out })
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { st.Close() })

	f := newFakeDB(t)
	s, cp := New(f.path), memCheckpoints{}
	var seq uint64
	ingest := func() {
		t.Helper()
		batch := store.Batch{Checkpoints: map[[2]string]string{}}
		for _, rec := range scan(t, s, cp) {
			muts, err := s.Normalize(rec)
			if err != nil {
				t.Fatal(err)
			}
			seq++
			batch.Items = append(batch.Items, store.Item{VaultSeq: seq, Muts: muts})
			batch.Checkpoints[[2]string{rec.Source, rec.Locator}] = rec.Cursor
			batch.LastSeq = seq
		}
		if _, err := st.Apply(ctx, batch); err != nil {
			t.Fatal(err)
		}
	}

	f.put("composerData:c1", composerRowJSON)
	f.put("bubbleId:c1:u1", userBubbleJSON)
	f.put("bubbleId:c1:a2", `{"type":2,"createdAt":"2026-12-01T10:00:02.000Z","toolFormerData":{"toolCallId":"call_1","name":"run_terminal_command_v2","status":"loading","params":"{\"command\":\"go test ./...\"}"}}`)
	f.put("bubbleId:c1:a3", `{"type":2,"bubbleId":"a3","text":"Added","createdAt":"2026-12-01T10:00:05.000Z","tokenCount":{"inputTokens":0,"outputTokens":0}}`)
	ingest()
	f.put("bubbleId:c1:a3", `{"type":2,"bubbleId":"a3","text":"Added /hea","createdAt":"2026-12-01T10:00:05.000Z","tokenCount":{"inputTokens":0,"outputTokens":0}}`)
	ingest()
	f.put("bubbleId:c1:a2", toolBubbleJSON) // the command finished: same call, now with a result
	f.put("bubbleId:c1:a3", textBubbleJSON) // final text and final token counts
	ingest()
	ingest() // nothing new

	sess, err := st.GetSession(ctx, "cursor:c1")
	if err != nil {
		t.Fatal(err)
	}
	if sess.Title != "Health endpoint" || sess.Cwd != "/work/demo app" || sess.GitBranch != "feature/health" || sess.Model != "claude-sonnet-5" ||
		sess.StartedAt != 1796000000000 || sess.MessageCount != 3 || sess.UserTurns != 1 || sess.ToolCalls != 1 || sess.Errors != 0 ||
		sess.TokensIn != 1200 || sess.TokensOut != 40 {
		t.Fatalf("session: %+v", sess)
	}
	kids, err := st.Children(ctx, "cursor:c1")
	if err != nil || len(kids) != 2 || kids[0].Relation != model.RelationSubagent {
		t.Fatalf("children: %+v, %v", kids, err)
	}
	msgs, err := st.ListMessages(ctx, "cursor:c1", 0, 50)
	if err != nil {
		t.Fatal(err)
	}
	if len(msgs) != 3 {
		t.Fatalf("%d messages, want 3 (a rewritten row must not add a message)", len(msgs))
	}
	if m := msgs[0]; m.Role != model.RoleUser || m.TS != 1796119200000 || len(m.Parts) != 1 {
		t.Fatalf("user message: %+v", m)
	}
	tool := msgs[1]
	if len(tool.Parts) != 2 || tool.Parts[0].Kind != model.KindToolCall || tool.Parts[0].ToolCallID != "call_1" ||
		tool.Parts[1].Kind != model.KindToolResult || tool.Parts[1].ToolCallID != "call_1" || tool.Parts[1].Text != `{"output":"ok"}` {
		t.Fatalf("tool message: %+v", tool)
	}
	reply := msgs[2]
	if reply.ID != "cursor:c1/a3" || reply.Role != model.RoleAssistant || len(reply.Parts) != 1 || reply.Parts[0].Text != "Added /healthz." {
		t.Fatalf("reply: %+v", reply)
	}
	hits, err := st.Search(ctx, "healthz", store.SearchFilter{})
	if err != nil || len(hits) != 1 {
		t.Fatalf("search for the final text: %d hits, %v", len(hits), err)
	}
}
