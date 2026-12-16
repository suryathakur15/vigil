package main

import "path/filepath"

// sourceDirs are where each tool keeps its data on this computer. Nothing is hard-coded to one user or system: the
// home directory and the per-user application folder come from the operating system (os.UserHomeDir and
// os.UserConfigDir: ~/Library/Application Support on macOS, %APPDATA% on Windows, ~/.config on Linux), and the
// tools' own override variables are honoured.
type sourceDirs struct {
	claudeProjects, claudeDesktop, codex, copilot, gemini, cursorDB string
}

func resolveSourceDirs(home, appData string, getenv func(string) string) sourceDirs {
	claude := filepath.Join(home, ".claude")
	if v := getenv("CLAUDE_CONFIG_DIR"); v != "" {
		claude = v
	}
	codex := filepath.Join(home, ".codex")
	if v := getenv("CODEX_HOME"); v != "" {
		codex = v
	}
	return sourceDirs{
		claudeProjects: filepath.Join(claude, "projects"),
		claudeDesktop:  filepath.Join(appData, "Claude", "claude-code-sessions"),
		codex:          filepath.Join(codex, "sessions"),
		copilot:        filepath.Join(home, ".copilot", "session-state"),
		gemini:         filepath.Join(home, ".gemini", "tmp"),
		cursorDB:       filepath.Join(appData, "Cursor", "User", "globalStorage", "state.vscdb"),
	}
}
