package main

import (
	"path/filepath"
	"testing"
)

func TestSourceDirsFollowTheSystemAndTheToolsOwnOverrides(t *testing.T) {
	home := filepath.Join("home", "ada")
	app := filepath.Join("appdata")
	none := func(string) string { return "" }

	d := resolveSourceDirs(home, app, none)
	want := map[string]string{
		d.claudeProjects: filepath.Join(home, ".claude", "projects"),
		d.claudeDesktop:  filepath.Join(app, "Claude", "claude-code-sessions"),
		d.codex:          filepath.Join(home, ".codex", "sessions"),
		d.copilot:        filepath.Join(home, ".copilot", "session-state"),
		d.gemini:         filepath.Join(home, ".gemini", "tmp"),
		d.cursorDB:       filepath.Join(app, "Cursor", "User", "globalStorage", "state.vscdb"),
	}
	for got, w := range want {
		if got != w {
			t.Errorf("got %s, want %s", got, w)
		}
	}

	env := map[string]string{"CLAUDE_CONFIG_DIR": filepath.Join("cfg", "claude"), "CODEX_HOME": filepath.Join("cfg", "codex")}
	d = resolveSourceDirs(home, app, func(k string) string { return env[k] })
	if d.claudeProjects != filepath.Join("cfg", "claude", "projects") || d.codex != filepath.Join("cfg", "codex", "sessions") {
		t.Errorf("overrides ignored: %+v", d)
	}
}
