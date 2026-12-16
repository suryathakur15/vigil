package main

import (
	"os"
	"path/filepath"
	"testing"
)

func TestServeFlagsSetTheSameValuesAsTheEnvironment(t *testing.T) {
	t.Setenv("VIGIL_HOME", "")
	t.Setenv("VIGIL_ADDR", "")
	background = false
	t.Cleanup(func() { background = false })
	home := filepath.Join(t.TempDir(), "data dir")
	if err := serveFlags([]string{"--background", "--home", home, "--addr", "127.0.0.1:9999"}); err != nil {
		t.Fatal(err)
	}
	if !background || os.Getenv("VIGIL_HOME") != home || os.Getenv("VIGIL_ADDR") != "127.0.0.1:9999" {
		t.Fatalf("background=%v home=%q addr=%q", background, os.Getenv("VIGIL_HOME"), os.Getenv("VIGIL_ADDR"))
	}
	cfg, err := loadConfig()
	if err != nil || cfg.dataDir != home || cfg.addr != "127.0.0.1:9999" {
		t.Fatalf("config %+v, %v", cfg, err)
	}
}

func TestServeFlagsRejectUnknownOptionsAndStrayArguments(t *testing.T) {
	for _, args := range [][]string{{"--port", "1"}, {"extra"}} {
		if err := serveFlags(args); err == nil {
			t.Errorf("%v: accepted", args)
		}
	}
}

func TestBackgroundLogGoesToTheDataDirectory(t *testing.T) {
	dir := t.TempDir()
	out, errOut := os.Stdout, os.Stderr
	t.Cleanup(func() { os.Stdout, os.Stderr = out, errOut })
	if err := logToFile(dir); err != nil {
		t.Fatal(err)
	}
	os.Stderr.WriteString("hello from the daemon\n")
	os.Stdout, os.Stderr = out, errOut
	b, err := os.ReadFile(filepath.Join(dir, "logs", "vigil.log"))
	if err != nil || string(b) != "hello from the daemon\n" {
		t.Fatalf("log = %q, %v", b, err)
	}
}
