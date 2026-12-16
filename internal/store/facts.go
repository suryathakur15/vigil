package store

import (
	"context"
	"database/sql"
	"fmt"
	"sort"
	"time"
)

// FactData is the raw material for the fun facts screen.
type FactData struct {
	Totals          Totals
	FirstAt         int64
	ActiveDays      int
	LongestStreak   int
	CurrentStreak   int
	BusiestDay      string // YYYY-MM-DD in the requested zone
	BusiestDayMsgs  int64
	NightMessages   int64 // between 00:00 and 05:00 local
	PeakHour        int   // 0–23 local
	TopModel        string
	TopSource       string
	TopProject      string
	TopTool         string
	TopToolCalls    int64
	Longest         *Session // longest wall-clock session
	Priciest        *Session
	MostTurns       *Session
	ModelsUsed      int
	SourcesUsed     int
	ProjectsTouched int
}

func (s *Store) oneSession(ctx context.Context, order string) (*Session, error) {
	ss, err := scanSession(s.r.QueryRowContext(ctx, `SELECT `+sessionCols+` FROM sessions WHERE relation <> 'subagent' AND message_count > 0 ORDER BY `+order+` LIMIT 1`))
	if err == sql.ErrNoRows {
		return nil, nil
	}
	if err != nil {
		return nil, fmt.Errorf("store: facts session: %w", err)
	}
	return &ss, nil
}

// Facts gathers all-time statistics, with days and hours in loc.
func (s *Store) Facts(ctx context.Context, loc *time.Location) (FactData, error) {
	var f FactData
	var err error
	if f.Totals, err = s.Overview(ctx, Range{}); err != nil {
		return f, err
	}
	if err := s.r.QueryRowContext(ctx, `SELECT COALESCE(MIN(NULLIF(started_at,0)),0), COUNT(DISTINCT NULLIF(model,'')), COUNT(DISTINCT source), COUNT(DISTINCT CASE WHEN relation <> 'subagent' THEN NULLIF(cwd,'') END) FROM sessions`).
		Scan(&f.FirstAt, &f.ModelsUsed, &f.SourcesUsed, &f.ProjectsTouched); err != nil {
		return f, fmt.Errorf("store: facts: %w", err)
	}
	hours, err := s.Timeseries(ctx, Range{}, "hour", "", loc)
	if err != nil {
		return f, err
	}
	days := map[string]int64{}
	var byHour [24]int64
	for _, p := range hours {
		if p.T <= 0 {
			continue
		}
		tm := time.UnixMilli(p.T).In(loc)
		days[tm.Format("2006-01-02")] += p.Messages
		byHour[tm.Hour()] += p.Messages
		if tm.Hour() < 5 {
			f.NightMessages += p.Messages
		}
	}
	for h, n := range byHour {
		if n > byHour[f.PeakHour] {
			f.PeakHour = h
		}
	}
	keys := make([]string, 0, len(days))
	for d, n := range days {
		keys = append(keys, d)
		if n > f.BusiestDayMsgs {
			f.BusiestDay, f.BusiestDayMsgs = d, n
		}
	}
	sort.Strings(keys)
	f.ActiveDays = len(keys)
	f.LongestStreak, f.CurrentStreak = streaks(keys, time.Now().In(loc))

	for dim, dst := range map[string]*string{"model": &f.TopModel, "source": &f.TopSource, "project": &f.TopProject} {
		bd, err := s.Breakdown(ctx, Range{}, dim, 5)
		if err != nil {
			return f, err
		}
		for _, sl := range bd {
			if sl.Key != "" {
				*dst = sl.Key
				break
			}
		}
	}
	tools, err := s.Tools(ctx, Range{}, 1)
	if err != nil {
		return f, err
	}
	if len(tools) > 0 {
		f.TopTool, f.TopToolCalls = tools[0].Name, tools[0].Calls
	}
	if f.Longest, err = s.oneSession(ctx, "(last_at - started_at) DESC"); err != nil {
		return f, err
	}
	if f.Priciest, err = s.oneSession(ctx, "cost_micros DESC"); err != nil {
		return f, err
	}
	if f.MostTurns, err = s.oneSession(ctx, "user_turns DESC"); err != nil {
		return f, err
	}
	return f, nil
}

// streaks returns the longest run of consecutive days and the run ending today or yesterday.
func streaks(sortedDays []string, now time.Time) (longest, current int) {
	if len(sortedDays) == 0 {
		return 0, 0
	}
	parse := func(d string) time.Time {
		t, err := time.ParseInLocation("2006-01-02", d, time.UTC)
		if err != nil {
			return time.Time{}
		}
		return t
	}
	run := 1
	longest = 1
	for i := 1; i < len(sortedDays); i++ {
		if parse(sortedDays[i]).Sub(parse(sortedDays[i-1])) == 24*time.Hour {
			run++
		} else {
			run = 1
		}
		if run > longest {
			longest = run
		}
	}
	today := parse(now.Format("2006-01-02"))
	last := parse(sortedDays[len(sortedDays)-1])
	if today.Sub(last) > 24*time.Hour {
		return longest, 0
	}
	current = 1
	for i := len(sortedDays) - 1; i > 0; i-- {
		if parse(sortedDays[i]).Sub(parse(sortedDays[i-1])) != 24*time.Hour {
			break
		}
		current++
	}
	return longest, current
}

// Models lists every model id seen.
func (s *Store) Models(ctx context.Context) ([]string, error) {
	rows, err := s.r.QueryContext(ctx, `SELECT DISTINCT model FROM rollup_hourly WHERE model <> '' ORDER BY model`)
	if err != nil {
		return nil, fmt.Errorf("store: models: %w", err)
	}
	defer rows.Close()
	out := []string{}
	for rows.Next() {
		var m string
		if err := rows.Scan(&m); err != nil {
			return nil, fmt.Errorf("store: scan model: %w", err)
		}
		out = append(out, m)
	}
	return out, rows.Err()
}
