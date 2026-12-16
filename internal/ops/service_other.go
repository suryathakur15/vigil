//go:build !darwin && !linux && !windows

package ops

import "errors"

// ServiceKind names the start-at-login mechanism for people.
const ServiceKind = "service"

var errNoService = errors.New("vigil install is not supported on this system; start `vigil serve` from your own start-up script")

// Install is not available here.
func Install(string, string, string) (string, error) { return "", errNoService }

// Uninstall is not available here.
func Uninstall(string) error { return errNoService }
