package api

import (
	"vigil/internal/update"

	"encoding/json"
	"io"
	"net/http"
	"strings"

	"vigil/internal/awake"
	"vigil/internal/pricing"
)

type pricesView struct {
	Path      string          `json:"path"`
	Editable  bool            `json:"editable"`
	Overrides []pricing.Entry `json:"overrides"`
	Bundled   []pricing.Entry `json:"bundled"`
}

func (s *Server) pricesView() pricesView {
	return pricesView{Path: s.PricesPath, Editable: s.PricesPath != "", Overrides: s.Prices.Overrides(), Bundled: s.Prices.Bundled()}
}

func (s *Server) getPrices(*http.Request) (any, *meta, error) {
	return s.pricesView(), nil, nil
}

// putPrices replaces the user's price overrides, saves them and recomputes every stored cost.
func (s *Server) putPrices(r *http.Request) (any, *meta, error) {
	if s.PricesPath == "" {
		return nil, nil, errBadRequest("prices are read-only in this configuration")
	}
	var body struct {
		Models *[]pricing.Entry `json:"models"`
	}
	dec := json.NewDecoder(io.LimitReader(r.Body, 256<<10))
	dec.DisallowUnknownFields()
	if err := dec.Decode(&body); err != nil || body.Models == nil {
		return nil, nil, errBadRequest(`body must be {"models": [{"match", "provider", "input", "output", "cache_read", "cache_write"}]}`)
	}
	clean, err := pricing.Normalize(*body.Models)
	if err != nil {
		return nil, nil, errBadRequest(err.Error())
	}
	if err := pricing.Save(s.PricesPath, clean); err != nil {
		return nil, nil, err
	}
	if err := s.Prices.SetOverrides(clean); err != nil {
		return nil, nil, err
	}
	if err := s.Store.Reprice(r.Context()); err != nil {
		return nil, nil, err
	}
	if err := s.Store.SetMeta(r.Context(), "prices_fingerprint", s.Prices.Fingerprint()); err != nil {
		return nil, nil, err
	}
	s.Log.Info("prices updated", "overrides", len(clean))
	s.Hub.Publish(Event{Name: "prices", Data: map[string]any{"overrides": len(clean)}})
	return s.pricesView(), nil, nil
}

func (s *Server) getMachine(*http.Request) (any, *meta, error) {
	if s.Machine == nil {
		return nil, nil, errNotFound("machine identity is not configured")
	}
	m, err := s.Machine()
	return m, nil, err
}

// putMachine renames this machine. The id cannot be changed.
func (s *Server) putMachine(r *http.Request) (any, *meta, error) {
	if s.RenameMachine == nil {
		return nil, nil, errNotFound("machine identity is not configured")
	}
	var body struct {
		Name *string `json:"name"`
	}
	dec := json.NewDecoder(io.LimitReader(r.Body, 4<<10))
	dec.DisallowUnknownFields()
	if err := dec.Decode(&body); err != nil || body.Name == nil {
		return nil, nil, errBadRequest(`body must be {"name": "…"}`)
	}
	name := strings.TrimSpace(*body.Name)
	if name == "" || len(name) > 60 || strings.ContainsAny(name, "\n\r\t") {
		return nil, nil, errBadRequest("name must be 1 to 60 characters on one line")
	}
	m, err := s.RenameMachine(name)
	return m, nil, err
}

// Awake is the keep-awake setting and its current effect.
type Awake interface {
	Status() awake.Status
	SetEnabled(on bool) error
}

func (s *Server) getAwake(*http.Request) (any, *meta, error) {
	if s.Awake == nil {
		return awake.Status{Detail: "Not available in this configuration."}, nil, nil
	}
	return s.Awake.Status(), nil, nil
}

func (s *Server) putAwake(r *http.Request) (any, *meta, error) {
	if s.Awake == nil {
		return nil, nil, errBadRequest("keeping the computer awake is not available in this configuration")
	}
	var body struct {
		Enabled *bool `json:"enabled"`
	}
	dec := json.NewDecoder(io.LimitReader(r.Body, 4<<10))
	dec.DisallowUnknownFields()
	if err := dec.Decode(&body); err != nil || body.Enabled == nil {
		return nil, nil, errBadRequest(`body must be {"enabled": true|false}`)
	}
	if err := s.Awake.SetEnabled(*body.Enabled); err != nil {
		return nil, nil, err
	}
	s.Log.Info("keep awake changed", "enabled", *body.Enabled)
	return s.Awake.Status(), nil, nil
}

// Updates is the opt-in check for a newer Vigil (see the update package).
type Updates interface {
	Status() update.Status
	SetEnabled(on bool) error
}

func (s *Server) getUpdates(*http.Request) (any, *meta, error) {
	if s.Updates == nil {
		return nil, nil, errNotFound("update checks are not available in this build")
	}
	return s.Updates.Status(), nil, nil
}

// putUpdates turns the daily update check on or off. Off is the default: Vigil makes no outbound calls unless the
// user turns this on.
func (s *Server) putUpdates(r *http.Request) (any, *meta, error) {
	if s.Updates == nil {
		return nil, nil, errBadRequest("update checks are not available in this build")
	}
	var body struct {
		Enabled *bool `json:"enabled"`
	}
	dec := json.NewDecoder(io.LimitReader(r.Body, 4<<10))
	dec.DisallowUnknownFields()
	if err := dec.Decode(&body); err != nil || body.Enabled == nil {
		return nil, nil, errBadRequest(`body must be {"enabled": true|false}`)
	}
	if err := s.Updates.SetEnabled(*body.Enabled); err != nil {
		return nil, nil, err
	}
	s.Log.Info("update check changed", "enabled", *body.Enabled)
	return s.Updates.Status(), nil, nil
}
