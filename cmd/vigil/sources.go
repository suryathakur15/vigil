package main

import (
	"errors"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"time"

	"vigil/internal/source"
	"vigil/internal/source/claudecode"
	"vigil/internal/source/claudedesktop"
	"vigil/internal/source/codex"
	"vigil/internal/source/copilot"
	"vigil/internal/source/cursor"
	"vigil/internal/source/exports"
	"vigil/internal/source/gemini"
)

// allSources lists every adapter in scan order. Slow sources go last so they never delay the fast ones.
func allSources(cfg config) []source.Source {
	d := resolveSourceDirs(cfg.home, cfg.appData, os.Getenv)
	return []source.Source{
		claudecode.New(d.claudeProjects),
		claudedesktop.New(d.claudeDesktop),
		codex.New(d.codex),
		copilot.New(d.copilot),
		gemini.New(d.gemini),
		exports.NewChatGPT(inboxDir(cfg, "chatgpt")),
		exports.NewClaudeAI(inboxDir(cfg, "claudeai")),
		cursor.New(d.cursorDB),
	}
}

func inboxDir(cfg config, product string) string {
	return filepath.Join(cfg.dataDir, "inbox", product)
}

// importExport copies an official data export into the inbox, where the daemon picks it up. The original is untouched.
func importExport(cfg config, args []string) error {
	if len(args) != 2 || (args[0] != "chatgpt" && args[0] != "claudeai") {
		return errors.New("usage: vigil import chatgpt|claudeai <export.zip or conversations.json>")
	}
	src, err := os.Open(args[1])
	if err != nil {
		return fmt.Errorf("open export: %w", err)
	}
	defer src.Close()
	dir := inboxDir(cfg, args[0])
	if err := os.MkdirAll(dir, 0o700); err != nil {
		return fmt.Errorf("create inbox: %w", err)
	}
	dst := filepath.Join(dir, time.Now().UTC().Format("20060102T150405Z")+filepath.Ext(args[1]))
	tmp := dst + ".part" // not matched by the importer until the copy is complete
	out, err := os.OpenFile(tmp, os.O_CREATE|os.O_EXCL|os.O_WRONLY, 0o600)
	if err != nil {
		return fmt.Errorf("create %s: %w", tmp, err)
	}
	if _, err := io.Copy(out, src); err != nil {
		out.Close()
		return fmt.Errorf("copy export (partial file left at %s): %w", tmp, err)
	}
	if err := out.Close(); err != nil {
		return fmt.Errorf("finish copy: %w", err)
	}
	if err := os.Rename(tmp, dst); err != nil {
		return fmt.Errorf("place export: %w", err)
	}
	fmt.Printf("queued %s\nThe running daemon imports it within a few seconds; otherwise it is imported at next start.\n", dst)
	return nil
}
