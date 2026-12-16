// Command vigil-gen writes a synthetic Claude Code home directory for benchmarks and end-to-end tests.
package main

import (
	"flag"
	"fmt"
	"os"

	"vigil/internal/testutil"
)

func main() {
	home := flag.String("home", "", "directory to use as the fake home (required)")
	messages := flag.Int("messages", 100_000, "messages to generate")
	per := flag.Int("per-session", 400, "average messages per session")
	seed := flag.Uint64("seed", 1, "random seed; the same seed gives the same data")
	flag.Parse()
	if *home == "" {
		fmt.Fprintln(os.Stderr, "vigil-gen: -home is required")
		os.Exit(2)
	}
	res, err := testutil.GenerateClaudeHome(*home, testutil.GenOptions{Messages: *messages, MessagesPerSession: *per, Seed: *seed})
	if err != nil {
		fmt.Fprintln(os.Stderr, "vigil-gen:", err)
		os.Exit(1)
	}
	fmt.Printf("sessions=%d messages=%d bytes=%d\n", res.Sessions, res.Messages, res.Bytes)
}
