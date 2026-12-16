// Package ingest moves records from sources into the vault and then the index.
//
// Order per record: read -> vault append -> fsync -> normalise -> index transaction (which also saves the source
// checkpoint and the vault position). A crash between any two steps is repaired by Recover on the next start.
package ingest

import (
	"context"
	"fmt"
	"log/slog"
	"sync"
	"sync/atomic"
	"time"

	"vigil/internal/source"
	"vigil/internal/store"
	"vigil/internal/vault"
)

// batchSize is how many records share one vault sync and one index transaction during backfill. Live tailing flushes at
// the end of every scan, so this does not delay new records.
const batchSize = 4000

// Pipeline is the single writer to the vault and the index.
type Pipeline struct {
	v       *vault.Vault
	st      *store.Store
	sources map[string]source.Source
	log     *slog.Logger
	onApply func(store.Result)

	mu        sync.Mutex
	pending   []vault.Record
	malformed atomic.Int64
	lastBatch atomic.Int64
}

// NewPipeline wires a pipeline. onApply is called after every committed batch and may be nil.
func NewPipeline(v *vault.Vault, st *store.Store, sources []source.Source, log *slog.Logger, onApply func(store.Result)) *Pipeline {
	p := &Pipeline{v: v, st: st, sources: map[string]source.Source{}, log: log, onApply: onApply}
	for _, s := range sources {
		p.sources[s.Info().ID] = s
	}
	return p
}

// Malformed returns how many records could not be parsed. They are still kept in the vault.
func (p *Pipeline) Malformed() int64 { return p.malformed.Load() }

// LastBatchAt returns when the last batch was committed, in unix ms.
func (p *Pipeline) LastBatchAt() int64 { return p.lastBatch.Load() }

// Emit appends one record to the vault. It becomes durable and indexed at the next Flush.
func (p *Pipeline) Emit(rec vault.Record) error {
	rec.ObservedAt = time.Now().UTC()
	p.mu.Lock()
	defer p.mu.Unlock()
	if err := p.v.Append(&rec); err != nil {
		return err
	}
	p.pending = append(p.pending, rec)
	if len(p.pending) >= batchSize {
		return p.flushLocked(context.Background())
	}
	return nil
}

// Flush makes pending records durable in the vault, then applies them to the index.
func (p *Pipeline) Flush(ctx context.Context) error {
	p.mu.Lock()
	defer p.mu.Unlock()
	return p.flushLocked(ctx)
}

func (p *Pipeline) flushLocked(ctx context.Context) error {
	if len(p.pending) == 0 {
		return nil
	}
	if err := p.v.Commit(); err != nil {
		return err
	}
	recs := p.pending
	p.pending = nil
	return p.apply(ctx, recs)
}

func (p *Pipeline) apply(ctx context.Context, recs []vault.Record) error {
	b := store.Batch{Checkpoints: map[[2]string]string{}, Items: make([]store.Item, 0, len(recs))}
	for _, rec := range recs {
		item := store.Item{VaultSeq: rec.Seq}
		if src, ok := p.sources[rec.Source]; ok {
			muts, err := src.Normalize(rec)
			if err != nil {
				p.malformed.Add(1)
				p.log.Warn("record kept in vault but not indexed", "seq", rec.Seq, "source", rec.Source, "error", err)
			}
			item.Muts = muts
		}
		if rec.Cursor != "" {
			b.Checkpoints[[2]string{rec.Source, rec.Locator}] = rec.Cursor
		}
		b.Items = append(b.Items, item)
		b.LastSeq = rec.Seq
	}
	res, err := p.st.Apply(ctx, b)
	if err != nil {
		return err
	}
	p.lastBatch.Store(time.Now().UnixMilli())
	if p.onApply != nil && (len(res.Sessions) > 0 || res.NewMessages > 0) {
		p.onApply(res)
	}
	return nil
}

// Recover applies every vault record the index has not seen yet. On a fresh index this is a full rebuild.
func (p *Pipeline) Recover(ctx context.Context) (int, error) {
	last, err := p.st.LastVaultSeq(ctx)
	if err != nil {
		return 0, err
	}
	if p.v.LastSeq() <= last {
		return 0, nil
	}
	n := 0
	buf := make([]vault.Record, 0, batchSize)
	err = p.v.Iterate(last+1, func(rec vault.Record) error {
		if err := ctx.Err(); err != nil {
			return err
		}
		buf = append(buf, rec)
		n++
		if len(buf) < batchSize {
			return nil
		}
		err := p.apply(ctx, buf)
		buf = buf[:0]
		return err
	})
	if err != nil {
		return n, fmt.Errorf("ingest: replay vault from %d: %w", last+1, err)
	}
	if len(buf) > 0 {
		if err := p.apply(ctx, buf); err != nil {
			return n, fmt.Errorf("ingest: replay vault: %w", err)
		}
	}
	return n, nil
}

type checkpoints struct {
	st     *store.Store
	source string
}

func (c checkpoints) Get(ctx context.Context, locator string) (string, error) {
	return c.st.Checkpoint(ctx, c.source, locator)
}

// ScanOnce runs one scan of a source and flushes what it found.
func (p *Pipeline) ScanOnce(ctx context.Context, src source.Source) error {
	err := src.Scan(ctx, checkpoints{st: p.st, source: src.Info().ID}, p.Emit)
	if ferr := p.Flush(ctx); err == nil {
		err = ferr
	}
	return err
}
