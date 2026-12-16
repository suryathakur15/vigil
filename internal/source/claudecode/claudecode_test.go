package claudecode

import (
	"testing"

	"vigil/internal/model"
	"vigil/internal/vault"
)

func normalize(t *testing.T, locator, raw string) []model.Mutation {
	t.Helper()
	muts, err := New("/unused").Normalize(vault.Record{Source: id, Locator: locator, Key: "0", Raw: []byte(raw)})
	if err != nil {
		t.Fatalf("normalize: %v", err)
	}
	return muts
}

func TestHarnessWrappersAreNotPromptsOrTitles(t *testing.T) {
	muts := normalize(t, "/p/-work/S2.jsonl", `{"type":"user","uuid":"u1","sessionId":"S2","timestamp":"2026-12-01T10:00:00.000Z","cwd":"/work",
		"message":{"role":"user","content":"<fork-boilerplate>\nYou are a worker fork."}}`)
	for _, m := range muts {
		switch v := m.(type) {
		case model.SessionUpsert:
			if v.TitleHint != "" {
				t.Fatalf("a wrapper became the title hint: %q", v.TitleHint)
			}
		case model.MessageAdd:
			if v.Role != model.RoleSystem {
				t.Fatalf("a wrapper was counted as the person's prompt: role %q", v.Role)
			}
		}
	}
}

func TestAgentToolResultLinksTheSubagentToItsToolCall(t *testing.T) {
	muts := normalize(t, "/p/-work/S1.jsonl", `{"type":"user","uuid":"u9","sessionId":"S1","timestamp":"2026-12-01T10:00:09.000Z","cwd":"/work",
		"message":{"role":"user","content":[{"type":"tool_result","tool_use_id":"toolu_7","content":[{"type":"text","text":"done"}]}]},
		"toolUseResult":{"agentId":"abc","status":"completed","prompt":"find it"}}`)
	var spawn *model.SessionUpsert
	for _, m := range muts {
		if up, ok := m.(model.SessionUpsert); ok && up.SpawnCallID != "" {
			spawn = &up
		}
	}
	if spawn == nil {
		t.Fatalf("no spawn link in %+v", muts)
	}
	if spawn.NativeID != "S1/agent-abc" || spawn.ParentNativeID != "S1" || spawn.Relation != model.RelationSubagent || spawn.SpawnCallID != "toolu_7" {
		t.Fatalf("spawn = %+v", *spawn)
	}
}

func TestOtherToolResultsDoNotCreateSubagents(t *testing.T) {
	for name, raw := range map[string]string{
		"string result": `{"type":"user","uuid":"u1","sessionId":"S1","message":{"role":"user","content":[{"type":"tool_result","tool_use_id":"t1","content":"ok"}]},"toolUseResult":"plain text"}`,
		"other object":  `{"type":"user","uuid":"u2","sessionId":"S1","message":{"role":"user","content":[{"type":"tool_result","tool_use_id":"t2","content":"ok"}]},"toolUseResult":{"stdout":"x","interrupted":false}}`,
		"no result":     `{"type":"user","uuid":"u3","sessionId":"S1","message":{"role":"user","content":"hello"}}`,
	} {
		for _, m := range normalize(t, "/p/-work/S1.jsonl", raw) {
			if up, ok := m.(model.SessionUpsert); ok && (up.SpawnCallID != "" || up.Relation != "") {
				t.Errorf("%s: unexpected subagent link %+v", name, up)
			}
		}
	}
}
