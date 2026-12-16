//go:build windows

package fsx

import (
	"os"
	"syscall"
)

// Open opens a file for reading without stopping other programs from writing, renaming or deleting it. os.Open
// leaves out FILE_SHARE_DELETE, which would make an agent's own rename or clean-up fail while Vigil reads.
func Open(path string) (*os.File, error) {
	p, err := syscall.UTF16PtrFromString(path)
	if err != nil {
		return nil, &os.PathError{Op: "open", Path: path, Err: err}
	}
	h, err := syscall.CreateFile(p, syscall.GENERIC_READ,
		syscall.FILE_SHARE_READ|syscall.FILE_SHARE_WRITE|syscall.FILE_SHARE_DELETE, nil,
		syscall.OPEN_EXISTING, syscall.FILE_ATTRIBUTE_NORMAL, 0)
	if err != nil {
		return nil, &os.PathError{Op: "open", Path: path, Err: err}
	}
	return os.NewFile(uintptr(h), path), nil
}

// FileID identifies the file behind f (its NTFS file index), so that a replaced file can be told apart. 0 when
// unknown.
func FileID(f *os.File) uint64 {
	var d syscall.ByHandleFileInformation
	if err := syscall.GetFileInformationByHandle(syscall.Handle(f.Fd()), &d); err != nil {
		return 0
	}
	return uint64(d.FileIndexHigh)<<32 | uint64(d.FileIndexLow)
}

// SyncDir does nothing: Windows cannot flush a directory handle, and NTFS journals file creation and renames itself.
func SyncDir(string) error { return nil }
