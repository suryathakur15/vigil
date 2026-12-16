package store

import (
	"context"
	"database/sql"
	"fmt"
	"strconv"

	"vigil/internal/model"
)

const (
	maxTextBytes  = 32 << 10 // longer bodies are clipped in the index; the full text stays in the vault
	maxInputBytes = 16 << 10
	hourMillis    = 3_600_000
)

// Item is the set of mutations produced from one vault record.
type Item struct {
	VaultSeq uint64
	Muts     []model.Mutation
}

// Batch is applied in one transaction.
type Batch struct {
	Items       []Item
	Checkpoints map[[2]string]string // (source, locator) -> adapter state
	LastSeq     uint64               // highest vault sequence covered by this batch
}

// Result reports what a batch changed, for live updates.
type Result struct {
	Sessions    []string `json:"sessions"`
	NewMessages int      `json:"new_messages"`
}

type counters struct {
	messages, userTurns, toolCalls, errors int64
	in, out, cr, cw, cost                  int64
}

type toolKey struct {
	hour int64
	name string
}

type rollupKey struct {
	hour                   int64
	source, model, project string
}

type applier struct {
	tx      *sql.Tx
	ctx     context.Context
	price   Pricer
	sess    map[string]*counters
	rollups map[rollupKey]*counters
	cwd     map[string]string
	scope   map[string]string     // session id -> search scope token
	times   map[string][2]int64   // session id -> earliest and latest time seen after the first touch
	models  map[string]string     // session id -> model of its newest message in this batch
	tools   map[toolKey]*[2]int64 // (hour, tool) -> calls, failed calls
	stmts   map[string]*sql.Stmt  // statements prepared once per batch
	newMsgs int
}

// stmt returns the prepared statement for q, preparing it on first use. Preparing once per batch instead of once per
// row is the largest single cost saving in ingest.
func (a *applier) stmt(q string) (*sql.Stmt, error) {
	if st, ok := a.stmts[q]; ok {
		return st, nil
	}
	st, err := a.tx.PrepareContext(a.ctx, q)
	if err != nil {
		return nil, fmt.Errorf("prepare: %w", err)
	}
	a.stmts[q] = st
	return st, nil
}

func (a *applier) exec(q string, args ...any) (sql.Result, error) {
	st, err := a.stmt(q)
	if err != nil {
		return nil, err
	}
	return st.ExecContext(a.ctx, args...)
}

func (a *applier) scan(q string, args []any, dest ...any) error {
	st, err := a.stmt(q)
	if err != nil {
		return err
	}
	return st.QueryRowContext(a.ctx, args...).Scan(dest...)
}

func (a *applier) closeStmts() {
	for _, st := range a.stmts {
		st.Close() //nolint:errcheck // the transaction owns them; nothing to do on failure
	}
}

// Apply writes a batch. Applying the same batch twice changes nothing.
func (s *Store) Apply(ctx context.Context, b Batch) (Result, error) {
	tx, err := s.w.BeginTx(ctx, nil)
	if err != nil {
		return Result{}, fmt.Errorf("store: begin: %w", err)
	}
	defer tx.Rollback() //nolint:errcheck // no-op after commit
	a := &applier{tx: tx, ctx: ctx, price: s.price, sess: map[string]*counters{}, rollups: map[rollupKey]*counters{}, cwd: map[string]string{},
		scope: map[string]string{}, stmts: map[string]*sql.Stmt{}, times: map[string][2]int64{}, models: map[string]string{}, tools: map[toolKey]*[2]int64{}}
	defer a.closeStmts()
	for _, it := range b.Items {
		for _, m := range it.Muts {
			var err error
			switch m := m.(type) {
			case model.SessionUpsert:
				err = a.session(m)
			case model.MessageAdd:
				err = a.message(m, it.VaultSeq)
			case model.UsageAdd:
				err = a.usage(m.Source, m.SessionNativeID, m.NativeID, m.Model, m.At, m.Usage, 0)
			case model.ClientUpdate:
				err = a.client(m)
			default:
				err = fmt.Errorf("unknown mutation %T", m)
			}
			if err != nil {
				return Result{}, fmt.Errorf("store: apply vault record %d: %w", it.VaultSeq, err)
			}
		}
	}
	if err := a.flush(); err != nil {
		return Result{}, err
	}
	for k, state := range b.Checkpoints {
		if _, err := tx.ExecContext(ctx, `INSERT INTO checkpoints(source,locator,state) VALUES(?,?,?)
			ON CONFLICT(source,locator) DO UPDATE SET state=excluded.state`, k[0], k[1], state); err != nil {
			return Result{}, fmt.Errorf("store: save checkpoint: %w", err)
		}
	}
	if b.LastSeq > 0 {
		if _, err := tx.ExecContext(ctx, `INSERT INTO meta(key,value) VALUES('last_vault_seq',?)
			ON CONFLICT(key) DO UPDATE SET value=excluded.value WHERE CAST(excluded.value AS INTEGER) > CAST(meta.value AS INTEGER)`,
			strconv.FormatUint(b.LastSeq, 10)); err != nil {
			return Result{}, fmt.Errorf("store: save vault position: %w", err)
		}
	}
	if err := tx.Commit(); err != nil {
		return Result{}, fmt.Errorf("store: commit: %w", err)
	}
	res := Result{NewMessages: a.newMsgs}
	for id := range a.sess {
		res.Sessions = append(res.Sessions, id)
	}
	return res, nil
}

// touch makes sure the session row exists and widens its time range to include at. The first touch in a batch writes
// the row; later ones only update the range in memory, and flush writes it once.
func (a *applier) touch(source, native string, at int64) (string, error) {
	id := model.SessionID(source, native)
	if _, ok := a.sess[id]; ok {
		if at > 0 {
			r := a.times[id]
			if r[0] == 0 || at < r[0] {
				r[0] = at
			}
			if at > r[1] {
				r[1] = at
			}
			a.times[id] = r
		}
		return id, nil
	}
	_, err := a.exec(`INSERT INTO sessions(id,source,native_id,started_at,last_at) VALUES(?,?,?,?,?)
		ON CONFLICT(id) DO UPDATE SET
		  started_at = CASE WHEN excluded.started_at > 0 AND (started_at = 0 OR excluded.started_at < started_at) THEN excluded.started_at ELSE started_at END,
		  last_at = MAX(last_at, excluded.last_at)`, id, source, native, at, at)
	if err != nil {
		return "", fmt.Errorf("touch session %s: %w", id, err)
	}
	a.sess[id] = &counters{}
	var rowid int64
	if err := a.scan(`SELECT rowid FROM sessions WHERE id=?`, []any{id}, &rowid); err != nil {
		return "", fmt.Errorf("find session %s: %w", id, err)
	}
	a.scope[id] = "s" + strconv.FormatInt(rowid, 10)
	return id, nil
}

func (a *applier) session(m model.SessionUpsert) error {
	id, err := a.touch(m.Source, m.NativeID, m.At)
	if err != nil {
		return err
	}
	parent := ""
	if m.ParentNativeID != "" {
		parent = model.SessionID(m.Source, m.ParentNativeID)
	}
	_, err = a.exec(`UPDATE sessions SET
		title = CASE WHEN ?1 <> '' THEN ?1 ELSE title END,
		title_hint = CASE WHEN title_hint = '' THEN ?2 ELSE title_hint END,
		cwd = CASE WHEN ?3 <> '' THEN ?3 ELSE cwd END,
		git_branch = CASE WHEN ?4 <> '' THEN ?4 ELSE git_branch END,
		model = CASE WHEN ?5 <> '' THEN ?5 ELSE model END,
		parent_id = CASE WHEN ?6 <> '' THEN ?6 ELSE parent_id END,
		relation = CASE WHEN ?7 <> '' THEN ?7 ELSE relation END,
		spawn_call_id = CASE WHEN ?9 <> '' THEN ?9 ELSE spawn_call_id END
		WHERE id = ?8`, clip(m.Title, 300), clip(m.TitleHint, 300), m.Cwd, m.GitBranch, m.Model, parent, m.Relation, id, m.SpawnCallID)
	if err != nil {
		return fmt.Errorf("update session %s: %w", id, err)
	}
	if m.Cwd != "" {
		a.cwd[id] = m.Cwd
	}
	if m.Model != "" {
		a.models[id] = m.Model // keeps "the latest wins" in record order when flush writes message models
	}
	return nil
}

// client writes an app's record of a session; see model.ClientUpdate for the title rule. It does not move the
// session's activity times: the app also updates its record when a session is merely focused.
func (a *applier) client(m model.ClientUpdate) error {
	id, err := a.touch(m.Source, m.NativeID, 0)
	if err != nil {
		return err
	}
	userTitle, autoTitle := "", ""
	if m.TitleIsUser {
		userTitle = m.Title
	} else {
		autoTitle = m.Title
	}
	if _, err := a.exec(`UPDATE sessions SET client = ?1, client_title = ?2, client_archived = ?3,
		title_hint = CASE WHEN title = '' AND title_hint = '' THEN ?4 ELSE title_hint END
		WHERE id = ?5`, m.Client, clip(userTitle, 300), m.Archived, clip(autoTitle, 300), id); err != nil {
		return fmt.Errorf("update session client %s: %w", id, err)
	}
	return nil
}

func (a *applier) project(sessionID string) (string, error) {
	if c, ok := a.cwd[sessionID]; ok {
		return c, nil
	}
	var c string
	if err := a.scan(`SELECT cwd FROM sessions WHERE id=?`, []any{sessionID}, &c); err != nil {
		return "", fmt.Errorf("read session cwd: %w", err)
	}
	a.cwd[sessionID] = c
	return c, nil
}

func (a *applier) roll(sessionID, source, modelID string, at int64) (*counters, error) {
	proj, err := a.project(sessionID)
	if err != nil {
		return nil, err
	}
	k := rollupKey{hour: at / hourMillis * hourMillis, source: source, model: modelID, project: proj}
	c := a.rollups[k]
	if c == nil {
		c = &counters{}
		a.rollups[k] = c
	}
	return c, nil
}

func (a *applier) message(m model.MessageAdd, vaultSeq uint64) error {
	sid, err := a.touch(m.Source, m.SessionNativeID, m.At)
	if err != nil {
		return err
	}
	mid := sid + "/" + m.NativeID
	res, err := a.exec(`INSERT OR IGNORE INTO messages(id,session_id,role,model,ts,vault_seq) VALUES(?,?,?,?,?,?)`,
		mid, sid, m.Role, m.Model, m.At, vaultSeq)
	if err != nil {
		return fmt.Errorf("insert message %s: %w", mid, err)
	}
	isNew, _ := res.RowsAffected()
	var seq int64
	if isNew == 1 {
		if seq, err = res.LastInsertId(); err != nil {
			return fmt.Errorf("new message %s: %w", mid, err)
		}
	} else if err := a.scan(`SELECT seq FROM messages WHERE id=?`, []any{mid}, &seq); err != nil {
		return fmt.Errorf("find message %s: %w", mid, err)
	}
	rc, err := a.roll(sid, m.Source, m.Model, m.At)
	if err != nil {
		return err
	}
	sc := a.sess[sid]
	if isNew == 1 {
		a.newMsgs++
		sc.messages++
		rc.messages++
		if m.Role == model.RoleUser {
			sc.userTurns++
			rc.userTurns++
		}
		if m.Model != "" {
			a.models[sid] = m.Model
		}
	}
	for _, p := range m.Parts {
		added, err := a.part(sid, mid, seq, m.At, p, m.Replace)
		if err != nil {
			return err
		}
		if !added {
			continue
		}
		if p.Kind == model.KindToolCall {
			sc.toolCalls++
			rc.toolCalls++
			if p.ToolName != "" {
				a.tool(m.At, p.ToolName)[0]++
			}
		}
		if p.IsError {
			sc.errors++
			rc.errors++
			if p.Kind == model.KindToolResult && p.ToolCallID != "" {
				if err := a.toolFailed(sid, p.ToolCallID); err != nil {
					return err
				}
			}
		}
	}
	if m.Usage != nil && !m.Usage.IsZero() {
		return a.usage(m.Source, m.SessionNativeID, "msg/"+m.NativeID, m.Model, m.At, *m.Usage, seq)
	}
	return nil
}

// part inserts one part and reports whether it was new.
func (a *applier) part(sid, mid string, msgSeq, at int64, p model.Part, replace bool) (bool, error) {
	key := mid + "#" + p.Key
	text, input := clip(p.Text, maxTextBytes), clip(p.ToolInput, maxInputBytes)
	if replace {
		var id int64
		var old, oldInput string
		var oldErr bool
		err := a.scan(`SELECT id, text, tool_input, is_error FROM parts WHERE key=?`, []any{key}, &id, &old, &oldInput, &oldErr)
		if err == nil {
			if old == text && oldInput == input && oldErr == p.IsError {
				return false, nil
			}
			if _, err := a.exec(`UPDATE parts SET text=?, tool_input=?, is_error=?, bytes=? WHERE id=?`,
				text, input, p.IsError, len(p.Text), id); err != nil {
				return false, fmt.Errorf("update part: %w", err)
			}
			if old == text {
				return false, nil
			}
			if old != "" { // only text that was indexed can be removed from the index
				if _, err := a.exec(`INSERT INTO parts_fts(parts_fts,rowid,text,scope) VALUES('delete',?,?,?)`, id, old, scopeOf(a.scope[sid], p.Kind)); err != nil {
					return false, fmt.Errorf("unindex part: %w", err)
				}
			}
			if text != "" {
				if _, err := a.exec(`INSERT INTO parts_fts(rowid,text,scope) VALUES(?,?,?)`, id, text, scopeOf(a.scope[sid], p.Kind)); err != nil {
					return false, fmt.Errorf("index part: %w", err)
				}
			}
			return false, nil
		}
		if err != sql.ErrNoRows {
			return false, fmt.Errorf("find part: %w", err)
		}
	}
	res, err := a.exec(`INSERT OR IGNORE INTO parts(key,message_seq,session_id,kind,text,tool_name,tool_call_id,tool_input,is_error,bytes,ts,scope)
		VALUES(?,?,?,?,?,?,?,?,?,?,?,?)`, key, msgSeq, sid, p.Kind, text, p.ToolName, p.ToolCallID, input, p.IsError, len(p.Text), at, scopeOf(a.scope[sid], p.Kind))
	if err != nil {
		return false, fmt.Errorf("insert part %s: %w", key, err)
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return false, nil
	}
	if text != "" {
		id, _ := res.LastInsertId()
		if _, err := a.exec(`INSERT INTO parts_fts(rowid,text,scope) VALUES(?,?,?)`, id, text, scopeOf(a.scope[sid], p.Kind)); err != nil {
			return false, fmt.Errorf("index part: %w", err)
		}
	}
	return true, nil
}

// usage records token usage once. msgSeq is the message it came with; 0 means the tool reported it on its own, and it
// is attributed to the session's latest assistant message.
func (a *applier) usage(source, sessionNative, nativeID, modelID string, at int64, u model.Usage, msgSeq int64) error {
	sid, err := a.touch(source, sessionNative, at)
	if err != nil {
		return err
	}
	if msgSeq == 0 {
		err := a.scan(`SELECT seq FROM messages WHERE session_id=? AND role='assistant' ORDER BY seq DESC LIMIT 1`, []any{sid}, &msgSeq)
		if err != nil && err != sql.ErrNoRows {
			return fmt.Errorf("find message for usage: %w", err)
		}
	}
	cost := a.price(modelID, u)
	res, err := a.exec(`INSERT OR IGNORE INTO usage_events(id,session_id,model,ts,tokens_in,tokens_out,cache_read,cache_write,cost_micros,message_seq)
		VALUES(?,?,?,?,?,?,?,?,?,?)`, sid+"/"+nativeID, sid, modelID, at, u.In, u.Out, u.CacheRead, u.CacheWrite, cost, msgSeq)
	if err != nil {
		return fmt.Errorf("insert usage: %w", err)
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return nil
	}
	rc, err := a.roll(sid, source, modelID, at)
	if err != nil {
		return err
	}
	for _, c := range []*counters{a.sess[sid], rc} {
		c.in += u.In
		c.out += u.Out
		c.cr += u.CacheRead
		c.cw += u.CacheWrite
		c.cost += cost
	}
	return nil
}

func (a *applier) tool(at int64, name string) *[2]int64 {
	k := toolKey{hour: at / hourMillis * hourMillis, name: name}
	c := a.tools[k]
	if c == nil {
		c = &[2]int64{}
		a.tools[k] = c
	}
	return c
}

// toolFailed counts a failed call against the tool that was called, in the hour of the call.
func (a *applier) toolFailed(sid, callID string) error {
	var name string
	var at int64
	err := a.scan(`SELECT tool_name, ts FROM parts WHERE session_id=? AND tool_call_id=? AND kind='tool_call' LIMIT 1`, []any{sid, callID}, &name, &at)
	if err == sql.ErrNoRows || (err == nil && name == "") {
		return nil // a result whose call was never recorded
	}
	if err != nil {
		return fmt.Errorf("find tool call %s: %w", callID, err)
	}
	a.tool(at, name)[1]++
	return nil
}

func (a *applier) flush() error {
	for k, c := range a.tools {
		if _, err := a.exec(`INSERT INTO tool_hourly(hour,tool_name,calls,errors) VALUES(?,?,?,?)
			ON CONFLICT(hour,tool_name) DO UPDATE SET calls=calls+excluded.calls, errors=errors+excluded.errors`, k.hour, k.name, c[0], c[1]); err != nil {
			return fmt.Errorf("store: update tool counters: %w", err)
		}
	}
	for id, r := range a.times {
		if _, err := a.exec(`UPDATE sessions SET
			started_at = CASE WHEN ?1 > 0 AND (started_at = 0 OR ?1 < started_at) THEN ?1 ELSE started_at END,
			last_at = MAX(last_at, ?2) WHERE id = ?3`, r[0], r[1], id); err != nil {
			return fmt.Errorf("store: update session times: %w", err)
		}
	}
	for id, m := range a.models {
		if _, err := a.exec(`UPDATE sessions SET model=? WHERE id=?`, m, id); err != nil {
			return fmt.Errorf("store: set session model: %w", err)
		}
	}
	for id, c := range a.sess {
		if *c == (counters{}) {
			continue
		}
		if _, err := a.exec(`UPDATE sessions SET message_count=message_count+?, user_turns=user_turns+?,
			tool_calls=tool_calls+?, errors=errors+?, tokens_in=tokens_in+?, tokens_out=tokens_out+?,
			cache_read=cache_read+?, cache_write=cache_write+?, cost_micros=cost_micros+? WHERE id=?`,
			c.messages, c.userTurns, c.toolCalls, c.errors, c.in, c.out, c.cr, c.cw, c.cost, id); err != nil {
			return fmt.Errorf("store: update session counters: %w", err)
		}
	}
	for k, c := range a.rollups {
		if *c == (counters{}) {
			continue
		}
		if _, err := a.exec(`INSERT INTO rollup_hourly(hour,source,model,project,messages,user_turns,tool_calls,errors,tokens_in,tokens_out,cache_read,cache_write,cost_micros)
			VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)
			ON CONFLICT(hour,source,model,project) DO UPDATE SET messages=messages+excluded.messages, user_turns=user_turns+excluded.user_turns,
			  tool_calls=tool_calls+excluded.tool_calls, errors=errors+excluded.errors, tokens_in=tokens_in+excluded.tokens_in,
			  tokens_out=tokens_out+excluded.tokens_out, cache_read=cache_read+excluded.cache_read,
			  cache_write=cache_write+excluded.cache_write, cost_micros=cost_micros+excluded.cost_micros`,
			k.hour, k.source, k.model, k.project, c.messages, c.userTurns, c.toolCalls, c.errors, c.in, c.out, c.cr, c.cw, c.cost); err != nil {
			return fmt.Errorf("store: update rollup: %w", err)
		}
	}
	return nil
}

// clip cuts s to at most n bytes without splitting a UTF-8 sequence.
func clip(s string, n int) string {
	if len(s) <= n {
		return s
	}
	for n > 0 && s[n]&0xC0 == 0x80 {
		n--
	}
	return s[:n]
}

// kindToken is the search scope token for a part kind: "k" and the kind without punctuation.
func kindToken(kind string) string {
	b := []byte{'k'}
	for i := 0; i < len(kind); i++ {
		if c := kind[i]; c >= 'a' && c <= 'z' || c >= '0' && c <= '9' {
			b = append(b, c)
		}
	}
	return string(b)
}

// scopeOf is the search scope stored with a part: its session token and its kind token.
func scopeOf(sessionToken, kind string) string { return sessionToken + " " + kindToken(kind) }
