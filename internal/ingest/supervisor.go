package ingest

import (
	"context"
	"errors"
	"log/slog"
	"sync"
	"sync/atomic"
	"time"

	"vigil/internal/source"
)

// DefaultInterval is how often a source is scanned for changes.
const DefaultInterval = time.Second

// Supervisor scans every source on its interval.
type Supervisor struct {
	p           *Pipeline
	sources     []source.Source
	log         *slog.Logger
	interval    time.Duration
	backfilling atomic.Bool

	// OnBackfillDone, when set before Run, is called once after the first full pass over all sources.
	OnBackfillDone func()

	mu     sync.Mutex
	errors map[string]string // source id -> last scan error
}

// NewSupervisor returns a supervisor over the given sources, scanned in order.
func NewSupervisor(p *Pipeline, sources []source.Source, log *slog.Logger) *Supervisor {
	s := &Supervisor{p: p, sources: sources, log: log, interval: DefaultInterval, errors: map[string]string{}}
	s.backfilling.Store(true)
	return s
}

// Backfilling reports whether the first full pass over all sources is still running.
func (s *Supervisor) Backfilling() bool { return s.backfilling.Load() }

// SourceError returns the last scan error of a source, or "".
func (s *Supervisor) SourceError(id string) string {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.errors[id]
}

// Run replays any vault records the index missed, then scans until ctx is cancelled.
func (s *Supervisor) Run(ctx context.Context) error {
	n, err := s.p.Recover(ctx)
	if err != nil {
		return err
	}
	if n > 0 {
		s.log.Info("replayed vault records into index", "records", n)
	}
	next := make([]time.Time, len(s.sources))
	for {
		for i, src := range s.sources {
			if ctx.Err() != nil {
				return nil
			}
			if time.Now().Before(next[i]) {
				continue
			}
			s.scan(ctx, src)
			every := s.interval
			if p, ok := src.(source.Paced); ok {
				every = p.Interval()
			}
			next[i] = time.Now().Add(every)
		}
		if s.backfilling.CompareAndSwap(true, false) {
			s.log.Info("backfill complete")
			if s.OnBackfillDone != nil {
				s.OnBackfillDone()
			}
		}
		select {
		case <-ctx.Done():
			return nil
		case <-time.After(s.interval):
		}
	}
}

func (s *Supervisor) scan(ctx context.Context, src source.Source) {
	id := src.Info().ID
	err := s.p.ScanOnce(ctx, src)
	msg := ""
	if err != nil && !errors.Is(err, context.Canceled) {
		msg = err.Error()
	}
	s.mu.Lock()
	changed := s.errors[id] != msg
	s.errors[id] = msg
	s.mu.Unlock()
	if changed && msg != "" {
		s.log.Error("source scan failed", "source", id, "error", msg)
	}
}

// LastBatchAt returns when the last batch was committed, in unix ms.
func (s *Supervisor) LastBatchAt() int64 { return s.p.LastBatchAt() }
