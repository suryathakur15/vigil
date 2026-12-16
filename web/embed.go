// Package web embeds the built UI into the binary.
package web

import (
	"embed"
	"io/fs"
)

//go:embed all:dist
var dist embed.FS

// UI returns the built web UI rooted at its index.html.
func UI() (fs.FS, error) {
	return fs.Sub(dist, "dist")
}
