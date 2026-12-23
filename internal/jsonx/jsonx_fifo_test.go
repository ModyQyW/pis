//go:build darwin || linux

package jsonx

import (
	"path/filepath"
	"syscall"
	"testing"
)

func TestReadFileRejectsFIFOWithoutBlocking(t *testing.T) {
	path := filepath.Join(t.TempDir(), "settings.json")
	if err := syscall.Mkfifo(path, 0o600); err != nil {
		t.Skipf("mkfifo unavailable: %v", err)
	}
	if _, _, err := ReadFile(path, 1024); err == nil {
		t.Fatal("FIFO was accepted")
	}
}
