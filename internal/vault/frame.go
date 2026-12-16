// Package vault is Vigil's append-only, checksummed store of raw records.
// It is the system of record: the index is always rebuildable from it.
package vault

import (
	"bufio"
	"encoding/binary"
	"errors"
	"fmt"
	"hash/crc32"
	"io"
	"time"
)

const (
	frameMagic     = "VGL1"
	frameHeaderLen = 12
	maxPayload     = 256 << 20
)

var castagnoli = crc32.MakeTable(crc32.Castagnoli)

// ErrTorn reports a frame that is incomplete or fails its checksum.
var ErrTorn = errors.New("vault: torn or corrupt frame")

// Record is one raw unit exactly as an agent tool wrote it.
type Record struct {
	Seq        uint64    // assigned by the vault, strictly increasing
	Source     string    // adapter id, for example "claudecode"
	Locator    string    // file path or database the record came from
	Key        string    // position inside the locator (byte offset, row key)
	Cursor     string    // adapter checkpoint state after this record
	ObservedAt time.Time // when Vigil read it
	Raw        []byte    // original bytes, never modified
}

func encodePayload(r Record) []byte {
	strs := []string{r.Source, r.Locator, r.Key, r.Cursor}
	n := 16
	for _, s := range strs {
		n += 4 + len(s)
	}
	b := make([]byte, 0, n+len(r.Raw))
	b = binary.BigEndian.AppendUint64(b, r.Seq)
	b = binary.BigEndian.AppendUint64(b, uint64(r.ObservedAt.UnixNano()))
	for _, s := range strs {
		b = binary.BigEndian.AppendUint32(b, uint32(len(s)))
		b = append(b, s...)
	}
	return append(b, r.Raw...)
}

func decodePayload(b []byte) (Record, error) {
	var r Record
	if len(b) < 16 {
		return r, fmt.Errorf("vault: payload too short (%d bytes)", len(b))
	}
	r.Seq = binary.BigEndian.Uint64(b)
	r.ObservedAt = time.Unix(0, int64(binary.BigEndian.Uint64(b[8:]))).UTC()
	b = b[16:]
	for _, dst := range []*string{&r.Source, &r.Locator, &r.Key, &r.Cursor} {
		if len(b) < 4 {
			return r, errors.New("vault: payload header truncated")
		}
		n := int(binary.BigEndian.Uint32(b))
		b = b[4:]
		if n > len(b) {
			return r, errors.New("vault: payload string overruns frame")
		}
		*dst = string(b[:n])
		b = b[n:]
	}
	r.Raw = append([]byte(nil), b...)
	return r, nil
}

func writeFrame(w io.Writer, payload []byte) (int, error) {
	if len(payload) > maxPayload {
		return 0, fmt.Errorf("vault: record of %d bytes exceeds the %d byte limit", len(payload), maxPayload)
	}
	var h [frameHeaderLen]byte
	copy(h[:4], frameMagic)
	binary.BigEndian.PutUint32(h[4:], uint32(len(payload)))
	binary.BigEndian.PutUint32(h[8:], crc32.Checksum(payload, castagnoli))
	if _, err := w.Write(h[:]); err != nil {
		return 0, err
	}
	if _, err := w.Write(payload); err != nil {
		return 0, err
	}
	return frameHeaderLen + len(payload), nil
}

// readFrame returns io.EOF at a clean end and ErrTorn for a partial or corrupt frame.
func readFrame(r *bufio.Reader) ([]byte, error) {
	var h [frameHeaderLen]byte
	n, err := io.ReadFull(r, h[:])
	if n == 0 && errors.Is(err, io.EOF) {
		return nil, io.EOF
	}
	if err != nil {
		return nil, ErrTorn
	}
	if string(h[:4]) != frameMagic {
		return nil, ErrTorn
	}
	size := binary.BigEndian.Uint32(h[4:])
	if size > maxPayload {
		return nil, ErrTorn
	}
	payload := make([]byte, size)
	if _, err := io.ReadFull(r, payload); err != nil {
		return nil, ErrTorn
	}
	if crc32.Checksum(payload, castagnoli) != binary.BigEndian.Uint32(h[8:]) {
		return nil, ErrTorn
	}
	return payload, nil
}
