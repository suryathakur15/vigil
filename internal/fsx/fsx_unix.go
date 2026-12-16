//go:build !windows

package fsx

import (
	"fmt"
	"os"
	"syscall"
)

// Open opens a file for reading. On Unix another process may rename or delete it meanwhile, as always.
func Open(path string) (*os.File, error) { return os.Open(path) }

// FileID identifies the file behind f (its inode), so that a replaced file can be told apart. 0 when unknown.
func FileID(f *os.File) uint64 {
	fi, err := f.Stat()
	if err != nil {
		return 0
	}
	if st, ok := fi.Sys().(*syscall.Stat_t); ok {
		return uint64(st.Ino)
	}
	return 0
}

// SyncDir flushes a directory, so that a file just created or renamed in it survives a power loss.
func SyncDir(dir string) error {
	d, err := os.Open(dir)
	if err != nil {
		return fmt.Errorf("open dir %s: %w", dir, err)
	}
	defer d.Close()
	if err := d.Sync(); err != nil {
		return fmt.Errorf("fsync dir %s: %w", dir, err)
	}
	return nil
}
