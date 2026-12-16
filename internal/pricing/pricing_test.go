package pricing

import (
	"os"
	"path/filepath"
	"testing"

	"vigil/internal/model"
)

func TestCost(t *testing.T) {
	tbl, err := Load("")
	if err != nil {
		t.Fatal(err)
	}
	cases := []struct {
		name  string
		model string
		u     model.Usage
		want  int64
	}{
		{"sonnet input and output", "claude-sonnet-5", model.Usage{In: 1_000_000, Out: 1_000_000}, 18_000_000},
		{"opus with cache", "claude-opus-5", model.Usage{In: 1000, Out: 1000, CacheRead: 10_000, CacheWrite: 1000}, 15_000 + 75_000 + 15_000 + 18_750},
		{"match ignores case", "Claude-HAIKU-5", model.Usage{Out: 2_000_000}, 10_000_000},
		{"unknown model is free", "some-local-model", model.Usage{In: 1_000_000}, 0},
		{"empty model is free", "", model.Usage{In: 1_000_000}, 0},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			if got := tbl.Cost(c.model, c.u); got != c.want {
				t.Fatalf("Cost(%q) = %d, want %d", c.model, got, c.want)
			}
		})
	}
}

func TestUserOverridesWinAndBadFilesAreRejected(t *testing.T) {
	dir := t.TempDir()
	path := filepath.Join(dir, "prices.json")
	os.WriteFile(path, []byte(`{"models":[{"match":"gpt-6","provider":"OpenAI","input":2,"output":8},{"match":"sonnet","input":1,"output":1}]}`), 0o600)
	tbl, err := Load(path)
	if err != nil {
		t.Fatal(err)
	}
	if got := tbl.Cost("gpt-6.2-astra", model.Usage{In: 1_000_000, Out: 1_000_000}); got != 10_000_000 {
		t.Fatalf("override for new model: %d", got)
	}
	if got := tbl.Cost("claude-sonnet-5", model.Usage{In: 1_000_000}); got != 1_000_000 {
		t.Fatalf("override of bundled family: %d", got)
	}
	if _, ok := tbl.Lookup("mystery"); ok {
		t.Fatal("unknown model reported as priced")
	}
	if tbl.Provider("gemini-3-pro") != "Google" || tbl.Provider("gpt-6.2-astra") != "OpenAI" {
		t.Fatal("provider guess wrong")
	}

	for name, body := range map[string]string{"not json": "{", "negative": `{"models":[{"match":"x","input":-1}]}`, "empty match": `{"models":[{"match":" "}]}`} {
		os.WriteFile(path, []byte(body), 0o600)
		if _, err := Load(path); err == nil {
			t.Fatalf("%s: bad override file accepted", name)
		}
	}
	if _, err := Load(filepath.Join(dir, "missing.json")); err != nil {
		t.Fatalf("missing override file must be fine: %v", err)
	}
}

func TestOverridesCanBeReplacedSavedAndChangeTheFingerprint(t *testing.T) {
	path := filepath.Join(t.TempDir(), "prices.json")
	tbl, err := Load(path)
	if err != nil {
		t.Fatal(err)
	}
	before := tbl.Fingerprint()
	entries := []Entry{{Match: " GPT-9 ", Provider: "OpenAI", Input: 2, Output: 4}}
	if err := Save(path, entries); err != nil {
		t.Fatal(err)
	}
	if err := tbl.SetOverrides(entries); err != nil {
		t.Fatal(err)
	}
	if got := tbl.Cost("gpt-9-turbo", model.Usage{In: 1_000_000, Out: 1_000_000}); got != 6_000_000 {
		t.Fatalf("cost = %d, want 6000000", got)
	}
	if tbl.Fingerprint() == before {
		t.Fatal("fingerprint did not change")
	}
	reloaded, err := Load(path)
	if err != nil {
		t.Fatal(err)
	}
	if got := reloaded.Overrides(); len(got) != 1 || got[0].Match != "gpt-9" || reloaded.Fingerprint() != tbl.Fingerprint() {
		t.Fatalf("reloaded overrides = %+v", got)
	}
	if err := tbl.SetOverrides([]Entry{{Match: "x", Input: -1}}); err == nil {
		t.Fatal("negative price accepted")
	}
	if got := tbl.Overrides(); len(got) != 1 {
		t.Fatalf("a rejected update changed the table: %+v", got)
	}
}

func TestBundledTableCoversTheModelFamiliesItClaims(t *testing.T) {
	tbl, err := Load("")
	if err != nil {
		t.Fatal(err)
	}
	for id, wantInput := range map[string]float64{"claude-fable-5": 10, "claude-opus-5-5": 15, "gpt-5.5": 5, "gpt-5.5-pro": 30, "gpt-6-luna": 0.1, "gpt-6.2-astra": 8} {
		e, ok := tbl.Lookup(id)
		if !ok || e.Input != wantInput {
			t.Errorf("%s: input = %v (found %v), want %v", id, e.Input, ok, wantInput)
		}
	}
	if _, ok := tbl.Lookup("some-local-model"); ok {
		t.Error("unknown model has a price")
	}
}
