// Package launch starts a new agent session on this machine, at the user's request from the UI.
//
// It is the only part of Vigil that runs other programs. To keep that safe: the tool must be one of a fixed list,
// the working directory must exist, and every value from the request is passed as a separate argument; nothing from
// the request is ever interpreted by a shell. The agent runs inside a new tmux session, so it keeps running when
// the terminal window closes, and Vigil picks the session up like any other once the tool starts writing.
package launch

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"errors"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"runtime"
	"strings"
	"sync"
	"time"
	"unicode/utf8"
)

// Tool is an agent that can be started.
type Tool struct {
	ID     string `json:"id"`     // matches the source id
	Name   string `json:"name"`   // display name
	Bin    string `json:"-"`      // program name
	Prompt bool   `json:"prompt"` // whether a first prompt can be passed on the command line
}

var tools = []Tool{
	{ID: "claudecode", Name: "Claude Code", Bin: "claude", Prompt: true},
	{ID: "codex", Name: "Codex", Bin: "codex", Prompt: true},
	{ID: "gemini", Name: "Gemini CLI", Bin: "gemini"},
	{ID: "copilot", Name: "GitHub Copilot CLI", Bin: "copilot"},
}

// ToolStatus is a tool and whether it is installed.
type ToolStatus struct {
	Tool
	Available bool `json:"available"`
}

// Request asks for a new session.
type Request struct {
	Tool         string `json:"tool"`
	Cwd          string `json:"cwd"`
	Prompt       string `json:"prompt"`
	OpenTerminal bool   `json:"open_terminal"`
}

// Result describes the started session.
type Result struct {
	TmuxSession    string `json:"tmux_session"`
	AttachCommand  string `json:"attach_command"`
	TerminalOpened bool   `json:"terminal_opened"`
	TerminalError  string `json:"terminal_error"` // why no window was opened; the session is running regardless
}

// ErrInvalid marks a request that cannot be carried out as given. Its message is safe to show to the user.
var ErrInvalid = errors.New("launch")

func invalid(format string, a ...any) error {
	return fmt.Errorf("%w: %s", ErrInvalid, fmt.Sprintf(format, a...))
}

// MaxPrompt is the longest first prompt accepted, in bytes.
const MaxPrompt = 16 << 10

// Runner runs a program and returns its combined output. Tests replace it.
type Runner func(ctx context.Context, name string, args ...string) ([]byte, error)

func execRunner(ctx context.Context, name string, args ...string) ([]byte, error) {
	cmd := exec.CommandContext(ctx, name, args...)
	// A login shell may start helpers (ssh-agent, version-manager hooks) that keep its output open after it was
	// stopped; don't wait for them.
	cmd.WaitDelay = 2 * time.Second
	return cmd.CombinedOutput()
}

// Launcher starts sessions.
type Launcher struct {
	run   Runner
	shell string

	// Dirs are searched when the login shell does not know a program: common install folders that are often
	// missing from PATH. Set by New; tests clear it.
	Dirs []string

	mu         sync.Mutex
	found      map[string]string // program name -> absolute path, "" when not installed; nil before the first lookup
	checked    time.Time
	refreshing bool
}

// New returns a launcher that resolves programs through the user's login shell, so that tools installed by version
// managers are found even though the daemon itself starts with a minimal PATH. run may be nil for the real thing.
//
// shell is normally $SHELL. Only POSIX-style shells are used (zsh, bash, sh, ksh, dash); anything else, or none,
// falls back to the system's usual one. On Windows there is no login shell: programs are found on PATH.
func New(shell string, run Runner) *Launcher {
	if run == nil {
		run = execRunner
	}
	l := &Launcher{run: run, shell: loginShell(shell)}
	home, _ := os.UserHomeDir()
	l.Dirs = programDirs(home)
	return l
}

// loginShell picks the shell programs are looked up and started through, or "" when there is none (Windows).
func loginShell(shell string) string {
	if runtime.GOOS == "windows" {
		return ""
	}
	switch filepath.Base(shell) {
	case "zsh", "bash", "sh", "ksh", "dash":
		if filepath.IsAbs(shell) {
			return shell
		}
	}
	for _, cand := range []string{"/bin/zsh", "/bin/bash", "/bin/sh"} {
		if _, err := os.Stat(cand); err == nil {
			return cand
		}
	}
	return "/bin/sh"
}

// programDirs are common install folders that are often missing from the daemon's PATH.
func programDirs(home string) []string {
	var dirs []string
	if runtime.GOOS == "windows" {
		if home != "" {
			dirs = append(dirs, filepath.Join(home, ".local", "bin"))
		}
		for _, env := range []string{"APPDATA", "LOCALAPPDATA"} {
			if v := os.Getenv(env); v != "" {
				dirs = append(dirs, filepath.Join(v, "npm"))
			}
		}
		return dirs
	}
	if home != "" {
		dirs = append(dirs, filepath.Join(home, ".local", "bin"), filepath.Join(home, "bin"))
	}
	return append(dirs, "/opt/homebrew/bin", "/usr/local/bin", "/usr/bin")
}

// safePath is what a program path must look like before it is ever run or put in a script: absolute, no spaces,
// quotes or shell characters. Windows paths may contain spaces (C:\Program Files) but are never put in a script.
var safePath = regexp.MustCompile(`^/[A-Za-z0-9_./@+-]+$`)

var safeWindowsPath = regexp.MustCompile(`^[A-Za-z]:\\[^"<>|?*\x00-\x1f]+$`)

// cmdMeta are characters cmd.exe interprets; Go runs .cmd and .bat files through it.
const cmdMeta = "&^%()!,;=<>|"

func isSafePath(p string) bool {
	if runtime.GOOS == "windows" {
		ext := strings.ToLower(filepath.Ext(p))
		if (ext == ".cmd" || ext == ".bat") && strings.ContainsAny(p, cmdMeta) {
			return false
		}
		return safeWindowsPath.MatchString(p)
	}
	return safePath.MatchString(p)
}

// programName strips a Windows executable extension, so that "claude.cmd" is the program "claude".
func programName(path string) string {
	base := filepath.Base(path)
	if runtime.GOOS == "windows" {
		for _, ext := range []string{".exe", ".cmd", ".bat"} {
			if strings.EqualFold(filepath.Ext(base), ext) {
				return base[:len(base)-len(ext)]
			}
		}
	}
	return base
}

// executableIn finds bin in dir, with the extensions Windows runs.
func executableIn(dir, bin string) string {
	names := []string{bin}
	if runtime.GOOS == "windows" {
		names = []string{bin + ".exe", bin + ".cmd", bin + ".bat"}
	}
	for _, n := range names {
		cand := filepath.Join(dir, n)
		fi, err := os.Stat(cand)
		if err != nil || !fi.Mode().IsRegular() || !isSafePath(cand) {
			continue
		}
		if runtime.GOOS == "windows" || fi.Mode().Perm()&0o111 != 0 {
			return cand
		}
	}
	return ""
}

// freshFor is how long a lookup is trusted. After that the old answer is still served while a new lookup runs in
// the background, so opening the New session dialog never waits for the login shell once Vigil has looked once.
const freshFor = 10 * time.Minute

// programs are every program Vigil may look up: tmux and each tool. They are looked up together, in one login shell.
func programs() []string {
	out := []string{"tmux"}
	for _, t := range tools {
		out = append(out, t.Bin)
	}
	return out
}

// lookupScript prints one marked line per program. Shell start-up files may print other things, even on the same
// line, so each answer is wrapped in markers. Shell functions and aliases of the same name are ignored.
// The script runs in zsh, bash and other POSIX shells. zsh's `whence -p` and bash's `type -P` skip aliases and
// functions of the same name; elsewhere `command -v` prints those instead of a path, and anything that is not an
// absolute path is dropped.
const lookupScript = `for b in "$@"; do if [ -n "$ZSH_VERSION" ]; then p=$(whence -p -- "$b" 2>/dev/null); elif [ -n "$BASH_VERSION" ]; then p=$(type -P -- "$b" 2>/dev/null); else p=$(command -v -- "$b" 2>/dev/null); fi; case $p in /*) ;; *) p= ;; esac; printf '<vigil-path>%s=%s</vigil-path>\n' "$b" "$p"; done`

var marked = regexp.MustCompile(`<vigil-path>([A-Za-z0-9_.-]+)=([^<\n]*)</vigil-path>`)

// lookupAll finds the absolute path of each program ("" when missing) with one login shell, then common folders.
func (l *Launcher) lookupAll(ctx context.Context, bins []string) map[string]string {
	ctx, cancel := context.WithTimeout(ctx, 15*time.Second)
	defer cancel()
	found := make(map[string]string, len(bins))
	if l.shell == "" {
		// No login shell (Windows): the daemon's own PATH is the user's.
		for _, bin := range bins {
			if cand, err := exec.LookPath(bin); err == nil && filepath.IsAbs(cand) && isSafePath(cand) && programName(cand) == bin {
				found[bin] = cand
			}
		}
	} else if out, err := l.run(ctx, l.shell, append([]string{"-lic", lookupScript, "vigil"}, bins...)...); err == nil {
		for _, m := range marked.FindAllStringSubmatch(string(out), -1) {
			if cand := strings.TrimSpace(m[2]); safePath.MatchString(cand) && filepath.Base(cand) == m[1] {
				found[m[1]] = cand
			}
		}
	}
	for _, bin := range bins {
		if found[bin] != "" {
			continue
		}
		found[bin] = ""
		for _, dir := range l.Dirs {
			if cand := executableIn(dir, bin); cand != "" {
				found[bin] = cand
				break
			}
		}
	}
	return found
}

// paths returns every program's path. A fresh answer is served from memory; a stale one is served too while a
// background lookup replaces it; only the very first call waits for the shell.
func (l *Launcher) paths(ctx context.Context) map[string]string {
	l.mu.Lock()
	if l.found != nil {
		if time.Since(l.checked) > freshFor && !l.refreshing {
			l.refreshing = true
			go l.refresh()
		}
		found := l.found
		l.mu.Unlock()
		return found
	}
	l.mu.Unlock()
	found := l.lookupAll(ctx, programs())
	l.mu.Lock()
	l.found, l.checked = found, time.Now()
	l.mu.Unlock()
	return found
}

func (l *Launcher) refresh() {
	found := l.lookupAll(context.Background(), programs())
	l.mu.Lock()
	l.found, l.checked, l.refreshing = found, time.Now(), false
	l.mu.Unlock()
}

// Warm looks every program up ahead of the first request; the daemon calls it at start.
func (l *Launcher) Warm(ctx context.Context) { l.paths(ctx) }

func (l *Launcher) resolve(ctx context.Context, bin string) string { return l.paths(ctx)[bin] }

// Shell is the login shell programs are started through, or "" when they are started directly (Windows).
func (l *Launcher) Shell() string { return l.shell }

// Resolve returns a program's absolute path, or "" when it is not installed.
func (l *Launcher) Resolve(ctx context.Context, bin string) string { return l.resolve(ctx, bin) }

// Tools lists every tool and whether it can be started here (the tool and tmux are both installed).
func (l *Launcher) Tools(ctx context.Context) []ToolStatus {
	found := l.paths(ctx)
	tmux := found["tmux"] != "" && l.shell != "" // Launch refuses on Windows even if some tmux.exe is on PATH
	out := make([]ToolStatus, 0, len(tools))
	for _, t := range tools {
		out = append(out, ToolStatus{Tool: t, Available: tmux && found[t.Bin] != ""})
	}
	return out
}

// tmuxHint says how to install tmux on this system.
func tmuxHint() string {
	if runtime.GOOS == "darwin" {
		return "brew install tmux"
	}
	return "install it with your package manager, for example sudo apt install tmux"
}

// Launch starts the tool in a new detached tmux session and, when asked, opens a Terminal window attached to it.
func (l *Launcher) Launch(ctx context.Context, req Request) (Result, error) {
	var tool *Tool
	for i := range tools {
		if tools[i].ID == req.Tool {
			tool = &tools[i]
		}
	}
	if tool == nil {
		return Result{}, invalid("unknown tool %q", req.Tool)
	}
	if !filepath.IsAbs(req.Cwd) {
		return Result{}, invalid("the folder must be an absolute path")
	}
	cwd := filepath.Clean(req.Cwd)
	if fi, err := os.Stat(cwd); err != nil || !fi.IsDir() {
		return Result{}, invalid("the folder %s does not exist", cwd)
	}
	prompt := strings.TrimSpace(req.Prompt)
	if len(prompt) > MaxPrompt || strings.ContainsRune(prompt, 0) || !utf8.ValidString(prompt) {
		return Result{}, invalid("the prompt must be valid text of at most %d bytes", MaxPrompt)
	}
	if prompt != "" && !tool.Prompt {
		return Result{}, invalid("%s cannot be started with a first prompt; start it and type the prompt there", tool.Name)
	}
	if l.shell == "" {
		return Result{}, invalid("starting sessions needs tmux, which Windows does not have; start the tool in a terminal instead")
	}
	tmux := l.resolve(ctx, "tmux")
	if tmux == "" {
		return Result{}, invalid("tmux is not installed; Vigil starts sessions inside tmux (%s)", tmuxHint())
	}
	bin := l.resolve(ctx, tool.Bin)
	if bin == "" {
		return Result{}, invalid("%s is not installed (no %q on your PATH)", tool.Name, tool.Bin)
	}
	suffix := make([]byte, 3)
	if _, err := rand.Read(suffix); err != nil {
		return Result{}, fmt.Errorf("launch: session name: %w", err)
	}
	name := "vigil-" + tool.Bin + "-" + hex.EncodeToString(suffix)

	// The login shell gives the agent the user's normal environment. `exec "$0" "$@"` replaces the shell with the
	// program at the absolute path in $0; the prompt is one argument and is never parsed as shell text.
	args := []string{"new-session", "-d", "-s", name, "-c", cwd, "--", l.shell, "-lic", `exec "$0" "$@"`, bin}
	if prompt != "" {
		args = append(args, prompt)
	}
	ctx, cancel := context.WithTimeout(ctx, 20*time.Second)
	defer cancel()
	if out, err := l.run(ctx, tmux, args...); err != nil {
		return Result{}, fmt.Errorf("launch: tmux new-session: %s: %w", strings.TrimSpace(string(out)), err)
	}
	res := Result{TmuxSession: name, AttachCommand: "tmux attach -t " + name}
	if req.OpenTerminal && runtime.GOOS != "darwin" {
		res.TerminalError = "opening a terminal window is only available on macOS; run the attach command in a terminal"
	} else if req.OpenTerminal {
		// Both values in the script are generated here or checked against safePath; nothing from the request is in it.
		script := `tell application "Terminal" to do script "` + tmux + ` attach -t ` + name + `"`
		if out, err := l.run(ctx, "/usr/bin/osascript", "-e", script, "-e", `tell application "Terminal" to activate`); err != nil {
			res.TerminalError = "could not open Terminal: " + strings.TrimSpace(string(out))
		} else {
			res.TerminalOpened = true
		}
	}
	return res, nil
}
