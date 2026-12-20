// Package prompt sends a new prompt into an existing agent session and follows the agent's progress live.
//
// It resumes the session headless (`claude -p --resume <id> --output-format stream-json`) in the session's own
// folder. The agent appends the new turn to the same transcript, so the normal ingest path archives the input and
// the output like any other turn; this package only adds the live feed while the turn runs. A tool call that needs
// approval is put to the user, as in a terminal (see approval.go).
//
// Like the launch package it runs another program, so: the tool is fixed, the session id must look like an id, the
// folder must exist, the prompt travels on stdin (never on a command line, never through a shell), the permission
// mode is one of a short allow-list without any bypass mode, and every run has a time limit.
package prompt

import (
	"bufio"
	"context"
	"crypto/rand"
	"encoding/hex"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"strings"
	"sync"
	"time"
	"unicode/utf8"
)

// Run states.
const (
	StatusRunning   = "running"
	StatusSucceeded = "succeeded"
	StatusFailed    = "failed"
	StatusCancelled = "cancelled"
	StatusTimedOut  = "timed_out"
)

// Limits.
const (
	MaxPrompt      = 32 << 10 // bytes
	MaxEvents      = 2000     // events kept per run; older ones are dropped from the live feed only
	maxLine        = 16 << 20 // longest stream line read
	keepFinished   = 50       // finished runs remembered for the UI
	stderrTail     = 2 << 10
	defaultTimeout = 30 * time.Minute
	defaultActive  = 2 * time.Minute
	defaultMaxRuns = 3
)

// PermissionModes are the modes a run may use, as Claude Code names them. The user's own allow and deny rules apply
// in every mode, as in a terminal. In "default" (and "plan", and for anything "acceptEdits" does not cover) a tool call
// that needs approval is put to the user on the session page. "auto" lets Claude Code's own safety check approve or
// block each tool call; "bypassPermissions" skips every check and is the user's explicit choice in the UI. "dontAsk"
// (refuse instead of asking) is left out: the point of the page is to ask.
var PermissionModes = []string{"plan", "default", "acceptEdits", "auto", "bypassPermissions"}

var (
	// ErrInvalid marks a request that cannot be carried out as given. Its message is safe to show.
	ErrInvalid = errors.New("prompt")
	// ErrConflict marks a request that clashes with current state (session busy, a run already going).
	ErrConflict = errors.New("prompt conflict")
	// ErrActive marks a session that was active moments ago; Force overrides it.
	ErrActive = errors.New("prompt session active")
	// ErrNoRun reports an unknown run id.
	ErrNoRun = errors.New("prompt: run not found")
)

func invalid(format string, a ...any) error {
	return fmt.Errorf("%w: %s", ErrInvalid, fmt.Sprintf(format, a...))
}

func conflict(format string, a ...any) error {
	return fmt.Errorf("%w: %s", ErrConflict, fmt.Sprintf(format, a...))
}

// Target is the session a prompt goes to, as Vigil's index knows it.
type Target struct {
	SessionID string // Vigil's id
	Source    string
	NativeID  string
	Cwd       string
	LastAt    int64 // unix ms of the last archived activity
}

// Request is what the user asked for.
type Request struct {
	Prompt         string `json:"prompt"`
	PermissionMode string `json:"permission_mode"`
	// Force sends the prompt even though the session was active moments ago and may be open elsewhere.
	Force bool `json:"force"`
	// Model overrides the session's model for this turn: an alias or a full name; "" keeps the session's.
	Model string `json:"model"`
	// Effort is one of Efforts; "" keeps the session's.
	Effort string `json:"effort"`
	// BudgetUSD stops the turn once it has spent this much; 0 means no cap.
	BudgetUSD float64 `json:"budget_usd"`
	Images    []Image `json:"images"`
}

// Run is the public view of one prompt run.
type Run struct {
	ID             string   `json:"id"`
	SessionID      string   `json:"session_id"`
	Prompt         string   `json:"prompt"`
	PermissionMode string   `json:"permission_mode"`
	Model          string   `json:"model"`
	Effort         string   `json:"effort"`
	BudgetUSD      float64  `json:"budget_usd"`
	Images         int      `json:"images"` // how many were attached; the images themselves are in the transcript
	Status         string   `json:"status"`
	StartedAt      int64    `json:"started_at"`
	EndedAt        int64    `json:"ended_at"`
	Error          string   `json:"error,omitempty"`
	Outcome        *Outcome `json:"outcome,omitempty"`
	Events         []Event  `json:"events,omitempty"`
	EventCount     int      `json:"event_count"`
	Dropped        int      `json:"dropped_events"` // oldest events no longer in the live feed
	// Approvals are tool calls waiting for the user's answer, oldest first. The agent waits until each is answered.
	Approvals []Approval `json:"approvals,omitempty"`
}

// Update is published for every change: a new event, or a status change (Event nil).
type Update struct {
	Run   Run    `json:"run"` // without events
	Event *Event `json:"event,omitempty"`
}

// Config wires a Runner.
type Config struct {
	Shell   string                                       // login shell for the user's environment; "" runs the tool directly (tests)
	Resolve func(ctx context.Context, bin string) string // absolute path of a program, "" when missing
	Publish func(Update)                                 // may be nil
	Log     *slog.Logger
	Timeout time.Duration // per run; 0 means 30 minutes
	// Active is how recently a session may have been active before a prompt needs Force; 0 means 2 minutes.
	Active  time.Duration
	MaxRuns int // runs at once across all sessions; 0 means 3
	Now     func() time.Time
}

// Runner starts and tracks prompt runs. It is safe for concurrent use.
type Runner struct {
	cfg  Config
	mu   sync.Mutex
	runs map[string]*run
	done []string // finished run ids, oldest first
}

type run struct {
	pub     Run
	cancel  context.CancelFunc
	user    bool                // cancelled by the user
	pending map[string]*pending // approvals by request id; guarded by Runner.mu

	wmu   sync.Mutex     // serialises writes to the agent's stdin
	stdin io.WriteCloser // nil before start and once closed; guarded by wmu
}

// New returns a Runner.
func New(cfg Config) *Runner {
	if cfg.Timeout <= 0 {
		cfg.Timeout = defaultTimeout
	}
	if cfg.Active <= 0 {
		cfg.Active = defaultActive
	}
	if cfg.MaxRuns <= 0 {
		cfg.MaxRuns = defaultMaxRuns
	}
	if cfg.Now == nil {
		cfg.Now = time.Now
	}
	if cfg.Log == nil {
		cfg.Log = slog.New(slog.NewTextHandler(io.Discard, nil))
	}
	return &Runner{cfg: cfg, runs: map[string]*run{}}
}

var nativeID = regexp.MustCompile(`^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$`)

// Supported reports whether sessions of a source can take prompts.
func Supported(source string) bool { return source == "claudecode" }

func (r *Runner) validate(t Target, req Request) (prompt, mode, cwd string, err error) {
	if !Supported(t.Source) {
		return "", "", "", invalid("sending prompts is supported for Claude Code sessions only")
	}
	if !nativeID.MatchString(t.NativeID) {
		return "", "", "", invalid("this session's id cannot be resumed")
	}
	if t.Cwd == "" || !filepath.IsAbs(t.Cwd) {
		return "", "", "", invalid("this session has no known folder to run in")
	}
	cwd = filepath.Clean(t.Cwd)
	if fi, statErr := os.Stat(cwd); statErr != nil || !fi.IsDir() {
		return "", "", "", invalid("the session's folder %s no longer exists", cwd)
	}
	prompt = strings.TrimSpace(req.Prompt)
	if prompt == "" {
		return "", "", "", invalid("the prompt is empty")
	}
	if len(prompt) > MaxPrompt || strings.ContainsRune(prompt, 0) || !utf8.ValidString(prompt) {
		return "", "", "", invalid("the prompt must be valid text of at most %d bytes", MaxPrompt)
	}
	mode = req.PermissionMode
	if mode == "" {
		mode = "default"
	}
	ok := false
	for _, m := range PermissionModes {
		ok = ok || m == mode
	}
	if !ok {
		return "", "", "", invalid("permission mode must be one of %s", strings.Join(PermissionModes, ", "))
	}
	return prompt, mode, cwd, nil
}

// Start validates the request and starts the run in the background. The returned run is a snapshot.
func (r *Runner) Start(ctx context.Context, t Target, req Request) (Run, error) {
	prompt, mode, cwd, err := r.validate(t, req)
	if err != nil {
		return Run{}, err
	}
	opts, err := parseOptions(req)
	if err != nil {
		return Run{}, err
	}
	stdin, err := message(prompt, opts.images)
	if err != nil {
		return Run{}, err
	}
	now := r.cfg.Now()
	if !req.Force && t.LastAt > 0 && now.Sub(time.UnixMilli(t.LastAt)) < r.cfg.Active {
		return Run{}, fmt.Errorf("%w: this session was active %s ago and may still be open elsewhere", ErrActive,
			now.Sub(time.UnixMilli(t.LastAt)).Round(time.Second))
	}
	bin := ""
	if r.cfg.Resolve != nil {
		bin = r.cfg.Resolve(ctx, "claude")
	}
	if bin == "" {
		return Run{}, invalid("Claude Code is not installed (no \"claude\" on your PATH)")
	}
	idb := make([]byte, 6)
	if _, err := rand.Read(idb); err != nil {
		return Run{}, fmt.Errorf("prompt: run id: %w", err)
	}

	r.mu.Lock()
	active := 0
	for _, x := range r.runs {
		if x.pub.Status != StatusRunning {
			continue
		}
		active++
		if x.pub.SessionID == t.SessionID {
			r.mu.Unlock()
			return Run{}, conflict("a prompt is already running in this session")
		}
	}
	if active >= r.cfg.MaxRuns {
		r.mu.Unlock()
		return Run{}, conflict("%d prompts are already running; wait for one to finish", active)
	}
	runCtx, cancel := context.WithTimeout(context.Background(), r.cfg.Timeout)
	x := &run{cancel: cancel, pending: map[string]*pending{}, pub: Run{ID: hex.EncodeToString(idb), SessionID: t.SessionID, Prompt: prompt,
		PermissionMode: mode, Model: opts.model, Effort: opts.effort, BudgetUSD: opts.budget, Images: len(opts.images),
		Status: StatusRunning, StartedAt: now.UnixMilli()}}
	r.runs[x.pub.ID] = x
	snap := r.snapshot(x, false)
	r.mu.Unlock()

	args := append([]string{"-p", "--resume", t.NativeID, "--input-format", "stream-json", "--output-format", "stream-json",
		"--verbose", "--permission-mode", mode, "--permission-prompt-tool", "stdio"}, opts.args()...)
	r.publish(Update{Run: snap})
	go r.execute(runCtx, x, bin, cwd, stdin, args)
	return snap, nil
}

func (r *Runner) command(ctx context.Context, bin string, args []string) *exec.Cmd {
	if r.cfg.Shell == "" {
		return exec.CommandContext(ctx, bin, args...)
	}
	// The login shell gives the agent the user's normal environment; `exec "$0" "$@"` replaces it with the program.
	// Every value is a separate argument and is never parsed as shell text.
	return exec.CommandContext(ctx, r.cfg.Shell, append([]string{"-lic", `exec "$0" "$@"`, bin}, args...)...)
}

func (r *Runner) execute(ctx context.Context, x *run, bin, cwd string, stdin []byte, args []string) {
	defer x.cancel()
	cmd := r.command(ctx, bin, args)
	cmd.Dir = cwd
	ownProcessGroup(cmd)
	cmd.WaitDelay = 5 * time.Second
	var stderr tail
	cmd.Stderr = &stderr
	stdout, err := cmd.StdoutPipe()
	if err != nil {
		r.finish(x, StatusFailed, fmt.Sprintf("could not read the agent's output: %v", err), nil)
		return
	}
	// Stdin stays open while the turn runs: answers to approvals travel on it. It is closed once the turn's result
	// arrives, which lets the agent exit.
	in, err := cmd.StdinPipe()
	if err != nil {
		r.finish(x, StatusFailed, fmt.Sprintf("could not write to the agent: %v", err), nil)
		return
	}
	if err := cmd.Start(); err != nil {
		if r.cancelled(x) {
			r.finish(x, StatusCancelled, "cancelled", nil)
			return
		}
		r.finish(x, StatusFailed, fmt.Sprintf("could not start Claude Code: %v", err), nil)
		return
	}
	r.cfg.Log.Info("prompt run started", "run", x.pub.ID, "session", x.pub.SessionID, "mode", x.pub.PermissionMode)
	x.wmu.Lock()
	x.stdin = in
	x.wmu.Unlock()
	// The prompt is written while the output is read, so a large message (images) cannot stall the run.
	go func() {
		if err := r.write(x, stdin); err != nil {
			r.cfg.Log.Warn("prompt run: could not send the prompt", "run", x.pub.ID, "err", err)
			r.closeStdin(x) // the agent then ends instead of waiting for input that never comes
		}
	}()

	var outcome *Outcome
	sc := bufio.NewScanner(stdout)
	sc.Buffer(make([]byte, 64<<10), maxLine)
	for sc.Scan() {
		if c, ok := parseControl(sc.Bytes()); ok {
			r.control(x, c)
			continue
		}
		events, out := Parse(sc.Bytes())
		if out.ResultFound {
			o := out
			outcome = &o
			r.closeStdin(x)
		}
		for _, e := range events {
			r.addEvent(x, e)
		}
	}
	scanErr := sc.Err()
	r.closeStdin(x)
	waitErr := cmd.Wait()

	switch {
	case r.cancelled(x):
		r.finish(x, StatusCancelled, "cancelled", outcome)
	case errors.Is(ctx.Err(), context.DeadlineExceeded):
		r.finish(x, StatusTimedOut, fmt.Sprintf("stopped after the %s time limit", r.cfg.Timeout), outcome)
	case outcome != nil && !outcome.IsError && waitErr == nil:
		r.finish(x, StatusSucceeded, "", outcome)
	default:
		msg := "Claude Code exited without finishing the turn"
		if outcome != nil && outcome.IsError {
			msg = "Claude Code reported an error"
		}
		if scanErr != nil {
			msg += ": " + scanErr.Error()
		} else if s := strings.TrimSpace(stderr.String()); s != "" {
			msg += ": " + lastLine(s)
		} else if waitErr != nil {
			msg += ": " + waitErr.Error()
		}
		r.finish(x, StatusFailed, msg, outcome)
	}
}

// cancelled reports whether the user stopped the run.
func (r *Runner) cancelled(x *run) bool {
	r.mu.Lock()
	defer r.mu.Unlock()
	return x.user
}

func (r *Runner) addEvent(x *run, e Event) {
	r.mu.Lock()
	e.Seq = x.pub.EventCount + 1
	e.At = r.cfg.Now().UnixMilli()
	x.pub.EventCount++
	x.pub.Events = append(x.pub.Events, e)
	if len(x.pub.Events) > MaxEvents {
		x.pub.Events = x.pub.Events[len(x.pub.Events)-MaxEvents:]
		x.pub.Dropped++
	}
	snap := r.snapshot(x, false)
	r.mu.Unlock()
	r.publish(Update{Run: snap, Event: &e})
}

func (r *Runner) finish(x *run, status, msg string, out *Outcome) {
	r.mu.Lock()
	x.pub.Status, x.pub.Error, x.pub.Outcome = status, msg, out
	x.pub.Approvals, x.pending = nil, map[string]*pending{}
	x.pub.EndedAt = r.cfg.Now().UnixMilli()
	r.done = append(r.done, x.pub.ID)
	for len(r.done) > keepFinished {
		delete(r.runs, r.done[0])
		r.done = r.done[1:]
	}
	snap := r.snapshot(x, false)
	r.mu.Unlock()
	// The prompt and the output are the user's content and are not logged.
	r.cfg.Log.Info("prompt run ended", "run", snap.ID, "session", snap.SessionID, "status", status, "events", snap.EventCount)
	r.publish(Update{Run: snap})
}

func (r *Runner) publish(u Update) {
	if r.cfg.Publish != nil {
		r.cfg.Publish(u)
	}
}

// snapshot copies a run; callers hold r.mu.
func (r *Runner) snapshot(x *run, events bool) Run {
	s := x.pub
	s.Approvals = append([]Approval(nil), x.pub.Approvals...)
	s.Events = nil
	if events {
		s.Events = append([]Event(nil), x.pub.Events...)
	}
	if x.pub.Outcome != nil {
		o := *x.pub.Outcome
		s.Outcome = &o
	}
	return s
}

// Get returns a run with its events.
func (r *Runner) Get(id string) (Run, error) {
	r.mu.Lock()
	defer r.mu.Unlock()
	x, ok := r.runs[id]
	if !ok {
		return Run{}, ErrNoRun
	}
	return r.snapshot(x, true), nil
}

// List returns every remembered run, newest first, without events. The page uses it on load to find runs that are
// waiting for an approval.
func (r *Runner) List() []Run { return r.ForSession("") }

// ForSession lists a session's remembered runs ("" for every session), newest first, without events.
func (r *Runner) ForSession(sessionID string) []Run {
	r.mu.Lock()
	defer r.mu.Unlock()
	out := []Run{}
	for _, x := range r.runs {
		if sessionID == "" || x.pub.SessionID == sessionID {
			out = append(out, r.snapshot(x, false))
		}
	}
	for i := 1; i < len(out); i++ { // few runs per session: insertion sort by start, newest first
		for j := i; j > 0 && out[j].StartedAt > out[j-1].StartedAt; j-- {
			out[j], out[j-1] = out[j-1], out[j]
		}
	}
	return out
}

// Cancel stops a running run. Cancelling a finished run is not an error.
func (r *Runner) Cancel(id string) error {
	r.mu.Lock()
	defer r.mu.Unlock()
	x, ok := r.runs[id]
	if !ok {
		return ErrNoRun
	}
	if x.pub.Status == StatusRunning {
		x.user = true
		x.cancel()
	}
	return nil
}

// write sends one line to the agent. It fails once stdin is closed.
func (r *Runner) write(x *run, line []byte) error {
	x.wmu.Lock()
	defer x.wmu.Unlock()
	if x.stdin == nil {
		return errors.New("the agent is no longer reading")
	}
	_, err := x.stdin.Write(line)
	return err
}

func (r *Runner) closeStdin(x *run) {
	x.wmu.Lock()
	defer x.wmu.Unlock()
	if x.stdin != nil {
		_ = x.stdin.Close()
		x.stdin = nil
	}
}

// control handles a control message from the agent.
func (r *Runner) control(x *run, c control) {
	switch c.kind {
	case "ask":
		r.mu.Lock()
		c.ask.pub.At = r.cfg.Now().UnixMilli()
		x.pending[c.id] = c.ask
		x.pub.Approvals = append(x.pub.Approvals, c.ask.pub)
		r.mu.Unlock()
		r.addEvent(x, Event{Kind: KindStatus, Tool: c.ask.pub.Tool, Text: "waiting for approval: " + c.ask.pub.Tool})
	case "cancel":
		if r.dropPending(x, c.id) != nil {
			r.addEvent(x, Event{Kind: KindStatus, Text: "approval request withdrawn"})
		}
	default:
		// Not something Vigil can answer; say so, so the agent does not wait for a reply.
		if line, err := responseLine(c.id, nil, "Vigil does not support "+c.other+" requests"); err == nil {
			_ = r.write(x, line)
		}
	}
}

// dropPending removes a waiting approval and returns it, or nil when there was none.
func (r *Runner) dropPending(x *run, id string) *pending {
	r.mu.Lock()
	defer r.mu.Unlock()
	p := x.pending[id]
	if p == nil {
		return nil
	}
	delete(x.pending, id)
	kept := x.pub.Approvals[:0:0]
	for _, a := range x.pub.Approvals {
		if a.ID != id {
			kept = append(kept, a)
		}
	}
	x.pub.Approvals = kept
	return p
}

// Answer gives the user's decision on a waiting tool call: allow, allow_always (allow, and save Claude Code's
// suggested rule so it is not asked again) or deny.
func (r *Runner) Answer(runID, requestID string, a Answer) error {
	r.mu.Lock()
	x, ok := r.runs[runID]
	var p *pending
	if ok {
		p = x.pending[requestID]
	}
	running := ok && x.pub.Status == StatusRunning
	r.mu.Unlock()
	if !ok {
		return ErrNoRun
	}
	if !running || p == nil {
		return conflict("that request is no longer waiting for an answer")
	}
	line, err := answerLine(p, a)
	if err != nil {
		return err
	}
	if r.dropPending(x, requestID) == nil {
		return conflict("that request was already answered")
	}
	if err := r.write(x, line); err != nil {
		return conflict("the agent is no longer waiting: %v", err)
	}
	text := map[string]string{DecisionAllow: "allowed", DecisionAllowAlways: "always allowed", DecisionDeny: "denied"}[a.Decision] + ": " + p.pub.Tool
	if a.Decision == DecisionAllowAlways && strings.TrimSpace(a.Rule) != "" {
		text += " (saved " + strings.TrimSpace(a.Rule) + ")"
	}
	r.addEvent(x, Event{Kind: KindStatus, Tool: p.pub.Tool, Text: text, IsError: a.Decision == DecisionDeny})
	return nil
}

// Close cancels every running run; used at shutdown.
func (r *Runner) Close() {
	r.mu.Lock()
	defer r.mu.Unlock()
	for _, x := range r.runs {
		if x.pub.Status == StatusRunning {
			x.cancel()
		}
	}
}

// tail keeps the last bytes written to it.
type tail struct {
	mu  sync.Mutex
	buf []byte
}

func (t *tail) Write(p []byte) (int, error) {
	t.mu.Lock()
	defer t.mu.Unlock()
	t.buf = append(t.buf, p...)
	if len(t.buf) > stderrTail {
		t.buf = t.buf[len(t.buf)-stderrTail:]
	}
	return len(p), nil
}

func (t *tail) String() string {
	t.mu.Lock()
	defer t.mu.Unlock()
	return string(t.buf)
}

func lastLine(s string) string {
	lines := strings.Split(strings.TrimSpace(s), "\n")
	return cut(strings.TrimSpace(lines[len(lines)-1]))
}
