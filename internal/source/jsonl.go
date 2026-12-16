package source

import (
	"bufio"
	"context"
	"errors"
	"fmt"
	"io"
	"os"
	"strconv"
	"strings"
	"sync"

	"vigil/internal/vault"

	"vigil/internal/fsx"
)

// Tailer reads complete new lines from append-only JSONL files and remembers how far it got.
type Tailer struct {
	sourceID string
	mu       sync.Mutex
	seen     map[string]fileMark // skips the checkpoint lookup for files that have not changed
}

type fileMark struct {
	size  int64
	mtime int64
}

// NewTailer returns a tailer that stamps records with sourceID.
func NewTailer(sourceID string) *Tailer {
	return &Tailer{sourceID: sourceID, seen: map[string]fileMark{}}
}

// Reset forgets what was seen, so the next Tail re-checks every file against its saved checkpoint.
// Call it when a scan fails: records emitted during the failed scan may not have been saved.
func (t *Tailer) Reset() {
	t.mu.Lock()
	t.seen = map[string]fileMark{}
	t.mu.Unlock()
}

// parseState reads "inode:offset".
func parseState(s string) (ino uint64, off int64) {
	a, b, ok := strings.Cut(s, ":")
	if !ok {
		return 0, 0
	}
	ino, err1 := strconv.ParseUint(a, 10, 64)
	off, err2 := strconv.ParseInt(b, 10, 64)
	if err1 != nil || err2 != nil {
		return 0, 0
	}
	return ino, off
}

// Tail emits each complete line appended to path since the last checkpoint. A final line without a newline is left
// for the next call. If the file was replaced or truncated it is read again from the start.
func (t *Tailer) Tail(ctx context.Context, path string, cp Checkpoints, emit Emit) error {
	fi, err := statFile(path)
	if errors.Is(err, os.ErrNotExist) {
		return nil
	}
	if err != nil {
		return fmt.Errorf("%s: stat %s: %w", t.sourceID, path, err)
	}
	mark := fileMark{size: fi.Size(), mtime: fi.ModTime().UnixNano()}
	t.mu.Lock()
	prev, known := t.seen[path]
	t.mu.Unlock()
	if known && prev == mark {
		return nil
	}
	state, err := cp.Get(ctx, path)
	if err != nil {
		return err
	}
	ino := inode(path, fi)
	savedIno, offset := parseState(state)
	if savedIno != ino || offset > fi.Size() {
		offset = 0
	}
	if offset < fi.Size() {
		if err := t.read(ctx, path, ino, offset, emit); err != nil {
			return err
		}
	}
	t.mu.Lock()
	t.seen[path] = mark
	t.mu.Unlock()
	return nil
}

func (t *Tailer) read(ctx context.Context, path string, ino uint64, offset int64, emit Emit) error {
	f, err := fsx.Open(path) // on Windows, the agent may still rename or delete the file while it is read
	if err != nil {
		return fmt.Errorf("%s: open %s: %w", t.sourceID, path, err)
	}
	defer f.Close()
	if _, err := f.Seek(offset, io.SeekStart); err != nil {
		return fmt.Errorf("%s: seek %s: %w", t.sourceID, path, err)
	}
	r := bufio.NewReaderSize(f, 1<<20)
	for {
		if err := ctx.Err(); err != nil {
			return err
		}
		line, err := r.ReadBytes('\n')
		if errors.Is(err, io.EOF) {
			return nil // a partial last line waits for its newline
		}
		if err != nil {
			return fmt.Errorf("%s: read %s: %w", t.sourceID, path, err)
		}
		start := offset
		offset += int64(len(line))
		body := trimEOL(line)
		if len(body) == 0 {
			continue
		}
		rec := vault.Record{Source: t.sourceID, Locator: path, Key: strconv.FormatInt(start, 10),
			Cursor: strconv.FormatUint(ino, 10) + ":" + strconv.FormatInt(offset, 10), Raw: body}
		if err := emit(rec); err != nil {
			return err
		}
	}
}

func trimEOL(b []byte) []byte {
	for len(b) > 0 && (b[len(b)-1] == '\n' || b[len(b)-1] == '\r') {
		b = b[:len(b)-1]
	}
	return b
}
