package main

import (
	"errors"
	"flag"
	"fmt"
	"io"
	"log"
	"os"
	"path/filepath"
	"runtime/debug"

	"vigil/internal/ops"
)

// background is set by `serve --background`: the daemon was started by a service, so it has no terminal to log to.
var background bool

// serveFlags reads the options of `vigil serve`. --home and --addr are the same as VIGIL_HOME and VIGIL_ADDR, so
// a service definition does not need environment variables (Windows tasks cannot set any).
func serveFlags(args []string) error {
	fs := flag.NewFlagSet("serve", flag.ContinueOnError)
	fs.SetOutput(io.Discard)
	home := fs.String("home", "", "data directory")
	addr := fs.String("addr", "", "listen address")
	fs.BoolVar(&background, "background", false, "log to a file")
	if err := fs.Parse(args); err != nil {
		return fmt.Errorf("serve: %w (see vigil help)", err)
	}
	if fs.NArg() > 0 {
		return fmt.Errorf("serve: unexpected argument %q (see vigil help)", fs.Arg(0))
	}
	for name, v := range map[string]string{"VIGIL_HOME": *home, "VIGIL_ADDR": *addr} {
		if v == "" {
			continue
		}
		if err := os.Setenv(name, v); err != nil {
			return fmt.Errorf("serve: set %s: %w", name, err)
		}
	}
	return nil
}

// logToFile sends the daemon's output to <dataDir>/logs/vigil.log and lets go of any console window.
func logToFile(dataDir string) error {
	path := ops.LogPath(dataDir)
	if err := os.MkdirAll(filepath.Dir(path), 0o700); err != nil {
		return fmt.Errorf("create log directory: %w", err)
	}
	f, err := os.OpenFile(path, os.O_CREATE|os.O_APPEND|os.O_WRONLY, 0o600)
	if err != nil {
		return fmt.Errorf("open log: %w", err)
	}
	os.Stdout, os.Stderr = f, f
	log.SetOutput(f) // the standard logger kept the old stderr
	// A crash report goes to the process's own stderr, which a service has nowhere (and Windows closes with the
	// console); send it to the log as well.
	if err := debug.SetCrashOutput(f, debug.CrashOptions{}); err != nil {
		fmt.Fprintln(f, "vigil: crash reports will not reach the log:", err)
	}
	if err := detachConsole(); err != nil && !errors.Is(err, errNoConsole) {
		fmt.Fprintln(f, "vigil: could not close the console window:", err)
	}
	return nil
}
