//go:build windows

package main

import (
	"errors"
	"syscall"
)

var errNoConsole = errors.New("no console")

var freeConsole = syscall.NewLazyDLL("kernel32.dll").NewProc("FreeConsole")

// detachConsole lets go of the console window Windows opens for a program started at logon, so it closes.
func detachConsole() error {
	if r, _, err := freeConsole.Call(); r == 0 {
		return err
	}
	return nil
}
