// Package update tells the user when a newer Vigil is published on npm.
//
// The check is off by default: Vigil makes no outbound network calls unless the user turns it on in Settings. Once on,
// about once a day the daemon asks the npm registry for the latest version of vigil-dashboard. The request carries
// nothing about the user (no ids, no machine name; the User-Agent is "vigil/<version>"), and the answer is only a
// version number. Development builds (a version with a suffix, such as v1.0.1-5-gabc123) never check, and
// VIGIL_NO_UPDATE_CHECK=1 makes the setting unavailable.
package update

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"sync"
	"time"
)

// DefaultURL is the npm registry's record of the latest published launcher.
const DefaultURL = "https://registry.npmjs.org/vigil-dashboard/latest"

// Status is what the dashboard shows.
type Status struct {
	Enabled   bool   `json:"enabled"` // the user turned the check on
	Current   string `json:"current"`
	Latest    string `json:"latest"`     // "" until a check has succeeded
	Available bool   `json:"available"`  // Latest is newer than Current
	CheckedAt int64  `json:"checked_at"` // unix ms of the last successful check; 0 if none
}

// Checker checks for updates in the background. The zero value is not usable; use New.
type Checker struct {
	current  string
	url      string
	client   *http.Client
	interval time.Duration
	cache    string // file remembering the last answer across restarts; "" keeps it in memory
	log      *slog.Logger
	now      func() time.Time

	wake chan struct{} // nudges Run when the setting changes

	mu        sync.Mutex
	enabled   bool
	latest    string
	checkedAt time.Time
}

// Options configure a Checker; zero values pick the defaults.
type Options struct {
	URL      string
	Client   *http.Client
	Interval time.Duration // between checks; default 24h
	DataDir  string        // where the last answer is remembered; "" keeps it in memory
	Log      *slog.Logger
	Now      func() time.Time
}

// New returns a Checker for the running version, or nil when this build should not check: a development build, or
// VIGIL_NO_UPDATE_CHECK set.
func New(current string, o Options) *Checker {
	if !Release(current) || os.Getenv("VIGIL_NO_UPDATE_CHECK") != "" {
		return nil
	}
	c := &Checker{wake: make(chan struct{}, 1), current: strings.TrimPrefix(current, "v"), url: o.URL, client: o.Client, interval: o.Interval, log: o.Log, now: o.Now}
	if c.url == "" {
		c.url = DefaultURL
	}
	if c.client == nil {
		c.client = &http.Client{Timeout: 15 * time.Second}
	}
	if c.interval <= 0 {
		c.interval = 24 * time.Hour
	}
	if c.log == nil {
		c.log = slog.New(slog.NewTextHandler(io.Discard, nil))
	}
	if c.now == nil {
		c.now = time.Now
	}
	if o.DataDir != "" {
		c.cache = filepath.Join(o.DataDir, "update.json")
		c.load()
	}
	return c
}

// Status reports what is known now. Safe on a nil Checker.
func (c *Checker) Status() Status {
	if c == nil {
		return Status{}
	}
	c.mu.Lock()
	defer c.mu.Unlock()
	st := Status{Enabled: c.enabled, Current: c.current}
	if c.enabled { // what an earlier check found is shown only while checking is on
		st.Latest, st.Available = c.latest, c.latest != "" && Newer(c.latest, c.current)
	}
	if !c.checkedAt.IsZero() {
		st.CheckedAt = c.checkedAt.UnixMilli()
	}
	return st
}

// SetEnabled turns the check on or off and remembers the choice. Turning it on checks right away.
func (c *Checker) SetEnabled(on bool) error {
	c.mu.Lock()
	c.enabled = on
	c.mu.Unlock()
	select {
	case c.wake <- struct{}{}:
	default:
	}
	return c.save()
}

// Run checks while the setting is on: when the last answer is older than the interval, then on every interval,
// until ctx ends. While it is off, Run makes no network calls and waits for the setting to change.
func (c *Checker) Run(ctx context.Context) {
	if c == nil {
		return
	}
	for {
		c.mu.Lock()
		on := c.enabled
		wait := c.interval - c.now().Sub(c.checkedAt)
		c.mu.Unlock()
		if !on {
			select {
			case <-ctx.Done():
				return
			case <-c.wake:
				continue
			}
		}
		if wait <= 0 {
			if err := c.Check(ctx); err != nil && ctx.Err() == nil {
				c.log.Debug("update check failed", "err", err)
				wait = time.Hour // offline or the registry is down: try again later, quietly
			} else {
				wait = c.interval
			}
		}
		select {
		case <-ctx.Done():
			return
		case <-c.wake:
		case <-time.After(wait):
		}
	}
}

// Check asks the registry once.
func (c *Checker) Check(ctx context.Context) error {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, c.url, nil)
	if err != nil {
		return err
	}
	req.Header.Set("User-Agent", "vigil/"+c.current)
	req.Header.Set("Accept", "application/json")
	res, err := c.client.Do(req)
	if err != nil {
		return err
	}
	defer res.Body.Close()
	if res.StatusCode != http.StatusOK {
		return fmt.Errorf("update: registry answered %s", res.Status)
	}
	var body struct {
		Version string `json:"version"`
	}
	if err := json.NewDecoder(io.LimitReader(res.Body, 1<<20)).Decode(&body); err != nil {
		return fmt.Errorf("update: %w", err)
	}
	if !Release(body.Version) {
		return errors.New("update: the registry gave no usable version")
	}
	c.mu.Lock()
	c.latest, c.checkedAt = body.Version, c.now()
	c.mu.Unlock()
	return c.save()
}

type cached struct {
	Enabled   bool   `json:"enabled"`
	Latest    string `json:"latest,omitempty"`
	CheckedAt int64  `json:"checked_at,omitempty"`
}

func (c *Checker) load() {
	b, err := os.ReadFile(c.cache)
	if err != nil {
		return
	}
	var v cached
	if json.Unmarshal(b, &v) != nil {
		return
	}
	c.enabled = v.Enabled
	if Release(v.Latest) && v.CheckedAt > 0 {
		c.latest, c.checkedAt = v.Latest, time.UnixMilli(v.CheckedAt)
	}
}

func (c *Checker) save() error {
	if c.cache == "" {
		return nil
	}
	c.mu.Lock()
	v := cached{Enabled: c.enabled, Latest: c.latest}
	if !c.checkedAt.IsZero() {
		v.CheckedAt = c.checkedAt.UnixMilli()
	}
	c.mu.Unlock()
	b, err := json.Marshal(v)
	if err != nil {
		return err
	}
	tmp := c.cache + ".tmp"
	if err := os.WriteFile(tmp, b, 0o600); err != nil {
		return fmt.Errorf("update: save setting: %w", err)
	}
	return os.Rename(tmp, c.cache)
}

func parse(v string) ([3]int, bool) {
	var out [3]int
	parts := strings.Split(strings.TrimPrefix(v, "v"), ".")
	if len(parts) != 3 {
		return out, false
	}
	for i, p := range parts {
		n, err := strconv.Atoi(p)
		if err != nil || n < 0 || p == "" || (len(p) > 1 && p[0] == '0') {
			return out, false
		}
		out[i] = n
	}
	return out, true
}

// Release reports whether v is a plain release version (1.2.3 or v1.2.3), not a development or pre-release build.
func Release(v string) bool {
	_, ok := parse(v)
	return ok
}

// Newer reports whether release a is newer than release b. Anything that is not a plain release is never newer.
func Newer(a, b string) bool {
	x, ok1 := parse(a)
	y, ok2 := parse(b)
	if !ok1 || !ok2 {
		return false
	}
	for i := range x {
		if x[i] != y[i] {
			return x[i] > y[i]
		}
	}
	return false
}
