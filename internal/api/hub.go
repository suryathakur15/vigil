package api

import (
	"encoding/json"
	"fmt"
	"net/http"
	"sync"
	"time"
)

// Event is one server-sent event.
type Event struct {
	Name string
	Data any
}

// Hub fans events out to connected clients. A slow client is dropped; it never blocks the publisher.
type Hub struct {
	mu   sync.Mutex
	subs map[chan Event]struct{}
}

// NewHub returns an empty hub.
func NewHub() *Hub { return &Hub{subs: map[chan Event]struct{}{}} }

// Publish sends an event to every subscriber without blocking.
func (h *Hub) Publish(e Event) {
	h.mu.Lock()
	defer h.mu.Unlock()
	for ch := range h.subs {
		select {
		case ch <- e:
		default: // subscriber is not keeping up: disconnect it; the browser reconnects and refetches
			delete(h.subs, ch)
			close(ch)
		}
	}
}

func (h *Hub) subscribe() chan Event {
	ch := make(chan Event, 64)
	h.mu.Lock()
	h.subs[ch] = struct{}{}
	h.mu.Unlock()
	return ch
}

func (h *Hub) unsubscribe(ch chan Event) {
	h.mu.Lock()
	if _, ok := h.subs[ch]; ok {
		delete(h.subs, ch)
		close(ch)
	}
	h.mu.Unlock()
}

func (s *Server) stream(w http.ResponseWriter, r *http.Request) {
	if !s.authorized(r) {
		writeError(w, errUnauthorized)
		return
	}
	fl, ok := w.(http.Flusher)
	if !ok {
		writeError(w, &apiError{status: http.StatusInternalServerError, Code: "internal", Message: "streaming is not supported"})
		return
	}
	w.Header().Set("Content-Type", "text/event-stream")
	w.Header().Set("Cache-Control", "no-store")
	w.Header().Set("X-Accel-Buffering", "no")
	send := func(e Event) bool {
		b, err := json.Marshal(e.Data)
		if err != nil {
			s.Log.Error("encode event", "event", e.Name, "error", err)
			return true
		}
		if _, err := fmt.Fprintf(w, "event: %s\ndata: %s\n\n", e.Name, b); err != nil {
			return false
		}
		fl.Flush()
		return true
	}
	ch := s.Hub.subscribe()
	defer s.Hub.unsubscribe(ch)
	if !send(Event{Name: "hello", Data: map[string]string{"version": s.Version}}) {
		return
	}
	ping := time.NewTicker(20 * time.Second)
	defer ping.Stop()
	progress := time.NewTicker(time.Second)
	defer progress.Stop()
	wasBackfilling := true
	for {
		select {
		case <-r.Context().Done():
			return
		case e, open := <-ch:
			if !open || !send(e) {
				return
			}
		case <-progress.C:
			now := s.Ingest.Backfilling()
			if now || wasBackfilling {
				if !send(Event{Name: "ingest", Data: map[string]any{"backfilling": now, "vault_records": s.Vault.LastSeq()}}) {
					return
				}
			}
			wasBackfilling = now
		case <-ping.C:
			if _, err := fmt.Fprint(w, ": ping\n\n"); err != nil {
				return
			}
			fl.Flush()
		}
	}
}
