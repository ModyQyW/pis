//go:build !windows

package gitx

import (
	"context"
	"path/filepath"
	"syscall"
	"testing"
	"time"
)

func TestDiffSkipsNamedPipe(t *testing.T) {
	dir := t.TempDir()
	path := filepath.Join(dir, "pipe.jsonl")
	if err := syscall.Mkfifo(path, 0o600); err != nil {
		t.Skipf("cannot create fifo: %v", err)
	}
	done := make(chan error, 1)
	go func() {
		_, err := New().Diff(context.Background(), dir, "pipe.jsonl")
		done <- err
	}()
	select {
	case err := <-done:
		if err != nil {
			t.Fatal(err)
		}
	case <-time.After(2 * time.Second):
		t.Fatal("Diff blocked on a named pipe")
	}
}
