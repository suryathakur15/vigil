//go:build !windows

package source

import (
	"os"
	"syscall"
)

// statFile reports a file's size and modification time; a directory lookup is accurate here and cheap to poll.
func statFile(path string) (os.FileInfo, error) { return os.Stat(path) }

// inode identifies the file behind path, so that a replaced file is read again from the start. 0 when unknown.
func inode(_ string, fi os.FileInfo) uint64 {
	if st, ok := fi.Sys().(*syscall.Stat_t); ok {
		return uint64(st.Ino)
	}
	return 0
}
