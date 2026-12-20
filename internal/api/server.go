// Package api serves the JSON API, the live event stream and the embedded web UI on loopback.
package api

import (
	"context"
	"crypto/subtle"
	"encoding/json"
	"errors"
	"io/fs"
	"log/slog"
	"net"
	"net/http"
	"strconv"
	"strings"
	"time"

	"vigil/internal/ops"
	"vigil/internal/pricing"
	"vigil/internal/source"
	"vigil/internal/store"
	"vigil/internal/vault"
)

// IngestStatus reports ingest progress.
type IngestStatus interface {
	Backfilling() bool
	SourceError(id string) string
	LastBatchAt() int64
}

// Deps is everything the server needs.
type Deps struct {
	Store   *store.Store
	Vault   *vault.Vault
	Sources []source.Source
	Ingest  IngestStatus
	Prices  *pricing.Table
	Hub     *Hub
	UI      fs.FS // built web UI; nil serves the API only
	Version string
	Token   string
	DataDir string
	// Awake keeps the computer from sleeping while agents work; nil turns the setting off.
	Awake Awake
	// Updates is the opt-in check for a newer Vigil; nil for development builds or when VIGIL_NO_UPDATE_CHECK is set.
	Updates Updates
	// Launcher starts new agent sessions; nil turns that off.
	Launcher Launcher
	// Prompter sends prompts into existing sessions; nil turns that off.
	Prompter Prompter
	// Machine returns this machine's identity; RenameMachine changes its display name. Both may be nil in tests.
	Machine       func() (ops.Machine, error)
	RenameMachine func(name string) (ops.Machine, error)
	// PricesPath is the user's price override file; empty makes prices read-only.
	PricesPath string
	Snapshot   func(ctx context.Context) (string, error)
	Log        *slog.Logger
}

// Server is the HTTP server.
type Server struct {
	Deps
	mux *http.ServeMux
}

// New builds the server and its routes.
func New(d Deps) *Server {
	s := &Server{Deps: d, mux: http.NewServeMux()}
	api := func(pattern string, h func(*http.Request) (any, *meta, error)) {
		method, path, _ := strings.Cut(pattern, " ")
		s.mux.HandleFunc(method+" /api/v1"+path, func(w http.ResponseWriter, r *http.Request) {
			if !s.authorized(r) {
				writeError(w, errUnauthorized)
				return
			}
			if r.Method != http.MethodGet && r.Header.Get("X-Vigil-Request") != "1" {
				writeError(w, errForbidden)
				return
			}
			data, m, err := h(r)
			if err != nil {
				s.fail(w, r, err)
				return
			}
			writeJSON(w, http.StatusOK, envelope{Data: data, Meta: m})
		})
	}
	s.mux.HandleFunc("GET /api/v1/bootstrap", s.bootstrap)
	s.mux.HandleFunc("GET /api/v1/stream", s.stream)
	api("GET /health", s.health)
	api("GET /sessions", s.listSessions)
	api("GET /sessions/{id}", s.getSession)
	api("PATCH /sessions/{id}", s.patchSession)
	api("GET /sessions/{id}/messages", s.listMessages)
	api("GET /raw/{seq}", s.raw)
	api("GET /search", s.search)
	api("GET /analytics/overview", s.overview)
	api("GET /analytics/timeseries", s.timeseries)
	api("GET /analytics/breakdown", s.breakdown)
	api("GET /analytics/tools", s.tools)
	api("GET /analytics/heatmap", s.heatmap)
	api("GET /analytics/hours", s.hours)
	api("GET /facts", s.facts)
	api("GET /projects", s.projects)
	api("GET /sources", s.sources)
	api("GET /models", s.models)
	api("GET /launch/tools", s.launchTools)
	api("POST /launch", s.launchSession)
	api("POST /sessions/{id}/prompt", s.sendPrompt)
	api("GET /sessions/{id}/prompt-runs", s.sessionPromptRuns)
	api("GET /prompt-runs", s.listPromptRuns)
	api("GET /prompt-runs/{id}", s.getPromptRun)
	api("POST /prompt-runs/{id}/cancel", s.cancelPromptRun)
	api("POST /prompt-runs/{id}/approve", s.answerPromptRun)
	api("GET /settings/awake", s.getAwake)
	api("PUT /settings/awake", s.putAwake)
	api("GET /settings/updates", s.getUpdates)
	api("PUT /settings/updates", s.putUpdates)
	api("GET /settings/machine", s.getMachine)
	api("PUT /settings/machine", s.putMachine)
	api("GET /settings/prices", s.getPrices)
	api("PUT /settings/prices", s.putPrices)
	api("GET /vault/status", s.vaultStatus)
	api("POST /vault/verify", s.vaultVerify)
	api("POST /vault/snapshot", s.vaultSnapshot)
	s.mux.HandleFunc("/api/", func(w http.ResponseWriter, _ *http.Request) { writeError(w, errNotFound("no such route")) })
	s.mux.HandleFunc("/", s.ui)
	return s
}

// ServeHTTP applies the checks every request must pass: loopback Host (blocks DNS rebinding) and same-origin.
func (s *Server) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	if !loopbackHost(r.Host) {
		writeError(w, errForbidden)
		return
	}
	if o := r.Header.Get("Origin"); o != "" && !sameOrigin(o, r.Host) {
		writeError(w, errForbidden)
		return
	}
	w.Header().Set("X-Content-Type-Options", "nosniff")
	w.Header().Set("Referrer-Policy", "no-referrer")
	w.Header().Set("X-Frame-Options", "DENY")
	s.mux.ServeHTTP(w, r)
}

func loopbackHost(hostport string) bool {
	host := hostport
	if h, _, err := net.SplitHostPort(hostport); err == nil {
		host = h
	}
	host = strings.Trim(host, "[]")
	if host == "localhost" {
		return true
	}
	ip := net.ParseIP(host)
	return ip != nil && ip.IsLoopback()
}

func sameOrigin(origin, host string) bool {
	return origin == "http://"+host
}

func (s *Server) authorized(r *http.Request) bool {
	got := strings.TrimPrefix(r.Header.Get("Authorization"), "Bearer ")
	if got == "" && r.URL.Path == "/api/v1/stream" {
		got = r.URL.Query().Get("token") // EventSource cannot set headers
	}
	return s.Token != "" && subtle.ConstantTimeCompare([]byte(got), []byte(s.Token)) == 1
}

type meta struct {
	NextCursor string `json:"next_cursor"`
}

type apiError struct {
	status  int
	Code    string `json:"code"`
	Message string `json:"message"`
}

func (e *apiError) Error() string { return e.Message }

var (
	errUnauthorized = &apiError{status: http.StatusUnauthorized, Code: "unauthorized", Message: "missing or wrong token"}
	errForbidden    = &apiError{status: http.StatusForbidden, Code: "forbidden", Message: "request not allowed"}
)

func errNotFound(msg string) *apiError {
	return &apiError{status: http.StatusNotFound, Code: "not_found", Message: msg}
}

func errBadRequest(msg string) *apiError {
	return &apiError{status: http.StatusBadRequest, Code: "bad_request", Message: msg}
}

type envelope struct {
	Data  any       `json:"data"`
	Error *apiError `json:"error"`
	Meta  *meta     `json:"meta"`
}

func writeJSON(w http.ResponseWriter, status int, env envelope) {
	if env.Meta == nil {
		env.Meta = &meta{}
	}
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.Header().Set("Cache-Control", "no-store")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(env) // the client went away; nothing useful to do
}

func writeError(w http.ResponseWriter, e *apiError) {
	writeJSON(w, e.status, envelope{Error: e})
}

// fail maps an error to a response. Internal details go to the log, never to the client.
func (s *Server) fail(w http.ResponseWriter, r *http.Request, err error) {
	var ae *apiError
	switch {
	case errors.As(err, &ae):
		writeError(w, ae)
	case errors.Is(err, store.ErrNoSession), errors.Is(err, vault.ErrNotFound):
		writeError(w, errNotFound("not found"))
	case errors.Is(err, context.Canceled):
		// client disconnected
	default:
		s.Log.Error("request failed", "method", r.Method, "path", r.URL.Path, "error", err)
		writeError(w, &apiError{status: http.StatusInternalServerError, Code: "internal", Message: "internal error; see the vigil log"})
	}
}

func (s *Server) bootstrap(w http.ResponseWriter, r *http.Request) {
	// Readable only by same-origin pages: no CORS headers are ever sent, and cross-origin requests carry an Origin
	// header that ServeHTTP rejects.
	if site := r.Header.Get("Sec-Fetch-Site"); site != "" && site != "same-origin" && site != "none" {
		writeError(w, errForbidden)
		return
	}
	writeJSON(w, http.StatusOK, envelope{Data: map[string]string{"token": s.Token, "version": s.Version}})
}

// ---- query helpers ----

func qInt(r *http.Request, name string) (int64, error) {
	v := r.URL.Query().Get(name)
	if v == "" {
		return 0, nil
	}
	n, err := strconv.ParseInt(v, 10, 64)
	if err != nil || n < 0 {
		return 0, errBadRequest(name + " must be a non-negative integer")
	}
	return n, nil
}

func qLimit(r *http.Request) (int, error) {
	n, err := qInt(r, "limit")
	if err != nil {
		return 0, err
	}
	if n > store.MaxLimit {
		n = store.MaxLimit
	}
	return int(n), nil
}

func qRange(r *http.Request) (store.Range, error) {
	from, err := qInt(r, "from")
	if err != nil {
		return store.Range{}, err
	}
	to, err := qInt(r, "to")
	if err != nil {
		return store.Range{}, err
	}
	q := r.URL.Query()
	return store.Range{From: from, To: to, Source: q.Get("source"), Model: q.Get("model"), Project: q.Get("project")}, nil
}

func qZone(r *http.Request) (*time.Location, error) {
	name := r.URL.Query().Get("tz")
	if name == "" {
		return time.Local, nil
	}
	loc, err := time.LoadLocation(name)
	if err != nil {
		return nil, errBadRequest("tz is not a known time zone")
	}
	return loc, nil
}

// ---- web UI ----

const csp = "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; connect-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'"

func (s *Server) ui(w http.ResponseWriter, r *http.Request) {
	if s.UI == nil {
		http.Error(w, "The web UI is not built into this binary. Run `make build`.", http.StatusNotFound)
		return
	}
	w.Header().Set("Content-Security-Policy", csp)
	path := strings.TrimPrefix(r.URL.Path, "/")
	if path == "" {
		path = "index.html"
	}
	if f, err := s.UI.Open(path); err == nil {
		st, serr := f.Stat()
		f.Close()
		if serr == nil && !st.IsDir() {
			if strings.HasPrefix(path, "assets/") {
				w.Header().Set("Cache-Control", "public, max-age=31536000, immutable")
			} else {
				w.Header().Set("Cache-Control", "no-cache")
			}
			http.ServeFileFS(w, r, s.UI, path)
			return
		}
	}
	w.Header().Set("Cache-Control", "no-cache")
	http.ServeFileFS(w, r, s.UI, "index.html") // client-side routes
}
