package vault

import (
	"bufio"
	"errors"
	"fmt"
	"io"
	"path/filepath"
	"strings"

	"github.com/klauspost/compress/zstd"

	"vigil/internal/fsx"
)

// ErrNotFound reports a sequence that is not in the vault.
var ErrNotFound = errors.New("vault: record not found")

var errStop = errors.New("stop")

// readSegment calls fn for each record in a segment file. limit caps the bytes read from a plain file (0 = all).
func readSegment(path string, sealed bool, limit int64, fn func(Record) error) error {
	f, err := fsx.Open(path) // on Windows, sealing may remove a plain segment while it is being read
	if err != nil {
		return fmt.Errorf("vault: open %s: %w", path, err)
	}
	defer f.Close()
	var src io.Reader = f
	if limit > 0 {
		src = io.LimitReader(f, limit)
	}
	if sealed {
		dec, err := zstd.NewReader(f)
		if err != nil {
			return fmt.Errorf("vault: zstd reader for %s: %w", path, err)
		}
		defer dec.Close()
		src = dec
	}
	r := bufio.NewReaderSize(src, 1<<20)
	for {
		p, err := readFrame(r)
		if errors.Is(err, io.EOF) {
			return nil
		}
		if err != nil {
			return fmt.Errorf("%s: %w", filepath.Base(path), err)
		}
		rec, err := decodePayload(p)
		if err != nil {
			return fmt.Errorf("%s: %w", filepath.Base(path), err)
		}
		if err := fn(rec); err != nil {
			return err
		}
	}
}

// checkSegment decodes a whole segment and returns its first and last sequence and record count.
func checkSegment(path string, sealed bool) (first, last, count uint64, err error) {
	err = readSegment(path, sealed, 0, func(r Record) error {
		if count == 0 {
			first = r.Seq
		} else if r.Seq != last+1 {
			return fmt.Errorf("sequence gap: %d follows %d", r.Seq, last)
		}
		last = r.Seq
		count++
		return nil
	})
	return
}

type segRef struct {
	path   string
	sealed bool
	first  uint64
	last   uint64
	limit  int64
}

// snapshot flushes buffered frames and lists every segment as it stands now.
func (v *Vault) snapshot() ([]segRef, error) {
	v.mu.Lock()
	defer v.mu.Unlock()
	refs := make([]segRef, 0, len(v.manifest)+1)
	for _, s := range v.manifest {
		refs = append(refs, segRef{path: filepath.Join(v.dir, s.File), sealed: true, first: s.FirstSeq, last: s.LastSeq})
	}
	if v.f != nil && v.activeSize > 0 {
		if err := v.w.Flush(); err != nil {
			return nil, fmt.Errorf("vault: flush: %w", err)
		}
		refs = append(refs, segRef{path: v.f.Name(), first: v.activeFirst, last: v.nextSeq - 1, limit: v.activeSize})
	}
	return refs, nil
}

// Iterate calls fn for every record with Seq >= from, in order.
func (v *Vault) Iterate(from uint64, fn func(Record) error) error {
	refs, err := v.snapshot()
	if err != nil {
		return err
	}
	for _, s := range refs {
		if s.last < from {
			continue
		}
		err := readSegment(s.path, s.sealed, s.limit, func(r Record) error {
			if r.Seq < from {
				return nil
			}
			return fn(r)
		})
		if err != nil {
			return err
		}
	}
	return nil
}

// Get returns one record by sequence.
func (v *Vault) Get(seq uint64) (Record, error) {
	refs, err := v.snapshot()
	if err != nil {
		return Record{}, err
	}
	for _, s := range refs {
		if seq < s.first || seq > s.last {
			continue
		}
		var out Record
		err := readSegment(s.path, s.sealed, s.limit, func(r Record) error {
			if r.Seq == seq {
				out = r
				return errStop
			}
			return nil
		})
		if errors.Is(err, errStop) {
			return out, nil
		}
		if err != nil {
			return Record{}, err
		}
	}
	return Record{}, ErrNotFound
}

// Stats summarises the vault for the health page.
type Stats struct {
	Records        uint64 `json:"records"`
	SealedSegments int    `json:"sealed_segments"`
	SealedBytes    int64  `json:"sealed_bytes"`
	PlainBytes     int64  `json:"plain_bytes"` // uncompressed size of everything
	ActiveBytes    int64  `json:"active_bytes"`
}

// Stats returns current totals.
func (v *Vault) Stats() Stats {
	v.mu.Lock()
	defer v.mu.Unlock()
	st := Stats{Records: v.nextSeq - 1, SealedSegments: len(v.manifest), ActiveBytes: v.activeSize, PlainBytes: v.activeSize}
	for _, s := range v.manifest {
		st.SealedBytes += s.Bytes
		st.PlainBytes += s.PlainBytes
	}
	return st
}

// Report is the result of Verify.
type Report struct {
	Segments int      `json:"segments"`
	Records  uint64   `json:"records"`
	Problems []string `json:"problems"`
}

// OK reports whether verification found no problems.
func (r Report) OK() bool { return len(r.Problems) == 0 }

// Verify re-reads every segment and checks hashes, the hash chain and sequence continuity.
func (v *Vault) Verify() (Report, error) {
	refs, err := v.snapshot()
	if err != nil {
		return Report{}, err
	}
	v.mu.Lock()
	manifest := append([]SegmentInfo(nil), v.manifest...)
	v.mu.Unlock()

	var rep Report
	bad := func(format string, a ...any) { rep.Problems = append(rep.Problems, fmt.Sprintf(format, a...)) }
	prev, next := "", uint64(1)
	for i, s := range manifest {
		rep.Segments++
		if s.PrevSHA256 != prev {
			bad("%s: hash chain broken (prev_sha256 does not match segment %d)", s.File, i)
		}
		prev = s.SHA256
		sum, _, err := hashFile(filepath.Join(v.dir, s.File))
		if err != nil {
			bad("%s: %v", s.File, err)
			next = s.LastSeq + 1
			continue
		}
		if sum != s.SHA256 {
			bad("%s: sha256 mismatch (file changed after sealing)", s.File)
		}
	}
	for _, s := range refs {
		if !s.sealed {
			rep.Segments++
		}
		err := readSegment(s.path, s.sealed, s.limit, func(r Record) error {
			if r.Seq != next {
				bad("%s: expected sequence %d, found %d", filepath.Base(s.path), next, r.Seq)
				next = r.Seq
			}
			next++
			rep.Records++
			return nil
		})
		if err != nil {
			bad("%s", strings.TrimPrefix(err.Error(), "vault: "))
			next = s.last + 1
		}
	}
	return rep, nil
}
