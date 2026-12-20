package api

import (
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"os"
	"strconv"
	"strings"
	"time"

	"vigil/internal/source"
	"vigil/internal/store"
)

func (s *Server) health(r *http.Request) (any, *meta, error) {
	sessions, messages, _, err := s.Store.Counts(r.Context())
	if err != nil {
		return nil, nil, err
	}
	out := map[string]any{"ok": true, "version": s.Version, "vault_records": s.Vault.LastSeq(), "sessions": sessions, "messages": messages,
		"ingest": map[string]any{"backfilling": s.Ingest.Backfilling(), "last_batch_at": s.Ingest.LastBatchAt()}}
	if s.Machine != nil {
		m, err := s.Machine()
		if err != nil {
			return nil, nil, err
		}
		out["machine"] = m
	}
	if s.Updates != nil {
		out["update"] = s.Updates.Status()
	}
	return out, nil, nil
}

func (s *Server) listSessions(r *http.Request) (any, *meta, error) {
	q := r.URL.Query()
	limit, err := qLimit(r)
	if err != nil {
		return nil, nil, err
	}
	from, err := qInt(r, "from")
	if err != nil {
		return nil, nil, err
	}
	to, err := qInt(r, "to")
	if err != nil {
		return nil, nil, err
	}
	if limit == 0 {
		limit = 100
	}
	f := store.SessionFilter{Source: q.Get("source"), Model: q.Get("model"), Project: q.Get("project"), Title: q.Get("q"), Client: q.Get("client"),
		From: from, To: to, Archived: q.Get("archived") == "1", Subagents: q.Get("subagents") == "1", HasErrors: q.Get("errors") == "1", Limit: limit}
	if c := q.Get("cursor"); c != "" {
		at, id, ok := strings.Cut(c, "|")
		n, perr := strconv.ParseInt(at, 10, 64)
		if !ok || perr != nil || id == "" {
			return nil, nil, errBadRequest("cursor is not valid")
		}
		f.BeforeLastAt, f.BeforeID = n, id
	}
	out, err := s.Store.ListSessions(r.Context(), f)
	if err != nil {
		return nil, nil, err
	}
	m := &meta{}
	if len(out) == limit {
		last := out[len(out)-1]
		m.NextCursor = strconv.FormatInt(last.LastAt, 10) + "|" + last.ID
	}
	return out, m, nil
}

func (s *Server) getSession(r *http.Request) (any, *meta, error) {
	ss, err := s.Store.GetSession(r.Context(), r.PathValue("id"))
	if err != nil {
		return nil, nil, err
	}
	kids, err := s.Store.Children(r.Context(), ss.ID)
	if err != nil {
		return nil, nil, err
	}
	return map[string]any{"session": ss, "children": kids}, nil, nil
}

func (s *Server) patchSession(r *http.Request) (any, *meta, error) {
	var body struct {
		Archived *bool `json:"archived"`
	}
	dec := json.NewDecoder(io.LimitReader(r.Body, 4<<10))
	dec.DisallowUnknownFields()
	if err := dec.Decode(&body); err != nil || body.Archived == nil {
		return nil, nil, errBadRequest(`body must be {"archived": true|false}`)
	}
	id := r.PathValue("id")
	if err := s.Store.SetArchived(r.Context(), id, *body.Archived); err != nil {
		return nil, nil, err
	}
	ss, err := s.Store.GetSession(r.Context(), id)
	if err != nil {
		return nil, nil, err
	}
	s.Hub.Publish(Event{Name: "sessions", Data: map[string]any{"ids": []string{id}, "new_messages": 0}})
	return ss, nil, nil
}

func (s *Server) listMessages(r *http.Request) (any, *meta, error) {
	after, err := qInt(r, "after")
	if err != nil {
		return nil, nil, err
	}
	limit, err := qLimit(r)
	if err != nil {
		return nil, nil, err
	}
	if limit == 0 {
		limit = 200
	}
	id := r.PathValue("id")
	if _, err := s.Store.GetSession(r.Context(), id); err != nil {
		return nil, nil, err
	}
	tail, err := qInt(r, "tail")
	if err != nil {
		return nil, nil, err
	}
	if tail > 0 {
		if after > 0 {
			return nil, nil, errBadRequest("use either tail or after, not both")
		}
		out, err := s.Store.TailMessages(r.Context(), id, int(min(tail, store.MaxLimit)))
		return out, nil, err
	}
	out, err := s.Store.ListMessages(r.Context(), id, after, limit)
	if err != nil {
		return nil, nil, err
	}
	m := &meta{}
	if len(out) == limit {
		m.NextCursor = strconv.FormatInt(out[len(out)-1].Seq, 10)
	}
	return out, m, nil
}

func (s *Server) raw(r *http.Request) (any, *meta, error) {
	seq, err := strconv.ParseUint(r.PathValue("seq"), 10, 64)
	if err != nil {
		return nil, nil, errBadRequest("sequence must be a positive integer")
	}
	rec, err := s.Vault.Get(seq)
	if err != nil {
		return nil, nil, err
	}
	return map[string]any{"seq": rec.Seq, "source": rec.Source, "locator": rec.Locator, "key": rec.Key,
		"observed_at": rec.ObservedAt.UnixMilli(), "raw": string(rec.Raw)}, nil, nil
}

func (s *Server) search(r *http.Request) (any, *meta, error) {
	q := r.URL.Query()
	if strings.TrimSpace(q.Get("q")) == "" {
		return nil, nil, errBadRequest("q is required")
	}
	if len(q.Get("q")) > 500 {
		return nil, nil, errBadRequest("q is too long")
	}
	limit, err := qLimit(r)
	if err != nil {
		return nil, nil, err
	}
	rg, err := qRange(r)
	if err != nil {
		return nil, nil, err
	}
	sort := q.Get("sort")
	if sort != "" && sort != "relevance" && sort != store.SortNewest {
		return nil, nil, errBadRequest(`sort must be "relevance" or "newest"`)
	}
	out, err := s.Store.Search(r.Context(), q.Get("q"), store.SearchFilter{Source: rg.Source, Project: rg.Project, Kind: q.Get("kind"), From: rg.From, To: rg.To,
		Limit: limit, Sort: sort})
	return out, nil, err
}

func (s *Server) projects(r *http.Request) (any, *meta, error) {
	out, err := s.Store.Projects(r.Context(), 0)
	return out, nil, err
}

type sourceView struct {
	ID       string `json:"id"`
	Name     string `json:"name"`
	Provider string `json:"provider"`
	Status   string `json:"status"`
	Detail   string `json:"detail"`
	Verified bool   `json:"verified"`
	Sessions int64  `json:"sessions"`
	Messages int64  `json:"messages"`
	LastAt   int64  `json:"last_at"`
	// Kind is "transcripts" for adapters that read conversations, "metadata" for adapters that only tag sessions
	// another adapter reads; for those the counts are the sessions they tag.
	Kind string `json:"kind"`
}

func (s *Server) sources(r *http.Request) (any, *meta, error) {
	stats, err := s.Store.Sources(r.Context())
	if err != nil {
		return nil, nil, err
	}
	by := map[string]store.SourceStat{}
	for _, st := range stats {
		by[st.Source] = st
	}
	clients, err := s.Store.Clients(r.Context())
	if err != nil {
		return nil, nil, err
	}
	byClient := map[string]store.SourceStat{}
	for _, st := range clients {
		byClient[st.Source] = st
	}
	out := make([]sourceView, 0, len(s.Sources))
	for _, src := range s.Sources {
		info, st, kind := src.Info(), by[src.Info().ID], "transcripts"
		if t, ok := src.(source.Tagger); ok {
			st, kind = byClient[t.Client()], "metadata"
		}
		v := sourceView{ID: info.ID, Name: info.Name, Provider: info.Provider, Verified: info.Verified, Detail: src.Root(),
			Sessions: st.Sessions, Messages: st.Messages, LastAt: st.LastAt, Status: "ok", Kind: kind}
		if msg := s.Ingest.SourceError(info.ID); msg != "" {
			v.Status, v.Detail = "error", msg
		} else if st.Sessions == 0 {
			v.Status = "no_data"
			if _, err := os.Stat(src.Root()); errors.Is(err, os.ErrNotExist) {
				v.Detail = src.Root() + " (not found)"
			}
		}
		out = append(out, v)
	}
	return out, nil, nil
}

func (s *Server) models(r *http.Request) (any, *meta, error) {
	ids, err := s.Store.Models(r.Context())
	if err != nil {
		return nil, nil, err
	}
	type modelView struct {
		ID       string `json:"id"`
		Provider string `json:"provider"`
		Priced   bool   `json:"priced"`
	}
	out := make([]modelView, 0, len(ids))
	for _, id := range ids {
		_, priced := s.Prices.Lookup(id)
		out = append(out, modelView{ID: id, Provider: s.Prices.Provider(id), Priced: priced})
	}
	return out, nil, nil
}

// ---- vault ----

type verifyResult struct {
	At       int64    `json:"at"`
	OK       bool     `json:"ok"`
	Segments int      `json:"segments"`
	Records  uint64   `json:"records"`
	Problems []string `json:"problems"`
}

type snapshotResult struct {
	At   int64  `json:"at"`
	Path string `json:"path"`
}

func (s *Server) vaultStatus(r *http.Request) (any, *meta, error) {
	ctx := r.Context()
	sessions, messages, parts, err := s.Store.Counts(ctx)
	if err != nil {
		return nil, nil, err
	}
	var bytes int64
	for _, suffix := range []string{"", "-wal"} {
		if fi, err := os.Stat(s.Store.Path() + suffix); err == nil {
			bytes += fi.Size()
		}
	}
	out := map[string]any{"dir": s.DataDir, "vault": s.Vault.Stats(),
		"index":       map[string]any{"sessions": sessions, "messages": messages, "parts": parts, "bytes": bytes},
		"last_verify": nil, "last_snapshot": nil}
	if v, err := s.Store.Meta(ctx, "last_verify"); err != nil {
		return nil, nil, err
	} else if v != "" {
		var vr verifyResult
		if json.Unmarshal([]byte(v), &vr) == nil {
			out["last_verify"] = vr
		}
	}
	if v, err := s.Store.Meta(ctx, "last_snapshot"); err != nil {
		return nil, nil, err
	} else if v != "" {
		var sr snapshotResult
		if json.Unmarshal([]byte(v), &sr) == nil {
			out["last_snapshot"] = sr
		}
	}
	return out, nil, nil
}

func (s *Server) vaultVerify(r *http.Request) (any, *meta, error) {
	rep, err := s.Vault.Verify()
	if err != nil {
		return nil, nil, err
	}
	res := verifyResult{At: time.Now().UnixMilli(), OK: rep.OK(), Segments: rep.Segments, Records: rep.Records, Problems: rep.Problems}
	if res.Problems == nil {
		res.Problems = []string{}
	}
	if check, err := s.Store.IntegrityCheck(r.Context()); err != nil {
		return nil, nil, err
	} else if check != "ok" {
		res.OK = false
		res.Problems = append(res.Problems, "index integrity check: "+check)
	}
	b, err := json.Marshal(res)
	if err != nil {
		return nil, nil, err
	}
	if err := s.Store.SetMeta(r.Context(), "last_verify", string(b)); err != nil {
		return nil, nil, err
	}
	return res, nil, nil
}

func (s *Server) vaultSnapshot(r *http.Request) (any, *meta, error) {
	if s.Snapshot == nil {
		return nil, nil, errBadRequest("snapshots are not configured")
	}
	path, err := s.Snapshot(r.Context())
	if err != nil {
		return nil, nil, err
	}
	return snapshotResult{At: time.Now().UnixMilli(), Path: path}, nil, nil
}
