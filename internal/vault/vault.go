package vault

import (
	"bufio"
	"errors"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"sync"

	"vigil/internal/fsx"
)

const (
	plainExt  = ".vlt"
	sealedExt = ".vlt.zst"
	// DefaultSegmentBytes keeps sealed segments small enough to decompress quickly for single-record reads.
	DefaultSegmentBytes = 16 << 20
)

// Options configures a Vault.
type Options struct {
	SegmentBytes int64  // active segment is sealed once it reaches this size; 0 means the default
	Machine      string // id of this machine, recorded with every sealed segment so merged vaults stay attributable
}

// Vault is an append-only record store. One process owns it; methods are safe for concurrent use.
type Vault struct {
	dir      string
	segBytes int64
	machine  string

	mu          sync.Mutex
	manifest    []SegmentInfo
	f           *os.File
	w           *bufio.Writer
	activeFirst uint64
	activeSize  int64
	nextSeq     uint64
	dirty       bool
}

// Open opens or creates a vault in dir and repairs any torn tail left by a crash.
func Open(dir string, opts Options) (*Vault, error) {
	if err := os.MkdirAll(dir, 0o700); err != nil {
		return nil, fmt.Errorf("vault: create %s: %w", dir, err)
	}
	v := &Vault{dir: dir, segBytes: opts.SegmentBytes, machine: opts.Machine, nextSeq: 1}
	if v.segBytes <= 0 {
		v.segBytes = DefaultSegmentBytes
	}
	var err error
	if v.manifest, err = loadManifest(dir); err != nil {
		return nil, err
	}
	if n := len(v.manifest); n > 0 {
		v.nextSeq = v.manifest[n-1].LastSeq + 1
	}
	if err := v.reconcile(); err != nil {
		return nil, err
	}
	return v, nil
}

// reconcile removes leftovers of an interrupted seal and reopens the active segment.
func (v *Vault) reconcile() error {
	entries, err := os.ReadDir(v.dir)
	if err != nil {
		return fmt.Errorf("vault: list %s: %w", v.dir, err)
	}
	sealed := map[string]bool{}
	for _, s := range v.manifest {
		sealed[s.File] = true
	}
	var plains []string
	for _, e := range entries {
		name := e.Name()
		switch {
		case strings.HasSuffix(name, ".tmp"):
			if err := os.Remove(filepath.Join(v.dir, name)); err != nil {
				return fmt.Errorf("vault: remove leftover %s: %w", name, err)
			}
		case strings.HasSuffix(name, sealedExt):
			if !sealed[name] { // compressed but never recorded: the plain file is still the truth
				if err := os.Remove(filepath.Join(v.dir, name)); err != nil {
					return fmt.Errorf("vault: remove unrecorded %s: %w", name, err)
				}
			}
		case strings.HasSuffix(name, plainExt):
			if sealed[name+".zst"] { // sealed and recorded: the plain copy is redundant
				if err := os.Remove(filepath.Join(v.dir, name)); err != nil {
					return fmt.Errorf("vault: remove sealed plain %s: %w", name, err)
				}
			} else {
				plains = append(plains, name)
			}
		}
	}
	if len(plains) == 0 {
		return nil
	}
	sort.Strings(plains)
	if len(plains) > 1 {
		return fmt.Errorf("vault: %d unsealed segments found (%v); expected at most one", len(plains), plains)
	}
	return v.reopenActive(plains[0])
}

func (v *Vault) reopenActive(name string) error {
	path := filepath.Join(v.dir, name)
	var first uint64
	if _, err := fmt.Sscanf(name, "seg-%d", &first); err != nil {
		return fmt.Errorf("vault: bad segment name %s: %w", name, err)
	}
	f, err := os.OpenFile(path, os.O_RDWR, 0o600)
	if err != nil {
		return fmt.Errorf("vault: open %s: %w", path, err)
	}
	valid, last, err := scanValid(f)
	if err != nil {
		f.Close()
		return err
	}
	if err := f.Truncate(valid); err != nil { // drop a torn final frame
		f.Close()
		return fmt.Errorf("vault: truncate %s: %w", path, err)
	}
	if _, err := f.Seek(valid, io.SeekStart); err != nil {
		f.Close()
		return fmt.Errorf("vault: seek %s: %w", path, err)
	}
	v.f, v.w, v.activeFirst, v.activeSize = f, bufio.NewWriterSize(f, 1<<20), first, valid
	if last >= v.nextSeq {
		v.nextSeq = last + 1
	}
	return nil
}

// scanValid returns the byte length of the valid frame prefix and the last sequence in it.
func scanValid(f *os.File) (int64, uint64, error) {
	r := bufio.NewReaderSize(f, 1<<20)
	var valid int64
	var last uint64
	for {
		p, err := readFrame(r)
		if errors.Is(err, io.EOF) || errors.Is(err, ErrTorn) {
			return valid, last, nil
		}
		if err != nil {
			return 0, 0, err
		}
		rec, err := decodePayload(p)
		if err != nil {
			return valid, last, nil
		}
		valid += int64(frameHeaderLen + len(p))
		last = rec.Seq
	}
}

func segName(first uint64) string { return fmt.Sprintf("seg-%012d%s", first, plainExt) }

func (v *Vault) ensureActive() error {
	if v.f != nil {
		return nil
	}
	path := filepath.Join(v.dir, segName(v.nextSeq))
	f, err := os.OpenFile(path, os.O_CREATE|os.O_EXCL|os.O_RDWR, 0o600)
	if err != nil {
		return fmt.Errorf("vault: create %s: %w", path, err)
	}
	if err := syncDir(v.dir); err != nil {
		f.Close()
		return err
	}
	v.f, v.w, v.activeFirst, v.activeSize = f, bufio.NewWriterSize(f, 1<<20), v.nextSeq, 0
	return nil
}

// Append buffers a record and assigns its sequence. It is durable only after Commit returns.
func (v *Vault) Append(r *Record) error {
	v.mu.Lock()
	defer v.mu.Unlock()
	if err := v.ensureActive(); err != nil {
		return err
	}
	r.Seq = v.nextSeq
	n, err := writeFrame(v.w, encodePayload(*r))
	if err != nil {
		return fmt.Errorf("vault: append: %w", err)
	}
	v.nextSeq++
	v.activeSize += int64(n)
	v.dirty = true
	return nil
}

// Commit makes every appended record durable (flush and fsync), then seals the segment if it is full.
func (v *Vault) Commit() error {
	v.mu.Lock()
	defer v.mu.Unlock()
	return v.commitLocked()
}

func (v *Vault) commitLocked() error {
	if v.f == nil || !v.dirty {
		return nil
	}
	if err := v.w.Flush(); err != nil {
		return fmt.Errorf("vault: flush: %w", err)
	}
	if err := v.f.Sync(); err != nil {
		return fmt.Errorf("vault: fsync: %w", err)
	}
	v.dirty = false
	if v.activeSize >= v.segBytes {
		return v.sealLocked()
	}
	return nil
}

// LastSeq returns the highest sequence appended so far, or 0 for an empty vault.
func (v *Vault) LastSeq() uint64 {
	v.mu.Lock()
	defer v.mu.Unlock()
	return v.nextSeq - 1
}

// Dir returns the vault directory.
func (v *Vault) Dir() string { return v.dir }

// Close commits and releases the active segment.
func (v *Vault) Close() error {
	v.mu.Lock()
	defer v.mu.Unlock()
	if err := v.commitLocked(); err != nil {
		return err
	}
	if v.f == nil {
		return nil
	}
	err := v.f.Close()
	v.f, v.w = nil, nil
	return err
}

func syncDir(dir string) error {
	if err := fsx.SyncDir(dir); err != nil {
		return fmt.Errorf("vault: %w", err)
	}
	return nil
}
