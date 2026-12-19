package prompt

import (
	"strings"
	"testing"
)

func TestParse(t *testing.T) {
	cases := []struct {
		name  string
		line  string
		kinds []string
		check func(t *testing.T, ev []Event, out Outcome)
	}{
		{name: "not json", line: "zsh: some start-up warning"},
		{name: "hook noise", line: `{"type":"system","subtype":"hook_started"}`},
		{name: "rate limit", line: `{"type":"rate_limit_event"}`},
		{name: "init", line: `{"type":"system","subtype":"init","model":"claude-x"}`, kinds: []string{KindStatus},
			check: func(t *testing.T, ev []Event, _ Outcome) {
				if !strings.Contains(ev[0].Text, "claude-x") {
					t.Fatalf("model missing: %q", ev[0].Text)
				}
			}},
		{name: "assistant blocks",
			line:  `{"type":"assistant","message":{"content":[{"type":"thinking","thinking":"secret"},{"type":"text","text":" hello "},{"type":"tool_use","name":"Bash","input":{"command":"ls"}}]}}`,
			kinds: []string{KindThinking, KindText, KindToolCall},
			check: func(t *testing.T, ev []Event, _ Outcome) {
				if ev[0].Text != "" {
					t.Fatalf("thinking text must not be shown, got %q", ev[0].Text)
				}
				if ev[1].Text != "hello" || ev[2].Tool != "Bash" || ev[2].Text != `{"command":"ls"}` {
					t.Fatalf("unexpected events %+v", ev)
				}
			}},
		{name: "tool result string and blocks",
			line:  `{"type":"user","message":{"content":[{"type":"tool_result","content":"out","is_error":true},{"type":"tool_result","content":[{"type":"text","text":"a"},{"type":"text","text":"b"}]}]}}`,
			kinds: []string{KindToolResult, KindToolResult},
			check: func(t *testing.T, ev []Event, _ Outcome) {
				if ev[0].Text != "out" || !ev[0].IsError || ev[1].Text != "a\nb" {
					t.Fatalf("unexpected events %+v", ev)
				}
			}},
		{name: "plain user text is not a feed event", line: `{"type":"user","message":{"content":"hi"}}`},
		{name: "result success",
			line:  `{"type":"result","subtype":"success","result":"done","is_error":false,"total_cost_usd":0.25,"num_turns":3,"permission_denials":[{"tool_name":"Bash","tool_use_id":"t1","tool_input":{"command":"rm x"}},{"tool_name":"Write"}]}`,
			kinds: []string{KindResult},
			check: func(t *testing.T, _ []Event, out Outcome) {
				if !out.ResultFound || out.Text != "done" || out.CostUSD != 0.25 || out.Turns != 3 || out.Denials != 2 ||
					strings.Join(out.DeniedTools, ",") != "Bash,Write" {
					t.Fatalf("unexpected outcome %+v", out)
				}
			}},
		{name: "result error", line: `{"type":"result","is_error":true,"result":"boom","permission_denials":null}`, kinds: []string{KindError}},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			ev, out := Parse([]byte(tc.line))
			if len(ev) != len(tc.kinds) {
				t.Fatalf("got %d events %+v, want kinds %v", len(ev), ev, tc.kinds)
			}
			for i, k := range tc.kinds {
				if ev[i].Kind != k {
					t.Fatalf("event %d kind %q, want %q", i, ev[i].Kind, k)
				}
			}
			if tc.check != nil {
				tc.check(t, ev, out)
			}
		})
	}
}

func TestCutKeepsRunes(t *testing.T) {
	s := strings.Repeat("é", MaxEventText) // 2 bytes each
	got := cut(s)
	if !strings.HasSuffix(got, "…") || len(got) > MaxEventText+len("…") {
		t.Fatalf("bad cut length %d", len(got))
	}
	if !strings.HasPrefix(got, "é") || strings.ContainsRune(strings.TrimSuffix(got, "…"), '�') {
		t.Fatal("cut split a rune")
	}
}
