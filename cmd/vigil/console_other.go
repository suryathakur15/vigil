//go:build !windows

package main

import "errors"

var errNoConsole = errors.New("no console")

// detachConsole does nothing outside Windows: services there never get a window.
func detachConsole() error { return errNoConsole }
