package main

import (
	"context"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"os"
	"path/filepath"
	"runtime"
	"time"

	"vigil/internal/ingest"
	"vigil/internal/ops"
	"vigil/internal/store"
)

const daemonRunning = "the vigil daemon is running; stop it first (`vigil uninstall`, or Ctrl+C where it runs)"

func verify(cfg config) error {
	e, err := openEnv(cfg)
	if errors.Is(err, ops.ErrLocked) {
		return fmt.Errorf("%s — or use Verify on the Vault page of the web UI", daemonRunning)
	}
	if err != nil {
		return err
	}
	defer e.close()
	ctx := context.Background()
	rep, err := e.v.Verify()
	if err != nil {
		return err
	}
	check, err := e.st.IntegrityCheck(ctx)
	if err != nil {
		return err
	}
	fmt.Printf("vault: %d records in %d segments\nindex: integrity %s\n", rep.Records, rep.Segments, check)
	indexed, err := e.st.LastVaultSeq(ctx)
	if err != nil {
		return err
	}
	if indexed < rep.Records {
		fmt.Printf("index: %d vault records not indexed yet (applied on next start)\n", rep.Records-indexed)
	}
	for _, p := range rep.Problems {
		fmt.Println("PROBLEM:", p)
	}
	if !rep.OK() || check != "ok" {
		return errors.New("verification found problems")
	}
	fmt.Println("ok: nothing is damaged")
	return nil
}

// reindex rebuilds the index from the vault. The old index is kept until the new one is complete.
func reindex(cfg config) error {
	release, err := ops.Lock(cfg.dataDir)
	if errors.Is(err, ops.ErrLocked) {
		return errors.New(daemonRunning)
	}
	if err != nil {
		return err
	}
	release()
	indexDir := filepath.Join(cfg.dataDir, "index")
	backup := filepath.Join(cfg.dataDir, "index.before-reindex-"+time.Now().UTC().Format("20060102T150405Z"))
	if _, err := os.Stat(indexDir); err == nil {
		if err := os.Rename(indexDir, backup); err != nil {
			return fmt.Errorf("set old index aside: %w", err)
		}
	}
	restore := func() {
		if _, err := os.Stat(backup); err == nil {
			_ = os.RemoveAll(indexDir)      // drop the partial rebuild
			_ = os.Rename(backup, indexDir) // best effort; the vault still holds everything
		}
	}
	e, err := openEnv(cfg)
	if err != nil {
		restore()
		return err
	}
	start := time.Now()
	pipe := ingest.NewPipeline(e.v, e.st, e.sources, slog.New(slog.NewTextHandler(io.Discard, nil)), nil)
	n, err := pipe.Recover(context.Background())
	if err != nil {
		e.close()
		restore()
		return err
	}
	// Which sessions are archived is the one thing in the index that is not in the vault; carry it over.
	kept, aerr := carryArchived(context.Background(), filepath.Join(backup, "vigil.db"), e.st)
	sessions, messages, _, cerr := e.st.Counts(context.Background())
	e.close()
	if cerr != nil {
		return cerr
	}
	if aerr != nil {
		fmt.Printf("could not read archived sessions from the previous index (%v); archive them again if needed\n", aerr)
	} else if kept > 0 {
		fmt.Printf("kept %d archived sessions\n", kept)
	}
	fmt.Printf("rebuilt index from %d vault records in %s: %d sessions, %d messages\n", n, time.Since(start).Round(time.Millisecond), sessions, messages)
	fmt.Printf("previous index kept at %s (safe to delete)\n", backup)
	return nil
}

func snapshot(cfg config) error {
	e, err := openEnv(cfg)
	if errors.Is(err, ops.ErrLocked) {
		return fmt.Errorf("%s — or use Snapshot on the Vault page of the web UI", daemonRunning)
	}
	if err != nil {
		return err
	}
	defer e.close()
	path, err := ops.Snapshot(context.Background(), e.st, filepath.Join(cfg.dataDir, "snapshots"), time.Now())
	if err != nil {
		return err
	}
	fmt.Println("snapshot written:", path)
	return nil
}

func doctor(cfg config) error {
	ok := true
	line := func(good bool, what, detail string) {
		mark := "ok  "
		if !good {
			mark, ok = "FAIL", false
		}
		fmt.Printf("[%s] %-22s %s\n", mark, what, detail)
	}
	note := func(what, detail string) { fmt.Printf("[ -- ] %-22s %s\n", what, detail) }

	if fi, err := os.Stat(cfg.dataDir); err != nil {
		note("data directory", cfg.dataDir+" (will be created on first run)")
	} else if runtime.GOOS == "windows" {
		// Windows has no Unix modes; the folder inherits your user profile's permissions, which other users cannot read.
		line(fi.IsDir(), "data directory", cfg.dataDir)
	} else {
		line(fi.Mode().Perm()&0o077 == 0, "data directory", fmt.Sprintf("%s (mode %o; must not be readable by others)", cfg.dataDir, fi.Mode().Perm()))
	}
	client := &http.Client{Timeout: 2 * time.Second}
	resp, err := client.Get("http://" + cfg.addr + "/api/v1/bootstrap")
	if err != nil {
		note("daemon", "not running on "+cfg.addr+" (start with `vigil` or `vigil install`)")
	} else {
		resp.Body.Close()
		line(resp.StatusCode == http.StatusOK, "daemon", fmt.Sprintf("running on http://%s (status %d)", cfg.addr, resp.StatusCode))
	}
	for _, s := range allSources(cfg) {
		info := s.Info()
		if _, err := os.Stat(s.Root()); err != nil {
			note(info.Name, "no data at "+s.Root())
			continue
		}
		detail := s.Root()
		if !info.Verified {
			detail += " (adapter not yet verified against real data)"
		}
		line(true, info.Name, detail)
	}
	if !ok {
		return errors.New("doctor found problems")
	}
	return nil
}

// carryArchived marks in dst every session that was archived in the index at oldPath. A missing old index is not an error.
func carryArchived(ctx context.Context, oldPath string, dst *store.Store) (int, error) {
	if _, err := os.Stat(oldPath); errors.Is(err, os.ErrNotExist) {
		return 0, nil
	}
	old, err := store.Open(oldPath, nil)
	if err != nil {
		return 0, err
	}
	defer old.Close()
	ids, err := old.ArchivedIDs(ctx)
	if err != nil {
		return 0, err
	}
	n := 0
	for _, id := range ids {
		if err := dst.SetArchived(ctx, id, true); errors.Is(err, store.ErrNoSession) {
			continue
		} else if err != nil {
			return n, err
		}
		n++
	}
	return n, nil
}
