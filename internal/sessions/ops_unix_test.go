//go:build !windows

package sessions

import (
	"path/filepath"
	"syscall"
	"testing"
	"time"
)

func TestPackRejectsNamedPipe(t *testing.T) {
	dir := t.TempDir()
	path := filepath.Join(dir, "session.jsonl")
	if err := syscall.Mkfifo(path, 0o600); err != nil {
		t.Skipf("cannot create fifo: %v", err)
	}
	dest := filepath.Join(t.TempDir(), "packed.tar.gz")
	done := make(chan error, 1)
	go func() {
		done <- Pack(path, dest)
	}()
	select {
	case err := <-done:
		if err == nil {
			t.Fatal("Pack accepted a named pipe")
		}
	case <-time.After(2 * time.Second):
		t.Fatal("Pack blocked on a named pipe")
	}
}
