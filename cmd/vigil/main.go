// Command vigil archives and serves every AI agent session on this machine.
package main

import (
	"context"
	"errors"
	"fmt"
	"io/fs"
	"log/slog"
	"net"
	"net/http"
	"os"
	"os/signal"
	"path/filepath"
	"runtime/debug"
	"syscall"
	"time"

	"vigil/internal/api"
	"vigil/internal/awake"
	"vigil/internal/ingest"
	"vigil/internal/launch"
	"vigil/internal/ops"
	"vigil/internal/pricing"
	"vigil/internal/prompt"
	"vigil/internal/source"
	"vigil/internal/store"
	"vigil/internal/update"
	"vigil/internal/vault"
	"vigil/web"
)

var version = "0.1.0-dev"

const usage = `vigil — every AI session you ever ran, kept forever.

Usage:
  vigil [serve]     run the daemon (http://127.0.0.1:7878)
  vigil install     start at login and keep running (launchd on macOS, a systemd
                    user service on Linux, a Task Scheduler task on Windows)
  vigil uninstall   stop and remove that service (data is kept)
  vigil doctor      check sources, data directory and daemon
  vigil verify      check the vault and the index for damage
  vigil reindex     rebuild the index from the vault (daemon must be stopped)
  vigil snapshot    write an index snapshot now
  vigil import chatgpt|claudeai <file>
                    import an official data export (.zip or conversations.json)
  vigil version

Serve options:
  --home DIR      data directory (same as VIGIL_HOME)
  --addr ADDR     listen address (same as VIGIL_ADDR)
  --background    write the log to <data directory>/logs/vigil.log (used by the
                  service; on Windows it also closes the console window)

Environment:
  VIGIL_HOME   data directory (default: .vigil in your home folder)
  VIGIL_ADDR   listen address (default 127.0.0.1:7878; loopback only)
`

type config struct {
	home    string // user's home directory
	appData string // per-user application folder: ~/Library/Application Support, %APPDATA% or ~/.config
	dataDir string
	addr    string
}

func loadConfig() (config, error) {
	home, err := os.UserHomeDir()
	if err != nil {
		return config{}, fmt.Errorf("find home directory: %w", err)
	}
	c := config{home: home, dataDir: os.Getenv("VIGIL_HOME"), addr: os.Getenv("VIGIL_ADDR")}
	if c.appData, err = os.UserConfigDir(); err != nil {
		c.appData = filepath.Join(home, ".config") // only when the system says nothing; the sources then find no data
	}
	if c.dataDir == "" {
		c.dataDir = filepath.Join(home, ".vigil")
	}
	// A service starts in another folder (/ or C:\Windows\System32), so a relative path would point elsewhere.
	if c.dataDir, err = filepath.Abs(c.dataDir); err != nil {
		return c, fmt.Errorf("VIGIL_HOME %q: %w", c.dataDir, err)
	}
	if c.addr == "" {
		c.addr = "127.0.0.1:7878"
	}
	host, _, err := net.SplitHostPort(c.addr)
	if err != nil {
		return c, fmt.Errorf("VIGIL_ADDR %q: %w", c.addr, err)
	}
	if ip := net.ParseIP(host); host != "localhost" && (ip == nil || !ip.IsLoopback()) {
		return c, fmt.Errorf("VIGIL_ADDR %q is not a loopback address; vigil only listens locally", c.addr)
	}
	return c, nil
}

func main() {
	cmd := "serve"
	if len(os.Args) > 1 {
		cmd = os.Args[1]
	}
	if cmd == "serve" {
		if err := serveFlags(os.Args[min(len(os.Args), 2):]); err != nil {
			fmt.Fprintln(os.Stderr, "vigil:", err)
			os.Exit(2)
		}
	}
	if err := run(cmd); err != nil {
		fmt.Fprintln(os.Stderr, "vigil:", err)
		os.Exit(1)
	}
}

func run(cmd string) error {
	switch cmd {
	case "version", "--version", "-v":
		fmt.Println("vigil", version)
		return nil
	case "help", "--help", "-h":
		fmt.Print(usage)
		return nil
	}
	cfg, err := loadConfig()
	if err != nil {
		return err
	}
	switch cmd {
	case "serve":
		if background {
			if err := logToFile(cfg.dataDir); err != nil {
				return err
			}
		}
		return serve(cfg)
	case "install":
		return install(cfg)
	case "uninstall":
		if err := ops.Uninstall(cfg.dataDir); err != nil {
			return err
		}
		// The service manager stops the daemon in the background; wait until it has let go of the data directory, so that a
		// command run straight after (reindex, verify) does not find it still locked.
		for attempt := 0; attempt < 60; attempt++ {
			release, err := ops.Lock(cfg.dataDir)
			if err == nil {
				release()
				break
			}
			if !errors.Is(err, ops.ErrLocked) {
				return err
			}
			time.Sleep(500 * time.Millisecond)
		}
		fmt.Println("Stopped. Your data in", cfg.dataDir, "is untouched.")
		return nil
	case "doctor":
		return doctor(cfg)
	case "verify":
		return verify(cfg)
	case "reindex":
		return reindex(cfg)
	case "snapshot":
		return snapshot(cfg)
	case "import":
		return importExport(cfg, os.Args[2:])
	}
	fmt.Fprint(os.Stderr, usage)
	return fmt.Errorf("unknown command %q", cmd)
}

// env is the opened data directory.
type env struct {
	cfg     config
	log     *slog.Logger
	v       *vault.Vault
	st      *store.Store
	prices  *pricing.Table
	sources []source.Source
	release func()
}

func (e *env) close() {
	if err := e.st.Close(); err != nil {
		e.log.Error("close index", "error", err)
	}
	if err := e.v.Close(); err != nil {
		e.log.Error("close vault", "error", err)
	}
	e.release()
}

func openEnv(cfg config) (*env, error) {
	release, err := ops.Lock(cfg.dataDir)
	if err != nil {
		return nil, err
	}
	e := &env{cfg: cfg, release: release, log: slog.New(slog.NewTextHandler(os.Stderr, &slog.HandlerOptions{Level: slog.LevelInfo}))}
	if e.prices, err = pricing.Load(filepath.Join(cfg.dataDir, "prices.json")); err != nil {
		release()
		return nil, err
	}
	machine, err := ops.LoadMachine(cfg.dataDir)
	if err != nil {
		release()
		return nil, err
	}
	if e.v, err = vault.Open(filepath.Join(cfg.dataDir, "vault"), vault.Options{Machine: machine.ID}); err != nil {
		release()
		return nil, err
	}
	if e.st, err = store.Open(filepath.Join(cfg.dataDir, "index", "vigil.db"), e.prices.Cost); err != nil {
		e.v.Close()
		release()
		return nil, err
	}
	e.sources = allSources(cfg)
	return e, nil
}

func serve(cfg config) error {
	// A soft ceiling for the Go heap: the collector works harder as the heap nears it, instead of letting short
	// bursts (backfill batches, large API responses) grow the process for good.
	debug.SetMemoryLimit(256 << 20)
	e, err := openEnv(cfg)
	if err != nil {
		return err
	}
	defer e.close()
	token, err := ops.Token(cfg.dataDir)
	if err != nil {
		return err
	}
	ui, err := web.UI()
	if err != nil {
		return fmt.Errorf("load embedded UI: %w", err)
	}
	if _, err := fs.Stat(ui, "index.html"); err != nil {
		ui = nil
	}

	// Costs are stored, so a changed price list (a new build, or an edited prices.json) needs them recomputed.
	if fp, err := e.st.Meta(context.Background(), "prices_fingerprint"); err != nil {
		return err
	} else if fp != e.prices.Fingerprint() {
		if err := e.st.Reprice(context.Background()); err != nil {
			return err
		}
		if err := e.st.SetMeta(context.Background(), "prices_fingerprint", e.prices.Fingerprint()); err != nil {
			return err
		}
		e.log.Info("prices changed; costs recomputed")
	}

	hub := api.NewHub()
	pipe := ingest.NewPipeline(e.v, e.st, e.sources, e.log, func(r store.Result) {
		hub.Publish(api.Event{Name: "sessions", Data: map[string]any{"ids": r.Sessions, "new_messages": r.NewMessages}})
	})
	sup := ingest.NewSupervisor(pipe, e.sources, e.log)
	sup.OnBackfillDone = func() {
		// Backfill uses large batches and caches; give that memory back before settling into live tailing.
		if err := e.st.Relax(context.Background()); err != nil {
			e.log.Warn("could not shrink index caches", "error", err)
		}
		debug.FreeOSMemory()
	}
	keeper, err := awake.New(cfg.dataDir, sup.LastBatchAt)
	if err != nil {
		return err
	}
	snapDir := filepath.Join(cfg.dataDir, "snapshots")
	var updates api.Updates // opt-in update check; unavailable for development builds or with VIGIL_NO_UPDATE_CHECK
	checker := update.New(version, update.Options{DataDir: cfg.dataDir, Log: e.log})
	if checker != nil {
		updates = checker
	}
	launcher := launch.New(os.Getenv("SHELL"), nil)
	prompter := prompt.New(prompt.Config{Shell: launcher.Shell(), Resolve: launcher.Resolve, Log: e.log,
		Publish: func(u prompt.Update) { hub.Publish(api.Event{Name: api.PromptEvent, Data: u}) }})
	defer prompter.Close()
	srv := api.New(api.Deps{Store: e.st, Vault: e.v, Sources: e.sources, Ingest: sup, Prices: e.prices, Hub: hub, UI: ui,
		Version: version, Token: token, DataDir: cfg.dataDir, PricesPath: filepath.Join(cfg.dataDir, "prices.json"), Log: e.log,
		Launcher:      launcher,
		Prompter:      prompter,
		Awake:         keeper,
		Updates:       updates,
		Machine:       func() (ops.Machine, error) { return ops.LoadMachine(cfg.dataDir) },
		RenameMachine: func(name string) (ops.Machine, error) { return ops.RenameMachine(cfg.dataDir, name) },
		Snapshot:      func(ctx context.Context) (string, error) { return ops.Snapshot(ctx, e.st, snapDir, time.Now()) }})

	ln, err := net.Listen("tcp", cfg.addr)
	if err != nil {
		return fmt.Errorf("listen on %s: %w", cfg.addr, err)
	}
	httpSrv := &http.Server{Handler: srv, ReadHeaderTimeout: 10 * time.Second,
		ErrorLog: slog.NewLogLogger(e.log.Handler(), slog.LevelError)}
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()

	errc := make(chan error, 2)
	go func() { errc <- sup.Run(ctx) }()
	go func() {
		if err := httpSrv.Serve(ln); !errors.Is(err, http.ErrServerClosed) {
			errc <- err
		}
	}()
	go dailySnapshots(ctx, e, snapDir)
	go keeper.Run(ctx)
	go checker.Run(ctx)   // makes no network calls while the setting is off; nil-safe
	go launcher.Warm(ctx) // the login shell takes seconds; look tools up before anyone opens the New session dialog
	e.log.Info("vigil is watching", "url", "http://"+cfg.addr, "data", cfg.dataDir, "sources", len(e.sources), "version", version)

	select {
	case <-ctx.Done():
	case err := <-errc:
		if err != nil {
			stop()
			return err
		}
	}
	shutdownCtx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	if err := httpSrv.Shutdown(shutdownCtx); err != nil {
		e.log.Warn("http shutdown", "error", err)
	}
	return pipe.Flush(context.Background())
}

// dailySnapshots writes a snapshot when the newest one is more than a day old.
func dailySnapshots(ctx context.Context, e *env, dir string) {
	t := time.NewTicker(time.Hour)
	defer t.Stop()
	for {
		due := true
		if files, err := filepath.Glob(filepath.Join(dir, "vigil-*.db")); err == nil && len(files) > 0 {
			if fi, err := os.Stat(files[len(files)-1]); err == nil {
				due = time.Since(fi.ModTime()) > 24*time.Hour
			}
		}
		if due {
			if _, err := ops.Snapshot(ctx, e.st, dir, time.Now()); err != nil && ctx.Err() == nil {
				e.log.Error("daily snapshot failed", "error", err)
			}
		}
		select {
		case <-ctx.Done():
			return
		case <-t.C:
		}
	}
}

func install(cfg config) error {
	bin, err := os.Executable()
	if err != nil {
		return fmt.Errorf("find vigil binary: %w", err)
	}
	if bin, err = filepath.EvalSymlinks(bin); err != nil {
		return fmt.Errorf("resolve vigil binary: %w", err)
	}
	path, err := ops.Install(bin, cfg.dataDir, cfg.addr)
	if err != nil {
		return err
	}
	fmt.Printf("Installed the %s (%s)\nVigil now starts at login and restarts if it stops.\nOpen http://%s\n", ops.ServiceKind, path, cfg.addr)
	return nil
}
