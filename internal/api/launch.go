package api

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"strings"

	"vigil/internal/launch"
)

// Launcher starts new agent sessions. It is nil when starting sessions is turned off.
type Launcher interface {
	Tools(ctx context.Context) []launch.ToolStatus
	Launch(ctx context.Context, req launch.Request) (launch.Result, error)
}

func (s *Server) launchTools(r *http.Request) (any, *meta, error) {
	if s.Launcher == nil {
		return []launch.ToolStatus{}, nil, nil
	}
	return s.Launcher.Tools(r.Context()), nil, nil
}

// launchSession starts an agent in a new tmux session. Like every write it needs the token and the write header,
// and the server only answers same-origin loopback requests, so another web page cannot call it.
func (s *Server) launchSession(r *http.Request) (any, *meta, error) {
	if s.Launcher == nil {
		return nil, nil, errBadRequest("starting sessions is not available in this configuration")
	}
	var req launch.Request
	dec := json.NewDecoder(io.LimitReader(r.Body, launch.MaxPrompt+4<<10))
	dec.DisallowUnknownFields()
	if err := dec.Decode(&req); err != nil {
		return nil, nil, errBadRequest(`body must be {"tool", "cwd", "prompt"?, "open_terminal"?}`)
	}
	res, err := s.Launcher.Launch(r.Context(), req)
	if errors.Is(err, launch.ErrInvalid) {
		return nil, nil, errBadRequest(strings.TrimPrefix(err.Error(), "launch: "))
	}
	if err != nil {
		return nil, nil, err
	}
	// The prompt is the user's text and is not logged.
	s.Log.Info("session started", "tool", req.Tool, "cwd", req.Cwd, "tmux_session", res.TmuxSession, "terminal_opened", res.TerminalOpened)
	return res, nil, nil
}
