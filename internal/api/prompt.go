package api

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"strings"

	"vigil/internal/prompt"
)

// Prompter sends prompts into existing sessions. It is nil when that is turned off.
type Prompter interface {
	Start(ctx context.Context, t prompt.Target, req prompt.Request) (prompt.Run, error)
	Get(id string) (prompt.Run, error)
	ForSession(sessionID string) []prompt.Run
	Cancel(id string) error
	// Answer gives the user's decision on a tool call the run is waiting on.
	Answer(runID, requestID string, a prompt.Answer) error
	// List returns every remembered run, newest first, without events.
	List() []prompt.Run
}

// PromptEvent is the stream event name for prompt run updates.
const PromptEvent = "prompt_run"

func errConflict(msg string) *apiError {
	return &apiError{status: http.StatusConflict, Code: "conflict", Message: msg}
}

func promptError(err error) error {
	switch {
	case errors.Is(err, prompt.ErrInvalid):
		return errBadRequest(strings.TrimPrefix(err.Error(), "prompt: "))
	case errors.Is(err, prompt.ErrActive):
		return &apiError{status: http.StatusConflict, Code: "session_active", Message: strings.TrimPrefix(err.Error(), "prompt session active: ")}
	case errors.Is(err, prompt.ErrConflict):
		return errConflict(strings.TrimPrefix(err.Error(), "prompt conflict: "))
	case errors.Is(err, prompt.ErrNoRun):
		return errNotFound("no such prompt run")
	}
	return err
}

// sendPrompt resumes a session headless with a new prompt. Like every write it needs the token and the write header,
// and the server only answers same-origin loopback requests, so another web page cannot call it. The session's
// folder and id come from Vigil's own index, never from the request.
func (s *Server) sendPrompt(r *http.Request) (any, *meta, error) {
	if s.Prompter == nil {
		return nil, nil, errBadRequest("sending prompts is not available in this configuration")
	}
	ss, err := s.Store.GetSession(r.Context(), r.PathValue("id"))
	if err != nil {
		return nil, nil, err
	}
	var req prompt.Request
	dec := json.NewDecoder(io.LimitReader(r.Body, prompt.MaxBody))
	dec.DisallowUnknownFields()
	if err := dec.Decode(&req); err != nil {
		return nil, nil, errBadRequest(`body must be {"prompt", "permission_mode"?, "model"?, "effort"?, "budget_usd"?, "images"?, "force"?}`)
	}
	run, err := s.Prompter.Start(r.Context(), prompt.Target{SessionID: ss.ID, Source: ss.Source, NativeID: ss.NativeID,
		Cwd: ss.Cwd, LastAt: ss.LastAt}, req)
	if err != nil {
		return nil, nil, promptError(err)
	}
	return run, nil, nil
}

func (s *Server) sessionPromptRuns(r *http.Request) (any, *meta, error) {
	if s.Prompter == nil {
		return []prompt.Run{}, nil, nil
	}
	return s.Prompter.ForSession(r.PathValue("id")), nil, nil
}

// listPromptRuns returns every run Vigil remembers, newest first, without events: the page uses it to find runs that
// are waiting for an approval, whichever session they are in.
func (s *Server) listPromptRuns(*http.Request) (any, *meta, error) {
	if s.Prompter == nil {
		return []prompt.Run{}, nil, nil
	}
	return s.Prompter.List(), nil, nil
}

func (s *Server) getPromptRun(r *http.Request) (any, *meta, error) {
	if s.Prompter == nil {
		return nil, nil, errNotFound("no such prompt run")
	}
	run, err := s.Prompter.Get(r.PathValue("id"))
	if err != nil {
		return nil, nil, promptError(err)
	}
	return run, nil, nil
}

func (s *Server) cancelPromptRun(r *http.Request) (any, *meta, error) {
	if s.Prompter == nil {
		return nil, nil, errNotFound("no such prompt run")
	}
	if err := s.Prompter.Cancel(r.PathValue("id")); err != nil {
		return nil, nil, promptError(err)
	}
	run, err := s.Prompter.Get(r.PathValue("id"))
	if err != nil {
		return nil, nil, promptError(err)
	}
	return run, nil, nil
}

// answerPromptRun answers a tool call the agent asked approval for: {"request_id", "decision": "allow" |
// "allow_always" | "deny", "rule"?, "scope"?}. Like every write it needs the token and the write header.
func (s *Server) answerPromptRun(r *http.Request) (any, *meta, error) {
	if s.Prompter == nil {
		return nil, nil, errNotFound("no such prompt run")
	}
	var body struct {
		RequestID string `json:"request_id"`
		prompt.Answer
	}
	dec := json.NewDecoder(io.LimitReader(r.Body, 4<<10))
	dec.DisallowUnknownFields()
	if err := dec.Decode(&body); err != nil || body.RequestID == "" {
		return nil, nil, errBadRequest(`body must be {"request_id", "decision": "allow" | "allow_always" | "deny", "rule"?, "scope"?: "project" | "user"}`)
	}
	if err := s.Prompter.Answer(r.PathValue("id"), body.RequestID, body.Answer); err != nil {
		return nil, nil, promptError(err)
	}
	run, err := s.Prompter.Get(r.PathValue("id"))
	if err != nil {
		return nil, nil, promptError(err)
	}
	return run, nil, nil
}
