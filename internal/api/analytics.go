package api

import (
	"fmt"
	"net/http"
	"sort"
	"strconv"
	"strings"
	"time"

	"vigil/internal/store"
)

func (s *Server) overview(r *http.Request) (any, *meta, error) {
	rg, err := qRange(r)
	if err != nil {
		return nil, nil, err
	}
	cur, err := s.Store.Overview(r.Context(), rg)
	if err != nil {
		return nil, nil, err
	}
	var prev store.Totals
	if rg.From > 0 {
		end := rg.To
		if end == 0 {
			end = time.Now().UnixMilli()
		}
		p := rg
		p.From, p.To = rg.From-(end-rg.From), rg.From
		if p.From < 1 {
			p.From = 1
		}
		if prev, err = s.Store.Overview(r.Context(), p); err != nil {
			return nil, nil, err
		}
	}
	return map[string]any{"current": cur, "previous": prev}, nil, nil
}

func (s *Server) timeseries(r *http.Request) (any, *meta, error) {
	rg, err := qRange(r)
	if err != nil {
		return nil, nil, err
	}
	loc, err := qZone(r)
	if err != nil {
		return nil, nil, err
	}
	q := r.URL.Query()
	bucket := q.Get("bucket")
	if bucket == "" {
		bucket = "day"
	}
	if bucket != "day" && bucket != "hour" {
		return nil, nil, errBadRequest("bucket must be day or hour")
	}
	group := q.Get("group")
	if group != "" && group != "source" && group != "model" && group != "project" {
		return nil, nil, errBadRequest("group must be source, model or project")
	}
	out, err := s.Store.Timeseries(r.Context(), rg, bucket, group, loc)
	return out, nil, err
}

func (s *Server) breakdown(r *http.Request) (any, *meta, error) {
	rg, err := qRange(r)
	if err != nil {
		return nil, nil, err
	}
	limit, err := qLimit(r)
	if err != nil {
		return nil, nil, err
	}
	dim := r.URL.Query().Get("dim")
	if dim != "source" && dim != "model" && dim != "project" {
		return nil, nil, errBadRequest("dim must be source, model or project")
	}
	out, err := s.Store.Breakdown(r.Context(), rg, dim, limit)
	return out, nil, err
}

func (s *Server) tools(r *http.Request) (any, *meta, error) {
	rg, err := qRange(r)
	if err != nil {
		return nil, nil, err
	}
	limit, err := qLimit(r)
	if err != nil {
		return nil, nil, err
	}
	out, err := s.Store.Tools(r.Context(), rg, limit)
	return out, nil, err
}

func (s *Server) hourly(r *http.Request) ([]store.Point, *time.Location, error) {
	rg, err := qRange(r)
	if err != nil {
		return nil, nil, err
	}
	loc, err := qZone(r)
	if err != nil {
		return nil, nil, err
	}
	pts, err := s.Store.Timeseries(r.Context(), rg, "hour", "", loc)
	return pts, loc, err
}

func (s *Server) heatmap(r *http.Request) (any, *meta, error) {
	pts, loc, err := s.hourly(r)
	if err != nil {
		return nil, nil, err
	}
	type day struct {
		Day        string `json:"day"`
		Messages   int64  `json:"messages"`
		Tokens     int64  `json:"tokens"`
		CostMicros int64  `json:"cost_micros"`
	}
	acc := map[string]*day{}
	for _, p := range pts {
		if p.T <= 0 {
			continue
		}
		k := time.UnixMilli(p.T).In(loc).Format("2006-01-02")
		d := acc[k]
		if d == nil {
			d = &day{Day: k}
			acc[k] = d
		}
		d.Messages += p.Messages
		d.Tokens += p.TokensIn + p.TokensOut + p.CacheRead + p.CacheWrite
		d.CostMicros += p.CostMicros
	}
	out := make([]day, 0, len(acc))
	for _, d := range acc {
		out = append(out, *d)
	}
	sort.Slice(out, func(i, j int) bool { return out[i].Day < out[j].Day })
	return out, nil, nil
}

func (s *Server) hours(r *http.Request) (any, *meta, error) {
	pts, loc, err := s.hourly(r)
	if err != nil {
		return nil, nil, err
	}
	type cell struct {
		Weekday  int   `json:"weekday"`
		Hour     int   `json:"hour"`
		Messages int64 `json:"messages"`
	}
	var grid [7][24]int64
	for _, p := range pts {
		if p.T <= 0 {
			continue
		}
		tm := time.UnixMilli(p.T).In(loc)
		grid[int(tm.Weekday())][tm.Hour()] += p.Messages
	}
	out := []cell{}
	for wd := range grid {
		for h, n := range grid[wd] {
			if n > 0 {
				out = append(out, cell{Weekday: wd, Hour: h, Messages: n})
			}
		}
	}
	return out, nil, nil
}

type fact struct {
	ID     string `json:"id"`
	Title  string `json:"title"`
	Value  string `json:"value"`
	Detail string `json:"detail"`
	// SessionID is set on facts about one session, so the UI can link to it.
	SessionID string `json:"session_id,omitempty"`
}

func (s *Server) facts(r *http.Request) (any, *meta, error) {
	loc, err := qZone(r)
	if err != nil {
		return nil, nil, err
	}
	d, err := s.Store.Facts(r.Context(), loc)
	if err != nil {
		return nil, nil, err
	}
	out := []fact{}
	add := func(id, title, value, detail string) {
		out = append(out, fact{ID: id, Title: title, Value: value, Detail: detail})
	}
	addSession := func(id, title, value string, ss store.Session) {
		out = append(out, fact{ID: id, Title: title, Value: value, Detail: sessionRef(ss), SessionID: ss.ID})
	}
	t := d.Totals
	if t.Messages == 0 {
		return out, nil, nil
	}
	allTokens := t.TokensIn + t.TokensOut + t.CacheRead + t.CacheWrite
	if d.FirstAt > 0 {
		first := time.UnixMilli(d.FirstAt).In(loc)
		add("first_session", "Watching since", first.Format("2 Jan 2006"), fmt.Sprintf("%d sessions archived across %d tools", t.Sessions, d.SourcesUsed))
	}
	add("streak", "Longest streak", plural(int64(d.LongestStreak), "day"), fmt.Sprintf("Current streak: %s · active on %s in total", plural(int64(d.CurrentStreak), "day"), plural(int64(d.ActiveDays), "day")))
	if d.BusiestDay != "" {
		add("busiest_day", "Busiest day", humanDay(d.BusiestDay, loc), compact(d.BusiestDayMsgs)+" messages in one day")
	}
	add("tokens", "Tokens processed", compact(allTokens), fmt.Sprintf("%s in · %s out · %s read from cache", compact(t.TokensIn), compact(t.TokensOut), compact(t.CacheRead)))
	words := t.TokensOut * 3 / 4
	add("words", "Words written by agents", compact(words), fmt.Sprintf("About %.1f novels of 90,000 words", float64(words)/90000))
	if denom := t.TokensIn + t.CacheRead + t.CacheWrite; denom > 0 {
		add("cache", "Cache hit rate", fmt.Sprintf("%.0f%%", 100*float64(t.CacheRead)/float64(denom)), "Share of input tokens served from the prompt cache")
	}
	if t.CostMicros > 0 {
		add("cost", "Estimated spend", dollars(t.CostMicros), "List-price estimate for priced models; subscriptions differ")
	}
	add("night", "Night-owl score", fmt.Sprintf("%.0f%%", 100*float64(d.NightMessages)/float64(t.Messages)), fmt.Sprintf("Messages between midnight and 5 am · peak hour is %02d:00", d.PeakHour))
	if d.TopTool != "" {
		add("top_tool", "Most used tool", d.TopTool, compact(d.TopToolCalls)+" calls · "+compact(t.ToolCalls)+" tool calls in total")
	}
	if d.TopModel != "" {
		add("top_model", "Favourite model", d.TopModel, plural(int64(d.ModelsUsed), "model")+" used so far")
	}
	if d.TopProject != "" {
		add("top_project", "Home base", lastPath(d.TopProject), fmt.Sprintf("Most active of %s", plural(int64(d.ProjectsTouched), "project")))
	}
	if ss := d.Longest; ss != nil && ss.LastAt > ss.StartedAt {
		addSession("longest", "Longest session", duration(ss.LastAt-ss.StartedAt), *ss)
	}
	if ss := d.MostTurns; ss != nil && ss.UserTurns > 0 {
		addSession("most_turns", "Most back-and-forth", plural(ss.UserTurns, "prompt"), *ss)
	}
	if ss := d.Priciest; ss != nil && ss.CostMicros > 0 {
		addSession("priciest", "Most expensive session", dollars(ss.CostMicros), *ss)
	}
	if t.Errors > 0 && t.ToolCalls > 0 {
		add("errors", "Tool failure rate", fmt.Sprintf("%.1f%%", 100*float64(t.Errors)/float64(t.ToolCalls)), compact(t.Errors)+" failed results — every one a lesson")
	}
	return out, nil, nil
}

// sessionRef names a session for people: its title and project. The id travels separately, as a link.
func sessionRef(s store.Session) string {
	title := s.Title
	if title == "" {
		title = "Untitled session"
	}
	if s.Cwd != "" {
		return title + " · " + lastPath(s.Cwd)
	}
	return title
}

func plural(n int64, unit string) string {
	if n == 1 {
		return "1 " + unit
	}
	return strconv.FormatInt(n, 10) + " " + unit + "s"
}

func compact(n int64) string {
	switch {
	case n >= 1_000_000_000:
		return trimZero(fmt.Sprintf("%.1f", float64(n)/1e9)) + "B"
	case n >= 1_000_000:
		return trimZero(fmt.Sprintf("%.1f", float64(n)/1e6)) + "M"
	case n >= 10_000:
		return trimZero(fmt.Sprintf("%.1f", float64(n)/1e3)) + "K"
	}
	return strconv.FormatInt(n, 10)
}

func trimZero(s string) string { return strings.TrimSuffix(s, ".0") }

// dollars formats like the UI: "$4,411.42".
func dollars(micros int64) string {
	s := strconv.FormatFloat(float64(micros)/1e6, 'f', 2, 64)
	whole, cents, _ := strings.Cut(s, ".")
	sign := ""
	if strings.HasPrefix(whole, "-") {
		sign, whole = "-", whole[1:]
	}
	for i := len(whole) - 3; i > 0; i -= 3 {
		whole = whole[:i] + "," + whole[i:]
	}
	return sign + "$" + whole + "." + cents
}

func duration(ms int64) string {
	d := time.Duration(ms) * time.Millisecond
	switch {
	case d >= 48*time.Hour:
		return fmt.Sprintf("%dd %dh", int(d.Hours())/24, int(d.Hours())%24)
	case d >= time.Hour:
		return fmt.Sprintf("%dh %dm", int(d.Hours()), int(d.Minutes())%60)
	}
	return fmt.Sprintf("%dm", int(d.Minutes()))
}

func humanDay(day string, loc *time.Location) string {
	t, err := time.ParseInLocation("2006-01-02", day, loc)
	if err != nil {
		return day
	}
	return t.Format("Mon 2 Jan 2006")
}

func lastPath(p string) string {
	p = strings.TrimRight(p, "/")
	if i := strings.LastIndexByte(p, '/'); i >= 0 && i < len(p)-1 {
		return p[i+1:]
	}
	return p
}
