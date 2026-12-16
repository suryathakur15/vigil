package store

import (
	"context"
	"fmt"
	"sort"
	"strings"
	"time"
)

// Totals is a sum of activity counters.
type Totals struct {
	Sessions   int64 `json:"sessions"`
	Messages   int64 `json:"messages"`
	UserTurns  int64 `json:"user_turns"`
	ToolCalls  int64 `json:"tool_calls"`
	Errors     int64 `json:"errors"`
	TokensIn   int64 `json:"tokens_in"`
	TokensOut  int64 `json:"tokens_out"`
	CacheRead  int64 `json:"cache_read"`
	CacheWrite int64 `json:"cache_write"`
	CostMicros int64 `json:"cost_micros"`
}

func (t *Totals) add(o Totals) {
	t.Sessions += o.Sessions
	t.Messages += o.Messages
	t.UserTurns += o.UserTurns
	t.ToolCalls += o.ToolCalls
	t.Errors += o.Errors
	t.TokensIn += o.TokensIn
	t.TokensOut += o.TokensOut
	t.CacheRead += o.CacheRead
	t.CacheWrite += o.CacheWrite
	t.CostMicros += o.CostMicros
}

// Range limits analytics to [From, To) in unix ms; zero means open-ended. Filters narrow by dimension.
type Range struct {
	From, To               int64
	Source, Model, Project string
}

func (r Range) where(timeCol string) (string, []any) {
	var conds []string
	var args []any
	add := func(c string, a any) { conds = append(conds, c); args = append(args, a) }
	if r.From > 0 {
		add(timeCol+" >= ?", r.From)
	}
	if r.To > 0 {
		add(timeCol+" < ?", r.To)
	}
	if r.Source != "" {
		add("source = ?", r.Source)
	}
	if r.Model != "" {
		add("model = ?", r.Model)
	}
	if r.Project != "" {
		if timeCol == "hour" {
			add("project = ?", r.Project)
		} else {
			add("cwd = ?", r.Project)
		}
	}
	if len(conds) == 0 {
		return "", nil
	}
	return " WHERE " + strings.Join(conds, " AND "), args
}

const rollupSums = `COALESCE(SUM(messages),0), COALESCE(SUM(user_turns),0), COALESCE(SUM(tool_calls),0), COALESCE(SUM(errors),0),
	COALESCE(SUM(tokens_in),0), COALESCE(SUM(tokens_out),0), COALESCE(SUM(cache_read),0), COALESCE(SUM(cache_write),0), COALESCE(SUM(cost_micros),0)`

func scanSums(sc interface{ Scan(...any) error }, t *Totals, extra ...any) error {
	return sc.Scan(append(extra, &t.Messages, &t.UserTurns, &t.ToolCalls, &t.Errors, &t.TokensIn, &t.TokensOut, &t.CacheRead, &t.CacheWrite, &t.CostMicros)...)
}

func (s *Store) countSessions(ctx context.Context, r Range) (int64, error) {
	where, args := r.where("started_at")
	if where == "" {
		where = " WHERE relation <> 'subagent'"
	} else {
		where += " AND relation <> 'subagent'"
	}
	var n int64
	if err := s.r.QueryRowContext(ctx, `SELECT COUNT(*) FROM sessions`+where, args...).Scan(&n); err != nil {
		return 0, fmt.Errorf("store: count sessions: %w", err)
	}
	return n, nil
}

// Overview returns totals for a range.
func (s *Store) Overview(ctx context.Context, r Range) (Totals, error) {
	var t Totals
	where, args := r.where("hour")
	if err := scanSums(s.r.QueryRowContext(ctx, `SELECT `+rollupSums+` FROM rollup_hourly`+where, args...), &t); err != nil {
		return t, fmt.Errorf("store: overview: %w", err)
	}
	var err error
	t.Sessions, err = s.countSessions(ctx, r)
	return t, err
}

// Point is one bucket of a time series.
type Point struct {
	T     int64  `json:"t"`     // bucket start, unix ms, in the requested zone
	Group string `json:"group"` // value of the group-by dimension, "" when not grouped
	Totals
}

var groupCols = map[string]string{"": "''", "source": "source", "model": "model", "project": "project"}

// Timeseries buckets activity by "hour" or "day" (in loc), optionally grouped by source, model or project.
func (s *Store) Timeseries(ctx context.Context, r Range, bucket, groupBy string, loc *time.Location) ([]Point, error) {
	col, ok := groupCols[groupBy]
	if !ok {
		return nil, fmt.Errorf("store: unknown group %q", groupBy)
	}
	where, args := r.where("hour")
	rows, err := s.r.QueryContext(ctx, `SELECT hour, `+col+`, `+rollupSums+` FROM rollup_hourly`+where+` GROUP BY hour, `+col+` ORDER BY hour`, args...)
	if err != nil {
		return nil, fmt.Errorf("store: timeseries: %w", err)
	}
	defer rows.Close()
	type key struct {
		t int64
		g string
	}
	acc := map[key]*Point{}
	var order []key
	for rows.Next() {
		var hour int64
		var g string
		var t Totals
		if err := scanSums(rows, &t, &hour, &g); err != nil {
			return nil, fmt.Errorf("store: scan timeseries: %w", err)
		}
		k := key{t: hour, g: g}
		if bucket == "day" {
			tm := time.UnixMilli(hour).In(loc)
			k.t = time.Date(tm.Year(), tm.Month(), tm.Day(), 0, 0, 0, 0, loc).UnixMilli()
		}
		p := acc[k]
		if p == nil {
			p = &Point{T: k.t, Group: g}
			acc[k] = p
			order = append(order, k)
		}
		p.add(t)
	}
	out := make([]Point, 0, len(order))
	for _, k := range order {
		out = append(out, *acc[k])
	}
	sort.SliceStable(out, func(i, j int) bool { return out[i].T < out[j].T })
	return out, rows.Err()
}

// Slice is one row of a breakdown.
type Slice struct {
	Key string `json:"key"`
	Totals
}

// Breakdown sums activity per source, model or project, largest token count first.
func (s *Store) Breakdown(ctx context.Context, r Range, dim string, limit int) ([]Slice, error) {
	col, ok := groupCols[dim]
	if !ok || dim == "" {
		return nil, fmt.Errorf("store: unknown dimension %q", dim)
	}
	where, args := r.where("hour")
	rows, err := s.r.QueryContext(ctx, `SELECT `+col+`, `+rollupSums+` FROM rollup_hourly`+where+` GROUP BY `+col+`
		ORDER BY SUM(tokens_in)+SUM(tokens_out)+SUM(cache_read)+SUM(cache_write) DESC, SUM(messages) DESC LIMIT ?`, append(args, clampLimit(limit, 50))...)
	if err != nil {
		return nil, fmt.Errorf("store: breakdown: %w", err)
	}
	defer rows.Close()
	out := []Slice{}
	for rows.Next() {
		var sl Slice
		if err := scanSums(rows, &sl.Totals, &sl.Key); err != nil {
			return nil, fmt.Errorf("store: scan breakdown: %w", err)
		}
		out = append(out, sl)
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	// Sessions are counted the way the Sessions list filters them: top-level sessions active in the period (last
	// activity after its start, started before its end), so a row and the list it links to show the same number.
	sessCol := map[string]string{"source": "source", "model": "model", "project": "cwd"}[dim]
	sw, sargs := Range{From: r.From, Source: r.Source, Model: r.Model, Project: r.Project}.where("last_at")
	if r.To > 0 {
		if sw == "" {
			sw = " WHERE started_at < ?"
		} else {
			sw += " AND started_at < ?"
		}
		sargs = append(sargs, r.To)
	}
	if sw == "" {
		sw = " WHERE relation <> 'subagent'"
	} else {
		sw += " AND relation <> 'subagent'"
	}
	crow, err := s.r.QueryContext(ctx, `SELECT `+sessCol+`, COUNT(*) FROM sessions`+sw+` GROUP BY `+sessCol, sargs...)
	if err != nil {
		return nil, fmt.Errorf("store: breakdown sessions: %w", err)
	}
	defer crow.Close()
	counts := map[string]int64{}
	for crow.Next() {
		var k string
		var n int64
		if err := crow.Scan(&k, &n); err != nil {
			return nil, fmt.Errorf("store: scan breakdown sessions: %w", err)
		}
		counts[k] = n
	}
	for i := range out {
		out[i].Sessions = counts[out[i].Key]
	}
	return out, crow.Err()
}

// ToolStat is usage of one tool.
type ToolStat struct {
	Name   string `json:"name"`
	Calls  int64  `json:"calls"`
	Errors int64  `json:"errors"`
}

// Tools returns the most used tools with their failure counts.
func (s *Store) Tools(ctx context.Context, r Range, limit int) ([]ToolStat, error) {
	conds, args := []string{"1=1"}, []any{}
	if r.From > 0 {
		conds, args = append(conds, "hour >= ?"), append(args, r.From/hourMillis*hourMillis)
	}
	if r.To > 0 {
		conds, args = append(conds, "hour < ?"), append(args, r.To)
	}
	rows, err := s.r.QueryContext(ctx, `SELECT tool_name, SUM(calls), SUM(errors) FROM tool_hourly WHERE `+strings.Join(conds, " AND ")+
		` GROUP BY tool_name ORDER BY SUM(calls) DESC, tool_name LIMIT ?`, append(args, clampLimit(limit, 30))...)
	if err != nil {
		return nil, fmt.Errorf("store: tools: %w", err)
	}
	defer rows.Close()
	out := []ToolStat{}
	for rows.Next() {
		var t ToolStat
		if err := rows.Scan(&t.Name, &t.Calls, &t.Errors); err != nil {
			return nil, fmt.Errorf("store: scan tool: %w", err)
		}
		out = append(out, t)
	}
	return out, rows.Err()
}

// SourceStat describes one source's footprint.
type SourceStat struct {
	Source   string `json:"source"`
	Sessions int64  `json:"sessions"`
	Messages int64  `json:"messages"`
	LastAt   int64  `json:"last_at"`
}

// Sources lists sources that have data.
func (s *Store) Sources(ctx context.Context) ([]SourceStat, error) {
	rows, err := s.r.QueryContext(ctx, `SELECT source, COUNT(*), COALESCE(SUM(message_count),0), COALESCE(MAX(last_at),0) FROM sessions GROUP BY source ORDER BY 2 DESC`)
	if err != nil {
		return nil, fmt.Errorf("store: sources: %w", err)
	}
	defer rows.Close()
	out := []SourceStat{}
	for rows.Next() {
		var st SourceStat
		if err := rows.Scan(&st.Source, &st.Sessions, &st.Messages, &st.LastAt); err != nil {
			return nil, fmt.Errorf("store: scan source: %w", err)
		}
		out = append(out, st)
	}
	return out, rows.Err()
}

// Clients totals sessions per client app (sessions tagged by a metadata adapter), most sessions first.
func (s *Store) Clients(ctx context.Context) ([]SourceStat, error) {
	rows, err := s.r.QueryContext(ctx, `SELECT client, COUNT(*), COALESCE(SUM(message_count),0), COALESCE(MAX(last_at),0) FROM sessions
		WHERE client <> '' GROUP BY client ORDER BY 2 DESC`)
	if err != nil {
		return nil, fmt.Errorf("store: clients: %w", err)
	}
	defer rows.Close()
	out := []SourceStat{}
	for rows.Next() {
		var st SourceStat
		if err := rows.Scan(&st.Source, &st.Sessions, &st.Messages, &st.LastAt); err != nil {
			return nil, fmt.Errorf("store: scan client: %w", err)
		}
		out = append(out, st)
	}
	return out, rows.Err()
}

// Project is one working directory with its totals.
type Project struct {
	Path       string `json:"path"`
	Sessions   int64  `json:"sessions"`
	Messages   int64  `json:"messages"`
	Tokens     int64  `json:"tokens"`
	CostMicros int64  `json:"cost_micros"`
	LastAt     int64  `json:"last_at"`
	Sources    string `json:"sources"` // comma separated
}

// Projects lists working directories by most recent activity.
func (s *Store) Projects(ctx context.Context, limit int) ([]Project, error) {
	rows, err := s.r.QueryContext(ctx, `SELECT cwd, COUNT(*), SUM(message_count), SUM(tokens_in+tokens_out+cache_read+cache_write),
		SUM(cost_micros), MAX(last_at), GROUP_CONCAT(DISTINCT source) FROM sessions WHERE cwd <> '' AND relation <> 'subagent'
		GROUP BY cwd ORDER BY MAX(last_at) DESC LIMIT ?`, clampLimit(limit, 200))
	if err != nil {
		return nil, fmt.Errorf("store: projects: %w", err)
	}
	defer rows.Close()
	out := []Project{}
	for rows.Next() {
		var p Project
		if err := rows.Scan(&p.Path, &p.Sessions, &p.Messages, &p.Tokens, &p.CostMicros, &p.LastAt, &p.Sources); err != nil {
			return nil, fmt.Errorf("store: scan project: %w", err)
		}
		out = append(out, p)
	}
	return out, rows.Err()
}

// Counts returns row counts used by verify and the health page.
func (s *Store) Counts(ctx context.Context) (sessions, messages, parts int64, err error) {
	err = s.r.QueryRowContext(ctx, `SELECT (SELECT COUNT(*) FROM sessions), (SELECT COUNT(*) FROM messages), (SELECT COUNT(*) FROM parts)`).
		Scan(&sessions, &messages, &parts)
	if err != nil {
		err = fmt.Errorf("store: counts: %w", err)
	}
	return
}
