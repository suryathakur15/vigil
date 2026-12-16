//go:build windows

package source

import (
	"os"

	"vigil/internal/fsx"
)

// statFile reports a file's size and modification time from an open handle. The directory entry os.Stat reads can
// lag behind while another program still has the file open for appending, which would hide new lines.
func statFile(path string) (os.FileInfo, error) {
	f, err := fsx.Open(path)
	if err != nil {
		return nil, err
	}
	defer f.Close()
	return f.Stat()
}

// inode identifies the file behind path (its NTFS file index), so that a replaced file is read again from the start.
// 0 when unknown; then only a file that shrank is read again.
func inode(path string, _ os.FileInfo) uint64 {
	f, err := fsx.Open(path)
	if err != nil {
		return 0
	}
	defer f.Close()
	return fsx.FileID(f)
}
