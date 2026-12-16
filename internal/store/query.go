package store

import (
	"context"
	"database/sql"
	"fmt"
	"strconv"
	"strings"

	"vigil/internal/model"
)

// Session is the summary row of one conversation.
type Session struct {
	ID           string `json:"id"`
	Source       string `json:"source"`
	NativeID     string `json:"native_id"`
	Title        string `json:"title"`
	Cwd          string `json:"cwd"`
	GitBranch    string `json:"git_branch"`
	Model        string `json:"model"`
	ParentID     string `json:"parent_id"`
	Relation     string `json:"relation"`
	SpawnCallID  string `json:"spawn_call_id"` // tool call in the parent that started this session; "" when unknown
	StartedAt    int64  `json:"started_at"`
	LastAt       int64  `json:"last_at"`
	MessageCount int64  `json:"message_count"`
	UserTurns    int64  `json:"user_turns"`
	ToolCalls    int64  `json:"tool_calls"`
	Errors       int64  `json:"errors"`
	TokensIn     int64  `json:"tokens_in"`
	TokensOut    int64  `json:"tokens_out"`
	CacheRead    int64  `json:"cache_read"`
	CacheWrite   int64  `json:"cache_write"`
	CostMicros   int64  `json:"cost_micros"`
	Archived     bool   `json:"archived"`
	// Client is the app the session was run from when that app keeps its own record, e.g. "Claude Desktop"; "" otherwise.
	Client         string `json:"client"`
	ClientArchived bool   `json:"client_archived"` // archived in that app, which is separate from Archived
}

// The shown title is, in order: the title the user gave the session in its app, the tool's title, the first prompt.
const sessionCols = `id, source, native_id,
	CASE WHEN client_title <> '' THEN client_title WHEN title <> '' THEN title ELSE title_hint END, cwd, git_branch, model,
	parent_id, relation, spawn_call_id, started_at, last_at, message_count, user_turns, tool_calls, errors,
	tokens_in, tokens_out, cache_read, cache_write, cost_micros, archived, client, client_archived`

func scanSession(sc interface{ Scan(...any) error }) (Session, error) {
	var s Session
	err := sc.Scan(&s.ID, &s.Source, &s.NativeID, &s.Title, &s.Cwd, &s.GitBranch, &s.Model, &s.ParentID, &s.Relation, &s.SpawnCallID,
		&s.StartedAt, &s.LastAt, &s.MessageCount, &s.UserTurns, &s.ToolCalls, &s.Errors,
		&s.TokensIn, &s.TokensOut, &s.CacheRead, &s.CacheWrite, &s.CostMicros, &s.Archived, &s.Client, &s.ClientArchived)
	// Sessions archived before wrappers were recognised can carry one as their title hint.
	s.Title = model.DisplayTitle(s.Title)
	return s, err
}

// SessionFilter narrows ListSessions. Zero values mean "any".
type SessionFilter struct {
	Source, Model, Project, Title string
	Client                        string // app name; "none" matches sessions with no app recorded
	From, To                      int64  // last activity range, unix ms
	Archived                      bool   // include archived sessions
	Subagents                     bool   // include subagent sessions
	HasErrors                     bool
	BeforeLastAt                  int64 // keyset cursor
	BeforeID                      string
	Limit                         int
}

// MaxLimit caps every list query.
const MaxLimit = 500

func clampLimit(n, def int) int {
	if n <= 0 {
		return def
	}
	if n > MaxLimit {
		return MaxLimit
	}
	return n
}

func (f SessionFilter) where() (string, []any) {
	var conds []string
	var args []any
	add := func(c string, a ...any) { conds = append(conds, c); args = append(args, a...) }
	if f.Source != "" {
		add("source = ?", f.Source)
	}
	if f.Model != "" {
		add("model = ?", f.Model)
	}
	if f.Project != "" {
		add("cwd = ?", f.Project)
	}
	switch f.Client {
	case "":
	case "none":
		add("client = ''")
	default:
		add("client = ?", f.Client)
	}
	if f.Title != "" {
		// Match the title people see, not a hidden first prompt behind it, so results never look unrelated.
		add(`(CASE WHEN client_title <> '' THEN client_title WHEN title <> '' THEN title ELSE title_hint END) LIKE ? ESCAPE '\'`,
			likePattern(f.Title))
	}
	if f.From > 0 {
		add("last_at >= ?", f.From)
	}
	if f.To > 0 {
		add("last_at < ?", f.To)
	}
	if !f.Archived {
		add("archived = 0")
	}
	if !f.Subagents {
		add("relation <> 'subagent'")
	}
	if f.HasErrors {
		add("errors > 0")
	}
	if f.BeforeID != "" {
		add("(last_at < ? OR (last_at = ? AND id < ?))", f.BeforeLastAt, f.BeforeLastAt, f.BeforeID)
	}
	if len(conds) == 0 {
		return "", args
	}
	return " WHERE " + strings.Join(conds, " AND "), args
}

func likePattern(s string) string {
	return "%" + strings.NewReplacer(`\`, `\\`, `%`, `\%`, `_`, `\_`).Replace(s) + "%"
}

// ListSessions returns sessions ordered by most recent activity, keyset paginated.
func (s *Store) ListSessions(ctx context.Context, f SessionFilter) ([]Session, error) {
	where, args := f.where()
	rows, err := s.r.QueryContext(ctx, `SELECT `+sessionCols+` FROM sessions`+where+` ORDER BY last_at DESC, id DESC LIMIT ?`,
		append(args, clampLimit(f.Limit, 100))...)
	if err != nil {
		return nil, fmt.Errorf("store: list sessions: %w", err)
	}
	defer rows.Close()
	out := []Session{}
	for rows.Next() {
		ss, err := scanSession(rows)
		if err != nil {
			return nil, fmt.Errorf("store: scan session: %w", err)
		}
		out = append(out, ss)
	}
	return out, rows.Err()
}

// ErrNoSession reports an unknown session id.
var ErrNoSession = fmt.Errorf("store: session not found")

// GetSession returns one session.
func (s *Store) GetSession(ctx context.Context, id string) (Session, error) {
	ss, err := scanSession(s.r.QueryRowContext(ctx, `SELECT `+sessionCols+` FROM sessions WHERE id=?`, id))
	if err == sql.ErrNoRows {
		return ss, ErrNoSession
	}
	if err != nil {
		return ss, fmt.Errorf("store: get session: %w", err)
	}
	return ss, nil
}

// Children returns sessions whose parent is id (subagents, resumes, forks).
func (s *Store) Children(ctx context.Context, id string) ([]Session, error) {
	rows, err := s.r.QueryContext(ctx, `SELECT `+sessionCols+` FROM sessions WHERE parent_id=? ORDER BY started_at LIMIT ?`, id, MaxLimit)
	if err != nil {
		return nil, fmt.Errorf("store: list children: %w", err)
	}
	defer rows.Close()
	out := []Session{}
	for rows.Next() {
		ss, err := scanSession(rows)
		if err != nil {
			return nil, fmt.Errorf("store: scan child: %w", err)
		}
		out = append(out, ss)
	}
	return out, rows.Err()
}

// SetArchived hides or shows a session. It never deletes anything.
func (s *Store) SetArchived(ctx context.Context, id string, archived bool) error {
	res, err := s.w.ExecContext(ctx, `UPDATE sessions SET archived=? WHERE id=?`, archived, id)
	if err != nil {
		return fmt.Errorf("store: archive session: %w", err)
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return ErrNoSession
	}
	return nil
}

// ArchivedIDs lists every archived session.
func (s *Store) ArchivedIDs(ctx context.Context) ([]string, error) {
	rows, err := s.r.QueryContext(ctx, `SELECT id FROM sessions WHERE archived = 1`)
	if err != nil {
		return nil, fmt.Errorf("store: list archived: %w", err)
	}
	defer rows.Close()
	var out []string
	for rows.Next() {
		var id string
		if err := rows.Scan(&id); err != nil {
			return nil, fmt.Errorf("store: scan archived: %w", err)
		}
		out = append(out, id)
	}
	return out, rows.Err()
}

// Part is one piece of a message as stored in the index.
type Part struct {
	ID         int64  `json:"id"`
	Kind       string `json:"kind"`
	Text       string `json:"text"`
	ToolName   string `json:"tool_name,omitempty"`
	ToolCallID string `json:"tool_call_id,omitempty"`
	ToolInput  string `json:"tool_input,omitempty"`
	IsError    bool   `json:"is_error,omitempty"`
	Bytes      int64  `json:"bytes"`
	Clipped    bool   `json:"clipped,omitempty"`
}

// Message is one message with its parts.
type Message struct {
	Seq      int64  `json:"seq"`
	ID       string `json:"id"`
	Role     string `json:"role"`
	Model    string `json:"model"`
	TS       int64  `json:"ts"`
	VaultSeq uint64 `json:"vault_seq"`
	Parts    []Part `json:"parts"`
	Usage    *Usage `json:"usage,omitempty"` // set when the tool reported token usage for this message
}

// Usage is the token count and estimated cost of one message.
type Usage struct {
	In         int64 `json:"in"`
	Out        int64 `json:"out"`
	CacheRead  int64 `json:"cache_read"`
	CacheWrite int64 `json:"cache_write"`
	CostMicros int64 `json:"cost_micros"`
}

// ListMessages returns a page of a session's timeline, oldest first, after the given message seq.
func (s *Store) ListMessages(ctx context.Context, sessionID string, afterSeq int64, limit int) ([]Message, error) {
	return s.messages(ctx, sessionID, `SELECT seq,id,role,model,ts,vault_seq FROM messages WHERE session_id=? AND seq>? ORDER BY seq LIMIT ?`,
		sessionID, afterSeq, clampLimit(limit, 200))
}

// TailMessages returns the last n messages of a session, oldest first.
func (s *Store) TailMessages(ctx context.Context, sessionID string, n int) ([]Message, error) {
	return s.messages(ctx, sessionID, `SELECT seq,id,role,model,ts,vault_seq FROM
		(SELECT seq,id,role,model,ts,vault_seq FROM messages WHERE session_id=? ORDER BY seq DESC LIMIT ?) ORDER BY seq`,
		sessionID, clampLimit(n, 200))
}

func (s *Store) messages(ctx context.Context, sessionID, query string, args ...any) ([]Message, error) {
	rows, err := s.r.QueryContext(ctx, query, args...)
	if err != nil {
		return nil, fmt.Errorf("store: list messages: %w", err)
	}
	defer rows.Close()
	out := []Message{}
	idx := map[int64]int{}
	for rows.Next() {
		var m Message
		if err := rows.Scan(&m.Seq, &m.ID, &m.Role, &m.Model, &m.TS, &m.VaultSeq); err != nil {
			return nil, fmt.Errorf("store: scan message: %w", err)
		}
		m.Parts = []Part{}
		idx[m.Seq] = len(out)
		out = append(out, m)
	}
	if err := rows.Err(); err != nil || len(out) == 0 {
		return out, err
	}
	prows, err := s.r.QueryContext(ctx, `SELECT message_seq,id,kind,text,tool_name,tool_call_id,tool_input,is_error,bytes FROM parts
		WHERE message_seq BETWEEN ? AND ? AND session_id=? ORDER BY message_seq, id`, out[0].Seq, out[len(out)-1].Seq, sessionID)
	if err != nil {
		return nil, fmt.Errorf("store: list parts: %w", err)
	}
	defer prows.Close()
	for prows.Next() {
		var p Part
		var mseq int64
		if err := prows.Scan(&mseq, &p.ID, &p.Kind, &p.Text, &p.ToolName, &p.ToolCallID, &p.ToolInput, &p.IsError, &p.Bytes); err != nil {
			return nil, fmt.Errorf("store: scan part: %w", err)
		}
		p.Clipped = p.Bytes > int64(len(p.Text))
		if i, ok := idx[mseq]; ok {
			out[i].Parts = append(out[i].Parts, p)
		}
	}
	if err := prows.Err(); err != nil {
		return nil, fmt.Errorf("store: list parts: %w", err)
	}
	urows, err := s.r.QueryContext(ctx, `SELECT message_seq, SUM(tokens_in), SUM(tokens_out), SUM(cache_read), SUM(cache_write), SUM(cost_micros)
		FROM usage_events WHERE session_id=? AND message_seq BETWEEN ? AND ? GROUP BY message_seq`, sessionID, out[0].Seq, out[len(out)-1].Seq)
	if err != nil {
		return nil, fmt.Errorf("store: list message usage: %w", err)
	}
	defer urows.Close()
	for urows.Next() {
		var u Usage
		var mseq int64
		if err := urows.Scan(&mseq, &u.In, &u.Out, &u.CacheRead, &u.CacheWrite, &u.CostMicros); err != nil {
			return nil, fmt.Errorf("store: scan message usage: %w", err)
		}
		if i, ok := idx[mseq]; ok {
			out[i].Usage = &u
		}
	}
	return out, urows.Err()
}

// PartVaultSeq returns the vault sequence of the record a part came from.
func (s *Store) PartVaultSeq(ctx context.Context, partID int64) (uint64, error) {
	var seq uint64
	err := s.r.QueryRowContext(ctx, `SELECT m.vault_seq FROM parts p JOIN messages m ON m.seq = p.message_seq WHERE p.id=?`, partID).Scan(&seq)
	if err == sql.ErrNoRows {
		return 0, ErrNoSession
	}
	if err != nil {
		return 0, fmt.Errorf("store: find part: %w", err)
	}
	return seq, nil
}

// Hit is one search result.
type Hit struct {
	SessionID  string `json:"session_id"`
	Title      string `json:"title"`
	Source     string `json:"source"`
	Cwd        string `json:"cwd"`
	MessageSeq int64  `json:"message_seq"`
	PartID     int64  `json:"part_id"`
	Kind       string `json:"kind"`
	Role       string `json:"role"`
	TS         int64  `json:"ts"`
	Snippet    string `json:"snippet"` // matched terms are wrapped in U+0001 … U+0002
}

// SearchFilter narrows Search.
type SearchFilter struct {
	Source, Project, Kind string
	From, To              int64
	Limit                 int
	// Sort is "" or "relevance" (best match first) or "newest" (latest message first).
	Sort string
}

// SortNewest orders search hits by time instead of relevance.
const SortNewest = "newest"

// toolResultWeight scales the relevance of tool output. Command output repeats words (folder listings, logs), so
// without it a word in a long listing outranks the same word in what a person or the agent wrote.
const toolResultWeight = 0.4

// ftsQuery turns free text into a safe FTS5 query: every term quoted, the last one a prefix match.
func ftsQuery(q string) string {
	fields := strings.Fields(q)
	for i, f := range fields {
		fields[i] = `"` + strings.ReplaceAll(f, `"`, `""`) + `"`
	}
	if len(fields) == 0 {
		return ""
	}
	fields[len(fields)-1] += "*"
	return strings.Join(fields, " ")
}

// maxScopeSessions is the most sessions a source or project filter may cover and still be pushed into the full-text
// query. A filter covering more than this passes most matches anyway, so filtering after the match is cheap.
const maxScopeSessions = 400

// scopeQuery returns the full-text clause that restricts matches to the sessions selected by source and project.
// ok is false when the filter is too broad to push down; none is true when no session matches at all.
func (s *Store) scopeQuery(ctx context.Context, f SearchFilter) (clause string, ok, none bool, err error) {
	var conds []string
	var args []any
	if f.Source != "" {
		conds, args = append(conds, "source = ?"), append(args, f.Source)
	}
	if f.Project != "" {
		conds, args = append(conds, "cwd = ?"), append(args, f.Project)
	}
	rows, err := s.r.QueryContext(ctx, `SELECT rowid FROM sessions WHERE `+strings.Join(conds, " AND ")+` LIMIT ?`, append(args, maxScopeSessions+1)...)
	if err != nil {
		return "", false, false, fmt.Errorf("store: search scope: %w", err)
	}
	defer rows.Close()
	var tokens []string
	for rows.Next() {
		var id int64
		if err := rows.Scan(&id); err != nil {
			return "", false, false, fmt.Errorf("store: scan search scope: %w", err)
		}
		tokens = append(tokens, "s"+strconv.FormatInt(id, 10))
	}
	if err := rows.Err(); err != nil {
		return "", false, false, fmt.Errorf("store: search scope: %w", err)
	}
	if len(tokens) == 0 {
		return "", true, true, nil
	}
	if len(tokens) > maxScopeSessions {
		return "", false, false, nil
	}
	return " AND scope : (" + strings.Join(tokens, " OR ") + ")", true, false, nil
}

// Search runs a full-text query over all history, best match first.
func (s *Store) Search(ctx context.Context, q string, f SearchFilter) ([]Hit, error) {
	terms := ftsQuery(q)
	if terms == "" {
		return []Hit{}, nil
	}
	fq := "text : (" + terms + ")" // never match the user's words against scope tokens
	var conds []string             // filters applied after the full-text match, by joining
	var args []any
	add := func(c string, a any) { conds = append(conds, c); args = append(args, a) }
	if f.Source != "" || f.Project != "" {
		clause, ok, none, err := s.scopeQuery(ctx, f)
		if err != nil {
			return nil, err
		}
		if none {
			return []Hit{}, nil
		}
		if ok {
			fq += clause
		} else {
			if f.Source != "" {
				add("s.source = ?", f.Source)
			}
			if f.Project != "" {
				add("s.cwd = ?", f.Project)
			}
		}
	}
	if f.Kind != "" {
		if tok := kindToken(strings.ToLower(f.Kind)); tok != "k" {
			fq += " AND scope : " + tok
		} else {
			return []Hit{}, nil // not a kind that exists
		}
	}
	if f.From > 0 {
		add("p.ts >= ?", f.From)
	}
	if f.To > 0 {
		add("p.ts < ?", f.To)
	}
	conds = append([]string{"parts_fts MATCH ?"}, conds...)
	args = append([]any{fq}, args...)
	if f.Sort == SortNewest {
		return s.searchFrom(ctx, 0, conds, args, "p.ts DESC, p.id DESC", clampLimit(f.Limit, 50))
	}
	// Ranking every match is slow when a common word matches a large share of all history. Rank only within the most
	// recent searchWindow matches that pass the filters; for any query with fewer matches than that, the result is the
	// same as ranking all of them.
	from := "parts_fts"
	if len(conds) > 1 { // filters need the joined rows
		from = "parts_fts CROSS JOIN parts p ON p.id = parts_fts.rowid CROSS JOIN sessions s ON s.id = p.session_id"
	}
	var floor int64
	err := s.r.QueryRowContext(ctx, `SELECT parts_fts.rowid FROM `+from+` WHERE `+strings.Join(conds, " AND ")+
		` ORDER BY parts_fts.rowid DESC LIMIT 1 OFFSET ?`, append(append([]any{}, args...), searchWindow-1)...).Scan(&floor)
	if err != nil && err != sql.ErrNoRows {
		return nil, fmt.Errorf("store: search window: %w", err)
	}
	// rank is negative (more negative is better); scaling tool output toward zero ranks it lower.
	order := "rank * CASE WHEN p.kind = 'tool_result' THEN " + strconv.FormatFloat(toolResultWeight, 'f', -1, 64) + " ELSE 1 END"
	return s.searchFrom(ctx, floor, conds, args, order, clampLimit(f.Limit, 50))
}

// searchWindow is how many of the most recent matches are ranked.
var searchWindow = 3000

func (s *Store) searchFrom(ctx context.Context, floor int64, conds []string, args []any, order string, limit int) ([]Hit, error) {
	if floor > 0 {
		conds = append(append([]string{}, conds...), "parts_fts.rowid >= ?")
		args = append(append([]any{}, args...), floor)
	}
	rows, err := s.r.QueryContext(ctx, `SELECT s.id, CASE WHEN s.client_title <> '' THEN s.client_title WHEN s.title <> '' THEN s.title ELSE s.title_hint END, s.source, s.cwd,
		  p.message_seq, p.id, p.kind, m.role, p.ts, snippet(parts_fts, 0, char(1), char(2), '…', 24)
		FROM parts_fts CROSS JOIN parts p ON p.id = parts_fts.rowid CROSS JOIN sessions s ON s.id = p.session_id
		  CROSS JOIN messages m ON m.seq = p.message_seq
		WHERE `+strings.Join(conds, " AND ")+` ORDER BY `+order+` LIMIT ?`, append(args, limit)...) // CROSS JOIN fixes the order: full-text match first
	if err != nil {
		return nil, fmt.Errorf("store: search: %w", err)
	}
	defer rows.Close()
	out := []Hit{}
	for rows.Next() {
		var h Hit
		if err := rows.Scan(&h.SessionID, &h.Title, &h.Source, &h.Cwd, &h.MessageSeq, &h.PartID, &h.Kind, &h.Role, &h.TS, &h.Snippet); err != nil {
			return nil, fmt.Errorf("store: scan hit: %w", err)
		}
		out = append(out, h)
	}
	return out, rows.Err()
}
