// Package e2e holds whole-system checks. Tests that start the daemon need the `e2e` build tag.
package e2e

import (
	"go/parser"
	"go/token"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"testing"
)

// Vigil promises to make no outbound network calls unless the user turns on the update check. Only the packages
// listed here may import networking packages: the API server, the command line (which serves it and probes the
// local daemon in `vigil doctor`), and the opt-in update check (one GET to the npm registry a day, off by default).
func TestOnlyTheServerAndCommandLineImportNetworking(t *testing.T) {
	allowed := map[string]bool{"internal/api": true, "cmd/vigil": true, "internal/update": true}
	networking := func(path string) bool {
		return path == "net" || strings.HasPrefix(path, "net/") && path != "net/url" ||
			path == "crypto/tls" || strings.Contains(path, "grpc") || strings.Contains(path, "websocket")
	}
	// Running other programs is equally restricted: only the launcher (sessions the user starts), the prompt runner
	// (prompts the user sends into a session), the operations package (launchctl) and the keep-awake package
	// (caffeinate) may do it.
	mayExec := map[string]bool{"internal/launch": true, "internal/prompt": true, "internal/ops": true, "internal/awake": true}
	root := ".."
	fset := token.NewFileSet()
	checked := 0
	for _, top := range []string{"cmd", "internal"} {
		err := filepath.Walk(filepath.Join(root, top), func(p string, fi os.FileInfo, err error) error {
			if err != nil || fi.IsDir() || !strings.HasSuffix(p, ".go") || strings.HasSuffix(p, "_test.go") {
				return err
			}
			f, err := parser.ParseFile(fset, p, nil, parser.ImportsOnly)
			if err != nil {
				return err
			}
			checked++
			dir, _ := filepath.Rel(root, filepath.Dir(p))
			for _, imp := range f.Imports {
				path, _ := strconv.Unquote(imp.Path.Value)
				if networking(path) && !allowed[filepath.ToSlash(dir)] {
					t.Errorf("%s imports %q; only %v may use the network", p, path, allowed)
				}
				if path == "os/exec" && !mayExec[filepath.ToSlash(dir)] {
					t.Errorf("%s imports %q; only %v may run other programs", p, path, mayExec)
				}
			}
			return nil
		})
		if err != nil {
			t.Fatal(err)
		}
	}
	if checked < 30 {
		t.Fatalf("only %d files checked; the walk is not finding the source", checked)
	}
}
