package vault

import (
	"bufio"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"os"
	"path/filepath"

	"github.com/klauspost/compress/zstd"
)

const manifestName = "MANIFEST.jsonl"

// SegmentInfo is one manifest line describing a sealed segment.
type SegmentInfo struct {
	File       string `json:"file"`
	FirstSeq   uint64 `json:"first_seq"`
	LastSeq    uint64 `json:"last_seq"`
	Records    uint64 `json:"records"`
	PlainBytes int64  `json:"plain_bytes"`
	Bytes      int64  `json:"bytes"`
	SHA256     string `json:"sha256"`
	PrevSHA256 string `json:"prev_sha256"`
	Machine    string `json:"machine,omitempty"` // id of the machine that wrote the segment; empty for segments sealed before machines had ids
}

func loadManifest(dir string) ([]SegmentInfo, error) {
	f, err := os.Open(filepath.Join(dir, manifestName))
	if errors.Is(err, os.ErrNotExist) {
		return nil, nil
	}
	if err != nil {
		return nil, fmt.Errorf("vault: open manifest: %w", err)
	}
	defer f.Close()
	var out []SegmentInfo
	sc := bufio.NewScanner(f)
	sc.Buffer(make([]byte, 64<<10), 1<<20)
	for sc.Scan() {
		if len(sc.Bytes()) == 0 {
			continue
		}
		var s SegmentInfo
		if err := json.Unmarshal(sc.Bytes(), &s); err != nil {
			return nil, fmt.Errorf("vault: manifest line %d: %w", len(out)+1, err)
		}
		out = append(out, s)
	}
	return out, sc.Err()
}

// sealLocked compresses the active segment, verifies the copy, records it in the manifest, then removes the plain file.
// A crash at any point leaves either the plain file or a recorded sealed file; reconcile cleans up the rest.
func (v *Vault) sealLocked() error {
	plainPath := v.f.Name()
	if err := v.f.Close(); err != nil {
		return fmt.Errorf("vault: close active segment: %w", err)
	}
	v.f, v.w = nil, nil

	sealedName := filepath.Base(plainPath) + ".zst"
	sealedPath := filepath.Join(v.dir, sealedName)
	tmp := sealedPath + ".tmp"
	if err := compressFile(plainPath, tmp); err != nil {
		return err
	}
	first, last, count, err := checkSegment(tmp, true)
	if err != nil {
		return fmt.Errorf("vault: sealed copy of %s failed verification: %w", plainPath, err)
	}
	if first != v.activeFirst || last != v.nextSeq-1 {
		return fmt.Errorf("vault: sealed copy covers %d..%d, expected %d..%d", first, last, v.activeFirst, v.nextSeq-1)
	}
	sum, size, err := hashFile(tmp)
	if err != nil {
		return err
	}
	if err := os.Rename(tmp, sealedPath); err != nil {
		return fmt.Errorf("vault: rename sealed segment: %w", err)
	}
	info := SegmentInfo{File: sealedName, FirstSeq: first, LastSeq: last, Records: count,
		PlainBytes: v.activeSize, Bytes: size, SHA256: sum, Machine: v.machine}
	if n := len(v.manifest); n > 0 {
		info.PrevSHA256 = v.manifest[n-1].SHA256
	}
	if err := appendManifest(v.dir, info); err != nil {
		return err
	}
	v.manifest = append(v.manifest, info)
	if err := os.Remove(plainPath); err != nil {
		return fmt.Errorf("vault: remove sealed plain segment: %w", err)
	}
	v.activeSize = 0
	return syncDir(v.dir)
}

func compressFile(src, dst string) (err error) {
	in, err := os.Open(src)
	if err != nil {
		return fmt.Errorf("vault: open %s: %w", src, err)
	}
	defer in.Close()
	out, err := os.OpenFile(dst, os.O_CREATE|os.O_TRUNC|os.O_WRONLY, 0o600)
	if err != nil {
		return fmt.Errorf("vault: create %s: %w", dst, err)
	}
	defer func() {
		if cerr := out.Close(); err == nil && cerr != nil {
			err = fmt.Errorf("vault: close %s: %w", dst, cerr)
		}
	}()
	enc, err := zstd.NewWriter(out, zstd.WithEncoderLevel(zstd.SpeedBetterCompression))
	if err != nil {
		return fmt.Errorf("vault: zstd writer: %w", err)
	}
	if _, err := io.Copy(enc, in); err != nil {
		enc.Close()
		return fmt.Errorf("vault: compress %s: %w", src, err)
	}
	if err := enc.Close(); err != nil {
		return fmt.Errorf("vault: finish compression: %w", err)
	}
	if err := out.Sync(); err != nil {
		return fmt.Errorf("vault: fsync %s: %w", dst, err)
	}
	return nil
}

func appendManifest(dir string, info SegmentInfo) error {
	line, err := json.Marshal(info)
	if err != nil {
		return fmt.Errorf("vault: encode manifest line: %w", err)
	}
	f, err := os.OpenFile(filepath.Join(dir, manifestName), os.O_CREATE|os.O_APPEND|os.O_WRONLY, 0o600)
	if err != nil {
		return fmt.Errorf("vault: open manifest: %w", err)
	}
	if _, err := f.Write(append(line, '\n')); err != nil {
		f.Close()
		return fmt.Errorf("vault: write manifest: %w", err)
	}
	if err := f.Sync(); err != nil {
		f.Close()
		return fmt.Errorf("vault: fsync manifest: %w", err)
	}
	return f.Close()
}

func hashFile(path string) (string, int64, error) {
	f, err := os.Open(path)
	if err != nil {
		return "", 0, fmt.Errorf("vault: open %s: %w", path, err)
	}
	defer f.Close()
	h := sha256.New()
	n, err := io.Copy(h, f)
	if err != nil {
		return "", 0, fmt.Errorf("vault: hash %s: %w", path, err)
	}
	return hex.EncodeToString(h.Sum(nil)), n, nil
}
