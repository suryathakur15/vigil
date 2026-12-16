package model

import "testing"

func TestIsHarnessText(t *testing.T) {
	for s, want := range map[string]bool{
		"<fork-boilerplate>\nYou are a worker":   true,
		"  <system-reminder>stuff":               true,
		"<command-name>/clear</command-name>":    true,
		"<local-command-stdout>ok":               true,
		`<task-notification id="x">`:             true,
		"fix the <div> in the header":            false,
		"<div>why does this render twice?</div>": false,
		"<b>":                                    false,
		"plain prompt":                           false,
		"":                                       false,
	} {
		if got := IsHarnessText(s); got != want {
			t.Errorf("IsHarnessText(%q) = %v, want %v", s, got, want)
		}
	}
	if DisplayTitle("<fork-boilerplate>") != "" || DisplayTitle("Vault work") != "Vault work" {
		t.Fatal("DisplayTitle must drop only wrapper titles")
	}
}
