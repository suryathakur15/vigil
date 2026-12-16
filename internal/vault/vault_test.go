package vault

import (
	"bytes"
	"fmt"
	"math/rand"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

func rec(i int) *Record {
	return &Record{Source: "test", Locator: "/tmp/a.jsonl", Key: fmt.Sprint(i), Cursor: fmt.Sprint(i + 1),
		ObservedAt: time.Unix(1_800_000_000, int64(i)).UTC(), Raw: []byte(fmt.Sprintf(`{"n":%d,"pad":"%s"}`, i, strings.Repeat("x", i%97)))}
}

func mustOpen(t *testing.T, dir string, seg int64) *Vault {
	t.Helper()
	v, err := Open(dir, Options{SegmentBytes: seg})
	if err != nil {
		t.Fatalf("open: %v", err)
	}
	return v
}

func appendN(t *testing.T, v *Vault, from, n int) {
	t.Helper()
	for i := from; i < from+n; i++ {
		if err := v.Append(rec(i)); err != nil {
			t.Fatalf("append %d: %v", i, err)
		}
	}
	if err := v.Commit(); err != nil {
		t.Fatalf("commit: %v", err)
	}
}

func collect(t *testing.T, v *Vault, from uint64) []Record {
	t.Helper()
	var out []Record
	if err := v.Iterate(from, func(r Record) error { out = append(out, r); return nil }); err != nil {
		t.Fatalf("iterate: %v", err)
	}
	return out
}

func TestRecordsRoundTripExactlyAcrossReopen(t *testing.T) {
	dir := t.TempDir()
	v := mustOpen(t, dir, 0)
	appendN(t, v, 1, 50)
	if err := v.Close(); err != nil {
		t.Fatal(err)
	}
	v = mustOpen(t, dir, 0)
	defer v.Close()
	got := collect(t, v, 1)
	if len(got) != 50 {
		t.Fatalf("got %d records, want 50", len(got))
	}
	for i, r := range got {
		want := rec(i + 1)
		if r.Seq != uint64(i+1) || !bytes.Equal(r.Raw, want.Raw) || r.Key != want.Key || r.Cursor != want.Cursor ||
			r.Source != want.Source || r.Locator != want.Locator || !r.ObservedAt.Equal(want.ObservedAt) {
			t.Fatalf("record %d differs: %+v", i+1, r)
		}
	}
}

func TestSequenceContinuesAfterReopen(t *testing.T) {
	dir := t.TempDir()
	v := mustOpen(t, dir, 0)
	appendN(t, v, 1, 10)
	v.Close()
	v = mustOpen(t, dir, 0)
	defer v.Close()
	r := rec(11)
	if err := v.Append(r); err != nil {
		t.Fatal(err)
	}
	if r.Seq != 11 {
		t.Fatalf("seq = %d, want 11", r.Seq)
	}
}

func TestTornTailIsDroppedAndCommittedRecordsSurvive(t *testing.T) {
	dir := t.TempDir()
	v := mustOpen(t, dir, 0)
	appendN(t, v, 1, 20)
	v.Close()
	path := filepath.Join(dir, segName(1))
	f, err := os.OpenFile(path, os.O_APPEND|os.O_WRONLY, 0o600)
	if err != nil {
		t.Fatal(err)
	}
	f.Write([]byte("VGL1\x00\x00\x10\x00partial")) // a frame cut off mid-write
	f.Close()

	v = mustOpen(t, dir, 0)
	defer v.Close()
	if n := len(collect(t, v, 1)); n != 20 {
		t.Fatalf("got %d records after torn tail, want 20", n)
	}
	appendN(t, v, 21, 5)
	if rep, _ := v.Verify(); !rep.OK() || rep.Records != 25 {
		t.Fatalf("verify after recovery: %+v", rep)
	}
}

func TestSealedSegmentsStayReadableAndChainVerifies(t *testing.T) {
	dir := t.TempDir()
	v := mustOpen(t, dir, 2000)
	for b := 0; b < 20; b++ {
		appendN(t, v, b*10+1, 10)
	}
	st := v.Stats()
	if st.SealedSegments < 3 {
		t.Fatalf("expected several sealed segments, got %d", st.SealedSegments)
	}
	v.Close()
	v = mustOpen(t, dir, 2000)
	defer v.Close()
	if n := len(collect(t, v, 1)); n != 200 {
		t.Fatalf("got %d records, want 200", n)
	}
	if got := collect(t, v, 150); len(got) != 51 || got[0].Seq != 150 {
		t.Fatalf("iterate from 150: %d records, first %d", len(got), got[0].Seq)
	}
	r, err := v.Get(77)
	if err != nil || !bytes.Equal(r.Raw, rec(77).Raw) {
		t.Fatalf("get 77: %v %s", err, r.Raw)
	}
	if _, err := v.Get(9999); err != ErrNotFound {
		t.Fatalf("get missing: %v", err)
	}
	rep, err := v.Verify()
	if err != nil || !rep.OK() || rep.Records != 200 {
		t.Fatalf("verify: %+v %v", rep, err)
	}
	plains, _ := filepath.Glob(filepath.Join(dir, "*"+plainExt))
	if len(plains) > 1 {
		t.Fatalf("plain copies of sealed segments were left behind: %v", plains)
	}
}

func TestVerifyDetectsTampering(t *testing.T) {
	dir := t.TempDir()
	v := mustOpen(t, dir, 2000)
	for b := 0; b < 10; b++ {
		appendN(t, v, b*10+1, 10)
	}
	defer v.Close()
	sealed, _ := filepath.Glob(filepath.Join(dir, "*"+sealedExt))
	data, _ := os.ReadFile(sealed[0])
	data[len(data)/2] ^= 0xFF
	os.WriteFile(sealed[0], data, 0o600)
	rep, err := v.Verify()
	if err != nil {
		t.Fatal(err)
	}
	if rep.OK() {
		t.Fatal("verify passed on a tampered segment")
	}
}

func TestVerifyDetectsMissingSegment(t *testing.T) {
	dir := t.TempDir()
	v := mustOpen(t, dir, 2000)
	for b := 0; b < 10; b++ {
		appendN(t, v, b*10+1, 10)
	}
	defer v.Close()
	sealed, _ := filepath.Glob(filepath.Join(dir, "*"+sealedExt))
	os.Remove(sealed[1])
	if rep, _ := v.Verify(); rep.OK() {
		t.Fatal("verify passed with a segment missing")
	}
}

func TestInterruptedSealIsRepairedOnOpen(t *testing.T) {
	dir := t.TempDir()
	v := mustOpen(t, dir, 1<<30)
	appendN(t, v, 1, 30)
	v.Close()
	// Simulate a crash after compression but before the manifest was written.
	if err := compressFile(filepath.Join(dir, segName(1)), filepath.Join(dir, segName(1)+".zst")); err != nil {
		t.Fatal(err)
	}
	v = mustOpen(t, dir, 1<<30)
	defer v.Close()
	if n := len(collect(t, v, 1)); n != 30 {
		t.Fatalf("got %d records, want 30", n)
	}
	if rep, _ := v.Verify(); !rep.OK() {
		t.Fatalf("verify: %+v", rep)
	}
}

// Every committed record must survive a crash at any byte; nothing may appear twice.
func TestCrashAtAnyPointKeepsEveryCommittedRecord(t *testing.T) {
	rng := rand.New(rand.NewSource(42))
	for round := 0; round < 30; round++ {
		dir := t.TempDir()
		v := mustOpen(t, dir, int64(500+rng.Intn(4000)))
		committed := 0
		for b := 0; b < 1+rng.Intn(8); b++ {
			n := 1 + rng.Intn(15)
			appendN(t, v, committed+1, n)
			committed += n
		}
		// Uncommitted writes followed by a crash: flush some bytes without fsync, then chop the tail.
		for i := 0; i < rng.Intn(5); i++ {
			v.Append(rec(committed + 1 + i))
		}
		v.mu.Lock()
		if v.w != nil {
			v.w.Flush()
		}
		activePath, committedSize := "", int64(0)
		if v.f != nil {
			activePath = v.f.Name()
			v.f.Close()
		}
		v.mu.Unlock()
		if activePath != "" {
			fi, _ := os.Stat(activePath)
			// Find the committed prefix length by scanning, then cut somewhere at or after it.
			f, _ := os.Open(activePath)
			r := 0
			_ = r
			committedSize = prefixLen(t, f, committed)
			f.Close()
			cut := committedSize
			if fi.Size() > committedSize {
				cut += rng.Int63n(fi.Size() - committedSize + 1)
			}
			os.Truncate(activePath, cut)
		}

		v2 := mustOpen(t, dir, 1<<30)
		got := collect(t, v2, 1)
		if len(got) < committed {
			t.Fatalf("round %d: lost records: have %d, committed %d", round, len(got), committed)
		}
		for i, r := range got {
			if r.Seq != uint64(i+1) {
				t.Fatalf("round %d: sequence broken at %d: %d", round, i, r.Seq)
			}
		}
		if rep, _ := v2.Verify(); !rep.OK() {
			t.Fatalf("round %d: verify: %+v", round, rep)
		}
		v2.Close()
	}
}

// prefixLen returns the byte length of frames up to and including sequence upTo.
func prefixLen(t *testing.T, f *os.File, upTo int) int64 {
	t.Helper()
	var n int64
	err := readSegment(f.Name(), false, 0, func(r Record) error {
		if r.Seq <= uint64(upTo) {
			n += int64(frameHeaderLen + len(encodePayload(r)))
		}
		return nil
	})
	if err != nil && !strings.Contains(err.Error(), "torn") {
		t.Fatalf("prefix scan: %v", err)
	}
	return n
}

func TestSealedSegmentsRecordTheMachineThatWroteThem(t *testing.T) {
	dir := t.TempDir()
	v, err := Open(dir, Options{SegmentBytes: 2000}) // an older vault: no machine id yet
	if err != nil {
		t.Fatal(err)
	}
	appendN(t, v, 1, 60)
	before := v.Stats().SealedSegments
	v.Close()
	if before == 0 {
		t.Fatal("expected sealed segments")
	}

	v, err = Open(dir, Options{SegmentBytes: 2000, Machine: "aabbccdd00112233"})
	if err != nil {
		t.Fatal(err)
	}
	defer v.Close()
	appendN(t, v, 61, 120)
	infos, err := loadManifest(dir)
	if err != nil {
		t.Fatal(err)
	}
	tagged := 0
	for i, info := range infos {
		if i < before && info.Machine != "" {
			t.Errorf("segment %d sealed before ids existed has machine %q", i, info.Machine)
		}
		if info.Machine == "aabbccdd00112233" {
			tagged++
		}
	}
	if tagged == 0 {
		t.Fatal("no segment carries the machine id")
	}
	rep, err := v.Verify()
	if err != nil || !rep.OK() {
		t.Fatalf("verify after mixing tagged and untagged segments: %v %v", err, rep.Problems)
	}
}
