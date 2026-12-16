package store

import (
	"context"
	"path/filepath"
	"testing"

	"vigil/internal/model"
)

func TestRepriceRecomputesEventsSessionsAndRollupsButNotTokens(t *testing.T) {
	rate := int64(1)
	s, err := Open(filepath.Join(t.TempDir(), "index", "vigil.db"), func(_ string, u model.Usage) int64 { return rate * (u.In + 2*u.Out) })
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()
	ctx := context.Background()
	if _, err := s.Apply(ctx, sampleBatch()); err != nil {
		t.Fatal(err)
	}
	before, err := s.GetSession(ctx, "claudecode:s1")
	if err != nil {
		t.Fatal(err)
	}
	if before.CostMicros != 200 { // 100 in + 2×50 out
		t.Fatalf("cost before = %d, want 200", before.CostMicros)
	}
	rate = 3
	if err := s.Reprice(ctx); err != nil {
		t.Fatal(err)
	}
	after, err := s.GetSession(ctx, "claudecode:s1")
	if err != nil {
		t.Fatal(err)
	}
	if after.CostMicros != 600 || after.TokensIn != before.TokensIn || after.TokensOut != before.TokensOut {
		t.Fatalf("after = cost %d in %d out %d", after.CostMicros, after.TokensIn, after.TokensOut)
	}
	var rollup int64
	if err := s.r.QueryRowContext(ctx, `SELECT SUM(cost_micros) FROM rollup_hourly`).Scan(&rollup); err != nil {
		t.Fatal(err)
	}
	if rollup != 600 {
		t.Fatalf("rollup cost = %d, want 600", rollup)
	}
	rate = 1 // back to the first prices: every total returns exactly
	if err := s.Reprice(ctx); err != nil {
		t.Fatal(err)
	}
	if back, _ := s.GetSession(ctx, "claudecode:s1"); back.CostMicros != before.CostMicros {
		t.Fatalf("session cost after reverting = %d, want %d", back.CostMicros, before.CostMicros)
	}
	if err := s.r.QueryRowContext(ctx, `SELECT SUM(cost_micros) FROM rollup_hourly`).Scan(&rollup); err != nil {
		t.Fatal(err)
	}
	if rollup != before.CostMicros {
		t.Fatalf("rollup cost after reverting = %d, want %d", rollup, before.CostMicros)
	}
	rate = 3
	if err := s.Reprice(ctx); err != nil {
		t.Fatal(err)
	}
	if err := s.Reprice(ctx); err != nil { // running again changes nothing
		t.Fatal(err)
	}
	if again, _ := s.GetSession(ctx, "claudecode:s1"); again.CostMicros != 600 {
		t.Fatalf("second reprice gave %d", again.CostMicros)
	}
}

func TestTailMessagesCarryUsage(t *testing.T) {
	s := open(t)
	ctx := context.Background()
	if _, err := s.Apply(ctx, sampleBatch()); err != nil {
		t.Fatal(err)
	}
	msgs, err := s.TailMessages(ctx, "claudecode:s1", 2)
	if err != nil {
		t.Fatal(err)
	}
	if len(msgs) != 2 || msgs[0].Role != model.RoleAssistant || msgs[1].Role != model.RoleTool {
		t.Fatalf("tail = %+v", msgs)
	}
	if u := msgs[0].Usage; u == nil || u.In != 100 || u.Out != 50 || u.CacheRead != 1000 || u.CostMicros != 200 {
		t.Fatalf("usage = %+v", msgs[0].Usage)
	}
	if msgs[1].Usage != nil {
		t.Fatalf("tool message has usage %+v", msgs[1].Usage)
	}
}
