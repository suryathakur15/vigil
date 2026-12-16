package store

import (
	"context"
	"database/sql"
	"fmt"

	"vigil/internal/model"
)

const million = 1_000_000

// Reprice recomputes every stored cost with the current prices. Token counts are never changed, so this can be run
// any number of times; it is used after the price list changes.
func (s *Store) Reprice(ctx context.Context) error {
	tx, err := s.w.BeginTx(ctx, nil)
	if err != nil {
		return fmt.Errorf("store: begin reprice: %w", err)
	}
	defer tx.Rollback() //nolint:errcheck // no-op after commit
	rows, err := tx.QueryContext(ctx, `SELECT model FROM usage_events UNION SELECT model FROM rollup_hourly`)
	if err != nil {
		return fmt.Errorf("store: list models: %w", err)
	}
	var models []string
	for rows.Next() {
		var m string
		if err := rows.Scan(&m); err != nil {
			rows.Close()
			return fmt.Errorf("store: scan model: %w", err)
		}
		models = append(models, m)
	}
	if err := rows.Close(); err != nil {
		return fmt.Errorf("store: list models: %w", err)
	}
	for _, m := range models {
		// The cost of one million tokens of each kind, in micro-dollars, is the price per token in millionths of a micro-dollar.
		in := s.price(m, model.Usage{In: million})
		out := s.price(m, model.Usage{Out: million})
		cr := s.price(m, model.Usage{CacheRead: million})
		cw := s.price(m, model.Usage{CacheWrite: million})
		if _, err := tx.ExecContext(ctx, `UPDATE usage_events SET cost_micros =
			CAST(ROUND((tokens_in*?1 + tokens_out*?2 + cache_read*?3 + cache_write*?4) / 1000000.0) AS INTEGER) WHERE model = ?5`,
			in, out, cr, cw, m); err != nil {
			return fmt.Errorf("store: reprice usage for model %q: %w", m, err)
		}
	}
	// Rollups and sessions are sums of the per-event costs, exactly as ingest builds them, so that a price change
	// followed by its reversal returns every total to the same value.
	if err := repriceRollups(ctx, tx); err != nil {
		return err
	}
	if _, err := tx.ExecContext(ctx, `UPDATE sessions SET cost_micros =
		COALESCE((SELECT SUM(cost_micros) FROM usage_events u WHERE u.session_id = sessions.id), 0)`); err != nil {
		return fmt.Errorf("store: reprice sessions: %w", err)
	}
	if err := tx.Commit(); err != nil {
		return fmt.Errorf("store: commit reprice: %w", err)
	}
	return nil
}

func repriceRollups(ctx context.Context, tx *sql.Tx) error {
	if _, err := tx.ExecContext(ctx, `UPDATE rollup_hourly SET cost_micros = 0`); err != nil {
		return fmt.Errorf("store: clear rollup costs: %w", err)
	}
	rows, err := tx.QueryContext(ctx, `SELECT u.ts / ?1 * ?1, s.source, u.model, s.cwd, SUM(u.cost_micros)
		FROM usage_events u JOIN sessions s ON s.id = u.session_id GROUP BY 1, 2, 3, 4 HAVING SUM(u.cost_micros) <> 0`, hourMillis)
	if err != nil {
		return fmt.Errorf("store: sum usage costs: %w", err)
	}
	type sum struct {
		hour                   int64
		source, model, project string
		cost                   int64
	}
	var sums []sum
	for rows.Next() {
		var x sum
		if err := rows.Scan(&x.hour, &x.source, &x.model, &x.project, &x.cost); err != nil {
			rows.Close()
			return fmt.Errorf("store: scan usage cost: %w", err)
		}
		sums = append(sums, x)
	}
	if err := rows.Close(); err != nil {
		return fmt.Errorf("store: sum usage costs: %w", err)
	}
	up, err := tx.PrepareContext(ctx, `UPDATE rollup_hourly SET cost_micros = ? WHERE hour = ? AND source = ? AND model = ? AND project = ?`)
	if err != nil {
		return fmt.Errorf("store: prepare rollup update: %w", err)
	}
	defer up.Close()
	for _, x := range sums {
		if _, err := up.ExecContext(ctx, x.cost, x.hour, x.source, x.model, x.project); err != nil {
			return fmt.Errorf("store: reprice rollup: %w", err)
		}
	}
	return nil
}
