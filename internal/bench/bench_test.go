//go:build bench

// Package bench measures Vigil against a large synthetic history. Run with `make bench`.
package bench

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"log/slog"
	"os"
	"path/filepath"
	"runtime"
	"sort"
	"strconv"
	"testing"
	"time"

	"vigil/internal/ingest"
	"vigil/internal/pricing"
	"vigil/internal/source"
	"vigil/internal/source/claudecode"
	"vigil/internal/store"
	"vigil/internal/testutil"
	"vigil/internal/vault"
)

func p95(d []time.Duration) time.Duration {
	sort.Slice(d, func(i, j int) bool { return d[i] < d[j] })
	return d[len(d)*95/100]
}

func measure(t *testing.T, n int, f func(i int) error) (median, tail time.Duration) {
	t.Helper()
	d := make([]time.Duration, n)
	for i := range d {
		start := time.Now()
		if err := f(i); err != nil {
			t.Fatal(err)
		}
		d[i] = time.Since(start)
	}
	tail = p95(d)
	return d[len(d)/2], tail
}

func dirSize(t *testing.T, dir string) int64 {
	t.Helper()
	var n int64
	err := filepath.Walk(dir, func(_ string, fi os.FileInfo, err error) error {
		if err == nil && !fi.IsDir() {
			n += fi.Size()
		}
		return err
	})
	if err != nil {
		t.Fatal(err)
	}
	return n
}

func ms(d time.Duration) float64 { return float64(d.Microseconds()) / 1000 }

func TestLargeHistory(t *testing.T) {
	messages := 1_000_000
	if v := os.Getenv("VIGIL_BENCH_MESSAGES"); v != "" {
		n, err := strconv.Atoi(v)
		if err != nil {
			t.Fatalf("VIGIL_BENCH_MESSAGES: %v", err)
		}
		messages = n
	}
	ctx := context.Background()
	home, data := t.TempDir(), t.TempDir()
	gen, err := testutil.GenerateClaudeHome(home, testutil.GenOptions{Messages: messages, Seed: 1})
	if err != nil {
		t.Fatal(err)
	}
	prices, err := pricing.Load("")
	if err != nil {
		t.Fatal(err)
	}
	v, err := vault.Open(filepath.Join(data, "vault"), vault.Options{})
	if err != nil {
		t.Fatal(err)
	}
	defer v.Close()
	st, err := store.Open(filepath.Join(data, "index", "vigil.db"), prices.Cost)
	if err != nil {
		t.Fatal(err)
	}
	defer st.Close()
	src := claudecode.New(filepath.Join(home, ".claude", "projects"))
	log := slog.New(slog.NewTextHandler(io.Discard, nil))
	pipe := ingest.NewPipeline(v, st, []source.Source{src}, log, nil)

	start := time.Now()
	if err := pipe.ScanOnce(ctx, src); err != nil {
		t.Fatal(err)
	}
	if err := pipe.Flush(ctx); err != nil {
		t.Fatal(err)
	}
	backfill := time.Since(start)
	sessions, indexed, parts, err := st.Counts(ctx)
	if err != nil {
		t.Fatal(err)
	}
	if int(indexed) != gen.Messages {
		t.Fatalf("indexed %d messages, generated %d", indexed, gen.Messages)
	}

	start = time.Now()
	if err := pipe.ScanOnce(ctx, src); err != nil { // nothing new: the cost of one idle pass over every file
		t.Fatal(err)
	}
	rescan := time.Since(start)

	listMed, listP95 := measure(t, 200, func(int) error {
		_, err := st.ListSessions(ctx, store.SessionFilter{Limit: 100})
		return err
	})
	terms := []string{"vault", "checksum latency", "rollback canary", "glass motion", "kernel thread mutex", "lantern", "migr", "token stream buffer"}
	searchMed, searchP95 := measure(t, 200, func(i int) error {
		_, err := st.Search(ctx, terms[i%len(terms)], store.SearchFilter{Limit: 50})
		return err
	})
	rareMed, rareP95 := measure(t, 200, func(i int) error {
		_, err := st.Search(ctx, fmt.Sprintf("kw%05x", (i*241)%testutil.RareWords), store.SearchFilter{Limit: 50})
		return err
	})
	filteredMed, filteredP95 := measure(t, 50, func(i int) error {
		_, err := st.Search(ctx, terms[i%len(terms)], store.SearchFilter{Limit: 50, Project: fmt.Sprintf("/work/project-%02d", i%12)})
		return err
	})
	all, err := st.ListSessions(ctx, store.SessionFilter{Limit: 100})
	if err != nil {
		t.Fatal(err)
	}
	pageMed, pageP95 := measure(t, 200, func(i int) error {
		_, err := st.ListMessages(ctx, all[i%len(all)].ID, 0, 200)
		return err
	})
	tailMed, tailP95 := measure(t, 200, func(i int) error {
		_, err := st.TailMessages(ctx, all[i%len(all)].ID, 20)
		return err
	})
	overMed, overP95 := measure(t, 100, func(int) error {
		_, err := st.Overview(ctx, store.Range{})
		return err
	})

	toolsMed, toolsP95 := measure(t, 50, func(int) error {
		_, err := st.Tools(ctx, store.Range{}, 30)
		return err
	})

	start = time.Now()
	rep, err := v.Verify()
	if err != nil {
		t.Fatal(err)
	}
	verify := time.Since(start)
	if !rep.OK() {
		t.Fatalf("vault verify: %v", rep.Problems)
	}

	start = time.Now()
	if err := st.Reprice(ctx); err != nil {
		t.Fatal(err)
	}
	reprice := time.Since(start)

	runtime.GC()
	var mem runtime.MemStats
	runtime.ReadMemStats(&mem)

	out := map[string]any{
		"messages": indexed, "sessions": sessions, "parts": parts, "vault_records": v.LastSeq(),
		"source_mb": gen.Bytes >> 20, "vault_mb": dirSize(t, filepath.Join(data, "vault")) >> 20, "index_mb": dirSize(t, filepath.Join(data, "index")) >> 20,
		"backfill_s": backfill.Seconds(), "backfill_records_per_s": int(float64(v.LastSeq()) / backfill.Seconds()),
		"idle_rescan_ms": ms(rescan), "verify_s": verify.Seconds(), "reprice_s": reprice.Seconds(),
		"list_sessions_ms":   [2]float64{ms(listMed), ms(listP95)},
		"search_common_ms":   [2]float64{ms(searchMed), ms(searchP95)},
		"search_rare_ms":     [2]float64{ms(rareMed), ms(rareP95)},
		"search_filtered_ms": [2]float64{ms(filteredMed), ms(filteredP95)},
		"message_page_ms":    [2]float64{ms(pageMed), ms(pageP95)},
		"message_tail_ms":    [2]float64{ms(tailMed), ms(tailP95)},
		"overview_ms":        [2]float64{ms(overMed), ms(overP95)},
		"tools_ms":           [2]float64{ms(toolsMed), ms(toolsP95)},
		"heap_after_gc_mb":   mem.HeapAlloc >> 20,
		"go":                 runtime.Version(), "cpus": runtime.NumCPU(),
	}
	b, err := json.MarshalIndent(out, "", "  ")
	if err != nil {
		t.Fatal(err)
	}
	fmt.Println(string(b))
	if path := os.Getenv("VIGIL_BENCH_OUT"); path != "" {
		if err := os.WriteFile(path, append(b, '\n'), 0o600); err != nil {
			t.Fatal(err)
		}
	}
}
