package model

import (
	"regexp"
	"strings"
)

// Agent harnesses put their own wrappers in the user slot: <command-name>, <system-reminder>, <task-notification>,
// <local-command-stdout>, <fork-boilerplate> and more. They are lowercase, hyphenated tag names, which people rarely
// type at the very start of a prompt.
var harnessTag = regexp.MustCompile(`^<[a-z]+(-[a-z]+)+[ >]`)

// IsHarnessText reports text that starts with a harness wrapper rather than words a person typed.
func IsHarnessText(s string) bool {
	return harnessTag.MatchString(strings.TrimSpace(s))
}

// DisplayTitle drops a title that is only a harness wrapper, so it is never shown as the name of a session.
func DisplayTitle(title string) string {
	if IsHarnessText(title) {
		return ""
	}
	return title
}
